/**
 * CA par période (jour / semaine / mois / année) à n'importe quelle date.
 * Demandé par Da Cutzz (09.12.2026). Les RDV annulés ne comptent jamais.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonById: jest.fn(),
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
jest.mock('../sms', () => ({ SMS_PACKS: {} }));

const request = require('supertest');
const db = require('../db');
const { server, createToken, _test } = require('../server');
const { revenueReport, revenueRange } = _test;

afterAll(() => server.close());

const bk = (date, price, extra = {}) => ({ date, price, status: 'confirmed', serviceName: 'Coupe', employeeId: 'e1', employeeName: 'Divio', ...extra });

describe('revenueRange', () => {
    test('semaine du lundi au dimanche', () => {
        // 2026-12-09 = mercredi
        expect(revenueRange('week', '2026-12-09')).toEqual({ start: '2026-12-07', end: '2026-12-13', prevStart: '2026-11-30', prevEnd: '2026-12-06' });
        // dimanche → semaine qui a commencé le lundi d'avant
        expect(revenueRange('week', '2026-12-13').start).toBe('2026-12-07');
    });
    test('mois (février bissextile) et année', () => {
        expect(revenueRange('month', '2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29', prevStart: '2028-01-01', prevEnd: '2028-01-31' });
        expect(revenueRange('month', '2027-01-15').prevStart).toBe('2026-12-01');
        expect(revenueRange('year', '2026-06-01')).toEqual({ start: '2026-01-01', end: '2026-12-31', prevStart: '2025-01-01', prevEnd: '2025-12-31' });
    });
    test('jour', () => {
        expect(revenueRange('day', '2027-01-01')).toEqual({ start: '2027-01-01', end: '2027-01-01', prevStart: '2026-12-31', prevEnd: '2026-12-31' });
    });
});

describe('revenueReport', () => {
    const TODAY = '2026-12-09';
    const bookings = [
        bk('2026-12-07', 30, { status: 'completed' }),
        bk('2026-12-08', 45),
        bk('2026-12-08', 99, { status: 'cancelled' }),
        bk('2026-12-09', 25, { status: 'completed' }),
        bk('2026-12-09', 40), // aujourd'hui, pas encore fait → prévu
        bk('2026-12-12', 50, { employeeId: 'e2', employeeName: 'Léo', serviceName: 'Barbe' }),
        bk('2026-12-02', 20), // semaine d'avant
        bk('2026-12-20', 70), // hors période
    ];

    test('semaine : annulés exclus, réalisé / prévu séparés', () => {
        const r = revenueReport(bookings, 'week', TODAY, TODAY);
        expect(r.revenue).toBe(190);
        expect(r.realizedRevenue).toBe(100);
        expect(r.expectedRevenue).toBe(90);
        expect(r.bookings).toBe(5);
        expect(r.averageTicket).toBe(38);
        expect(r.previousRevenue).toBe(20);
        expect(r.buckets).toHaveLength(7);
        expect(r.buckets[0]).toMatchObject({ key: '2026-12-07', label: 'lun. 7', revenue: 30 });
        expect(r.buckets[1].revenue).toBe(45);
        expect(r.byEmployee[0]).toMatchObject({ name: 'Divio', revenue: 140, bookings: 4 });
        expect(r.byService.map(s => s.name)).toEqual(['Coupe', 'Barbe']);
    });

    test('date future : tout est prévu', () => {
        const r = revenueReport(bookings, 'day', '2026-12-20', TODAY);
        expect(r).toMatchObject({ revenue: 70, realizedRevenue: 0, expectedRevenue: 70, bookings: 1 });
        expect(r.buckets).toEqual([]);
    });

    test('année : 12 mois', () => {
        const r = revenueReport(bookings, 'year', TODAY, TODAY);
        expect(r.buckets).toHaveLength(12);
        expect(r.buckets[11]).toMatchObject({ key: '2026-12', label: 'déc.', revenue: 280, bookings: 7 });
        expect(r.revenue).toBe(280);
    });

    test('période vide', () => {
        expect(revenueReport([], 'month', TODAY, TODAY)).toMatchObject({ revenue: 0, bookings: 0, averageTicket: 0 });
    });
});

describe('GET /api/pro/salon/:salonId/revenue', () => {
    const owner = () => `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;
    beforeEach(() => db.findBookings.mockClear());

    test('sans connexion → 401', async () => {
        const r = await request(server).get('/api/pro/salon/s1/revenue');
        expect(r.status).toBe(401);
    });

    test('autre salon → 401', async () => {
        const r = await request(server).get('/api/pro/salon/s2/revenue').set('Authorization', owner());
        expect(r.status).toBe(401);
    });

    test('période ou date invalide → 400', async () => {
        expect((await request(server).get('/api/pro/salon/s1/revenue?period=decade').set('Authorization', owner())).status).toBe(400);
        expect((await request(server).get('/api/pro/salon/s1/revenue?date=09.12.2026').set('Authorization', owner())).status).toBe(400);
    });

    test('mois : requête bornée à la période et la précédente', async () => {
        db.findBookings.mockResolvedValueOnce([bk('2026-12-03', 30), bk('2026-11-03', 10), bk('2026-12-04', 50, { status: 'cancelled' })]);
        const r = await request(server).get('/api/pro/salon/s1/revenue?period=month&date=2026-12-09').set('Authorization', owner());
        expect(r.status).toBe(200);
        expect(db.findBookings).toHaveBeenCalledWith({ salon: 's1', date: { $gte: '2026-11-01', $lte: '2026-12-31' } });
        expect(r.body.data).toMatchObject({ period: 'month', start: '2026-12-01', end: '2026-12-31', revenue: 30, previousRevenue: 10 });
    });

    test('un employé ne voit que son CA', async () => {
        const emp = `Bearer ${createToken({ employeeId: 'e1', salonId: 's1', role: 'employee' })}`;
        await request(server).get('/api/pro/salon/s1/revenue?period=day&date=2026-12-09').set('Authorization', emp);
        expect(db.findBookings.mock.calls[0][0]).toMatchObject({ employeeId: 'e1' });
    });
});

describe('stats : les RDV annulés ne comptent plus dans le CA', () => {
    test('GET /stats', async () => {
        db.findBookings.mockResolvedValue([bk('2026-12-01', 30), bk('2026-12-01', 99, { status: 'cancelled' })]);
        const r = await request(server).get('/api/pro/salon/s1/stats')
            .set('Authorization', `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`);
        expect(r.body.data.totalRevenue).toBe(30);
        db.findBookings.mockResolvedValue([]);
    });
});
