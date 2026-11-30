/* ============================================
   Import de RDV depuis un CSV (ex. export Amelia / WordPress) — SANS notification
   ============================================
   Écrit directement en base : aucun email, aucun SMS de confirmation.
   Rejouable : chaque ligne porte un identifiant externe (externalId). Si on relance
   l'import avec un CSV plus récent, les RDV déjà importés sont MIS À JOUR (date, heure,
   statut annulé…) au lieu d'être dupliqués. Ça permet de « refléter » l'ancien système
   dans Kreno chaque jour pendant la phase de test, sens unique ancien → Kreno.
   ⚠️ Un RDV SUPPRIMÉ dans Amelia (pas annulé) n'apparaît plus dans le CSV : il reste
   dans Kreno, à annuler à la main.

   Usage :
       node scripts/import-bookings-csv.js --salon dacutzz --file rdv.csv            (simulation, n'écrit rien)
       node scripts/import-bookings-csv.js --salon dacutzz --file rdv.csv --commit   (écrit en base)
   Options :
       --from 2026-11-13   ignorer les RDV avant cette date (défaut : aujourd'hui)
       --reminders         laisser Kreno envoyer le rappel (email + SMS) la veille
                           (défaut : NON, pour ne pas doubler les rappels de l'ancien système).
                           Le jour de la bascule, relancer avec --reminders : les RDV déjà
                           importés (à partir d'après-demain) récupèrent aussi leur rappel.
       --utc               les heures du CSV sont en UTC (Amelia peut stocker bookingStart
                           en UTC) → converties en heure suisse.
                           Vérifier 2-3 RDV connus en simulation AVANT --commit.
       --map map.json      correspondances de prestations { "Nom Amelia": "Nom Kreno" }
       --keep-unknown-staff importer aussi les RDV d'un prestataire inconnu dans Kreno
                           (défaut : ignorés, ex. une collègue qui garde son propre système)

   Correspondances automatiques :
   - prestations : insensible à la casse, aux accents, à la ponctuation et à l'ordre des
     mots (« Coupe coiffage » = « Coupe + coiffage »). Sinon le nom Amelia est gardé tel quel.
   - prestataire : nom exact, partiel ou même prénom (« Divio X » = « Divio »). Colonne vide
     et un seul prestataire dans Kreno → attribué à lui (le propriétaire d'un indépendant).
   - « NULL » (export phpMyAdmin) = vide. Un même id en double : la ligne non annulée gagne.

   Colonnes attendues (en-tête, ordre libre, séparateur , ou ;) :
       id, date (YYYY-MM-DD ou DD.MM.YYYY), time (HH:MM), duration (min), service,
       staff, client_name, client_email, client_phone, price, status, notes
   « status » : confirmed / approved / pending / canceled / cancelled / rejected / no-show
   Voir docs/migration/amelia-export.sql pour sortir ce CSV d'Amelia via phpMyAdmin.
*/

// Heure suisse (comme server.js) : « aujourd'hui » et conversion --utc.
process.env.TZ = process.env.TZ || 'Europe/Zurich';
const fs = require('fs');
const crypto = require('crypto');
const db = require('../db');

function arg(name, def = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

// Parseur CSV minimal (guillemets, séparateur auto , ou ;).
function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQ = false;
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(f => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some(f => f.trim() !== '')) rows.push(row);
  const header = rows.shift().map(h => h.trim().toLowerCase());
  // phpMyAdmin écrit « NULL » pour les champs vides (email, téléphone, notes…) :
  // sans ça tous les clients sans email partageraient la fiche « NULL ».
  const clean = v => { v = (v || '').trim(); return v.toUpperCase() === 'NULL' ? '' : v; };
  return rows.map(r => Object.fromEntries(header.map((h, i) => [h, clean(r[i])])));
}

