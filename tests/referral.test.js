/**
 * Parrainage : un client invite un ami, il gagne un tampon après la 1re visite de l'ami.
 * Désactivé par défaut. La « base » est un petit magasin en mémoire.
 */
const mockStore = { salon: null, clients: [], bookings: [] };
jest.mock('../db', () => {
    const find = id => mockStore.clients.find(c => c._id === id) || null;
    return {
        connectDB: jest.fn(), seedIfEmpty: jest.fn(),
        findSalonById: jest.fn(async id => (mockStore.salon._id === id ? mockStore.salon : null)),
        findSalonBySlug: jest.fn(async () => mockStore.salon),
        findSalons: jest.fn().mockResolvedValue([]),
        updateSalon: jest.fn(async (id, u) => Object.assign(mockStore.salon, u)),
        findClients: jest.fn(async () => mockStore.clients),
        findClientById: jest.fn(async id => find(id)),
        updateClient: jest.fn(async (id, u) => Object.assign(find(id), u)),
        createClient: jest.fn(async (salon, d) => { const c = { _id: `n${mockStore.clients.length}`, salon, ...d }; mockStore.clients.push(c); return c; }),
        findOrCreateClient: jest.fn(async (salon, d) => {
            let c = mockStore.clients.find(x => (d.email && x.email === d.email) || (d.phone && x.phone === d.phone));
            if (!c) { c = { _id: `n${mockStore.clients.length}`, salon, ...d }; mockStore.clients.push(c); }
            return c;
        }),
        addClientLoyaltyEvent: jest.fn(async (id, e) => { const c = find(id); c.loyaltyEvents = [...(c.loyaltyEvents || []), e]; return true; }),
        addReferralStamp: jest.fn(async (id, e) => {
            const c = find(id);
            if (!c || (c.loyaltyEvents || []).some(x => x.type === 'referral' && x.friendId === e.friendId)) return false;
            c.loyaltyEvents = [...(c.loyaltyEvents || []), e];
            return true;
        }),
        removeReferralStamp: jest.fn(async (id, friendId) => {
            const c = find(id), before = (c.loyaltyEvents || []).length;
            c.loyaltyEvents = (c.loyaltyEvents || []).filter(x => !(x.type === 'referral' && x.friendId === friendId));
            return c.loyaltyEvents.length !== before;
        }),
        findBookings: jest.fn(async q => mockStore.bookings.filter(b => (!q.client || b.client === q.client) && (!q.date || typeof q.date !== 'string' || b.date === q.date))),
        findBookingById: jest.fn(async id => ({ ...mockStore.bookings.find(b => b._id === id) })),
        updateBooking: jest.fn(async (id, u) => Object.assign(mockStore.bookings.find(b => b._id === id), u)),
        createBooking: jest.fn(async b => { const n = { _id: `b${mockStore.bookings.length}`, ...b }; mockStore.bookings.push(n); return n; }),
        findBlocks: jest.fn().mockResolvedValue([]),
        findOwners: jest.fn().mockResolvedValue([]),
        findEmployees: jest.fn().mockResolvedValue([]),
        findPushTokensBySalon: jest.fn().mockResolvedValue([]),
        findPushSubscriptions: jest.fn().mockResolvedValue([]),
    };
});
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : (t[k] = jest.fn().mockResolvedValue({ success: true }))) }));

const request = require('supertest');
const db = require('../db');
const { server, createToken, _test } = require('../server');
const { loyaltyCard, loyaltySettingsOf, loyaltySig, referralCode, syncReferral } = _test;

afterAll(() => server.close());

