/**
 * Catégories de clients : nouveau, fidèle, inactif 30/60/90 j, à risque.
 * Statut « Absent » (no_show), retard, et qui a annulé. Demandé par Da Cutzz (09.12.2026).
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonById: jest.fn().mockResolvedValue({ _id: 's1', name: 'Da Cutzz' }),
    findClients: jest.fn().mockResolvedValue([]),
    findClientById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBookingById: jest.fn(),
    updateBooking: jest.fn(async (id, u) => ({ _id: id, ...u })),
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
const { clientInsights, revenueReport } = _test;

afterAll(() => server.close());

const TODAY = '2026-12-09';
const bk = (date, extra = {}) => ({ date, price: 30, status: 'completed', client: 'c1', ...extra });
const owner = () => `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;

describe('clientInsights', () => {
    test('aucun RDV → aucune catégorie', () => {
        expect(clientInsights([], TODAY)).toMatchObject({ visits: 0, segments: [], lastVisit: null });
    });

    test('nouveau client : premier RDV il y a moins de 30 jours', () => {
        expect(clientInsights([bk('2026-11-25')], TODAY).segments).toEqual(['new']);
        // premier RDV à venir (pas encore venu) → nouveau aussi
        expect(clientInsights([bk('2026-12-15', { status: 'confirmed' })], TODAY).segments).toEqual(['new']);
        expect(clientInsights([bk('2026-10-01'), bk('2026-12-20', { status: 'confirmed' })], TODAY).segments).toEqual([]);
    });

    test('fidèle : 5 visites sur 12 mois', () => {
        const dates = ['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'];
        const r = clientInsights(dates.map(d => bk(d)), TODAY);
        expect(r.segments).toContain('loyal');
        expect(r.visitsLastYear).toBe(5);
        // visites de plus d'un an ne comptent pas
        expect(clientInsights(['2025-01-01', '2025-02-01', '2025-03-01', '2025-04-01', '2026-12-01'].map(d => bk(d)), TODAY).segments).not.toContain('loyal');
    });

    test('inactif : jours depuis la dernière visite, sauf s\'il a un RDV à venir', () => {
        const r = clientInsights([bk('2026-09-01')], TODAY);
        expect(r.segments).toContain('inactive');
        expect(r.inactiveDays).toBe(99);
        expect(clientInsights([bk('2026-11-20')], TODAY).segments).not.toContain('inactive');
        const withNext = clientInsights([bk('2026-09-01'), bk('2026-12-12', { status: 'confirmed' })], TODAY);
        expect(withNext.segments).not.toContain('inactive');
        expect(withNext.nextBooking).toBe('2026-12-12');
    });

    test('à risque : annulations du client, absences, retards', () => {
        const cancels = [bk('2026-10-01', { status: 'cancelled', cancelledBy: 'client' }), bk('2026-11-01', { status: 'cancelled', cancelledBy: 'client' }), bk('2026-12-01')];
        expect(clientInsights(cancels, TODAY)).toMatchObject({ cancellations: 2, riskReasons: ['2 annulations'] });
        expect(clientInsights(cancels, TODAY).segments).toContain('at_risk');
        // annulé par le salon → ne compte pas
        const bySalon = cancels.map(b => ({ ...b, cancelledBy: b.cancelledBy && 'salon' }));
        expect(clientInsights(bySalon, TODAY).segments).not.toContain('at_risk');
        const noShow = clientInsights([bk('2026-11-01', { status: 'no_show' }), bk('2026-12-01')], TODAY);
        expect(noShow).toMatchObject({ noShows: 1, visits: 1, riskReasons: ['1 absence'] });
        const late = clientInsights([bk('2026-11-01', { late: true }), bk('2026-12-01', { late: true })], TODAY);
        expect(late.riskReasons).toEqual(['2 retards']);
    });
});

describe('statut « Absent »', () => {
    test('un RDV absent ne compte pas dans le CA', () => {
        const r = revenueReport([bk('2026-12-08'), bk('2026-12-08', { status: 'no_show' })], 'day', '2026-12-08', TODAY);
        expect(r.revenue).toBe(30);
    });

    test('PUT status no_show et late acceptés', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'b1', salon: 's1', status: 'confirmed', date: '2026-12-08', time: '10:00' });
        const r = await request(server).put('/api/pro/salon/s1/bookings/b1').set('Authorization', owner()).send({ status: 'no_show', late: true });
        expect(r.status).toBe(200);
        expect(db.updateBooking).toHaveBeenLastCalledWith('b1', { status: 'no_show', late: true });
    });

    test('annulation par le salon → cancelledBy: salon', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'b1', salon: 's1', status: 'confirmed', date: '2030-12-08', time: '10:00' });
        await request(server).put('/api/pro/salon/s1/bookings/b1').set('Authorization', owner()).send({ status: 'cancelled' });
        expect(db.updateBooking).toHaveBeenLastCalledWith('b1', { status: 'cancelled', cancelledBy: 'salon' });
    });
});

describe('GET /clients renvoie les catégories', () => {
    test('liste triée avec insights', async () => {
        db.findClients.mockResolvedValueOnce([{ _id: 'c2', name: 'Zoé', salon: 's1' }, { _id: 'c1', name: 'Adam', salon: 's1' }]);
        db.findBookings.mockResolvedValueOnce([bk('2026-01-05'), bk('2026-02-05', { client: 'c2', status: 'no_show' })]);
        const r = await request(server).get('/api/pro/salon/s1/clients').set('Authorization', owner());
        expect(r.status).toBe(200);
        expect(r.body.data.map(c => c.name)).toEqual(['Adam', 'Zoé']);
        expect(r.body.data[0].insights.segments).toContain('inactive');
        expect(r.body.data[1].insights.noShows).toBe(1);
    });
});
