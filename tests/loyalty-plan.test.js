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
    updateClient: jest.fn().mockResolvedValue({}),
    findOrCreateClient: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    addClientLoyaltyEvent: jest.fn().mockResolvedValue(true),
    findBlocks: jest.fn().mockResolvedValue([]),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    countEmployees: jest.fn().mockResolvedValue(0),
    createEmployee: jest.fn(async d => ({ _id: 'e9', ...d })),
    employeeToJSON: jest.fn(e => e),
    findOwnerByEmail: jest.fn().mockResolvedValue(null),
    findEmployeeByEmail: jest.fn().mockResolvedValue(null),
    countClients: jest.fn().mockResolvedValue(0),
    countBookings: jest.fn().mockResolvedValue(0),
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

    test('employés : illimités avec Fidélité, 1 avec Starter, 5 avec Pro', async () => {
        const add = async (plan, already) => {
            use(salon(plan));
            db.countEmployees.mockResolvedValueOnce(already);
            return (await request(server).post('/api/pro/salon/s1/employees').set('Authorization', owner).send({ name: 'Julie', role: 'employee' })).status;
        };
        expect(await add('fidelite', 30)).toBe(201);
        expect([await add('starter', 0), await add('starter', 1)]).toEqual([201, 403]);
        expect([await add('pro', 4), await add('pro', 5)]).toEqual([201, 403]);
    });

    test('commerce neuf : démarrage guidé jusqu\'au premier enregistrement', async () => {
        const get = async () => (await request(server).get('/api/pro/salon/s1/loyalty-settings').set('Authorization', owner)).body.data.setup;
        use(salon('fidelite', ON));
        expect(await get()).toBe(false);
        use(salon('fidelite', { ...ON, setup: true }));
        expect(await get()).toBe(true);
        const r = await putSettings({ stampsRequired: 8 });
        expect(r.body.data.setup).toBe(false);
        expect(db.updateSalon.mock.calls[0][1].loyalty.setup).toBeUndefined();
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

    test('cadeau de bienvenue et accord pour les offres', async () => {
        const created = async (loyalty, body) => {
            use(salon('fidelite', { ...ON, ...loyalty }));
            db.createClient.mockClear();
            db.createClient.mockResolvedValue({ _id: 'c9', salon: 's1', name: 'Nico' });
            await join({ name: 'Nico', phone: '079 123 45 67', ...body });
            return db.createClient.mock.calls[0][1];
        };
        let c = await created({ welcome: true }, { offers: true });
        expect(c.offers.ok).toBe(true);
        expect(c.loyaltyEvents).toEqual([expect.objectContaining({ type: 'adjust', stamps: 1, by: 'welcome' })]);
        c = await created({ welcome: true, welcomePoints: 25, mode: 'points', rewards: [{ id: 'a', name: 'Café', points: 50 }] }, { offers: 'oui' });
        expect(c.offers).toBeUndefined();
        expect(c.loyaltyEvents[0]).toMatchObject({ type: 'points', points: 25 });
        const page = await request(server).get('/api/salon/mon-salon/loyalty');
        expect(page.body.data.welcome).toBe('25 points offerts à l\'inscription');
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

describe('app fidélité : scan au comptoir', () => {
    const scan = (body = {}, id = 'c1', auth = owner) => request(server).post(`/api/pro/salon/s1/clients/${id}/loyalty/scan`).set('Authorization', auth).send(body);
    const stamp = (stamps, minutesAgo, type = 'adjust') => ({ type, stamps, at: new Date(Date.now() - minutesAgo * 60000).toISOString() });
    const client = (events = []) => db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1', name: 'Léa Morel', loyaltyEvents: events, loyaltyVersion: events.length });
    beforeEach(() => { use(salon('fidelite', ON)); db.addClientLoyaltyEvent.mockResolvedValue(true); });

    test('un scan ajoute un tampon', async () => {
        client([stamp(7, 60 * 24)]);
        const r = await scan();
        expect(r.body.data).toMatchObject({ result: 'stamped', client: { id: 'c1', name: 'Léa Morel' }, card: { stamps: 8, remaining: 2 } });
        expect(db.addClientLoyaltyEvent).toHaveBeenCalledWith('c1', expect.objectContaining({ type: 'adjust', stamps: 1, by: 'owner' }), 1);
    });

    test('double scan : rien n\'est ajouté sans confirmation', async () => {
        client([stamp(1, 3)]);
        expect((await scan()).body.data).toMatchObject({ result: 'recent', minutesAgo: 3, card: { stamps: 1 } });
        expect(db.addClientLoyaltyEvent).not.toHaveBeenCalled();
        expect((await scan({ force: true })).body.data).toMatchObject({ result: 'stamped', card: { stamps: 2 } });
    });

    test('tampon annulé ou ancien : le scan suivant compte', async () => {
        client([stamp(1, 2), stamp(-1, 1)]);
        expect((await scan()).body.data.result).toBe('stamped');
        client([stamp(1, 11)]);
        expect((await scan()).body.data.result).toBe('stamped');
    });

    test('carte pleine : récompense à offrir d\'abord', async () => {
        client([stamp(10, 60)]);
        expect((await scan()).body.data).toMatchObject({ result: 'full', card: { rewardsAvailable: 1 } });
        expect(db.addClientLoyaltyEvent).not.toHaveBeenCalled();
    });

    test('client d\'un autre commerce, autre compte ou scan simultané : refusés', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 'autre' });
        expect((await scan()).status).toBe(404);
        client();
        const other = `Bearer ${createToken({ ownerId: 'o2', salonId: 's2', role: 'owner' })}`;
        expect((await scan({}, 'c1', other)).status).toBe(403);
        db.addClientLoyaltyEvent.mockResolvedValue(false);
        expect((await scan()).status).toBe(409);
    });
});

describe('couleur propre à la carte', () => {
    const branding = { primaryColor: '#4f46e5', backgroundColor: '#ffffff' };
    test('choisie dans l\'app, puis retour aux couleurs du site', async () => {
        use(salon('fidelite', ON, { branding }));
        const r = await putSettings({ cardColor: '#1F7A5A' });
        expect(r.body.data).toMatchObject({ cardColor: '#1f7a5a', cardStyle: 'color', theme: { bg: '#1f7a5a', fg: '#ffffff', icon: 'check' }, salon: { name: 'Mon Salon' } });
        use(salon('fidelite', { ...ON, cardColor: '#1f7a5a', cardStyle: 'color' }, { branding }));
        // Le portail renvoie toujours cardStyle : la couleur choisie ne doit pas se perdre.
        expect((await putSettings({ cardStyle: 'color' })).body.data.cardColor).toBe('#1f7a5a');
        expect((await putSettings({ cardStyle: 'site' })).body.data).toMatchObject({ cardColor: '', theme: { style: 'site', bg: '#ffffff' } });
    });

    test('couleur invalide refusée', async () => {
        use(salon('fidelite', ON));
        expect((await putSettings({ cardColor: 'rouge' })).status).toBe(400);
    });
});

describe('système de points', () => {
    const POINTS = { ...ON, mode: 'points', pointsPerChf: 2, rewards: [{ id: 'menu', name: 'Menu offert', points: 200 }, { id: 'boisson', name: 'Boisson offerte', points: 50 }] };
    const post = (action, body) => request(server).post(`/api/pro/salon/s1/clients/c1/loyalty/${action}`).set('Authorization', owner).send(body);
    const client = (events = []) => db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1', name: 'Léa Morel', loyaltyEvents: events, loyaltyVersion: events.length });
    const earned = (points, amount, minutesAgo) => ({ type: 'points', points, amount, at: new Date(Date.now() - minutesAgo * 60000).toISOString() });
    beforeEach(() => { use(salon('fidelite', POINTS)); db.addClientLoyaltyEvent.mockResolvedValue(true); });

    test('réglages : récompenses triées, erreurs refusées, au moins une récompense', async () => {
        use(salon('fidelite', ON));
        expect((await putSettings({ mode: 'points' })).status).toBe(400);
        const r = await putSettings({ mode: 'points', pointsPerChf: 1, rewards: [{ name: 'Menu', points: 200 }, { name: ' Boisson ', points: 50 }] });
        expect(r.body.data).toMatchObject({ mode: 'points', pointsPerChf: 1, rewards: [{ name: 'Boisson', points: 50 }, { name: 'Menu', points: 200 }] });
        for (const bad of [{ pointsPerChf: 0 }, { mode: 'x' }, { rewards: [{ name: '', points: 5 }] }, { rewards: [{ name: 'A', points: 1.5 }] }, { rewards: 'x' }]) {
            expect((await putSettings(bad)).status).toBe(400);
        }
    });

    test('scan : la carte est lue, puis le montant donne les points', async () => {
        client([earned(20, 10, 60)]);
        expect((await post('scan', {})).body.data).toMatchObject({ result: 'amount', card: { points: 20, next: { name: 'Boisson offerte', missing: 30 }, rewardsAvailable: 0 } });
        expect(db.addClientLoyaltyEvent).not.toHaveBeenCalled();
        const r = await post('scan', { amount: 18.5 });
        expect(r.body.data).toMatchObject({ result: 'earned', points: 37, card: { points: 57, reward: 'Boisson offerte', rewardsAvailable: 1, next: { name: 'Menu offert', missing: 143 } } });
        expect(db.addClientLoyaltyEvent).toHaveBeenCalledWith('c1', expect.objectContaining({ type: 'points', points: 37, amount: 18.5 }), 1);
    });

    test('montants invalides refusés, centimes comptés juste', async () => {
        client();
        for (const amount of [0, -5, '12', null, 10001, 0.2]) expect((await post('scan', { amount })).status).toBe(400);
        use(salon('fidelite', { ...POINTS, pointsPerChf: 100 }));
        expect((await post('scan', { amount: 0.29 })).body.data.points).toBe(29);
    });

    test('même montant deux fois de suite : confirmation demandée', async () => {
        client([earned(20, 10, 2)]);
        expect((await post('scan', { amount: 10 })).body.data).toMatchObject({ result: 'recent', points: 20, card: { points: 20 } });
        expect((await post('scan', { amount: 12 })).body.data.result).toBe('earned');
        expect((await post('scan', { amount: 10, force: true })).body.data.result).toBe('earned');
    });

    test('récompense au choix, annulation, jamais sous zéro', async () => {
        client([earned(60, 30, 60)]);
        expect((await post('redeem', {})).status).toBe(400);
        expect((await post('redeem', { rewardId: 'menu' })).status).toBe(409);
        expect((await post('redeem', { rewardId: 'boisson' })).body.data).toMatchObject({ points: 10, rewardsRedeemed: 1 });
        expect((await post('adjust', { points: -60 })).body.data.points).toBe(0);
        expect((await post('adjust', { points: -61 })).status).toBe(400);
        expect((await post('adjust', { delta: 1 })).status).toBe(400);
    });

    test('tampons et points comptés à part', async () => {
        client([{ type: 'adjust', stamps: 4, at: '2026-01-01' }, earned(60, 30, 60)]);
        expect((await post('scan', {})).body.data.card.points).toBe(60);
        use(salon('fidelite', { ...POINTS, mode: 'stamps' }));
        expect((await post('scan', { force: true })).body.data).toMatchObject({ result: 'stamped', card: { stamps: 5 } });
    });

    test('Wallet, e-mail et page d\'inscription parlent de points', async () => {
        const { passJson, statusText } = require('../lib/wallet/apple');
        const { loyaltyObject } = require('../lib/wallet/google');
        const { pointsCard } = require('../lib/loyalty-points');
        const { stampStripPng } = require('../lib/wallet/image');
        const { cardTheme } = require('../lib/wallet/theme');
        const s = salon('fidelite', POINTS);
        const card = pointsCard({ loyaltyEvents: [{ type: 'points', points: 60 }] }, _test.loyaltySettingsOf(s));
        expect(statusText(card)).toBe('À vous offrir : Boisson offerte. Encore 140 points avant : Menu offert');
        const pass = passJson({ cfg: {}, salon: s, card, serial: 'c1', scanUrl: 'https://x/pro?carte=c1' });
        expect(pass.storeCard.headerFields[0]).toMatchObject({ label: 'POINTS', value: '60' });
        expect(JSON.stringify(pass)).not.toMatch(/tampon|undefined/i);
        expect(loyaltyObject({ issuerId: 'i' }, { salon: s, client: { _id: 'c1' }, card, scanUrl: 'x' }).loyaltyPoints).toEqual({ label: 'Points', balance: { int: 60 } });
        expect((await stampStripPng({ progress: card.progress, stamps: 3, stampsRequired: 10, theme: cardTheme(s) })).length).toBeGreaterThan(100);
        expect((await request(server).get('/api/salon/mon-salon/loyalty')).body.data.points).toMatchObject({ earn: '1 CHF dépensé = 2 points' });
    });
});

describe('fidélité avec l\'agenda Kreno', () => {
    const { localDateStr } = _test;
    const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return localDateStr(d); };
    const REWARDS = [{ id: 'boisson', name: 'Boisson offerte', points: 50 }];
    const POINTS = { enabled: true, mode: 'points', pointsPerChf: 2, rewards: REWARDS, pointsRates: [{ from: day(-20), perChf: 1 }, { from: day(-5), perChf: 2 }] };
    const rdv = (n, price, status = 'completed') => ({ date: day(n), price, status, client: 'c1' });
    const card = (loyalty, bookings, events = []) => _test.loyaltyCard(bookings, { loyaltyEvents: events }, _test.loyaltySettingsOf({ loyalty }));
    const post = (path, body) => request(server).post(`/api/pro/salon/s1/clients/c1/loyalty/${path}`).set('Authorization', owner).send(body);
    const saved = () => db.updateSalon.mock.calls.at(-1)[1].loyalty;
    beforeEach(() => {
        db.addClientLoyaltyEvent.mockResolvedValue(true);
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1', name: 'Léa' });
    });
    afterEach(() => { db.findBookings.mockResolvedValue([]); db.countBookings.mockResolvedValue(0); });

    test('un rendez-vous fait donne le prix en points, au tarif de sa date', () => {
        expect(card(POINTS, [rdv(-30, 100), rdv(-10, 35), rdv(-2, 35.5)]).points).toBe(35 + 71);
    });

    test('annulé, absent, jamais payé, à venir ou gratuit : aucun point', () => {
        const none = [rdv(-2, 35, 'cancelled'), rdv(-2, 35, 'no_show'), rdv(-2, 35, 'pending'), rdv(0, 35, 'confirmed'), rdv(3, 35, 'confirmed'), rdv(-2, 0), rdv(-2, undefined)];
        expect(card(POINTS, none).points).toBe(0);
    });

    test('les points des rendez-vous se dépensent et s\'ajoutent à ceux du comptoir', async () => {
        use(salon('pro', POINTS));
        db.findBookings.mockResolvedValue([rdv(-2, 30)]); // 60 points
        expect((await post('redeem', { rewardId: 'boisson' })).body.data).toMatchObject({ points: 10, rewardsRedeemed: 1 });
        expect((await post('adjust', { points: 5 })).body.data.points).toBe(65);
        expect((await post('scan', { amount: 10 })).body.data).toMatchObject({ result: 'earned', card: { points: 80 } });
    });

    test('tampons puis points puis tampons : une visite ne compte que dans un système', async () => {
        use(salon('pro', ON));
        await putSettings({ mode: 'points', rewards: REWARDS });
        expect(saved().pointsRates).toEqual([{ from: day(0), perChf: 1 }]);
        expect(card(saved(), [rdv(-2, 30), rdv(0, 30)]).points).toBe(30);
        use(salon('pro', POINTS));
        await putSettings({ mode: 'stamps', reward: 'Coupe offerte' });
        expect(saved().pointsRates.at(-1)).toEqual({ from: day(0), perChf: 0 });
        expect(card(saved(), [rdv(-30, 30), rdv(-10, 30), rdv(0, 30)])).toMatchObject({ mode: 'stamps', stamps: 2 });
    });

    test('changer le nombre de points par franc ne change pas les visites passées', async () => {
        use(salon('pro', POINTS));
        await putSettings({ pointsPerChf: 5 });
        expect(card(saved(), [rdv(-10, 10), rdv(-2, 10), rdv(0, 10)]).points).toBe(10 + 20 + 50);
    });

    test('rendez-vous aujourd\'hui : pas de tampon ou de point en double sans confirmation', async () => {
        db.findBookings.mockResolvedValue([rdv(0, 30, 'confirmed')]);
        use(salon('pro', ON));
        expect((await post('scan', {})).body.data).toMatchObject({ result: 'recent', reason: 'booking' });
        use(salon('pro', POINTS));
        expect((await post('scan', { amount: 12 })).body.data).toMatchObject({ result: 'recent', reason: 'booking', points: 24 });
        expect(db.addClientLoyaltyEvent).not.toHaveBeenCalled();
        expect((await post('scan', { amount: 12, force: true })).body.data.result).toBe('earned');
    });

    test('la carte n\'a pas de QR code à montrer : tout vient des rendez-vous', async () => {
        use(salon('pro', POINTS));
        expect((await request(server).get(`/api/loyalty/c1/${loyaltySig('c1')}`)).body.data).toMatchObject({ scan: false, booking: true, card: { mode: 'points' } });
        const { passJson } = require('../lib/wallet/apple');
        expect(JSON.stringify(passJson({ cfg: {}, salon: salon('pro', POINTS), card: card(POINTS, []), serial: 'c1' }))).toContain('après chaque rendez-vous');
    });

    describe('de Fidélité à Pro', () => {
        const upgrade = plan => request(server).put('/api/admin/salons/s1/plan').set('Authorization', admin).send({ plan });
        const stamps = [{ type: 'adjust', stamps: 6, at: '2026-01-01' }];

        test('tampons gardés, historique importé pas compté en double, nouveaux rendez-vous comptés', async () => {
            use(salon('fidelite', ON));
            await upgrade('pro');
            expect(saved()).toMatchObject({ enabled: true, reward: 'Coupe offerte', countPastVisits: false, startDate: day(0) });
            expect(card(saved(), [rdv(-30, 30), rdv(-10, 30)], stamps).stamps).toBe(6);
            expect(card(saved(), [rdv(-30, 30), rdv(0, 30)], stamps).stamps).toBe(7);
        });

        test('points gardés, l\'ancien historique ne donne rien', async () => {
            use(salon('fidelite', POINTS));
            await upgrade('premium');
            expect(card(saved(), [rdv(-2, 30), rdv(0, 30)], [{ type: 'points', points: 40 }]).points).toBe(100);
        });

        test('salon qui avait déjà eu l\'agenda : ses visites passées restent comptées', async () => {
            db.countBookings.mockResolvedValue(12);
            use(salon('fidelite', ON));
            await upgrade('pro');
            expect(card(saved(), [rdv(-30, 30)], stamps).stamps).toBe(7);
        });

        test('entre deux formules avec agenda, rien ne change', async () => {
            use(salon('pro', ON));
            await upgrade('premium');
            expect(saved()).toBeUndefined();
        });
    });
});