function normDate(s) {
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
function normTime(s) {
  const m = (s || '').match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}
function normStatus(s) {
  s = (s || '').toLowerCase();
  if (/cancel|reject|annul/.test(s)) return 'cancelled';
  if (/no.?show/.test(s)) return 'cancelled';
  if (/pend|attente/.test(s)) return 'pending';
  return 'confirmed';
}
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
// Sans ponctuation ni ordre des mots : « Coupe + coiffage » = « coupe coiffage ».
const wordsKey = s => norm(s).split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// "2026-12-08" "08:45" en UTC → { date, time } en heure suisse.
function utcToLocal(date, time) {
  const d = new Date(`${date}T${time}:00Z`);
  return { date: localDate(d), time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
}

function matchService(services, name, map = {}) {
  if (!name) return null;
  const mapped = Object.entries(map).find(([from]) => norm(from) === norm(name));
  const target = mapped ? mapped[1] : name;
  return services.find(s => norm(s.name) === norm(target)) ||
         services.find(s => wordsKey(s.name) === wordsKey(target)) || null;
}

function matchStaff(staff, name) {
  if (!name) return staff.length === 1 ? staff[0] : null;
  const n = norm(name);
  const first = x => x.split(/\s+/)[0];
  return staff.find(s => norm(s.name) === n) ||
         staff.find(s => norm(s.name) && (n.includes(norm(s.name)) || norm(s.name).includes(n))) ||
         staff.find(s => norm(s.name) && first(norm(s.name)) === first(n)) || null;
}

// Un même id deux fois (RDV Amelia avec plusieurs réservations client) : on garde
// la ligne non annulée, sinon la première.
function dedupeRows(rows) {
  const out = [], byId = new Map();
  for (const r of rows) {
    if (!r.id) { out.push(r); continue; }
    const i = byId.get(r.id);
    if (i === undefined) { byId.set(r.id, out.length); out.push(r); }
    else if (normStatus(out[i].status) === 'cancelled' && normStatus(r.status) !== 'cancelled') out[i] = r;
  }
  return out;
}

async function importBookings({ slug, rows, commit = false, from = localDate(), reminders = false, utc = false, serviceMap = {}, keepUnknownStaff = false }) {
  if (rows.length && !('date' in rows[0])) {
    throw new Error('colonne « date » absente : exporter le CSV avec les noms de colonnes en première ligne');
  }
  const salon = await db.findSalonBySlug(slug);
  if (!salon) throw new Error(`Salon introuvable : ${slug}`);
  const salonId = salon._id;

  const [owners, employees, existing] = await Promise.all([
    db.findOwners({ salon: String(salonId) }),
    db.findEmployees({ salon: String(salonId) }),
    db.findBookings({ salon: salonId }),
  ]);
  const staff = [...owners, ...employees];
  const byExternal = new Map(existing.filter(b => b.externalId).map(b => [b.externalId, b]));
  const services = salon.services || [];
  const dayAfterTomorrow = localDate(new Date(Date.now() + 2 * 86400000));

  const report = { salon, created: 0, updated: 0, unchanged: 0, skipped: 0, skippedStaff: 0, conflicts: [], unknownStaff: new Set(), unknownService: new Set() };

  for (const [i, r] of dedupeRows(rows).entries()) {
    let date = normDate(r.date || '');
    let time = normTime(r.time || r.date || '');
    const name = r.client_name || `${r.client_firstname || ''} ${r.client_lastname || ''}`.trim();
    if (!date || !time || !name) { report.skipped++; console.warn(`  ⚠️ ligne ${i + 2} ignorée (date/heure/nom manquant)`); continue; }
    if (utc) ({ date, time } = utcToLocal(date, time));
    if (date < from) { report.skipped++; continue; }

    // Prestataire inconnu dans Kreno (ex. collègue restée sur son système) : ignoré,
    // sinon ses RDV sans attribution bloqueraient l'agenda du barbier.
    const emp = matchStaff(staff, r.staff);
    if (r.staff && !emp) {
      report.unknownStaff.add(r.staff);
      if (!keepUnknownStaff) { report.skipped++; report.skippedStaff++; continue; }
    }

    const svc = matchService(services, r.service, serviceMap);
    if (r.service && !svc) report.unknownService.add(r.service);

    const externalId = `csv:${r.id || crypto.createHash('sha1').update(`${date}|${time}|${name}|${r.service}`).digest('hex')}`;
    const data = {
      clientName: name,
      clientEmail: r.client_email || '',
      clientPhone: r.client_phone || '',
      serviceName: svc?.name || r.service || 'Rendez-vous',
      serviceIcon: svc?.icon || '✂️',
      price: Number(r.price) || svc?.price || 0,
      duration: Number(r.duration) || svc?.duration || 30,
      date, time,
      notes: r.notes || '',
      employeeId: emp?._id || null,
      employeeName: emp?.name || r.staff || null,
      status: normStatus(r.status),
    };

    const prev = byExternal.get(externalId);
    if (prev) {
      // Terminé automatiquement par Kreno = toujours « confirmé » côté Amelia.
      if (prev.status === 'completed' && data.status === 'confirmed') data.status = 'completed';
      // Bascule (--reminders) : rappel Kreno pour les RDV déjà importés, sauf demain
      // (l'ancien système a pu envoyer le sien).
      if (reminders && prev.reminderSent && date >= dayAfterTomorrow && data.status === 'confirmed') data.reminderSent = false;
      const changed = data.reminderSent === false ||
        ['date', 'time', 'duration', 'status', 'employeeId', 'serviceName'].some(k => String(prev[k] ?? '') !== String(data[k] ?? ''));
      if (!changed) { report.unchanged++; continue; }
      if (commit) await db.updateBooking(prev._id, data);
      Object.assign(prev, data);
      report.updated++;
      continue;
    }

    // Conflit avec un RDV déjà présent dans Kreno (ex. pris en ligne sur Kreno) → signalé, pas bloqué.
    if (data.status !== 'cancelled') {
      const start = +time.slice(0, 2) * 60 + +time.slice(3);
      const clash = existing.find(b => b.date === date && b.time && ['confirmed', 'pending'].includes(b.status) &&
        (!data.employeeId || !b.employeeId || String(b.employeeId) === String(data.employeeId)) && (() => {
          const s = +b.time.slice(0, 2) * 60 + +b.time.slice(3);
          return start < s + (b.duration || 30) && s < start + data.duration;
        })());
      if (clash) report.conflicts.push(`${date} ${time} ${name} ⟷ déjà dans Kreno : ${clash.time} ${clash.clientName}`);
    }

    let booking = {
      salon: salonId, ...data,
      source: 'import', externalId,
      cancelToken: crypto.randomBytes(16).toString('hex'),
      // Pas de rappel (email + SMS) Kreno par défaut : l'ancien système envoie déjà les siens.
      reminderSent: !reminders,
      reviewEmailSent: true, // pas de demande d'avis automatique sur les RDV importés
    };
    if (commit) {
      const client = await db.findOrCreateClient(salonId, { name, email: data.clientEmail, phone: data.clientPhone, price: data.price });
      booking = await db.createBooking({ ...booking, client: client._id });
    }
    existing.push(booking);
    byExternal.set(externalId, booking); // un id répété dans le même CSV ne crée pas 2 RDV
    report.created++;
  }
  return report;
}

function printReport(report, commit) {
  console.log(`\n${commit ? '✅ IMPORT EFFECTUÉ' : '🔎 SIMULATION (rien écrit — ajouter --commit)'} — salon ${report.salon.name}`);
  console.log(`   Nouveaux : ${report.created} | Mis à jour : ${report.updated} | Inchangés : ${report.unchanged} | Ignorés : ${report.skipped}`);
  if (report.unknownStaff.size) console.log(`   ⚠️ Prestataires non reconnus (${report.skippedStaff} RDV ignorés, --keep-unknown-staff pour les garder) : ${[...report.unknownStaff].join(', ')}`);
  if (report.unknownService.size) console.log(`   ℹ️ Prestations absentes du catalogue Kreno (nom gardé tel quel, --map pour les relier) : ${[...report.unknownService].join(', ')}`);
  if (report.conflicts.length) {
    console.log(`   🚨 ${report.conflicts.length} chevauchement(s) à vérifier :`);
    report.conflicts.forEach(c => console.log(`      - ${c}`));
  }
}

async function run() {
  require('dotenv').config();
  const slug = arg('salon');
  const file = arg('file');
  const commit = !!arg('commit');
  const mapFile = arg('map');
  if (!slug || !file) {
    console.error('Usage : node scripts/import-bookings-csv.js --salon <slug> --file <rdv.csv> [--commit] [--from YYYY-MM-DD] [--reminders] [--utc] [--map map.json] [--keep-unknown-staff]');
    process.exit(1);
  }
  const rows = parseCSV(fs.readFileSync(file, 'utf8'));
  await db.connectDB();
  const report = await importBookings({
    slug, rows, commit, from: arg('from', localDate()),
    reminders: !!arg('reminders'), utc: !!arg('utc'), keepUnknownStaff: !!arg('keep-unknown-staff'),
    serviceMap: mapFile ? JSON.parse(fs.readFileSync(mapFile, 'utf8')) : {},
  });
  printReport(report, commit);
  process.exit(0);
}

if (require.main === module) {
  run().catch(err => { console.error('❌ Import échoué :', err.message); process.exit(1); });
}

module.exports = { parseCSV, normDate, normTime, normStatus, matchService, matchStaff, dedupeRows, utcToLocal, importBookings };
