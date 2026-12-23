/**
 * Formule « Fidélité » (sans réservation) et carte réservée à Pro / Premium.
 * Un salon Starter qui utilisait déjà la carte la garde.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonById: jest.fn(),
    findSalonBySlug: jest.fn(),
    updateSalon: jest.fn().mockResolvedValue({}),
    addSalonLog: jest.fn().mockResolvedValue(),
    findClients: jest.fn().mockResolvedValue([]),
    findClientById: jest.fn(),
    createClient: jest.fn(),
    findOrCreateClient: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    countClients: jest.fn().mockResolvedValue(0),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue({ id: 'm' })) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : (t[k] = jest.fn().mockResolvedValue({ success: true }))) }));

const request = require('supertest');
const db = require('../db');
const email = require('../email');
const { server, createToken, _test } = require('../server');
const { PLAN_CHF, monthlyPrice, mayUseLoyalty, hasBooking, planOf } = require('../lib/plans');
const { loyaltySig } = _test;

afterAll(() => server.close());
beforeEach(() => jest.clearAllMocks());

const owner = `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;
const admin = `Bearer ${createToken({ role: 'superadmin' })}`;
const ON = { enabled: true, stampsRequired: 10, reward: 'Coupe offerte' };
const salon = (plan, loyalty, extra = {}) => ({ _id: 's1', slug: 'mon-salon', name: 'Mon Salon', active: true, subscription: { plan }, ...(loyalty ? { loyalty } : {}), ...extra });
const use = s => { db.findSalonById.mockResolvedValue(s); db.findSalonBySlug.mockResolvedValue(s); };
const putSettings = body => request(server).put('/api/pro/salon/s1/loyalty-settings').set('Authorization', owner).send(body);

describe('qui a droit à quoi', () => {
    test('formules', () => {
        expect(['fidelite', 'starter', 'pro', 'premium'].map(p => mayUseLoyalty(salon(p)))).toEqual([true, false, true, true]);
        expect(['fidelite', 'starter', 'pro', 'premium'].map(p => hasBooking(salon(p)))).toEqual([false, true, true, true]);
        expect(planOf({})).toBe('pro');
        expect(planOf({ subscription: { plan: 'constructor' } })).toBe('pro');
    });

    test('Starter : activation refusée, Pro : acceptée', async () => {
        use(salon('starter'));
        expect((await putSettings({ enabled: true, reward: 'Coupe' })).status).toBe(403);
        expect(db.updateSalon).not.toHaveBeenCalled();
        const g = await request(server).get('/api/pro/salon/s1/loyalty-settings').set('Authorization', owner);
        expect(g.body.data).toMatchObject({ allowed: false, booking: true });
        use(salon('pro'));
        expect((await putSettings({ enabled: true, reward: 'Coupe' })).status).toBe(200);
    });

    test('Starter qui l\'utilisait déjà : la garde, même après l\'avoir désactivée', async () => {
        use(salon('starter', ON));
        expect((await putSettings({ enabled: false })).status).toBe(200);
        const saved = db.updateSalon.mock.calls[0][1].loyalty;
        expect(saved).toMatchObject({ enabled: false, kept: true });
        use(salon('starter', saved));
        expect((await putSettings({ enabled: true })).status).toBe(200);
    });
});

describe('prix', () => {
    test('tarif actuel pour les nouveaux, ancien prix pour les abonnés d\'avant', () => {
        expect(PLAN_CHF).toEqual({ fidelite: 29, starter: 39, pro: 59, premium: 89 });
        expect(['fidelite', 'starter', 'pro', 'premium'].map(p => monthlyPrice(salon(p)))).toEqual([20, 39, 49, 89]);
        expect(monthlyPrice({ subscription: { plan: 'pro', price: 59 } })).toBe(59);
        expect(monthlyPrice({ subscription: { plan: 'pro', price: 40 } })).toBe(40);
    });

    test('changer de formule prend le tarif actuel, garder la même ne change rien', async () => {
        const change = async (s, plan) => {
            use(s);
            const r = await request(server).put('/api/admin/salons/s1/plan').set('Authorization', admin).send({ plan });
            return r.body.data.price;
        };
        expect(await change(salon('fidelite', ON), 'pro')).toBe(59);
        expect(await change(salon('pro', null, { subscription: { plan: 'pro', price: 49 } }), 'pro')).toBe(49);
    });
});

describe('formule Fidélité : pas de réservation', () => {
    beforeEach(() => use(salon('fidelite', ON)));

    test('réservations refusées (site et portail)', async () => {
        const rdv = { clientName: 'A', date: '2099-01-01', time: '10:00', serviceName: 'x' };
        expect((await request(server).post('/api/salon/mon-salon/book').send(rdv)).status).toBe(403);
        expect((await request(server).get('/api/salon/mon-salon/available-slots?date=2099-01-01')).status).toBe(403);
        expect((await request(server).post('/api/pro/salon/s1/bookings').set('Authorization', owner).send(rdv)).status).toBe(403);
        expect(db.findOrCreateClient).not.toHaveBeenCalled();
    });

    test('la page du salon mène à l\'inscription, celle d\'un salon Pro ne change pas', async () => {
        const r = await request(server).get('/s/mon-salon');
        expect(r.status).toBe(302);
        expect(r.headers.location).toBe('/carte/mon-salon');
        expect((await request(server).get('/carte/mon-salon')).text).toContain('Créer ma carte');
        use(salon('pro', ON));
        expect((await request(server).get('/s/mon-salon')).status).toBe(200);
    });

    test('carte du client : QR code et pas de bouton de réservation', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1', name: 'Nico' });
        const r = await request(server).get(`/api/loyalty/c1/${loyaltySig('c1')}`);
        expect(r.body.data.booking).toBe(false);
        const qr = await request(server).get(`/api/loyalty/c1/${loyaltySig('c1')}/qr.svg`);
        expect(qr.headers['content-type']).toContain('image/svg+xml');
        expect((await request(server).get(`/api/loyalty/c1/${'0'.repeat(32)}/qr.svg`)).status).toBe(404);
    });
});

describe('inscription par QR code', () => {
    const join = body => request(server).post('/api/salon/mon-salon/loyalty/join').send(body);

    test('nouveau client : carte créée, lien renvoyé', async () => {
        use(salon('fidelite', ON));
        db.createClient.mockResolvedValue({ _id: 'c9', salon: 's1', name: 'Nico' });
        const r = await join({ name: 'Nico Rossi', phone: '079 123 45 67', email: 'Nico@Example.com' });
        expect(r.status).toBe(201);
        expect(r.body.data.url).toContain(`/fidelite/c9/${loyaltySig('c9')}`);
        expect(db.createClient).toHaveBeenCalledWith('s1', { name: 'Nico Rossi', phone: '079 123 45 67', email: 'nico@example.com' });
    });

    test('client déjà inscrit : lien jamais affiché, envoyé à l\'adresse enregistrée seulement', async () => {
        use(salon('fidelite', ON));
        db.findClients.mockResolvedValueOnce([{ _id: 'c1', salon: 's1', name: 'Nico', phone: '+41791234567', email: 'vrai@example.com' }]);
        const r = await join({ name: 'Pirate', phone: '079 123 45 67', email: 'pirate@example.com' });
        expect(r.body.data).toEqual({ existing: true, emailed: true });
        expect(email.sendLoyaltyCardEmail).toHaveBeenCalledTimes(1);
        expect(email.sendLoyaltyCardEmail.mock.calls[0][0].email).toBe('vrai@example.com');
        expect(db.createClient).not.toHaveBeenCalled();
    });

    test('champs manquants ou carte désactivée', async () => {
        use(salon('fidelite', ON));
        expect((await join({ name: '', phone: '0791234567' })).status).toBe(400);
        expect((await join({ name: 'A', phone: 'abc' })).status).toBe(400);
        expect((await join({ name: { $ne: 1 }, phone: '0791234567' })).status).toBe(400);
        use(salon('starter'));
        expect((await join({ name: 'A', phone: '0791234567' })).status).toBe(404);
        expect((await request(server).get('/api/salon/mon-salon/loyalty/qr.svg')).status).toBe(404);
    });
});

describe('changement de formule par l\'administrateur', () => {
    const setPlan = plan => request(server).put('/api/admin/salons/s1/plan').set('Authorization', admin).send({ plan });

    test('Pro → Starter : la carte s\'arrête ; Fidélité acceptée ; formule inconnue refusée', async () => {
        use(salon('pro', ON));
        expect((await setPlan('starter')).status).toBe(200);
        expect(db.updateSalon.mock.calls[0][1].loyalty).toMatchObject({ enabled: false, reward: 'Coupe offerte' });
        expect((await setPlan('fidelite')).status).toBe(200);
        expect(db.updateSalon.mock.calls[1][1].loyalty).toBeUndefined();
        expect((await setPlan('gratuit')).status).toBe(400);
    });
});
