/**
 * Calendrier de réservation : les jours complets sont grisés et bloqués.
 * Signalé par Biofa le 23.12.2026 : le 24 était plein mais restait cliquable.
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
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : (t[k] = jest.fn().mockResolvedValue({ success: true }))) }));

const request = require('supertest');
const db = require('../db');
const { server } = require('../server');

const OPEN = { open: true, openTime: '09:00', closeTime: '12:00' };
const CLOSED = { open: false, openTime: '09:00', closeTime: '12:00' };
const HOURS = { lundi: CLOSED, mardi: OPEN, mercredi: OPEN, jeudi: OPEN, vendredi: OPEN, samedi: OPEN, dimanche: CLOSED };
const TUE = '2030-12-24', THU = '2030-12-26', FRI = '2030-12-27';
let SALON;
const booking = (date, time, duration, employeeId) => ({ _id: `${date}${time}`, date, time, duration, status: 'confirmed', employeeId });
const fullDays = (qs = '') => request(server).get(`/api/salon/dacutzz/full-days?month=2030-12&service=Coupe${qs}`);

beforeEach(() => {
    SALON = {
        _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', active: true, hours: HOURS,
        services: [{ name: 'Coupe', price: 32, duration: 45, active: true }, { name: 'Barbe', price: 15, duration: 15, active: true }],
        bookingSettings: { slotInterval: 45, minGap: 0 },
        closedDates: [{ start: '2030-12-25', end: '2030-12-25' }],
    };
    db.findSalonBySlug.mockImplementation(async () => SALON);
    db.findBookings.mockReset().mockResolvedValue([]);
    db.findBlocks.mockReset().mockResolvedValue([]);
    db.findOwners.mockResolvedValue([{ _id: 'divio', name: 'Divio' }]);
    db.findEmployees.mockResolvedValue([{ _id: 'sam', name: 'Sam', hours: HOURS }]);
});
afterAll(() => server.close());

test('jour plein listé, jour partiellement pris et jours fermés non', async () => {
    db.findBookings.mockResolvedValue([booking(TUE, '09:00', 180, 'divio'), booking(THU, '09:00', 60, 'divio')]);
    const res = await fullDays();
    expect(res.status).toBe(200);
    expect(res.body.data.fullDays).toEqual([TUE]);
    expect(db.findBookings).toHaveBeenCalledTimes(1); // une requête pour tout le mois
    expect(db.findBookings.mock.calls[0][0].date).toEqual({ $gte: '2030-12-01', $lte: '2030-12-31' });
});

test('un blocage sur toute la journée rend le jour complet', async () => {
    db.findBlocks.mockResolvedValue([{ date: FRI, startTime: '09:00', endTime: '12:00' }]);
    expect((await fullDays()).body.data.fullDays).toEqual([FRI]);
});

test('dépend de la durée de la prestation', async () => {
    db.findBookings.mockResolvedValue([booking(TUE, '09:00', 150, 'divio')]); // reste 30 min
    expect((await fullDays()).body.data.fullDays).toEqual([TUE]);
    const barbe = await request(server).get('/api/salon/dacutzz/full-days?month=2030-12&service=Barbe');
    expect(barbe.body.data.fullDays).toEqual([]);
});

test('dépend du professionnel choisi', async () => {
    db.findBookings.mockResolvedValue([booking(TUE, '09:00', 180, 'divio')]);
    expect((await fullDays('&employeeId=divio')).body.data.fullDays).toEqual([TUE]);
    expect((await fullDays('&employeeId=sam')).body.data.fullDays).toEqual([]);
});

test('même réponse que les heures proposées ce jour-là', async () => {
    db.findBookings.mockResolvedValue([booking(TUE, '09:00', 180, 'divio')]);
    const res = await request(server).get(`/api/salon/dacutzz/available-slots?date=${TUE}&service=Coupe`);
    expect(res.body.data.slots).toEqual([]);
});

test('mois passé : rien ; mois ou prestation invalide : 400', async () => {
    expect((await request(server).get('/api/salon/dacutzz/full-days?month=2020-01&service=Coupe')).body.data.fullDays).toEqual([]);
    expect((await request(server).get('/api/salon/dacutzz/full-days?month=2030-13&service=Coupe')).status).toBe(400);
    expect((await request(server).get('/api/salon/dacutzz/full-days?month=2030-12&service=Inconnue')).status).toBe(400);
});
