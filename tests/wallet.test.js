/**
 * Carte de fidélité dans Apple Wallet et Google Wallet.
 * Inactif sans clés ; avec clés de test : carte signée, lien Google, service web Apple.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonById: jest.fn(),
    updateSalon: jest.fn().mockResolvedValue({}),
    findClients: jest.fn().mockResolvedValue([]),
    findClientById: jest.fn(),
    updateClient: jest.fn().mockResolvedValue({}),
    addClientLoyaltyEvent: jest.fn().mockResolvedValue(true),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    countClients: jest.fn().mockResolvedValue(0),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
    upsertWalletRegistration: jest.fn().mockResolvedValue(true),
    deleteWalletRegistration: jest.fn().mockResolvedValue(),
    findWalletRegistrations: jest.fn().mockResolvedValue([]),
    deleteWalletRegistrationsByToken: jest.fn().mockResolvedValue(),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : (t[k] = jest.fn().mockResolvedValue({ success: true }))) }));

const crypto = require('crypto');
const forge = require('node-forge');
const request = require('supertest');
const db = require('../db');
const { server, _test } = require('../server');
const { loyaltySig, applePassAuth } = _test;

afterAll(() => server.close());

const binaryParser = (res, cb) => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); };

// Lit un zip sans compression (comme ceux produits par lib/wallet/zip.js).
function unzip(buf) {
    const files = {};
    let i = 0;
    while (buf.readUInt32LE(i) === 0x04034b50) {
        const size = buf.readUInt32LE(i + 18), nameLen = buf.readUInt16LE(i + 26), extra = buf.readUInt16LE(i + 28);
        const name = buf.slice(i + 30, i + 30 + nameLen).toString();
        files[name] = buf.slice(i + 30 + nameLen + extra, i + 30 + nameLen + extra + size);
        i += 30 + nameLen + extra + size;
    }
    return files;
}

function selfSigned(cn) {
    const keys = forge.pki.rsa.generateKeyPair(1024);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date(Date.now() - 86400000);
    cert.validity.notAfter = new Date(Date.now() + 86400000);
    cert.setSubject([{ name: 'commonName', value: cn }]);
    cert.setIssuer([{ name: 'commonName', value: cn }]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    return { cert: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(keys.privateKey) };
}

const salon = { _id: 's1', slug: 'da-cutzz', name: 'Da Cutzz', branding: { primaryColor: '#2448e0' }, loyalty: { enabled: true, stampsRequired: 10, reward: 'Coupe offerte' } };
const client = { _id: 'c1', salon: 's1', name: 'Nico Rossi', walletUpdatedAt: 1765000000 };
const visits = n => Array.from({ length: n }, (_, i) => ({ date: `2026-0${1 + (i % 9)}-1${i % 10}`, status: 'completed', client: 'c1' }));
const ENV_KEYS = ['APPLE_PASS_TYPE_ID', 'APPLE_TEAM_ID', 'APPLE_PASS_CERT', 'APPLE_PASS_KEY', 'APPLE_WWDR_CERT', 'GOOGLE_WALLET_ISSUER_ID', 'GOOGLE_WALLET_SA_JSON'];

beforeEach(() => {
    jest.clearAllMocks();
    for (const k of ENV_KEYS) delete process.env[k];
    db.findClientById.mockResolvedValue(client);
    db.findSalonById.mockResolvedValue(salon);
    db.findBookings.mockResolvedValue(visits(6));
});

describe('sans clés : rien ne change', () => {
    test('pas de boutons Wallet sur la carte', async () => {
        const r = await request(server).get(`/api/loyalty/c1/${loyaltySig('c1')}`);
        expect(r.body.data.wallet).toEqual({ apple: null, google: null });
    });
    test('les liens Wallet répondent 404', async () => {
        expect((await request(server).get(`/api/wallet/apple-pass/c1/${loyaltySig('c1')}`)).status).toBe(404);
        expect((await request(server).get(`/api/wallet/google/c1/${loyaltySig('c1')}`)).status).toBe(404);
    });
});

describe('Apple Wallet', () => {
    const signer = selfSigned('Pass Type ID: pass.ch.kreno.test');
    const wwdr = selfSigned('Apple WWDR test');
    beforeEach(() => {
        process.env.APPLE_PASS_TYPE_ID = 'pass.ch.kreno.test';
        process.env.APPLE_TEAM_ID = 'ABCDE12345';
        process.env.APPLE_PASS_CERT = signer.cert;
        process.env.APPLE_PASS_KEY = Buffer.from(signer.key).toString('base64'); // base64 accepté aussi
        process.env.APPLE_WWDR_CERT = wwdr.cert;
    });

    test('lien signé obligatoire', async () => {
        expect((await request(server).get(`/api/wallet/apple-pass/c1/${'0'.repeat(32)}`)).status).toBe(404);
    });

    test('carte .pkpass : contenu, manifeste et signature', async () => {
        const r = await request(server).get(`/api/wallet/apple-pass/c1/${loyaltySig('c1')}`).buffer(true).parse(binaryParser);
        expect(r.status).toBe(200);
        expect(r.headers['content-type']).toBe('application/vnd.apple.pkpass');
        const files = unzip(r.body);
        expect(Object.keys(files)).toEqual(expect.arrayContaining(['pass.json', 'icon.png', 'strip@2x.png', 'manifest.json', 'signature']));
        const pass = JSON.parse(files['pass.json']);
        expect(pass).toMatchObject({ passTypeIdentifier: 'pass.ch.kreno.test', teamIdentifier: 'ABCDE12345', serialNumber: 'c1', authenticationToken: applePassAuth('c1') });
        expect(pass.storeCard.headerFields[0].value).toBe('6/10');
        expect(pass.storeCard.backFields[0]).toMatchObject({ value: 'Encore 4 visites avant : Coupe offerte', changeMessage: '%@' });
        const manifest = JSON.parse(files['manifest.json']);
        for (const [name, sha] of Object.entries(manifest)) expect(crypto.createHash('sha1').update(files[name]).digest('hex')).toBe(sha);
        const p7 = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(files.signature.toString('binary')));
        expect(p7.certificates).toHaveLength(2);
    });

    test('« Plus qu\'un tampon » quand il en manque un', async () => {
        db.findBookings.mockResolvedValue(visits(9));
        const r = await request(server).get(`/api/wallet/apple-pass/c1/${loyaltySig('c1')}`).buffer(true).parse(binaryParser);
        expect(JSON.parse(unzip(r.body)['pass.json']).storeCard.backFields[0].value).toBe("Plus qu'un tampon avant : Coupe offerte");
    });

    test('service web : inscription protégée par le jeton de la carte', async () => {
        const url = '/api/wallet/apple/v1/devices/dev1/registrations/pass.ch.kreno.test/c1';
        expect((await request(server).post(url).send({ pushToken: 'tok' })).status).toBe(401);
        const r = await request(server).post(url).set('Authorization', `ApplePass ${applePassAuth('c1')}`).send({ pushToken: 'tok' });
        expect(r.status).toBe(201);
        expect(db.upsertWalletRegistration).toHaveBeenCalledWith({ deviceLibraryId: 'dev1', passTypeId: 'pass.ch.kreno.test', serial: 'c1', pushToken: 'tok' });
        // autre type de carte → 404
        expect((await request(server).post('/api/wallet/apple/v1/devices/dev1/registrations/pass.autre/c1').set('Authorization', `ApplePass ${applePassAuth('c1')}`).send({ pushToken: 'tok' })).status).toBe(404);
    });

    test('service web : cartes à mettre à jour depuis la dernière fois', async () => {
        db.findWalletRegistrations.mockResolvedValue([{ serial: 'c1', pushToken: 'tok' }]);
        let r = await request(server).get('/api/wallet/apple/v1/devices/dev1/registrations/pass.ch.kreno.test?passesUpdatedSince=1765000000');
        expect(r.status).toBe(204);
        r = await request(server).get('/api/wallet/apple/v1/devices/dev1/registrations/pass.ch.kreno.test?passesUpdatedSince=1764000000');
        expect(r.body).toEqual({ serialNumbers: ['c1'], lastUpdated: '1765000000' });
    });

    test('service web : carte à jour avec le bon jeton seulement', async () => {
        expect((await request(server).get('/api/wallet/apple/v1/passes/pass.ch.kreno.test/c1')).status).toBe(401);
        const r = await request(server).get('/api/wallet/apple/v1/passes/pass.ch.kreno.test/c1').set('Authorization', `ApplePass ${applePassAuth('c1')}`);
        expect(r.status).toBe(200);
        expect(r.headers['last-modified']).toBeTruthy();
    });
});

describe('Look de la carte par salon', () => {
    const { cardTheme } = require('../lib/wallet/theme');
    const { iconPng, stampStripPng, trimLogo } = require('../lib/wallet/image');
    const { buildPass } = require('../lib/wallet/apple');
    const sharp = require('sharp');
    const branding = { primaryColor: '#ff66c4', backgroundColor: '#0a0a0a', icon: '✂️' };

    test('fond du site par défaut, couleur principale au choix ou si le fond du site ne contraste pas', () => {
        expect(cardTheme({ branding })).toMatchObject({ style: 'site', bg: '#0a0a0a', stamp: '#ff66c4', icon: 'scissors' });
        expect(cardTheme({ branding, loyalty: { cardStyle: 'color' } })).toMatchObject({ style: 'color', bg: '#ff66c4' });
        expect(cardTheme({ branding: { primaryColor: '#101010', backgroundColor: '#0a0a0a' } }).style).toBe('color');
        expect(cardTheme({ branding: { ...branding, icon: '💅' } }).icon).toBe('check');
        expect(cardTheme(null).bg).toBe('#2448e0');
    });

    test('image des tampons aux bonnes dimensions, de 2 à 50 tampons', async () => {
        for (const n of [2, 10, 50]) {
            const m = await sharp(await stampStripPng({ stamps: 1, stampsRequired: n, theme: cardTheme({ branding }), scale: 2 })).metadata();
            expect([m.width, m.height]).toEqual([750, 288]);
        }
    });

    test('logo du salon dans la carte, sans répéter le nom si le logo est large', async () => {
        const selfs = selfSigned('test');
        const cfg = { passTypeId: 'p', teamId: 't', cert: selfs.cert, key: selfs.key, wwdr: selfs.cert };
        const png = await sharp({ create: { width: 300, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
            .composite([{ input: { create: { width: 200, height: 80, channels: 4, background: '#ff66c4' } } }]).png().toBuffer();
        const logo = await trimLogo(png);
        const base = { cfg, salon: { name: 'Da Cutzz', branding }, card: { stamps: 1, stampsRequired: 10, remaining: 9, rewardsAvailable: 0, reward: 'Coupe' }, serial: 'c1' };
        const withLogo = unzip(await buildPass({ ...base, logo }));
        expect(withLogo['logo@2x.png']).toBeTruthy();
        expect(JSON.parse(withLogo['pass.json']).logoText).toBeUndefined();
        const without = unzip(await buildPass({ ...base, logo: null }));
        expect(without['logo@2x.png']).toBeUndefined();
        expect(JSON.parse(without['pass.json']).logoText).toBe('Da Cutzz');
        expect((await sharp(await iconPng({ theme: cardTheme({ branding }), logo, size: 660, safe: 0.7 })).metadata()).width).toBe(660);
    });

    test('logo illisible ou adresse interne : la carte est quand même créée', async () => {
        for (const logo of ['http://127.0.0.1/x.png', 'https://localhost/x.png', '/uploads/absent.png']) {
            db.findSalonById.mockResolvedValue({ ...salon, logo });
            const r = await request(server).get('/api/wallet/icon/s1').buffer(true).parse(binaryParser);
            expect(r.status).toBe(200);
            expect(r.headers['content-type']).toBe('image/png');
        }
        const r = await request(server).get(`/api/wallet/strip/c1/${loyaltySig('c1')}`).buffer(true).parse(binaryParser);
        expect((await sharp(r.body).metadata()).width).toBe(1032);
    });
});

describe('Google Wallet', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    beforeEach(() => {
        process.env.GOOGLE_WALLET_ISSUER_ID = '3388000000012345678';
        process.env.GOOGLE_WALLET_SA_JSON = JSON.stringify({ client_email: 'wallet@kreno.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
    });

    test('bouton présent sur la carte, redirection vers Google avec une carte signée', async () => {
        const card = await request(server).get(`/api/loyalty/c1/${loyaltySig('c1')}`);
        expect(card.body.data.wallet.google).toContain('/api/wallet/google/c1/');
        const r = await request(server).get(`/api/wallet/google/c1/${loyaltySig('c1')}`);
        expect(r.status).toBe(302);
        const jwt = r.headers.location.replace('https://pay.google.com/gp/v/save/', '');
        const [h, b, sig] = jwt.split('.');
        expect(crypto.createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
        const payload = JSON.parse(Buffer.from(b, 'base64url').toString());
        expect(payload).toMatchObject({ aud: 'google', typ: 'savetowallet', iss: 'wallet@kreno.iam.gserviceaccount.com' });
        expect(payload.payload.loyaltyObjects[0]).toMatchObject({
            id: '3388000000012345678.kreno_client_c1', classId: '3388000000012345678.kreno_salon_s1',
            loyaltyPoints: { balance: { string: '6/10' } },
        });
        expect(payload.payload.loyaltyClasses[0].programLogo.sourceUri.uri).toMatch(/^https:\/\//);
    });

    test('carte mise à jour chez Google quand la récompense est offerte', async () => {
        db.findBookings.mockResolvedValue(visits(10));
        const calls = [];
        global.fetch = jest.fn(async (url, opts) => {
            calls.push([url, opts]);
            if (String(url).includes('oauth2')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
            return { ok: true, status: 200, json: async () => ({}) };
        });
        const owner = `Bearer ${require('../server').createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;
        const r = await request(server).post('/api/pro/salon/s1/clients/c1/loyalty/redeem').set('Authorization', owner);
        expect(r.status).toBe(200);
        await new Promise(res => setTimeout(res, 50));
        const patch = calls.find(([u]) => String(u).includes('loyaltyObject'));
        expect(patch[1].method).toBe('PATCH');
        expect(db.updateClient).toHaveBeenCalledWith('c1', { walletUpdatedAt: expect.any(Number) });
    });

    test('réglages de la carte changés (ex. 8 visites au lieu de 10) : les cartes ajoutées suivent', async () => {
        const calls = [];
        global.fetch = jest.fn(async (url, opts) => {
            calls.push([url, opts]);
            if (String(url).includes('oauth2')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
            return { ok: true, status: 200, json: async () => ({}) };
        });
        let current = salon;
        db.findSalonById.mockImplementation(async () => current);
        db.updateSalon.mockImplementation(async (id, upd) => { current = { ...current, ...upd }; return current; });
        db.findClients.mockResolvedValue([{ ...client, walletAdded: true }, { _id: 'c2', salon: 's1', name: 'Sans Wallet' }]);
        const owner = `Bearer ${require('../server').createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;
        const r = await request(server).put('/api/pro/salon/s1/loyalty-settings').set('Authorization', owner).send({ stampsRequired: 8 });
        expect(r.status).toBe(200);
        await new Promise(res => setTimeout(res, 80));
        const patches = calls.filter(([u, o]) => String(u).includes('loyaltyObject') && o.method === 'PATCH');
        expect(patches).toHaveLength(1);
        expect(String(patches[0][0])).toContain('kreno_client_c1');
        expect(JSON.parse(patches[0][1].body).loyaltyPoints.balance.string).toBe('6/8');
        db.findSalonById.mockReset(); db.updateSalon.mockReset().mockResolvedValue({});
    });

    test('ajout de la carte : le client est marqué « a une carte Wallet »', async () => {
        db.findClientById.mockResolvedValue({ ...client, walletUpdatedAt: undefined });
        const r = await request(server).get(`/api/wallet/google/c1/${loyaltySig('c1')}`);
        expect(r.status).toBe(302);
        expect(db.updateClient).toHaveBeenCalledWith('c1', { walletAdded: true });
    });
});

test('iPhone : une carte ajoutée avant un changement de JWT_SECRET continue de se mettre à jour', async () => {
    const { cert, key } = selfSigned('Pass Type ID: pass.ch.kreno.fidelite');
    Object.assign(process.env, {
        APPLE_PASS_TYPE_ID: 'pass.ch.kreno.fidelite', APPLE_TEAM_ID: 'ABCDE12345',
        APPLE_PASS_CERT: cert, APPLE_PASS_KEY: key, APPLE_WWDR_CERT: selfSigned('WWDR').cert,
    });
    const oldToken = crypto.createHmac('sha256', 'ancienne-cle').update('applepass:c1').digest('hex').slice(0, 40);
    const update = () => request(server)
        .get('/api/wallet/apple/v1/passes/pass.ch.kreno.fidelite/c1')
        .set('Authorization', `ApplePass ${oldToken}`).buffer().parse(binaryParser);
    expect((await update()).status).toBe(401);
    process.env.CARDS_OLD_SECRET = 'ancienne-cle';
    try {
        const r = await update();
        expect(r.status).toBe(200);
        // La carte mise à jour porte déjà la nouvelle clé.
        expect(JSON.parse(unzip(r.body)['pass.json']).authenticationToken).toBe(applePassAuth('c1'));
    } finally { delete process.env.CARDS_OLD_SECRET; }
});
