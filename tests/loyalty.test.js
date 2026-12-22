/**
 * Carte de fidélité numérique (demandée par Da Cutzz, déc. 2026).
 * Désactivée par défaut : un salon sans réglage ne voit aucun changement.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonById: jest.fn(),
    updateSalon: jest.fn().mockResolvedValue({}),
    findClients: jest.fn().mockResolvedValue([]),
    findClientById: jest.fn(),
    updateClient: jest.fn().mockResolvedValue({}),
    consumeSmsCredit: jest.fn(),
    refundSmsCredit: jest.fn().mockResolvedValue(),
    addClientLoyaltyEvent: jest.fn().mockResolvedValue(true),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    countClients: jest.fn().mockResolvedValue(0),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : (t[k] = jest.fn().mockResolvedValue({ success: true }))) }));

const request = require('supertest');
const db = require('../db');
const { server, createToken, _test } = require('../server');
const { loyaltyCard, loyaltySettingsOf, loyaltySig } = _test;

afterAll(() => server.close());

const TODAY = '2026-12-12';
const bk = (date, extra = {}) => ({ date, price: 30, status: 'completed', client: 'c1', ...extra });
const owner = () => `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;
const employee = () => `Bearer ${createToken({ employeeId: 'e1', salonId: 's1', role: 'employee' })}`;
const ON = { enabled: true, stampsRequired: 5, reward: 'Coupe offerte' };
const salon = (loyalty) => ({ _id: 's1', slug: 'da-cutzz', name: 'Da Cutzz', loyalty });
const visits = (n) => Array.from({ length: n }, (_, i) => bk(`2026-0${1 + (i % 9)}-1${i % 10}`));

beforeEach(() => jest.clearAllMocks());

describe('loyaltySettingsOf', () => {
    test('désactivée par défaut', () => {
        expect(loyaltySettingsOf({ _id: 's1' })).toMatchObject({ enabled: false, stampsRequired: 10 });
        expect(loyaltySettingsOf(null).enabled).toBe(false);
    });
});

describe('loyaltyCard', () => {
    const settings = loyaltySettingsOf(salon(ON));

    test('une visite faite = un tampon ; annulé, absent et à venir ne comptent pas', () => {
        const card = loyaltyCard([
            bk('2026-11-01'), bk('2026-11-15'),
            bk('2026-11-20', { status: 'cancelled' }),
            bk('2026-11-25', { status: 'no_show' }),
            bk('2026-12-20', { status: 'confirmed' }),
        ], {}, settings, TODAY);
        expect(card).toMatchObject({ stamps: 2, remaining: 3, rewardsAvailable: 0 });
    });

    test('carte pleine → récompense disponible, puis nouvelle carte après l\'avoir offerte', () => {
        expect(loyaltyCard(visits(5), {}, settings, TODAY)).toMatchObject({ stamps: 5, remaining: 0, rewardsAvailable: 1 });
        const client = { loyaltyEvents: [{ type: 'redeem', stamps: 5 }] };
        expect(loyaltyCard(visits(6), client, settings, TODAY)).toMatchObject({ stamps: 1, rewardsAvailable: 0, rewardsRedeemed: 1 });
    });

    test('corrections à la main', () => {
        const client = { loyaltyEvents: [{ type: 'adjust', stamps: 2 }, { type: 'adjust', stamps: -1 }] };
        expect(loyaltyCard(visits(1), client, settings, TODAY).stamps).toBe(2);
    });

    test('à partir de la date d\'activation si on ne compte pas le passé', () => {
        const s = { ...settings, startDate: '2026-11-10' };
        expect(loyaltyCard([bk('2026-11-01'), bk('2026-11-15')], {}, s, TODAY).stamps).toBe(1);
    });
});

describe('routes', () => {
    test('liste des clients : pas de carte si non activée (comme avant)', async () => {
        db.findSalonById.mockResolvedValue(salon(undefined));
        db.findClients.mockResolvedValue([{ _id: 'c1', name: 'Ali', salon: 's1' }]);
        const r = await request(server).get('/api/pro/salon/s1/clients').set('Authorization', owner());
        expect(r.status).toBe(200);
        expect(r.body.data[0].loyalty).toBeUndefined();
    });

    test('liste des clients : carte présente si activée', async () => {
        db.findSalonById.mockResolvedValue(salon(ON));
        db.findClients.mockResolvedValue([{ _id: 'c1', name: 'Ali', salon: 's1', loyaltyEvents: [] }]);
        db.findBookings.mockResolvedValue([bk('2026-11-01'), bk('2026-11-15')]);
        const r = await request(server).get('/api/pro/salon/s1/clients').set('Authorization', owner());
        expect(r.body.data[0].loyalty).toMatchObject({ stamps: 2, stampsRequired: 5 });
        expect(r.body.data[0].loyaltyEvents).toBeUndefined();
    });

    test('réglages : un employé ne peut pas les changer, la récompense est obligatoire', async () => {
        db.findSalonById.mockResolvedValue(salon(undefined));
        let r = await request(server).put('/api/pro/salon/s1/loyalty-settings').set('Authorization', employee()).send({ enabled: true });
        expect(r.status).toBe(403);
        r = await request(server).put('/api/pro/salon/s1/loyalty-settings').set('Authorization', owner()).send({ enabled: true });
        expect(r.status).toBe(400);
        r = await request(server).put('/api/pro/salon/s1/loyalty-settings').set('Authorization', owner())
            .send({ enabled: true, stampsRequired: 8, reward: '8e coupe offerte', countPastVisits: false });
        expect(r.status).toBe(200);
        expect(db.updateSalon).toHaveBeenCalledWith('s1', { loyalty: expect.objectContaining({ enabled: true, stampsRequired: 8, countPastVisits: false, startDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }) });
    });

    test('offrir la récompense : refusé si la carte n\'est pas pleine', async () => {
        db.findSalonById.mockResolvedValue(salon(ON));
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1' });
        db.findBookings.mockResolvedValue(visits(2));
        const r = await request(server).post('/api/pro/salon/s1/clients/c1/loyalty/redeem').set('Authorization', employee());
        expect(r.status).toBe(409);
        expect(db.addClientLoyaltyEvent).not.toHaveBeenCalled();
    });

    test('offrir la récompense : carte pleine → nouvelle carte', async () => {
        db.findSalonById.mockResolvedValue(salon(ON));
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1' });
        db.findBookings.mockResolvedValue(visits(5));
        const r = await request(server).post('/api/pro/salon/s1/clients/c1/loyalty/redeem').set('Authorization', employee());
        expect(r.status).toBe(200);
        expect(db.addClientLoyaltyEvent).toHaveBeenCalledWith('c1', expect.objectContaining({ type: 'redeem', stamps: 5 }), 0);
        expect(r.body.data).toMatchObject({ stamps: 0, rewardsAvailable: 0, rewardsRedeemed: 1 });
    });

    test('double clic : la 2e demande est refusée', async () => {
        db.findSalonById.mockResolvedValue(salon(ON));
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1' });
        db.findBookings.mockResolvedValue(visits(5));
        db.addClientLoyaltyEvent.mockResolvedValueOnce(false);
        const r = await request(server).post('/api/pro/salon/s1/clients/c1/loyalty/redeem').set('Authorization', owner());
        expect(r.status).toBe(409);
    });

    test('client d\'un autre salon → 404', async () => {
        db.findSalonById.mockResolvedValue(salon(ON));
        db.findClientById.mockResolvedValue({ _id: 'c9', salon: 'autre' });
        const r = await request(server).post('/api/pro/salon/s1/clients/c9/loyalty/adjust').set('Authorization', owner()).send({ delta: 1 });
        expect(r.status).toBe(404);
    });

    test('correction : pas en dessous de zéro', async () => {
        db.findSalonById.mockResolvedValue(salon(ON));
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1' });
        db.findBookings.mockResolvedValue([]);
        const r = await request(server).post('/api/pro/salon/s1/clients/c1/loyalty/adjust').set('Authorization', owner()).send({ delta: -1 });
        expect(r.status).toBe(400);
    });

    test('carte publique : lien signé obligatoire', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1', name: 'Ali Ben' });
        db.findSalonById.mockResolvedValue(salon(ON));
        db.findBookings.mockResolvedValue(visits(3));
        let r = await request(server).get(`/api/loyalty/c1/${'0'.repeat(32)}`);
        expect(r.status).toBe(404);
        r = await request(server).get(`/api/loyalty/c1/${loyaltySig('c1')}`);
        expect(r.status).toBe(200);
        expect(r.body.data).toMatchObject({ firstName: 'Ali', card: { stamps: 3, stampsRequired: 5 } });
        expect(r.body.data.card.version).toBeUndefined();
    });

    test('carte publique : rien si le salon a désactivé la carte', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1' });
        db.findSalonById.mockResolvedValue(salon({ ...ON, enabled: false }));
        const r = await request(server).get(`/api/loyalty/c1/${loyaltySig('c1')}`);
        expect(r.status).toBe(404);
    });

    test('page /fidelite/ servie', async () => {
        const r = await request(server).get(`/fidelite/c1/${loyaltySig('c1')}`);
        expect(r.status).toBe(200);
        expect(r.text).toContain('LOYALTY_CARD');
    });
});

describe('envoyer la carte au client', () => {
    const email = require('../email');
    const sms = require('../sms');
    const send = (channel, clientId = 'c1') => request(server).post(`/api/pro/salon/s1/clients/${clientId}/loyalty/send`).set('Authorization', employee()).send({ channel });
    const withClient = c => db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's1', name: 'Nico Rossi', ...c });
    beforeEach(() => {
        db.findSalonById.mockResolvedValue(salon(ON));
        db.findBookings.mockResolvedValue([]);
    });

    test('WhatsApp : numéro au format international, message avec le lien', async () => {
        for (const [phone, wanted] of [['079 123 45 67', '41791234567'], ['+33 6 12 34 56 78', '33612345678'], ['0041 79 123 45 67', '41791234567'], ['+41 (0)79 123 45 67', '41791234567']]) {
            withClient({ phone });
            const r = await send('whatsapp');
            expect(r.status).toBe(200);
            const url = new URL(r.body.data.url);
            expect(url.origin + url.pathname).toBe(`https://wa.me/${wanted}`);
            expect(url.searchParams.get('text')).toContain(`/fidelite/c1/${loyaltySig('c1')}`);
            expect(url.searchParams.get('text')).toContain('Bonjour Nico');
        }
        expect(db.updateClient).toHaveBeenCalledWith('c1', { loyaltySentAt: expect.any(String) });
    });

    test('sans numéro ou sans e-mail : message clair, rien n\'est envoyé', async () => {
        withClient({});
        for (const ch of ['whatsapp', 'email', 'sms']) expect((await send(ch)).status).toBe(400);
        expect((await send('pigeon')).status).toBe(400);
        expect(db.consumeSmsCredit).not.toHaveBeenCalled();
        expect(db.updateClient).not.toHaveBeenCalled();
    });

    test('e-mail envoyé avec la carte', async () => {
        withClient({ email: 'nico@example.com' });
        email.sendLoyaltyCardEmail.mockResolvedValueOnce({ id: 'm1' });
        expect((await send('email')).status).toBe(200);
        expect(email.sendLoyaltyCardEmail).toHaveBeenCalledWith(expect.objectContaining({ email: 'nico@example.com' }), expect.objectContaining({ name: 'Da Cutzz' }), expect.objectContaining({ url: expect.stringContaining('/fidelite/c1/') }));
        email.sendLoyaltyCardEmail.mockResolvedValueOnce({ error: 'x' });
        expect((await send('email')).status).toBe(502);
    });

    test('SMS : un crédit, rendu si l\'envoi échoue, refusé sans crédit', async () => {
        db.findClientById.mockImplementation(async id => ({ _id: id, salon: 's1', name: 'Nico', phone: '0791234567' }));
        db.consumeSmsCredit.mockResolvedValue(true);
        sms.sendSMSLoyaltyCard.mockResolvedValueOnce({ success: true });
        expect((await send('sms', 'c2')).status).toBe(200);
        expect(db.refundSmsCredit).not.toHaveBeenCalled();
        sms.sendSMSLoyaltyCard.mockResolvedValueOnce({ success: false });
        expect((await send('sms', 'c2')).status).toBe(502);
        expect(db.refundSmsCredit).toHaveBeenCalledTimes(1);
        db.consumeSmsCredit.mockResolvedValue(false);
        expect((await send('sms', 'c2')).status).toBe(402);
    });

    test('au plus 5 envois par heure et par client', async () => {
        db.findClientById.mockImplementation(async id => ({ _id: id, salon: 's1', name: 'Nico', email: 'nico@example.com' }));
        email.sendLoyaltyCardEmail.mockResolvedValue({ id: 'm' });
        const codes = [];
        for (let i = 0; i < 6; i++) codes.push((await send('email', 'c3')).status);
        expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
    });

    test('client d\'un autre salon : refusé', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', salon: 's2', phone: '0791234567' });
        expect((await send('whatsapp')).status).toBe(404);
    });

    test('le SMS tient en un seul message, lien entier', () => {
        const { buildSMS, toGSM7 } = jest.requireActual('../sms');
        const url = `https://kreno.ch/fidelite/${'a'.repeat(24)}/${'b'.repeat(32)}`;
        const text = buildSMS([`${toGSM7('Un nom de salon vraiment très très long').slice(0, 30)} : votre carte de fidélité`, url]);
        expect(text.length).toBeLessThanOrEqual(160);
        expect(text).toContain(url);
    });
});
