// Apple Wallet : carte de fidélité .pkpass signée + notifications de mise à jour.
// Inactif tant que les variables APPLE_PASS_* ne sont pas définies dans Render.
const crypto = require('crypto');
const http2 = require('http2');
const forge = require('node-forge');
const { zip } = require('./zip');
const { stampStripPng, iconPng, logoPng } = require('./image');
const { cardTheme, hexToRgb } = require('./theme');
const { pointsText, pointsHow, earnText, pts } = require('../loyalty-points');

// Les certificats peuvent être collés tels quels (PEM) ou encodés en base64.
function pemFromEnv(name) {
    const v = (process.env[name] || '').trim();
    if (!v) return '';
    if (v.includes('-----BEGIN')) return v.replace(/\\n/g, '\n');
    try { return Buffer.from(v, 'base64').toString('utf8'); } catch { return ''; }
}

function appleConfig() {
    const cfg = {
        passTypeId: (process.env.APPLE_PASS_TYPE_ID || '').trim(),
        teamId: (process.env.APPLE_TEAM_ID || '').trim(),
        cert: pemFromEnv('APPLE_PASS_CERT'),
        key: pemFromEnv('APPLE_PASS_KEY'),
        keyPassphrase: process.env.APPLE_PASS_KEY_PASSPHRASE || '',
        wwdr: pemFromEnv('APPLE_WWDR_CERT'),
    };
    cfg.enabled = !!(cfg.passTypeId && cfg.teamId && cfg.cert && cfg.key && cfg.wwdr);
    return cfg;
}

const rgbCss = hex => `rgb(${hexToRgb(hex).join(', ')})`;

function statusText(card) {
    if (card.mode === 'points') return pointsText(card);
    if (card.rewardsAvailable > 0) return `Carte pleine : ${card.reward} !`;
    if (card.remaining === 1) return `Plus qu'un tampon avant : ${card.reward}`;
    return `Encore ${card.remaining} visites avant : ${card.reward}`;
}

// Un logo plus large que haut contient en général déjà le nom : on ne l'écrit pas deux fois.
const logoHasName = png => !!png && png.readUInt32BE(16) > png.readUInt32BE(20) * 1.2;

function passJson({ cfg, salon, firstName, card, serial, authToken, webServiceURL, cardUrl, bookUrl, scanUrl, logo }) {
    const theme = cardTheme(salon);
    const full = card.rewardsAvailable > 0;
    const points = card.mode === 'points' ? pointsFields(card, scanUrl) : null;
    return {
        formatVersion: 1,
        passTypeIdentifier: cfg.passTypeId,
        teamIdentifier: cfg.teamId,
        serialNumber: serial,
        authenticationToken: authToken,
        webServiceURL,
        organizationName: salon.name || 'Kreno',
        description: `Carte de fidélité ${salon.name || ''}`.trim(),
        ...(logoHasName(logo) ? {} : { logoText: salon.name || 'Kreno' }),
        foregroundColor: rgbCss(theme.fg),
        labelColor: rgbCss(theme.label),
        backgroundColor: rgbCss(theme.bg),
        sharingProhibited: true,
        ...(scanUrl ? { barcodes: [{ format: 'PKBarcodeFormatQR', message: scanUrl, messageEncoding: 'iso-8859-1' }] } : {}),
        storeCard: {
            headerFields: points ? points.headerFields : [{ key: 'stamps', label: 'TAMPONS', value: `${card.stamps}/${card.stampsRequired}` }],
            // Deux champs courts : au-delà, iOS coupe le texte.
            secondaryFields: points ? points.secondaryFields : [
                { key: 'reward', label: full ? 'À VOUS OFFRIR' : 'RÉCOMPENSE', value: card.reward || '—' },
                { key: 'remaining', label: full ? 'CARTE' : 'ENCORE', value: full ? 'Pleine !' : `${card.remaining} visite${card.remaining > 1 ? 's' : ''}`, textAlignment: 'PKTextAlignmentRight' },
            ],
            backFields: [
                // changeMessage : iOS affiche une notification quand la valeur change
                // (« Plus qu'un tampon avant : Coupe offerte »).
                { key: 'status', label: 'Où en est votre carte', value: statusText(card), changeMessage: '%@' },
                { key: 'how', label: 'Comment ça marche', value: points ? points.how : `${scanUrl ? 'Montrez cette carte à chaque visite pour recevoir un tampon.' : 'Un tampon est ajouté après chaque visite.'} Après ${card.stampsRequired} visites : ${card.reward}.` },
                ...(firstName ? [{ key: 'client', label: 'Carte de', value: firstName }] : []),
                ...(bookUrl ? [{ key: 'book', label: 'Prendre rendez-vous', value: bookUrl }] : []),
                ...(cardUrl ? [{ key: 'link', label: 'Ma carte en ligne', value: cardUrl }] : []),
                ...(salon.address ? [{ key: 'address', label: 'Adresse', value: salon.address }] : []),
                ...(salon.phone ? [{ key: 'phone', label: 'Téléphone', value: salon.phone }] : []),
            ],
        },
    };
}

