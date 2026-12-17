/**
 * Demandes de Divio (Da Cutzz), 17.12.2026 :
 * 1) ouvrir exceptionnellement UNE date (ex. un lundi) sans changer l'horaire de la semaine ;
 * 2) limiter jusqu'à quand les clients peuvent réserver en ligne (ex. 2 mois).
 * Les deux règles passent par le même calcul que le site et l'app (daySlots).
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    updateSalon: jest.fn(),
    addSalonLog: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
    employeeSessionValid: jest.fn().mockResolvedValue(true),
    findOrCreateClient: jest.fn().mockResolvedValue({ _id: 'c1' }),
    createBooking: jest.fn().mockImplementation(async b => ({ _id: 'b1', ...b })),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : (t[k] = jest.fn().mockResolvedValue({ success: true }))) }));

const request = require('supertest');
const db = require('../db');
const { server, createToken, _test } = require('../server');

const day = (o, c, b) => ({ open: true, openTime: o, closeTime: c, ...(b ? { breakStart: b[0], breakEnd: b[1] } : {}) });
const CLOSED = { open: false, openTime: '09:00', closeTime: '18:00' };
const HOURS = {
    lundi: CLOSED, dimanche: CLOSED,
    mardi: day('09:00', '19:00', ['12:45', '14:00']), mercredi: day('09:00', '19:00'),
    jeudi: day('09:00', '19:00'), vendredi: day('09:00', '19:00'), samedi: day('09:00', '17:00'),
};
const MON = '2030-12-09';      // lundi, fermé d'habitude
const NEXT_MON = '2030-12-16'; // lundi suivant : doit rester fermé
const base = () => ({
    _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', active: true, hours: HOURS,
    services: [{ name: 'Coupe', price: 32, duration: 45, active: true }],
    bookingSettings: { slotInterval: 45, minGap: 0 },
    closedDates: [],
    openDates: [{ date: MON, open: true, openTime: '10:00', closeTime: '16:00', breakStart: '12:00', breakEnd: '13:00', reason: '' }],
});
let SALON;
const owner = `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;
const employee = `Bearer ${createToken({ employeeId: 'e1', salonId: 's1', role: 'employee' })}`;

beforeEach(() => {
    jest.clearAllMocks();
    SALON = base();
    db.findSalonBySlug.mockImplementation(async () => SALON);
    db.findSalonById.mockImplementation(async () => SALON);
    db.updateSalon.mockImplementation(async (id, u) => ({ _id: id, ...u }));
    db.findBookings.mockResolvedValue([]);
    db.findBlocks.mockResolvedValue([]);
});
afterAll(() => server.close());

describe('ouverture exceptionnelle', () => {
    test('le lundi ouvert exceptionnellement propose ses heures, pause comprise', async () => {
        const r = await _test.daySlots(SALON, { date: MON, duration: 45, nowMin: null });
        expect(r.closed).toBe(false);
        expect(r.slots[0]).toBe('10:00');
        expect(r.slots).not.toContain('09:00');
        expect(r.slots).not.toContain('12:00'); // pause
        expect(r.slots[r.slots.length - 1] <= '15:15').toBe(true);
    });

    test('les autres lundis restent fermés', async () => {
        expect((await _test.daySlots(SALON, { date: NEXT_MON, duration: 45 })).closed).toBe(true);
    });

    test('une fermeture le même jour gagne', async () => {
        SALON.closedDates = [{ start: MON, end: MON }];
        expect((await _test.daySlots(SALON, { date: MON, duration: 45 })).closed).toBe(true);
    });

    test('vaut aussi pour un employé avec ses propres horaires', async () => {
        const staff = { _id: 'e1', hours: { ...HOURS } };
        const r = await _test.daySlots(SALON, { date: MON, duration: 45, staff, employeeId: 'e1', nowMin: null });
        expect(r.slots[0]).toBe('10:00');
        expect(_test.openingHoursError(SALON, staff, MON, '10:00', 45)).toBeNull();
        expect(_test.openingHoursError(SALON, staff, NEXT_MON, '10:00', 45)).toBe('closed');
        expect(_test.openingHoursError(SALON, staff, MON, '09:00', 45)).toBe('hours');
        expect(_test.openingHoursError(SALON, staff, MON, '12:00', 45)).toBe('break');
    });

    test('réservation en ligne acceptée ce lundi-là, refusée le lundi suivant', async () => {
        const book = date => request(server).post('/api/salon/dacutzz/book')
            .send({ clientName: 'Test', clientEmail: 't@example.com', clientPhone: '+41790000000', serviceName: 'Coupe', date, time: '10:00' });
        expect((await book(MON)).status).toBe(201);
        const r = await book(NEXT_MON);
        expect(r.status).toBe(400);
        expect(r.body.error).toMatch(/fermé/);
    });

    test('la page publique reçoit les ouvertures à venir', async () => {
        SALON.openDates = [{ date: '2020-01-06', open: true, openTime: '10:00', closeTime: '12:00' }, ...SALON.openDates];
        const res = await request(server).get('/api/salon/dacutzz');
        expect(res.body.data.openDates.map(o => o.date)).toEqual([MON]);
    });

    test('available-slots : pause du jour exceptionnel', async () => {
        const res = await request(server).get(`/api/salon/dacutzz/available-slots?date=${MON}`);
        expect(res.body.data.blockedSlots).toEqual([{ start: '12:00', duration: 60, reason: 'Pause' }]);
    });
});

describe('enregistrer les ouvertures', () => {
    const putOpen = (body, auth = owner) => request(server).put('/api/pro/salon/s1/open-dates').set('Authorization', auth).send(body);

    test('nettoyage : tri, une par date, pause hors horaires ignorée', () => {
        expect(_test.cleanOpenDates([
            { date: '2030-12-16', openTime: '10:00', closeTime: '12:00', breakStart: '11:00', breakEnd: '13:00' },
            { date: '2030-12-09', openTime: '09:00', closeTime: '18:00', reason: 'Fêtes' },
            { date: '2030-12-16', openTime: '14:00', closeTime: '18:00' },
        ])).toEqual([
            { date: '2030-12-09', open: true, openTime: '09:00', closeTime: '18:00', reason: 'Fêtes' },
            { date: '2030-12-16', open: true, openTime: '14:00', closeTime: '18:00', reason: '' },
        ]);
    });

    test('valeurs invalides refusées', () => {
        expect(_test.cleanOpenDates([{ date: '2030-12-09', openTime: '18:00', closeTime: '09:00' }])).toBeNull();
        expect(_test.cleanOpenDates([{ date: 'lundi', openTime: '09:00', closeTime: '18:00' }])).toBeNull();
        expect(_test.cleanOpenDates([{ date: '2030-12-09', openTime: '9h', closeTime: '18:00' }])).toBeNull();
        expect(_test.cleanOpenDates('oops')).toBeNull();
    });

    test('le propriétaire enregistre (route dédiée et PUT salon), pas un employé', async () => {
        const list = [{ date: MON, openTime: '10:00', closeTime: '16:00' }];
        expect((await putOpen(list)).status).toBe(200);
        expect(db.updateSalon).toHaveBeenCalledWith('s1', { openDates: [{ date: MON, open: true, openTime: '10:00', closeTime: '16:00', reason: '' }] });
        const viaSalon = await request(server).put('/api/pro/salon/s1').set('Authorization', owner).send({ openDates: [] });
        expect(viaSalon.status).toBe(200);
        expect(db.updateSalon).toHaveBeenLastCalledWith('s1', { openDates: [] });
        expect((await putOpen([{ date: MON, openTime: '18:00', closeTime: '10:00' }])).status).toBe(400);
        expect((await putOpen(list, employee)).status).toBe(403);
    });
});

describe('limite de réservation à l\'avance', () => {
    const now = new Date(2030, 11, 1, 10, 0); // 1er déc. 2030

    test('sans limite (défaut) : rien ne change', () => {
        expect(_test.lastBookableDate(SALON, now)).toBeNull();
    });

    test('60 jours : dernière date = aujourd\'hui + 60', () => {
        SALON.bookingSettings.maxAdvanceDays = 60;
        expect(_test.lastBookableDate(SALON, now)).toBe('2031-01-30');
    });

    test('site : au-delà, aucune heure et réservation refusée ; avant, ok', async () => {
        SALON.bookingSettings.maxAdvanceDays = 7;
        const far = new Date(); far.setDate(far.getDate() + 30);
        const ymd = `${far.getFullYear()}-${String(far.getMonth() + 1).padStart(2, '0')}-${String(far.getDate()).padStart(2, '0')}`;
        const slots = await request(server).get(`/api/salon/dacutzz/available-slots?date=${ymd}&service=Coupe`);
        expect(slots.body.data).toMatchObject({ slots: [], closed: true, tooFar: true });
        const r = await request(server).post('/api/salon/dacutzz/book')
            .send({ clientName: 'Test', clientEmail: 't@example.com', clientPhone: '+41790000000', serviceName: 'Coupe', date: ymd, time: '10:00' });
        expect(r.status).toBe(400);
        expect(r.body.error).toMatch(/ouvertes jusqu'au/);
        const pub = await request(server).get('/api/salon/dacutzz');
        expect(pub.body.data.lastBookableDate).toBe(_test.lastBookableDate(SALON));
    });

    test('l\'app du salon peut toujours placer un RDV plus loin (free-slots sans limite)', async () => {
        SALON.bookingSettings.maxAdvanceDays = 7;
        const res = await request(server).get(`/api/pro/salon/s1/free-slots?date=2030-12-10&duration=45`).set('Authorization', owner);
        expect(res.status).toBe(200);
        expect(res.body.data.slots.length).toBeGreaterThan(0);
    });

    test('réglage : valeurs autorisées seulement', async () => {
        const put = bs => request(server).put('/api/pro/salon/s1').set('Authorization', owner).send({ bookingSettings: bs });
        expect((await put({ maxAdvanceDays: 60 })).status).toBe(200);
        expect(db.updateSalon).toHaveBeenLastCalledWith('s1', { bookingSettings: { slotInterval: 45, minGap: 0, maxAdvanceDays: 60, minCancelHours: 0 } });
        expect((await put({ maxAdvanceDays: 61 })).status).toBe(400);
        expect((await put({ maxAdvanceDays: 0 })).status).toBe(200);
    });
});
