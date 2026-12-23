/**
 * Changer JWT_SECRET sans casser les cartes de fidélité déjà envoyées :
 * CARDS_OLD_SECRET reconnaît les anciens liens de carte, et rien d'autre.
 */
const crypto = require('crypto');

jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonById: jest.fn(),
    findClientById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
    upsertWalletRegistration: jest.fn().mockResolvedValue(true),
}));
jest.mock('../email', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue() }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : jest.fn().mockResolvedValue()) }));

const request = require('supertest');
const db = require('../db');
const { server, createToken, verifyToken, _test } = require('../server');

const OLD = 'ancienne-cle';
const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const oldLink = hmac(OLD, 'loyalty:c1').slice(0, 32);
const card = sig => request(server).get(`/api/loyalty/c1/${sig}`);

beforeEach(() => {
    delete process.env.CARDS_OLD_SECRET;
    db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1', name: 'Nico Rossi' });
    db.findSalonById.mockResolvedValue({ _id: 's1', slug: 'demo', name: 'Demo', loyalty: { enabled: true, stampsRequired: 10, reward: 'Coupe offerte' } });
});
afterAll(() => { delete process.env.CARDS_OLD_SECRET; server.close(); });

test('sans CARDS_OLD_SECRET, une ancienne carte est refusée', async () => {
    expect((await card(oldLink)).status).toBe(404);
    expect((await card(_test.loyaltySig('c1'))).status).toBe(200);
});

test('avec CARDS_OLD_SECRET, anciennes et nouvelles cartes marchent', async () => {
    process.env.CARDS_OLD_SECRET = OLD;
    expect((await card(oldLink)).status).toBe(200);
    expect((await card(_test.loyaltySig('c1'))).status).toBe(200);
    expect((await card('0'.repeat(32))).status).toBe(404);
});

test('un ancien lien ne vaut que pour sa propre carte', async () => {
    process.env.CARDS_OLD_SECRET = OLD;
    expect((await request(server).get(`/api/loyalty/c2/${oldLink}`)).status).toBe(404);
});

test('les nouveaux liens ne sont jamais signés avec l\'ancienne clé', () => {
    const before = _test.loyaltySig('c1');
    process.env.CARDS_OLD_SECRET = OLD;
    expect(_test.loyaltySig('c1')).toBe(before);
    expect(_test.loyaltySig('c1')).not.toBe(oldLink);
});

test('l\'ancienne clé n\'ouvre jamais une session, même admin', () => {
    process.env.CARDS_OLD_SECRET = OLD;
    const [header, body] = createToken({ role: 'superadmin' }).split('.');
    const forged = `${header}.${body}.${crypto.createHmac('sha256', OLD).update(`${header}.${body}`).digest('base64url')}`;
    expect(verifyToken({ headers: { authorization: `Bearer ${createToken({ role: 'superadmin' })}` } })).toBeTruthy();
    expect(verifyToken({ headers: { authorization: `Bearer ${forged}` } })).toBeNull();
});
