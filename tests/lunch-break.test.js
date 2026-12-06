/**
 * Pause de midi (breakStart / breakEnd sur un jour des horaires).
 *
 * Signalé par Divio (Da Cutzz) le 06.12.2026 : impossible de mettre une pause,
 * les clients pouvaient réserver à 13 h alors que le salon est fermé.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    findOrCreateClient: jest.fn().mockResolvedValue({ _id: 'client_1' }),
    createBooking: jest.fn(async b => ({ _id: 'bk_1', ...b })),
    updateBooking: jest.fn(async (id, u) => ({ _id: id, ...u })),
    consumeSmsCredit: jest.fn().mockResolvedValue(true),
    refundSmsCredit: jest.fn(),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => ({
    sendSMSConfirmation: jest.fn().mockResolvedValue({ success: true }),
    sendSMSReminder: jest.fn().mockResolvedValue({ success: true }),
    sendSMSCancellation: jest.fn(), sendSMSReschedule: jest.fn(), sendSMSOwnerNotification: jest.fn(),
    SMS_PACKS: {},
}));

const request = require('supertest');
const db = require('../db');
const { server, _test } = require('../server');

const day = (o, c, b) => ({ open: true, openTime: o, closeTime: c, ...(b ? { breakStart: b[0], breakEnd: b[1] } : {}) });
const CLOSED = { open: false, openTime: '09:00', closeTime: '19:00' };
const HOURS = {
    lundi: CLOSED, dimanche: CLOSED,
    mardi: day('09:45', '18:00', ['12:45', '14:00']),
    mercredi: day('09:45', '19:30', ['12:45', '14:00']),
    jeudi: day('09:00', '19:30'), // pas de pause
    vendredi: day('09:00', '19:00', ['14:00', '12:00']), // pause invalide (fin avant début) → ignorée
    samedi: day('08:15', '17:15', ['12:00', '12:45']),
};
const SALON = {
    _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', active: true, hours: HOURS,
    services: [{ name: 'Coupe coiffage', price: 32, duration: 45, active: true }],
    closedDates: [],
};
// 2030-12-03 = mardi, 2030-12-05 = jeudi, 2030-12-06 = vendredi, 2030-12-07 = samedi
const TUE = '2030-12-03', THU = '2030-12-05', FRI = '2030-12-06', SAT = '2030-12-07';

beforeEach(() => db.findSalonBySlug.mockResolvedValue(SALON));
afterAll(() => server.close());

describe('openingHoursError avec pause', () => {
    test('RDV pendant la pause → break', () => {
        expect(_test.openingHoursError(SALON, null, TUE, '13:00', 45)).toBe('break');
    });
    test('RDV qui déborde sur la pause → break', () => {
        expect(_test.openingHoursError(SALON, null, TUE, '12:15', 45)).toBe('break');
    });
    test('RDV qui finit pile au début de la pause / commence pile à la fin → OK', () => {
        expect(_test.openingHoursError(SALON, null, TUE, '12:00', 45)).toBeNull();
        expect(_test.openingHoursError(SALON, null, TUE, '14:00', 45)).toBeNull();
    });
    test('jour sans pause : midi réservable', () => {
        expect(_test.openingHoursError(SALON, null, THU, '13:00', 45)).toBeNull();
    });
    test('pause invalide (fin avant début) ignorée', () => {
        expect(_test.openingHoursError(SALON, null, FRI, '13:00', 45)).toBeNull();
    });
    test('les horaires propres d\'un employé (avec sa pause) priment', () => {
        const staff = { hours: { ...HOURS, jeudi: day('09:00', '19:30', ['13:00', '13:30']) } };
        expect(_test.openingHoursError(SALON, staff, THU, '13:00', 30)).toBe('break');
        expect(_test.openingHoursError(SALON, staff, THU, '13:30', 30)).toBeNull();
    });
});

describe('réservation en ligne pendant la pause', () => {
    const book = (date, time) => request(server).post('/api/salon/dacutzz/book').send({
        clientName: 'Test', clientEmail: 't@example.com', clientPhone: '+41790000000',
        serviceName: 'Coupe coiffage', date, time,
    });
    test('refusée (400) avec un message clair', async () => {
        const res = await book(TUE, '13:00');
        expect(res.status).toBe(400);
        expect(res.body.error).toMatch(/pause/);
    });
    test('juste après la pause → acceptée', async () => {
        expect((await book(TUE, '14:00')).status).toBe(201);
    });
});

describe('GET available-slots renvoie la pause comme créneau bloqué', () => {
    test('mardi : pause 12:45–14:00 (75 min)', async () => {
        const res = await request(server).get(`/api/salon/dacutzz/available-slots?date=${TUE}`);
        expect(res.status).toBe(200);
        expect(res.body.data.blockedSlots).toContainEqual({ start: '12:45', duration: 75, reason: 'Pause' });
    });
    test('samedi : pause 12:00–12:45', async () => {
        const res = await request(server).get(`/api/salon/dacutzz/available-slots?date=${SAT}`);
        expect(res.body.data.blockedSlots).toContainEqual({ start: '12:00', duration: 45, reason: 'Pause' });
    });
    test('jeudi : pas de pause', async () => {
        const res = await request(server).get(`/api/salon/dacutzz/available-slots?date=${THU}`);
        expect(res.body.data.blockedSlots).toEqual([]);
    });
});

describe('enregistrement des horaires : la pause n\'est pas effacée par une ancienne app', () => {
    const cur = { mardi: day('09:00', '19:00', ['12:45', '14:00']) };
    test('jour envoyé sans champs de pause (ancienne app) → pause gardée', () => {
        const out = _test.mergeBreaks({ mardi: { open: true, openTime: '09:30', closeTime: '19:00' } }, cur);
        expect(out.mardi).toMatchObject({ openTime: '09:30', breakStart: '12:45', breakEnd: '14:00' });
    });
    test('breakStart: null → pause supprimée', () => {
        const out = _test.mergeBreaks({ mardi: { open: true, openTime: '09:00', closeTime: '19:00', breakStart: null, breakEnd: null } }, cur);
        expect(out.mardi.breakStart).toBeUndefined();
        expect(out.mardi.breakEnd).toBeUndefined();
    });
    test('nouvelle pause → remplacée', () => {
        const out = _test.mergeBreaks({ mardi: day('09:00', '19:00', ['12:00', '13:00']) }, cur);
        expect(out.mardi).toMatchObject({ breakStart: '12:00', breakEnd: '13:00' });
    });
    test('pause invalide → retirée', () => {
        const out = _test.mergeBreaks({ mardi: day('09:00', '19:00', ['14:00', '12:00']) }, cur);
        expect(out.mardi.breakStart).toBeUndefined();
    });
});