// Mêmes champs que la carte à tampons, avec le solde et la prochaine récompense.
function pointsFields(card, scanUrl) {
    const best = card.rewardsAvailable > 0;
    return {
        headerFields: [{ key: 'stamps', label: 'POINTS', value: String(card.points) }],
        secondaryFields: [
            { key: 'reward', label: best ? 'À VOUS OFFRIR' : 'RÉCOMPENSE', value: card.reward || '—' },
            ...(card.next ? [{ key: 'remaining', label: best ? 'PROCHAINE DANS' : 'ENCORE', value: pts(card.next.missing), textAlignment: 'PKTextAlignmentRight' }] : []),
        ],
        how: `${pointsHow(scanUrl)} ${earnText(card.pointsPerChf)}. ${card.rewards.map(r => `${r.name} : ${pts(r.points)}`).join(', ')}.`,
    };
}

function signManifest(cfg, manifestBuf) {
    const p7 = forge.pkcs7.createSignedData();
    p7.content = forge.util.createBuffer(manifestBuf.toString('binary'));
    const cert = forge.pki.certificateFromPem(cfg.cert);
    const key = cfg.keyPassphrase
        ? forge.pki.decryptRsaPrivateKey(cfg.key, cfg.keyPassphrase)
        : forge.pki.privateKeyFromPem(cfg.key);
    p7.addCertificate(cert);
    p7.addCertificate(forge.pki.certificateFromPem(cfg.wwdr));
    p7.addSigner({
        key, certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
        authenticatedAttributes: [
            { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
            { type: forge.pki.oids.messageDigest },
            { type: forge.pki.oids.signingTime, value: new Date() },
        ],
    });
    p7.sign({ detached: true });
    return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary');
}

// Construit le fichier .pkpass (zip : pass.json, images, manifest.json, signature).
// opts.logo : logo du salon déjà recadré (PNG), ou null.
async function buildPass(opts) {
    const cfg = opts.cfg || appleConfig();
    const theme = cardTheme(opts.salon);
    const { stamps, stampsRequired, progress } = opts.card;
    const files = { 'pass.json': Buffer.from(JSON.stringify(passJson({ ...opts, cfg }))) };
    await Promise.all([1, 2, 3].map(async scale => {
        const suffix = scale === 1 ? '' : `@${scale}x`;
        const [icon, strip, logo] = await Promise.all([
            iconPng({ theme, logo: opts.logo, size: 29 * scale }),
            stampStripPng({ stamps, stampsRequired, progress, theme, scale }),
            opts.logo ? logoPng(opts.logo, scale) : null,
        ]);
        files[`icon${suffix}.png`] = icon;
        files[`strip${suffix}.png`] = strip;
        if (logo) files[`logo${suffix}.png`] = logo;
    }));
    const manifest = {};
    for (const [name, data] of Object.entries(files)) manifest[name] = crypto.createHash('sha1').update(data).digest('hex');
    files['manifest.json'] = Buffer.from(JSON.stringify(manifest));
    files.signature = signManifest(cfg, files['manifest.json']);
    return zip(files);
}

// Notification « carte mise à jour » (APNs, payload vide, même certificat que la carte).
// Renvoie la liste des jetons refusés (à supprimer).
async function pushUpdates(pushTokens, cfg = appleConfig()) {
    if (!cfg.enabled || !pushTokens.length) return [];
    const invalid = [];
    const key = cfg.keyPassphrase
        ? forge.pki.privateKeyToPem(forge.pki.decryptRsaPrivateKey(cfg.key, cfg.keyPassphrase))
        : cfg.key;
    const client = http2.connect('https://api.push.apple.com', { cert: cfg.cert, key });
    client.on('error', e => console.error('  ⚠️ APNs (Wallet):', e.message));
    try {
        await Promise.all(pushTokens.map(token => new Promise(resolve => {
            const req = client.request({
                ':method': 'POST', ':path': `/3/device/${token}`,
                'apns-topic': cfg.passTypeId, 'apns-push-type': 'background', 'apns-priority': '5',
                'content-type': 'application/json',
            });
            req.setTimeout(10000, () => { req.close(); resolve(); });
            req.on('response', h => { if (h[':status'] === 410 || h[':status'] === 400) invalid.push(token); });
            req.on('error', () => resolve());
            req.on('close', resolve);
            req.end('{}');
        })));
    } finally {
        client.close();
    }
    return invalid;
}

module.exports = { appleConfig, buildPass, passJson, pushUpdates, statusText };
