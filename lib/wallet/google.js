// Google Wallet : lien « Ajouter à Google Wallet » + mise à jour de la carte.
// Inactif tant que GOOGLE_WALLET_ISSUER_ID et GOOGLE_WALLET_SA_JSON ne sont pas définis.
const crypto = require('crypto');
const { statusText } = require('./apple');
const { cardTheme } = require('./theme');
const { earnText } = require('../loyalty-points');

function googleConfig() {
    const issuerId = (process.env.GOOGLE_WALLET_ISSUER_ID || '').trim();
    let sa = null;
    const raw = (process.env.GOOGLE_WALLET_SA_JSON || '').trim();
    if (raw) {
        try { sa = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')); } catch { sa = null; }
    }
    const ok = !!(issuerId && sa && sa.client_email && sa.private_key);
    return { enabled: ok, issuerId, email: ok ? sa.client_email : '', privateKey: ok ? sa.private_key : '' };
}

const b64url = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function signJwt(payload, privateKey) {
    const head = b64url({ alg: 'RS256', typ: 'JWT' });
    const body = b64url(payload);
    const sig = crypto.createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey).toString('base64url');
    return `${head}.${body}.${sig}`;
}

const safeId = v => String(v).replace(/[^A-Za-z0-9._-]/g, '_');
const classId = (cfg, salonId) => `${cfg.issuerId}.kreno_salon_${safeId(salonId)}`;
const objectId = (cfg, clientId) => `${cfg.issuerId}.kreno_client_${safeId(clientId)}`;

function loyaltyClass(cfg, { salon, logoUrl }) {
    return {
        id: classId(cfg, salon._id),
        issuerName: salon.name || 'Kreno',
        programName: 'Carte de fidélité',
        programLogo: { sourceUri: { uri: logoUrl } },
        hexBackgroundColor: cardTheme(salon).bg,
        countryCode: 'CH',
        reviewStatus: 'UNDER_REVIEW',
    };
}

function loyaltyObject(cfg, { salon, client, firstName, card, stripUrl, cardUrl, scanUrl }) {
    const usesPoints = card.mode === 'points';
    return {
        id: objectId(cfg, client._id),
        classId: classId(cfg, salon._id),
        state: 'ACTIVE',
        accountId: String(client._id),
        accountName: firstName || client.name || '',
        loyaltyPoints: usesPoints ? { label: 'Points', balance: { int: card.points } } : { label: 'Tampons', balance: { string: `${card.stamps}/${card.stampsRequired}` } },
        ...(scanUrl ? { barcode: { type: 'QR_CODE', value: scanUrl } } : {}),
        textModulesData: [
            { id: 'status', header: 'Prochaine récompense', body: statusText(card) },
            { id: 'how', header: 'Comment ça marche', body: usesPoints ? `Montrez cette carte à chaque passage. ${earnText(card.pointsPerChf)}.` : `${scanUrl ? 'Montrez cette carte à chaque visite pour recevoir un tampon.' : 'Un tampon après chaque visite.'} Après ${card.stampsRequired} visites : ${card.reward}.` },
        ],
        ...(stripUrl ? { heroImage: { sourceUri: { uri: stripUrl } } } : {}),
        ...(cardUrl ? { linksModuleData: { uris: [{ uri: cardUrl, description: 'Ma carte en ligne', id: 'card' }] } } : {}),
    };
}

// Lien d'ajout : la classe (salon) et l'objet (client) sont créés à l'enregistrement.
function saveUrl(opts, cfg = googleConfig()) {
    const jwt = signJwt({
        iss: cfg.email, aud: 'google', typ: 'savetowallet', iat: Math.floor(Date.now() / 1000),
        origins: opts.origins || [],
        payload: { loyaltyClasses: [loyaltyClass(cfg, opts)], loyaltyObjects: [loyaltyObject(cfg, opts)] },
    }, cfg.privateKey);
    return `https://pay.google.com/gp/v/save/${jwt}`;
}

let tokenCache = { token: '', exp: 0 };
async function accessToken(cfg) {
    if (tokenCache.token && Date.now() < tokenCache.exp - 60000) return tokenCache.token;
    const now = Math.floor(Date.now() / 1000);
    const assertion = signJwt({
        iss: cfg.email, scope: 'https://www.googleapis.com/auth/wallet_object.issuer',
        aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
    }, cfg.privateKey);
    const r = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    const data = await r.json();
    if (!data.access_token) throw new Error(`Google OAuth: ${data.error || r.status}`);
    tokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
    return tokenCache.token;
}

// Met à jour la carte déjà ajoutée (404 = le client ne l'a pas ajoutée : rien à faire).
async function updateObject(opts, cfg = googleConfig()) {
    if (!cfg.enabled) return false;
    const obj = loyaltyObject(cfg, opts);
    const r = await fetch(`https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/${encodeURIComponent(obj.id)}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${await accessToken(cfg)}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ loyaltyPoints: obj.loyaltyPoints, textModulesData: obj.textModulesData, ...(obj.heroImage ? { heroImage: obj.heroImage } : {}) }),
    });
    if (r.status === 404) return false;
    if (!r.ok) throw new Error(`Google Wallet PATCH ${r.status}`);
    return true;
}

module.exports = { googleConfig, saveUrl, updateObject, loyaltyClass, loyaltyObject, signJwt };