describe('app fidélité : historique, chiffres du mois et affiche', () => {
    const now = new Date().toISOString(), old = '2020-01-05T10:00:00.000Z';
    const get = path => request(server).get(`/api/pro/salon/s1/${path}`).set('Authorization', owner);

    test('derniers mouvements, du plus récent au plus ancien', async () => {
        use(salon('fidelite', ON));
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1', loyaltyEvents: [
            { type: 'adjust', stamps: 1, at: old, byId: 'o1' }, { type: 'redeem', stamps: 10, at: old },
            { type: 'points', points: 18, amount: 18.5, at: now }, { type: 'spend', points: 50, reward: 'Boisson', at: now },
        ] });
        db.findOwners.mockResolvedValueOnce([{ _id: 'o1', name: 'Mario' }]);
        const res = await get('clients/c1/loyalty/history');
        expect(res.body.data).toEqual({ booking: false, events: [
            { at: now, kind: 'reward', name: 'Boisson', points: 50 }, { at: now, kind: 'points', value: 18, amount: 18.5 },
            { at: old, kind: 'reward', name: '' }, { at: old, kind: 'stamps', value: 1 },
        ] });
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 'autre' });
        expect((await get('clients/c1/loyalty/history')).status).toBe(404);
    });

    test('chiffres du mois : un ajout annulé ne compte pas', async () => {
        db.findClients.mockResolvedValueOnce([
            { createdAt: now, loyaltyEvents: [{ type: 'adjust', stamps: 1, at: now }, { type: 'adjust', stamps: 1, at: now }, { type: 'adjust', stamps: -1, at: now }] },
            { createdAt: old, loyaltyEvents: [{ type: 'points', points: 9, at: now }, { type: 'spend', points: 50, at: now }, { type: 'points', points: 9, at: old }] },
            { createdAt: old },
        ]);
        expect((await get('loyalty/month')).body.data).toEqual({ visits: 2, rewards: 1, newClients: 1 });
        expect((await request(server).get('/api/pro/salon/s2/loyalty/month').set('Authorization', owner)).status).toBe(403);
    });

    test('affiche à imprimer', async () => {
        const res = await request(server).get('/carte/mon-salon/affiche');
        expect(res.status).toBe(200);
        expect(res.text).toContain('Imprimer');
    });
});

