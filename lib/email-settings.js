/* Réglages e-mail par salon : expéditeur, Reply-To, lien d'avis Google. */

// ---- Expéditeur au nom du salon (réglage par salon, salon.emailSettings) ----
// Sans réglage (pas de senderName), chaque email garde son expéditeur d'avant :
// les autres salons ne sont pas touchés.
//   salon.emailSettings = { senderName, replyTo, googleReviewUrl }
// From = adresse du salon seulement si son domaine est vérifié chez Resend
// (RESEND_VERIFIED_DOMAINS="dacutzz.ch,…"), sinon l'adresse vérifiée de Kreno
// avec le nom du salon, et l'adresse du salon en Reply-To.
const MAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
function cleanSenderName(v) {
  return String(v ?? '').replace(/[\r\n\t]/g, ' ').replace(/[<>"\\,;:@]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}
// Adresse vérifiée de Kreno, même si RESEND_FROM_EMAIL contient « Nom <adresse> ».
function platformFromAddress() {
  const raw = String(process.env.RESEND_FROM_EMAIL || 'noreply@kreno.ch').trim();
  const m = raw.match(/<([^>]+)>/);
  const addr = (m ? m[1] : raw).trim();
  return MAIL_RE.test(addr) ? addr : 'noreply@kreno.ch';
}
function verifiedSenderDomains() {
  return String(process.env.RESEND_VERIFIED_DOMAINS || '').split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
}
function salonSender(salon) {
  const s = salon && salon.emailSettings;
  if (!s || typeof s !== 'object') return null;
  const name = cleanSenderName(s.senderName);
  if (!name) return null;
  const salonEmail = [s.replyTo, salon.email].map(e => String(e || '').trim()).find(e => MAIL_RE.test(e)) || '';
  const own = !!salonEmail && verifiedSenderDomains().includes(salonEmail.split('@')[1].toLowerCase());
  return {
    from: `${name} <${own ? salonEmail : platformFromAddress()}>`,
    replyTo: !own && salonEmail ? salonEmail : null,
    ownAddress: own,
  };
}
// Champs from / replyTo d'un email client : réglage du salon s'il existe, sinon `legacyFrom`.
function senderFields(salon, legacyFrom) {
  const snd = salonSender(salon);
  if (!snd) return { from: legacyFrom };
  return snd.replyTo ? { from: snd.from, replyTo: snd.replyTo } : { from: snd.from };
}


// ---- Lien d'avis Google ----
// Accepte un lien Google (g.page/r/…/review, search.google.com/local/writereview?placeid=…,
// maps.app.goo.gl/…, google.com/maps/…) ou un Place ID seul (ChIJ…).
// Renvoie le lien https propre, '' si vide, null si refusé.
const GOOGLE_HOSTS = /(^|\.)(google\.(com|ch|fr|de|it|at|li|be|lu|es|pt|nl|co\.uk)|g\.page|goo\.gl)$/i;
function normalizeGoogleReviewUrl(v) {
  const raw = String(v ?? '').trim();
  if (!raw) return '';
  if (/^ChIJ[\w-]{10,200}$/.test(raw)) return `https://search.google.com/local/writereview?placeid=${raw}`;
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return null;
  if (!GOOGLE_HOSTS.test(u.hostname)) return null;
  u.protocol = 'https:';
  const out = u.toString();
  return out.length <= 500 ? out : null;
}

function emailSettingsOf(salon) {
  const s = (salon && salon.emailSettings && typeof salon.emailSettings === 'object') ? salon.emailSettings : {};
  return {
    senderName: cleanSenderName(s.senderName),
    replyTo: MAIL_RE.test(String(s.replyTo || '').trim()) ? String(s.replyTo).trim() : '',
    googleReviewUrl: normalizeGoogleReviewUrl(s.googleReviewUrl) || '',
  };
}

module.exports = {
  MAIL_RE, cleanSenderName, platformFromAddress, verifiedSenderDomains,
  salonSender, senderFields, normalizeGoogleReviewUrl, emailSettingsOf,
};
