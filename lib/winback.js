/* Relance automatique : un e-mail au client qui n'est pas revenu depuis X semaines. */

// Trois verrous avant qu'un seul e-mail parte :
//   1. RELANCE_SALONS (variable du serveur) : slugs autorisés, séparés par des virgules, ou « * ».
//      Vide ou absente = personne, et le réglage n'apparaît pas dans le portail.
//   2. salon.winback.enabled : le propriétaire l'active lui-même.
//   3. salon.winback.since : seuls les clients qui ont réservé ET sont venus depuis l'activation
//      sont relancés. Ils ont été prévenus à la réservation (art. 3 al. 1 let. o LCD), et
//      l'activation ne déclenche jamais un envoi à tout le fichier client.
//
//   salon.winback         = { enabled, weeks, subject, message, since }
//   client.winback        = { visit, sentAt } : dernière relance, et l'absence qu'elle concerne
//   client.winbackOptOut  = { at, by: 'client' | 'salon' }
const { MAIL_RE } = require('./email-settings');

const WINBACK_DEFAULTS = {
    enabled: false,
    weeks: 4,
    subject: '{prenom}, on se revoit bientôt ?',
    message: 'Ça fait un petit moment qu\'on ne vous a pas vu. On vous refait la même chose ?',
};
const MIN_WEEKS = 2, MAX_WEEKS = 26;
// Passé ce délai après la date de relance, on n'écrit plus (serveur arrêté, réglage changé…).
const WINDOW_DAYS = 14;
// Resend limite les envois par jour : les confirmations de RDV doivent toujours passer.
const DAILY_MAX = 30;

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isYmd = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const emailKey = v => String(v || '').trim().toLowerCase();

function winbackAllowed(salon) {
    const list = String(process.env.RELANCE_SALONS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    return !!salon && (list.includes('*') || list.includes(String(salon.slug || '').toLowerCase()));
}

function winbackSettingsOf(salon) {
    const w = (salon && salon.winback && typeof salon.winback === 'object') ? salon.winback : {};
    const weeks = parseInt(w.weeks, 10);
    return {
        enabled: w.enabled === true,
        weeks: weeks >= MIN_WEEKS && weeks <= MAX_WEEKS ? weeks : WINBACK_DEFAULTS.weeks,
        subject: text(w.subject, 100) || WINBACK_DEFAULTS.subject,
        message: text(w.message, 400) || WINBACK_DEFAULTS.message,
        since: isYmd(w.since) ? w.since : null,
    };
}

const winbackActive = salon => winbackAllowed(salon) && winbackSettingsOf(salon).enabled;

// {prenom} dans l'objet ou le message. Sans prénom, « {prenom}, on se… » devient « On se… ».
function fillText(template, clientName) {
    const first = String(clientName || '').trim().split(/\s+/)[0] || '';
    if (first) return template.replace(/\{prenom\}/gi, () => first);
    const out = template.replace(/\{prenom\}\s*[,:]?\s*/gi, '').trim();
    return out.charAt(0).toUpperCase() + out.slice(1);
}

function daysBetween(from, to) {
    return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
}
function addDays(ymd, days) {
    return new Date(Date.parse(`${ymd}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

// Pas d'envoi le dimanche : la relance part le lundi.
const skipSunday = ymd => (new Date(`${ymd}T12:00:00Z`).getUTCDay() === 0 ? addDays(ymd, 1) : ymd);

// Clients à relancer, et ceux qui le seront bientôt s'ils ne reprennent pas RDV.
// Deux fiches avec le même e-mail (numéro changé…) sont une seule personne.
// `localDate(iso)` donne la date suisse d'un horodatage.
function winbackCandidates({ clients, bookings, settings, today, localDate }) {
    const due = [], upcoming = [];
    if (!settings.since) return { due, upcoming };

    const byClient = new Map();
    for (const b of bookings) {
        if (!b || !b.date) continue;
        const k = String(b.client);
        if (!byClient.has(k)) byClient.set(k, []);
        byClient.get(k).push(b);
    }
    const people = new Map();
    for (const c of clients) {
        const email = emailKey(c.email);
        if (!MAIL_RE.test(email)) continue;
        if (!people.has(email)) people.set(email, []);
        people.get(email).push(c);
    }

    for (const [email, files] of people) {
        if (files.some(c => c.winbackOptOut)) continue;
        let last = null, lastClient = null, planned = false, informed = false;
        for (const c of files) {
            for (const b of byClient.get(String(c._id)) || []) {
                if (b.status === 'cancelled' || b.status === 'no_show') continue;
                if (b.createdAt && localDate(b.createdAt) >= settings.since) informed = true;
                if (b.date < today || b.status === 'completed') {
                    if (!last || b.date > last.date) { last = b; lastClient = c; }
                } else planned = true;
            }
        }
        if (!last || planned || !informed || last.date < settings.since) continue;
        // Une seule relance par absence : la suivante attend une nouvelle visite.
        if (files.some(c => c.winback && c.winback.visit >= last.date)) continue;
        const sendOn = addDays(last.date, settings.weeks * 7);
        const late = daysBetween(sendOn, today);
        if (late > WINDOW_DAYS) continue;
        const row = { clientId: String(lastClient._id), name: lastClient.name || '', email, lastVisit: last.date, serviceName: last.serviceName || '', sendOn: skipSunday(late >= 0 ? today : sendOn) };
        (late >= 0 ? due : upcoming).push(row);
    }
    due.sort((a, b) => a.lastVisit.localeCompare(b.lastVisit));
    upcoming.sort((a, b) => a.sendOn.localeCompare(b.sendOn));
    return { due, upcoming };
}

// Relancés, et parmi eux ceux qui ont repris un RDV depuis.
function winbackStats(clients, bookings) {
    const sent = new Map(clients.filter(c => c.winback && c.winback.sentAt).map(c => [String(c._id), c.winback.sentAt]));
    const back = new Set();
    for (const b of bookings) {
        const at = sent.get(String(b.client));
        if (at && b.status !== 'cancelled' && b.status !== 'no_show' && b.createdAt > at) back.add(String(b.client));
    }
    return { sent: sent.size, back: back.size };
}

module.exports = {
    WINBACK_DEFAULTS, MIN_WEEKS, MAX_WEEKS, DAILY_MAX,
    winbackAllowed, winbackSettingsOf, winbackActive, fillText, winbackCandidates, winbackStats,
};
