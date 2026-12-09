/**
 * Un seul calcul des heures libres pour le site ET l'app (daySlots).
 *
 * Signalé par Divio (Da Cutzz) le 09.12.2026 : l'app proposait des heures
 * toutes les 15 min (trous dans le planning) que le site ne proposait pas.
 * Cas réel : jeudi 10.12.2026, réglages pas 45 min / trou minimum 45 min.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => ({
    sendSMSConfirmation: jest.fn(), sendSMSReminder: jest.fn(), sendSMSCancellation: jest.fn(),
    sendSMSReschedule: jest.fn(), sendSMSOwnerNotification: jest.fn(), SMS_PACKS: {},
}));

const request = require('supertest');
const db = require('../db');
const { server, createToken, _test } = require('../server');

const day = (o, c, b) => ({ open: true, openTime: o, closeTime: c, ...(b ? { breakStart: b[0], breakEnd: b[1] } : {}) });
const CLOSED = { open: false, openTime: '09:00', closeTime: '18:00' };
const HOURS = {
    lundi: CLOSED, dimanche: CLOSED,
    mardi: day('09:00', '19:00', ['12:45', '14:00']),
    mercredi: day('10:00', '19:30', ['12:45', '14:00']),
    jeudi: day('09:00', '19:30', ['12:45', '14:00']),
    vendredi: day('09:00', '19:00', ['12:45', '14:00']),
    samedi: day('09:00', '17:00', ['12:00', '12:45']),
};
const SALON = {
    _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', active: true, hours: HOURS,
    services: [
        { name: 'Coupe coiffage', price: 32, duration: 45, active: true },
        { name: 'Coupe + barbe', price: 48, duration: 60, active: true },
    ],
    bookingSettings: { slotInterval: 45, minGap: 45 },
    closedDates: [{ start: '2030-12-25', end: '2030-12-25' }],
};
// Planning du jeudi (captures d'écran de Divio), décalé en 2030 pour rester dans le futur.
const THU = '2030-12-12';
const BOOKINGS = [
    { _id: 'b1', time: '09:45', duration: 60, status: 'confirmed', employeeId: 'divio' },
    { _id: 'b2', time: '11:15', duration: 45, status: 'confirmed', employeeId: 'divio' },
    { _id: 'b3', time: '16:30', duration: 45, status: 'confirmed', employeeId: 'divio' },
    { _id: 'b4', time: '17:15', duration: 60, status: 'confirmed', employeeId: 'divio' },
    { _id: 'b5', time: '18:45', duration: 45, status: 'confirmed', employeeId: 'divio' },
];

beforeEach(() => {
    db.findSalonBySlug.mockResolvedValue(SALON);
    db.findSalonById.mockResolvedValue(SALON);
    db.findBookings.mockResolvedValue(BOOKINGS);
    db.findBlocks.mockResolvedValue([]);
    db.findOwners.mockResolvedValue([]);
});
afterAll(() => server.close());

describe('daySlots', () => {
    test('jeudi Da Cutzz, coupe 45 min : pas de trou, pas pendant la pause', async () => {
        const r = await _test.daySlots(SALON, { date: THU, duration: 45, nowMin: null });
        expect(r.closed).toBe(false);
        // Après la pause (14:00) la grille repart de 14:00 : 14:00, 14:45, puis 15:45 qui finit pile à 16:30.
        expect(r.slots).toEqual(['09:00', '12:00', '14:00', '14:45', '15:45']);
        expect(r.slots).not.toContain('13:00');
    });

    test('les autres heures libres (qui laissent un trou) sont à part', async () => {
        const r = await _test.daySlots(SALON, { date: THU, duration: 45, nowMin: null });
        expect(r.others).toEqual(expect.arrayContaining(['14:15', '15:00']));
        for (const t of r.others) expect(r.slots).not.toContain(t);
        expect(r.others).not.toContain('13:00'); // jamais pendant la pause
        expect(r.others).not.toContain('10:00'); // jamais sur un RDV
    });

    test('reprogrammation : le RDV déplacé ne se bloque pas lui-même', async () => {
        const r = await _test.daySlots(SALON, { date: THU, duration: 60, excludeId: 'b1', nowMin: null });
        expect(r.slots).toContain('09:00');
    });

    test('jour fermé et jour de congé', async () => {
        expect((await _test.daySlots(SALON, { date: '2030-12-09', duration: 45 })).closed).toBe(true); // lundi
        expect((await _test.daySlots(SALON, { date: '2030-12-25', duration: 45 })).closed).toBe(true); // congé
    });

    test('un blocage d\'un autre employé ne compte pas, sans employé tout compte', async () => {
        db.findBookings.mockResolvedValue([]);
        db.findBlocks.mockResolvedValue([{ startTime: '09:00', endTime: '12:00', employeeId: 'autre' }]);
        const forDivio = await _test.daySlots(SALON, { date: THU, duration: 45, employeeId: 'divio', nowMin: null });
        expect(forDivio.slots).toContain('09:00');
        const anyone = await _test.daySlots(SALON, { date: THU, duration: 45, nowMin: null });
        expect(anyone.slots).not.toContain('09:00');
    });
});

describe('site : available-slots renvoie la liste prête', () => {
    test('avec la prestation → mêmes heures que daySlots (durée lue côté serveur)', async () => {
        const res = await request(server).get(`/api/salon/dacutzz/available-slots?date=${THU}&service=${encodeURIComponent('Coupe coiffage')}`);
        expect(res.status).toBe(200);
        expect(res.body.data.slots).toEqual(['09:00', '12:00', '14:00', '14:45', '15:45']);
        expect(res.body.data.takenSlots).toHaveLength(5); // anciennes pages encore en cache
    });
    test('sans prestation → format historique inchangé', async () => {
        const res = await request(server).get(`/api/salon/dacutzz/available-slots?date=${THU}`);
        expect(res.body.data.slots).toBeUndefined();
        expect(res.body.data.blockedSlots).toContainEqual({ start: '12:45', duration: 75, reason: 'Pause' });
    });
    test('sans employé choisi, les RDV assignés comptent (comme à la réservation)', async () => {
        const res = await request(server).get(`/api/salon/dacutzz/available-slots?date=${THU}`);
        expect(res.body.data.takenSlots.map(t => t.start)).toContain('09:45');
    });
});

describe('app : GET /api/pro/salon/:salonId/free-slots', () => {
    const token = createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' });
    test('mêmes heures que le site + les autres à part', async () => {
        const res = await request(server).get(`/api/pro/salon/s1/free-slots?date=${THU}&duration=45`)
            .set('Authorization', `Bearer ${token}`);
        expect(res.status).toBe(200);
        expect(res.body.data.slots).toEqual(['09:00', '12:00', '14:00', '14:45', '15:45']);
        expect(res.body.data.others.length).toBeGreaterThan(0);
    });
    test('sans connexion → 401', async () => {
        const res = await request(server).get(`/api/pro/salon/s1/free-slots?date=${THU}&duration=45`);
        expect(res.status).toBe(401);
    });
    test('autre salon → 401', async () => {
        const other = createToken({ ownerId: 'o2', salonId: 's2', role: 'owner' });
        const res = await request(server).get(`/api/pro/salon/s1/free-slots?date=${THU}&duration=45`)
            .set('Authorization', `Bearer ${other}`);
        expect(res.status).toBe(401);
    });
});
