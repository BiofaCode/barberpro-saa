/**
 * Une heure = un seul rendez-vous (audit du 23.12.2026) :
 *  - des réservations arrivées en même temps étaient toutes acceptées ;
 *  - un RDV « en cours » rendait son heure de nouveau réservable ;
 *  - remettre un RDV annulé ne regardait pas si l'heure avait été reprise ;
 *  - un nouvel essai après une coupure doit confirmer le RDV déjà enregistré.
 */
const mockRows = [];
const mockMatch = (row, q) => Object.entries(q).every(([k, v]) =>
    v && v.$in ? v.$in.includes(row[k]) : row[k] === v);
const mockLater = v => new Promise(r => setTimeout(() => r(v), 5)); // a real DB answers later

jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    findBookings: jest.fn(q => mockLater(mockRows.filter(r => mockMatch(r, q)))),
    findBookingById: jest.fn(async id => mockRows.find(r => r._id === id) || null),
    findBlocks: jest.fn().mockResolvedValue([]),
    findOrCreateClient: jest.fn(() => mockLater({ _id: 'client_1' })),
    createBooking: jest.fn(async b => {
        const row = { _id: `b${mockRows.length + 1}`, ...b };
        await mockLater();
        mockRows.push(row);
        return row;
    }),
    updateBooking: jest.fn(async (id, u) => Object.assign(mockRows.find(r => r._id === id), u)),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue() }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : jest.fn().mockResolvedValue()) }));

const request = require('supertest');
const db = require('../db');
const { server, createToken } = require('../server');

const SALON = {
    _id: 'salon_1', slug: 'demo', name: 'Demo', active: true,
    services: [{ name: 'Coupe', price: 40, duration: 60, active: true }],
};
const DATE = '2030-12-12';
const token = createToken({ role: 'owner', salonId: 'salon_1', email: 'o@test.ch' });
let ip = 0;
const book = (extra = {}) => request(server)
    .post('/api/salon/demo/book')
    .set('X-Forwarded-For', `10.8.0.${++ip}`)
    .send({ clientName: 'Léa', serviceName: 'Coupe', date: DATE, time: '10:00', ...extra });
const manual = (extra = {}) => request(server)
    .post('/api/pro/salon/salon_1/bookings')
    .set('Authorization', `Bearer ${token}`)
    .send({ clientName: 'Max', serviceName: 'Coupe', duration: 60, date: DATE, time: '10:00', ...extra });
const setStatus = (id, status) => request(server)
    .put(`/api/pro/salon/salon_1/bookings/${id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ status });
const row = extra => {
    const r = { _id: `r${mockRows.length + 1}`, salon: 'salon_1', date: DATE, time: '10:00', duration: 60, employeeId: null, status: 'confirmed', ...extra };
    mockRows.push(r);
    return r;
};

beforeEach(() => {
    mockRows.length = 0;
    db.findSalonBySlug.mockResolvedValue(SALON);
    db.findSalonById.mockResolvedValue(SALON);
});

describe('réservations simultanées', () => {
    test('trois clients, même heure, en même temps : un seul est accepté', async () => {
        const res = await Promise.all([book(), book({ clientName: 'Tom' }), book({ clientName: 'Ana' })]);
        expect(res.map(r => r.status).sort()).toEqual([201, 409, 409]);
        expect(mockRows).toHaveLength(1);
    });

    test('site et salon en même temps : un seul est accepté', async () => {
        const res = await Promise.all([book(), manual()]);
        expect(res.map(r => r.status).sort()).toEqual([201, 409]);
        expect(mockRows).toHaveLength(1);
    });

    test('deux heures différentes passent toutes les deux', async () => {
        const res = await Promise.all([book(), book({ time: '11:00' })]);
        expect(res.map(r => r.status)).toEqual([201, 201]);
    });

    test('une erreur de base de données ne bloque pas les réservations suivantes', async () => {
        db.createBooking.mockRejectedValueOnce(new Error('db down'));
        expect((await book()).status).toBe(500);
        expect((await book()).status).toBe(201);
    });
});

describe('RDV en cours', () => {
    test('son heure reste prise', async () => {
        row({ status: 'in_progress' });
        expect((await book()).status).toBe(409);
    });

    test('son heure n\'est plus proposée en ligne', async () => {
        row({ status: 'in_progress' });
        const res = await request(server).get(`/api/salon/demo/available-slots?date=${DATE}&service=Coupe`);
        expect(res.body.data.slots.length).toBeGreaterThan(0);
        expect(res.body.data.slots).not.toContain('10:00');
        expect(res.body.data.takenSlots).toEqual([{ start: '10:00', duration: 60 }]);
    });
});

describe('remettre un RDV annulé', () => {
    test('refusé si l\'heure a été reprise', async () => {
        const old = row({ status: 'cancelled' });
        row({ clientName: 'Nouveau' });
        expect((await setStatus(old._id, 'confirmed')).status).toBe(409);
        expect(old.status).toBe('cancelled');
    });

    test('accepté si l\'heure est libre', async () => {
        const old = row({ status: 'cancelled' });
        expect((await setStatus(old._id, 'confirmed')).status).toBe(200);
        expect(old.status).toBe('confirmed');
    });

    test('jour passé : simple correction, toujours acceptée', async () => {
        const old = row({ status: 'no_show', date: '2020-01-02' });
        row({ date: '2020-01-02' });
        expect((await setStatus(old._id, 'confirmed')).status).toBe(200);
    });

    test('commencer un RDV confirmé reste possible', async () => {
        const b = row();
        expect((await setStatus(b._id, 'in_progress')).status).toBe(200);
    });
});

describe('nouvel essai après une coupure', () => {
    test('le même envoi est confirmé, sans doublon', async () => {
        const first = await book({ requestId: 'abc' });
        const again = await book({ requestId: 'abc' });
        expect(again.status).toBe(200);
        expect(again.body.data._id).toBe(first.body.data._id);
        expect(mockRows).toHaveLength(1);
    });

    test('un autre envoi sur la même heure est refusé', async () => {
        await book({ requestId: 'abc' });
        expect((await book({ requestId: 'xyz' })).status).toBe(409);
        expect((await book({ requestId: 'abc', clientName: 'Tom' })).status).toBe(409);
    });
});
