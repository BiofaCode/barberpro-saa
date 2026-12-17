/**
 * Délai minimum d'annulation (bookingSettings.minCancelHours, 0 = aucun).
 * Demande de Biofa, 17.12.2026 : un client ne doit pas pouvoir annuler en ligne
 * la veille ; il doit appeler le salon. Le salon, lui, peut toujours annuler.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    findBookingById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    updateSalon: jest.fn(),
    addSalonLog: jest.fn(),
    updateBooking: jest.fn(async (id, u) => ({ _id: id, ...u })),
    findOwnerBySalon: jest.fn().mockResolvedValue({ email: 'owner@salon.ch' }),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => {
    const fns = {};
    return new Proxy({}, { get: (_, k) => (fns[k] ||= jest.fn().mockResolvedValue({ success: true })) });
});
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const { server, createToken, _test } = require('../server');

const pad = n => String(n).padStart(2, '0');
// Local date + time N hours from now (server runs in local = salon time).
const inHours = h => {
    const d = new Date(Date.now() + h * 3600 * 1000);
    return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
};
const TOKEN = 'f'.repeat(32);
let SALON;
const booking = over => ({
    _id: 'b'.repeat(24), salon: 's1', clientName: 'Client', clientEmail: 'c@mail.ch',
    serviceName: 'Coupe', duration: 30, price: 30, status: 'confirmed', cancelToken: TOKEN, ...over,
});
const owner = `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;

beforeEach(() => {
    jest.clearAllMocks();
    SALON = { _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', phone: '079 123 45 67', active: true, services: [], hours: {},
        bookingSettings: { slotInterval: 30, minGap: 0 } };
    db.findSalonBySlug.mockImplementation(async () => SALON);
    db.findSalonById.mockImplementation(async () => SALON);
    db.updateSalon.mockImplementation(async (id, u) => ({ _id: id, ...u }));
});
afterAll(() => server.close());

describe('clientCancelBlock', () => {
    test('sans délai (défaut) : annulable jusqu\'à l\'heure du RDV', () => {
        expect(_test.clientCancelBlock(inHours(1), SALON)).toBeNull();
        expect(_test.clientCancelBlock(inHours(-1), SALON)).toMatch(/passé/);
    });
    test('24 h : bloqué à 10 h du RDV, ok à 30 h, message avec le téléphone', () => {
        SALON.bookingSettings.minCancelHours = 24;
        const msg = _test.clientCancelBlock(inHours(10), SALON);
        expect(msg).toMatch(/trop tard/i);
        expect(msg).toMatch(/24 h/);
        expect(msg).toContain('079 123 45 67');
        expect(_test.clientCancelBlock(inHours(30), SALON)).toBeNull();
    });
});

describe('lien d\'annulation de l\'email', () => {
    test('trop tard : refusé, rien n\'est annulé, la page sait pourquoi', async () => {
        SALON.bookingSettings.minCancelHours = 24;
        db.findBookings.mockResolvedValue([booking(inHours(5))]);
        const info = await request(server).get(`/api/cancel-token/${TOKEN}`);
        expect(info.body.data.canCancel).toBe(false);
        expect(info.body.data.salon.minCancelHours).toBe(24);
        const res = await request(server).post(`/api/cancel-token/${TOKEN}`);
        expect(res.status).toBe(400);
        expect(res.body.tooLate).toBe(true);
        expect(db.updateBooking).not.toHaveBeenCalled();
    });
    test('dans les temps : annulé', async () => {
        SALON.bookingSettings.minCancelHours = 24;
        db.findBookings.mockResolvedValue([booking(inHours(48))]);
        expect((await request(server).get(`/api/cancel-token/${TOKEN}`)).body.data.canCancel).toBe(true);
        const res = await request(server).post(`/api/cancel-token/${TOKEN}`);
        expect(res.status).toBe(200);
        expect(db.updateBooking).toHaveBeenCalledWith('b'.repeat(24), expect.objectContaining({ status: 'cancelled', cancelledBy: 'client' }));
    });
});

describe('« Mes rendez-vous » / annulation par le site', () => {
    test('trop tard : 400 tooLate', async () => {
        SALON.bookingSettings.minCancelHours = 12;
        db.findBookingById.mockResolvedValue(booking(inHours(3)));
        const res = await request(server).put(`/api/salon/dacutzz/bookings/${'b'.repeat(24)}/cancel?token=${TOKEN}`).send({});
        expect(res.status).toBe(400);
        expect(res.body.tooLate).toBe(true);
        expect(db.updateBooking).not.toHaveBeenCalled();
    });
    test('le salon peut toujours annuler lui-même', async () => {
        SALON.bookingSettings.minCancelHours = 48;
        db.findBookingById.mockResolvedValue(booking(inHours(2)));
        const res = await request(server).put(`/api/pro/salon/s1/bookings/${'b'.repeat(24)}`)
            .set('Authorization', owner).send({ status: 'cancelled' });
        expect(res.status).toBe(200);
        expect(db.updateBooking).toHaveBeenCalledWith('b'.repeat(24), expect.objectContaining({ status: 'cancelled', cancelledBy: 'salon' }));
    });
});

test('réglage : valeurs autorisées seulement, exposé sur la page publique', async () => {
    const put = bs => request(server).put('/api/pro/salon/s1').set('Authorization', owner).send({ bookingSettings: bs });
    expect((await put({ minCancelHours: 24 })).status).toBe(200);
    expect(db.updateSalon).toHaveBeenLastCalledWith('s1', { bookingSettings: expect.objectContaining({ minCancelHours: 24, slotInterval: 30 }) });
    expect((await put({ minCancelHours: 5 })).status).toBe(400);
    SALON.bookingSettings.minCancelHours = 24;
    const pub = await request(server).get('/api/salon/dacutzz');
    expect(pub.body.data.bookingSettings.minCancelHours).toBe(24);
});