describe('faire revenir', () => {
    const at = days => new Date(Date.now() - days * 86400000).toISOString();
    const lea = extra => ({ _id: 'c1', salon: 's1', name: 'Léa Morel', phone: '079 555 01 01', email: 'lea@example.com', ...extra });
    const send = body => request(server).post('/api/pro/salon/s1/clients/c1/loyalty/send').set('Authorization', owner).send(body);

    test('message du commerce : seulement avec l\'accord du client', async () => {
        use(salon('fidelite', ON));
        db.updateClient.mockClear();
        db.findClientById.mockResolvedValue(lea());
        expect((await send({ channel: 'whatsapp', text: 'Bonjour' })).status).toBe(403);
        expect((await send({ channel: 'whatsapp' })).status).toBe(200); // renvoyer la carte reste possible
        db.findClientById.mockResolvedValue(lea({ offers: { ok: true, at: at(1) } }));
        expect((await send({ channel: 'whatsapp', text: '  ' })).status).toBe(400);
        expect((await send({ channel: 'sms', text: 'Bonjour' })).status).toBe(400);
        const r = await send({ channel: 'whatsapp', text: 'On vous attend !' });
        const text = decodeURIComponent(r.body.data.url.split('text=')[1]);
        expect(text).toMatch(/^On vous attend !\n\nVotre carte : \S+\/fidelite\/c1\/\S+\nPour ne plus recevoir/);
        expect(db.updateClient).toHaveBeenLastCalledWith('c1', { loyaltyNudgedAt: expect.any(String) });
        email.sendLoyaltyCardEmail.mockClear();
        expect((await send({ channel: 'email', text: 'On vous attend !' })).status).toBe(200);
        expect(email.sendLoyaltyCardEmail.mock.calls[0][3]).toMatchObject({ text: 'On vous attend !' });
    });

    test('le client change d\'avis sur sa carte, le commerce peut seulement arrêter', async () => {
        use(salon('fidelite', ON));
        db.findClientById.mockResolvedValue(lea());
        db.updateClient.mockClear();
        const url = `/api/loyalty/c1/${loyaltySig('c1')}/offers`;
        expect((await request(server).post(url).send({ ok: true })).status).toBe(200);
        expect(db.updateClient).toHaveBeenLastCalledWith('c1', { offers: { ok: true, at: expect.any(String) } });
        expect((await request(server).post(url).send({ ok: 'x' })).status).toBe(400);
        expect((await request(server).post(`/api/loyalty/c1/${'0'.repeat(32)}/offers`).send({ ok: true })).status).toBe(404);
        const stop = '/api/pro/salon/s1/clients/c1/loyalty/stop-offers';
        expect((await request(server).post(stop)).status).toBeGreaterThanOrEqual(401);
        await request(server).post(stop).set('Authorization', owner).send({ ok: true });
        expect(db.updateClient).toHaveBeenLastCalledWith('c1', { offers: { ok: false, at: expect.any(String) } });
    });

    test('historique : qui a scanné, dès qu\'il y a une équipe', () => {
        const { cardHistory } = require('../lib/loyalty-activity');
        const client = { loyaltyEvents: [
            { type: 'adjust', stamps: 1, at: at(3), by: 'welcome' },
            { type: 'adjust', stamps: 1, at: at(2), by: 'employee', byId: 'parti' },
            { type: 'adjust', stamps: 1, at: at(1), by: 'employee', byId: 'e1' },
        ] };
        expect(cardHistory(client, { o1: 'Mario', e1: 'Julie' }).map(e => e.who)).toEqual(['Julie', 'Ancien membre', undefined]);
        const alone = { loyaltyEvents: [{ type: 'adjust', stamps: 1, at: at(1), by: 'owner', byId: 'o1' }] };
        expect(cardHistory(alone, { o1: 'Mario' })[0].who).toBeUndefined();
    });

    test('dernier passage, cadeau de bienvenue à part', async () => {
        const { lastVisitAt, monthSummary, cardHistory } = require('../lib/loyalty-activity');
        const gift = { type: 'adjust', stamps: 1, at: at(1), by: 'welcome' };
        const scan = d => ({ type: 'adjust', stamps: 1, at: at(d) });
        expect(lastVisitAt({ loyaltyEvents: [scan(40), scan(3), { type: 'adjust', stamps: -1, at: at(2) }, gift] })).toContain(at(40).slice(0, 10));
        expect(lastVisitAt({ loyaltyEvents: [scan(40)] }, at(10).slice(0, 10))).toBe(at(10).slice(0, 10));
        expect(lastVisitAt({})).toBeNull();
        expect(monthSummary([{ loyaltyEvents: [gift] }], () => true).visits).toBe(0);
        expect(cardHistory({ loyaltyEvents: [gift] })[0]).toMatchObject({ gift: true, value: 1 });
        // Un scan juste après l'inscription compte : le cadeau n'est pas un premier passage.
        use(salon('fidelite', ON));
        db.findClientById.mockResolvedValue(lea({ loyaltyEvents: [{ ...gift, at: at(0) }] }));
        const r = await request(server).post('/api/pro/salon/s1/clients/c1/loyalty/scan').set('Authorization', owner).send({});
        expect(r.body.data).toMatchObject({ result: 'stamped', card: { stamps: 2 } });
    });
});