const owner = () => `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;
const day = { open: '08:00', close: '20:00' };
const WEEK = Object.fromEntries(['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'].map(d => [d, day]));
const inDays = n => _test.localDateStr(new Date(Date.now() + n * 86400000));
const sponsor = () => mockStore.clients.find(c => c._id === 'ali');
const friend = () => mockStore.clients.find(c => c.name === 'Ben Ami');
const stamps = () => loyaltyCard([], sponsor(), loyaltySettingsOf(mockStore.salon)).stamps;
const settle = () => new Promise(r => setTimeout(r, 50));

function reset({ plan = 'pro', referral = true } = {}) {
    mockStore.salon = {
        _id: 's1', slug: 'da-cutzz', name: 'Da Cutzz', active: true, subscription: { plan }, hours: WEEK,
        services: [{ name: 'Coupe', price: 30, duration: 30 }],
        loyalty: { enabled: true, stampsRequired: 5, reward: 'Coupe offerte', referral },
    };
    mockStore.clients = [{ _id: 'ali', salon: 's1', name: 'Ali Sponsor', phone: '079 111 11 11', email: 'ali@example.com' }];
    mockStore.bookings = [];
}
let hour = 9;
const book = (extra = {}) => request(server).post('/api/salon/da-cutzz/book').set('X-Forwarded-For', `10.0.0.${hour}`).send({
    clientName: 'Ben Ami', clientPhone: '079 222 22 22', clientEmail: 'ben@example.com',
    serviceName: 'Coupe', date: inDays(3), time: `${String(hour++).padStart(2, '0')}:00`, referralCode: referralCode('ali'), ...extra,
});
beforeEach(() => { reset(); hour = 9; });

test('désactivé par défaut ; le réglage est enregistré sans toucher au reste', async () => {
    expect(loyaltySettingsOf({}).referral).toBe(false);
    reset({ referral: undefined });
    const put = body => request(server).put('/api/pro/salon/s1/loyalty-settings').set('Authorization', owner()).send(body);
    expect((await put({ referral: true })).body.data).toMatchObject({ referral: true, stampsRequired: 5, enabled: true });
    // L'app n'envoie pas encore ce réglage : il ne doit pas être perdu.
    expect((await put({ stampsRequired: 8 })).body.data).toMatchObject({ referral: true, stampsRequired: 8 });
});

test('lien sur la carte du parrain seulement si activé, sans la signature de sa carte', async () => {
    const get = () => request(server).get(`/api/loyalty/ali/${loyaltySig('ali')}`);
    const url = (await get()).body.data.referralUrl;
    expect(url).toContain('/s/da-cutzz?parrain=');
    expect(url).not.toContain(loyaltySig('ali'));
    reset({ plan: 'fidelite' });
    expect((await get()).body.data.referralUrl).toContain('/carte/da-cutzz?parrain=');
    reset({ referral: false });
    expect((await get()).body.data.referralUrl).toBeNull();
});

test('page de l\'ami : prénom seulement, code faux refusé', async () => {
    const get = c => request(server).get(`/api/salon/da-cutzz/referral/${c}`);
    expect((await get(referralCode('ali'))).body.data).toEqual({ firstName: 'Ali' });
    expect((await get(`ali.${'0'.repeat(16)}`)).status).toBe(404);
    mockStore.clients[0].salon = 'autre';
    expect((await get(referralCode('ali'))).status).toBe(404);
});

test('réservation : pas de tampon avant la visite, un seul après, repris si « Absent »', async () => {
    expect((await book()).status).toBe(201);
    expect(friend().referredBy).toBe('ali');
    await syncReferral(friend()._id);
    expect(stamps()).toBe(0);

    const b = mockStore.bookings[0];
    const put = status => request(server).put(`/api/pro/salon/s1/bookings/${b._id}`).set('Authorization', owner()).send({ status });
    await put('completed'); await settle();
    expect(stamps()).toBe(1);
    mockStore.bookings.push({ ...b, _id: 'b9', date: inDays(-1) });
    await syncReferral(friend()._id);
    expect(stamps()).toBe(1);
    mockStore.bookings.pop();
    await put('no_show'); await settle();
    expect(stamps()).toBe(0);
});

test('client déjà connu ou parrain lui-même : pas de parrainage, la réservation passe', async () => {
    expect((await book({ clientPhone: '+41 79 111 11 11', clientEmail: '' })).status).toBe(201);
    expect((await book({ clientPhone: '', clientEmail: 'ALI@example.com' })).status).toBe(201);
    expect(mockStore.clients.some(c => c.referredBy)).toBe(false);
});

test('code faux, parrainage désactivé ou erreur : la réservation passe quand même', async () => {
    expect((await book({ referralCode: 'nimporte' })).status).toBe(201);
    expect((await book({ referralCode: { $ne: 1 } })).status).toBe(201);
    reset({ referral: false });
    expect((await book()).status).toBe(201);
    reset();
    db.findClients.mockRejectedValueOnce(new Error('panne'));
    expect((await book()).status).toBe(201);
    expect(friend().referredBy).toBeUndefined();
});

test('un acompte jamais payé n\'est pas une visite', async () => {
    await book();
    Object.assign(mockStore.bookings[0], { status: 'pending', date: inDays(-2) });
    await syncReferral(friend()._id);
    expect(stamps()).toBe(0);
});

test('offre Fidélité : carte créée avec le lien, tampon au parrain au 1er tampon de l\'ami', async () => {
    reset({ plan: 'fidelite' });
    const r = await request(server).post('/api/salon/da-cutzz/loyalty/join').send({ name: 'Ben Ami', phone: '079 222 22 22', referralCode: referralCode('ali') });
    expect(r.status).toBe(201);
    expect(friend().referredBy).toBe('ali');
    expect(stamps()).toBe(0);
    const adjust = delta => request(server).post(`/api/pro/salon/s1/clients/${friend()._id}/loyalty/adjust`).set('Authorization', owner()).send({ delta });
    await adjust(1); await adjust(1); await settle();
    expect(stamps()).toBe(1);
    // Fiche du parrain et de l'ami dans le portail
    const file = id => request(server).get(`/api/pro/salon/s1/clients/${id}`).set('Authorization', owner());
    expect((await file('ali')).body.data.loyalty.referrals).toBe(1);
    expect((await file(friend()._id)).body.data.referredByName).toBe('Ali Sponsor');
});

test('base réelle : un seul tampon par ami, même en double appel, puis retrait', async () => {
    const real = jest.requireActual('../db');
    let up = false;
    try { await real.connectDB(); up = true; } catch (e) { /* pas de MongoDB en local, la CI en a un */ }
    if (!up && !process.env.CI) return;
    const c = await real.createClient('s-ref', { name: 'Ali' });
    const e = { type: 'referral', stamps: 1, friendId: 'f1' };
    const r = await Promise.all([real.addReferralStamp(c._id, e), real.addReferralStamp(c._id, e)]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(await real.addReferralStamp(c._id, { ...e, friendId: 'f2' })).toBe(true);
    // La version a avancé : une récompense calculée avant est refusée.
    expect(await real.addClientLoyaltyEvent(c._id, { type: 'redeem', stamps: 5 }, 0)).toBe(false);
    expect(await real.removeReferralStamp(c._id, 'f1')).toBe(true);
    expect(await real.removeReferralStamp(c._id, 'f1')).toBe(false);
    expect((await real.findClientById(c._id)).loyaltyEvents).toEqual([{ ...e, friendId: 'f2' }]);
}, 20000);
