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
       --from 2026-11-13   ignorer les RDV avant cette date (défaut : aujourd'hui, heure suisse)
       --utc               les heures du CSV sont en UTC (cas d'Amelia) → converties en heure suisse
                           (gère l'heure d'été). Vérifier avec la liste « Aperçu » de la simulation.
       --reminders         laisser Kreno envoyer le rappel (email + SMS) la veille
                           (défaut : NON, pour ne pas doubler les rappels de l'ancien système).
                           S'applique aux RDV créés par l'import ET aux RDV déjà importés à partir
                           d'après-demain (demain exclu : l'ancien système a pu envoyer le sien).
       --map map.json      correspondances de prestations { "Nom Amelia": "Nom Kreno" }
       --keep-unknown-staff importer aussi les RDV d'un prestataire inconnu dans Kreno
                           (défaut : ignorés, ex. une collègue qui garde son propre système)

   Correspondances automatiques :
   - prestations : insensible à la casse, aux accents, à la ponctuation et à l'ordre des
     mots (« Coupe coiffage » = « Coupe + coiffage »). Sinon le nom Amelia est gardé tel quel.
   - prestataire : nom exact, partiel ou même prénom (« Divio X » = « Divio »). Colonne vide
     et un seul prestataire dans Kreno → attribué à lui (le propriétaire d'un indépendant).
   - Un même id en double dans le fichier : la ligne non annulée gagne, sinon la première.
   - Un RDV « terminé » par Kreno n'est pas remis à « confirmé » par un ré-import.

   Colonnes attendues (en-tête, ordre libre, séparateur , ou ;) :
       id, date (YYYY-MM-DD ou DD.MM.YYYY), time (HH:MM), duration (min), service,
       staff, client_name, client_email, client_phone, price, status, notes
   « status » : confirmed / approved / pending / canceled / cancelled / rejected / no-show
   Une cellule « NULL » (valeur par défaut de phpMyAdmin pour un champ vide) est traitée comme vide.
   Voir docs/migration/amelia-export.sql pour sortir ce CSV d'Amelia via phpMyAdmin.
*/

const fs = require('fs');
const crypto = require('crypto');
// .env must be loaded BEFORE db.js: db.js exits at load time without MONGODB_URI.
// Only from the command line, so tests never read the real .env.
if (require.main === module) require('dotenv').config();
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
  if (!rows.length) throw new Error('Fichier CSV vide');
  const header = rows.shift().map(h => h.trim().toLowerCase());
  // phpMyAdmin n'écrit pas les noms de colonnes par défaut : sans en-tête, tout serait ignoré en silence.
  if (!header.includes('date') || !header.includes('client_name')) {
    throw new Error('1re ligne sans noms de colonnes (date, client_name…). Dans phpMyAdmin, cocher « Mettre les noms des colonnes en première ligne » puis réexporter.');
  }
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

// Date/heure suisses d'un instant, indépendamment du fuseau de la machine (gère l'heure d'été).
function zurichParts(d) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('fr-CH', {
    timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
const localDate = (d = new Date()) => zurichParts(d).date;
// UTC "date time" → heure locale Europe/Zurich. Amelia stocke ses heures en UTC.
const utcToZurich = (date, time) => zurichParts(new Date(`${date}T${time}:00Z`));

function matchService(services, name, map = {}) {
  if (!name) return null;
  const mapped = Object.entries(map || {}).find(([from]) => norm(from) === norm(name));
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

// Un même id deux fois dans le fichier : on garde la ligne non annulée, sinon la première.
// Retourne les lignes conservées (avec leur n° de ligne d'origine) et le nombre de doublons écartés.
function dedupeRows(rows) {
  const items = [], byId = new Map();
  let duplicates = 0;
  rows.forEach((r, i) => {
    const item = { r, line: i + 2 };
    if (!r.id) { items.push(item); return; }
    const k = byId.get(r.id);
    if (k === undefined) { byId.set(r.id, items.length); items.push(item); return; }
    duplicates++;
    if (normStatus(items[k].r.status) === 'cancelled' && normStatus(r.status) !== 'cancelled') items[k] = item;
  });
  return { items, duplicates };
}

// Cœur de l'import : séparé de la ligne de commande pour pouvoir être testé.
async function importRows({ slug, rows, commit = false, from, reminders = false, utc = false, serviceMap = {}, keepUnknownStaff = false, log = console.log, warn = console.warn }) {
  from = from || localDate();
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
  const seenInFile = new Set();
  const services = salon.services || [];
  const dayAfterTomorrow = localDate(new Date(Date.now() + 2 * 86400000));

  const { items, duplicates } = dedupeRows(rows);
  const report = { salon, created: 0, updated: 0, unchanged: 0, skipped: 0, skippedStaff: 0, duplicates, conflicts: [], unknownStaff: new Set(), unknownService: new Set(), preview: [] };
  if (duplicates) warn(`  ⚠️ ${duplicates} ligne(s) ignorée(s) : identifiant en double dans le fichier (la ligne non annulée est gardée)`);

  for (const { r, line } of items) {
    let date = normDate(r.date || '');
    let time = normTime(r.time || r.date || '');
    const name = r.client_name || `${r.client_firstname || ''} ${r.client_lastname || ''}`.trim();
    if (!date || !time || !name) { report.skipped++; warn(`  ⚠️ ligne ${line} ignorée (date/heure/nom manquant)`); continue; }
    if (utc) ({ date, time } = utcToZurich(date, time));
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
    // Ligne sans id identique à une autre (même empreinte) : on garde la 1re.
    if (seenInFile.has(externalId)) { report.duplicates++; warn(`  ⚠️ ligne ${line} ignorée (RDV en double dans le fichier)`); continue; }
    seenInFile.add(externalId);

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
    if (data.status !== 'cancelled' && report.preview.length < 5) {
      report.preview.push(`${date} ${time} — ${name} — ${data.serviceName}`);
    }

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
    byExternal.set(externalId, booking);
    report.created++;
  }

  log(`\n${commit ? '✅ IMPORT EFFECTUÉ' : '🔎 SIMULATION (rien écrit — ajouter --commit)'} — salon ${salon.name}${utc ? ' (heures converties UTC → Suisse)' : ''}`);
  log(`   Nouveaux : ${report.created} | Mis à jour : ${report.updated} | Inchangés : ${report.unchanged} | Ignorés : ${report.skipped}${report.duplicates ? ` | En double : ${report.duplicates}` : ''}`);
  if (report.preview.length) {
    log('   👀 Aperçu (à comparer avec le calendrier Amelia — mêmes heures ?) :');
    report.preview.forEach(p => log(`      - ${p}`));
  }
  if (report.unknownStaff.size) {
    log(keepUnknownStaff
      ? `   ⚠️ Prestataires non reconnus (RDV importés sans attribution) : ${[...report.unknownStaff].join(', ')}`
      : `   ⚠️ Prestataires non reconnus (${report.skippedStaff} RDV ignorés, --keep-unknown-staff pour les garder) : ${[...report.unknownStaff].join(', ')}`);
  }
  if (report.unknownService.size) log(`   ℹ️ Prestations absentes du catalogue Kreno (nom gardé tel quel, --map pour les relier) : ${[...report.unknownService].join(', ')}`);
  if (report.conflicts.length) {
    log(`   🚨 ${report.conflicts.length} chevauchement(s) à vérifier :`);
    report.conflicts.forEach(c => log(`      - ${c}`));
  }
  return report;
}

async function run() {
  const slug = arg('salon');
  const file = arg('file');
  const mapFile = arg('map');
  const from = arg('from', null);
  // `--from` without a date would silently import the whole history.
  if (!slug || !file || slug === true || file === true || mapFile === true || from === true) {
    console.error('Usage : node scripts/import-bookings-csv.js --salon <slug> --file <rdv.csv> [--commit] [--utc] [--from YYYY-MM-DD] [--reminders] [--map map.json] [--keep-unknown-staff]');
    process.exit(1);
  }
  const rows = parseCSV(fs.readFileSync(file, 'utf8'));
  await db.connectDB();
  await importRows({
    slug, rows,
    commit: !!arg('commit'),
    from,
    reminders: !!arg('reminders'),
    utc: !!arg('utc'),
    keepUnknownStaff: !!arg('keep-unknown-staff'),
    serviceMap: mapFile ? JSON.parse(fs.readFileSync(mapFile, 'utf8')) : {},
  });
  process.exit(0);
}

if (require.main === module) {
  run().catch(err => { console.error('❌ Import échoué :', err.message); process.exit(1); });
}

module.exports = {
  parseCSV, normDate, normTime, normStatus, matchService, matchStaff, dedupeRows,
  utcToZurich, importRows,
  // Alias : noms utilisés par la branche QA (tests/qa-golive.test.js)
  utcToLocal: utcToZurich, importBookings: importRows,
};
