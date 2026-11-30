/**
 * Intégration de la nuit (#69 + #70 + #72) : points apparus en combinant les branches.
 * - webhook : la résolution DNS utilisée pour la connexion refuse les IP internes
 *   (protection DNS rebinding entre la vérification et l'envoi) ;
 * - horaires d'un membre : un seul contrôle d'appartenance au salon, propriétaire compris.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findOwnerById: jest.fn().mockResolvedValue(null),
    findEmployeeById: jest.fn().mockResolvedValue(null),
    updateOwner: jest.fn(),
    updateEmployee: jest.fn(),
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

const dns = require('dns');
const request = require('supertest');
const db = require('../db');
const { server, createToken, _test } = require('../server');

const lookup = (host, opts) => new Promise((resolve, reject) =>
    _test.webhookLookup(host, opts, (err, addr, family) => err ? reject(err) : resolve({ addr, family })));

describe('webhookLookup (DNS rebinding)', () => {
    afterEach(() => jest.restoreAllMocks());
    const fakeDns = addrs => jest.spyOn(dns, 'lookup').mockImplementation((h, o, cb) => cb(null, addrs));

    test('adresse publique : connexion autorisée sur l\'IP vérifiée', async () => {
        fakeDns([{ address: '93.184.216.34', family: 4 }]);
        await expect(lookup('hooks.example.com', {})).resolves.toEqual({ addr: '93.184.216.34', family: 4 });
    });

    test('options.all : renvoie la liste vérifiée', async () => {
        fakeDns([{ address: '93.184.216.34', family: 4 }]);
        await expect(lookup('hooks.example.com', { all: true })).resolves.toEqual({ addr: [{ address: '93.184.216.34', family: 4 }] });
    });

    test.each([
        [[{ address: '127.0.0.1', family: 4 }]],
        [[{ address: '169.254.169.254', family: 4 }]],
        [[{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }]],
        [[{ address: '::1', family: 6 }]],
        [[]],
    ])('le nom pointe (au moment de la connexion) vers %j → refusé', async addrs => {
        fakeDns(addrs);
        await expect(lookup('rebind.example.com', {})).rejects.toMatchObject({ code: 'EWEBHOOKPRIVATE' });
    });

    test('envoi réel : la connexion passe par ce contrôle (localhost refusé avant tout envoi)', async () => {
        await expect(_test.postWebhook('https://localhost/hook', '{}', {})).rejects.toMatchObject({ code: 'EWEBHOOKPRIVATE' });
    });

    test('délai ABSOLU de 5 s : un serveur qui répond au compte-gouttes est coupé', async () => {
        jest.useFakeTimers();
        const { EventEmitter } = require('events');
        const fakeReq = Object.assign(new EventEmitter(), { end: jest.fn(), destroy: jest.fn() });
        jest.spyOn(require('https'), 'request').mockReturnValue(fakeReq);
        const p = _test.postWebhook('https://hooks.example.com/x', '{}', {});
        // De l'« activité » ne repousse pas l'échéance (contrairement à req.setTimeout).
        jest.advanceTimersByTime(4000); fakeReq.emit('socket', {});
        jest.advanceTimersByTime(1001);
        await expect(p).rejects.toThrow('timeout');
        expect(fakeReq.destroy).toHaveBeenCalled();
        jest.useRealTimers();
    });

    test('réponse : seul le code est lu, le corps est jeté', async () => {
        const { EventEmitter } = require('events');
        const fakeReq = Object.assign(new EventEmitter(), { end: jest.fn(), destroy: jest.fn() });
        const fakeRes = { statusCode: 204, destroy: jest.fn() };
        jest.spyOn(require('https'), 'request').mockImplementation((u, o, cb) => { setImmediate(() => cb(fakeRes)); return fakeReq; });
        await expect(_test.postWebhook('https://hooks.example.com/x', '{}', {})).resolves.toBe(204);
        expect(fakeRes.destroy).toHaveBeenCalled();
    });

    test('erreur DNS propagée', async () => {
        jest.spyOn(dns, 'lookup').mockImplementation((h, o, cb) => cb(Object.assign(new Error('nx'), { code: 'ENOTFOUND' })));
        await expect(lookup('nx.example.com', {})).rejects.toMatchObject({ code: 'ENOTFOUND' });
    });
});

describe('PUT /employees/:empId/hours — appartenance au salon', () => {
    const HOURS = { tuesday: { open: '09:45', close: '18:00', closed: false } };
    const ownerA = `Bearer ${createToken({ ownerId: 'oA', salonId: 'sA', role: 'owner' })}`;
    beforeEach(() => {
        jest.clearAllMocks();
        db.findSalonById.mockResolvedValue({ _id: 'sA', name: 'A' });
        db.findOwnerById.mockResolvedValue(null);
        db.findEmployeeById.mockResolvedValue(null);
    });
    const put = id => request(server).put(`/api/pro/salon/sA/employees/${id}/hours`).set('Authorization', ownerA).send({ hours: HOURS });

    test('propriétaire du salon : horaires sur sa fiche propriétaire', async () => {
        db.findOwnerById.mockResolvedValue({ _id: 'oA', salon: 'sA' });
        expect((await put('oA')).status).toBe(200);
        expect(db.updateOwner).toHaveBeenCalledWith('oA', { hours: HOURS });
        expect(db.updateEmployee).not.toHaveBeenCalled();
    });

    test('employé du salon : horaires sur sa fiche employé', async () => {
        db.findEmployeeById.mockResolvedValue({ _id: 'eA', salon: 'sA' });
        expect((await put('eA')).status).toBe(200);
        expect(db.updateEmployee).toHaveBeenCalledWith('eA', { hours: HOURS });
    });

    test.each([
        ['propriétaire', 'findOwnerById'],
        ['employé', 'findEmployeeById'],
    ])('%s d\'un AUTRE salon → 404, rien modifié', async (_, fn) => {
        db[fn].mockResolvedValue({ _id: 'xB', salon: 'sB' });
        expect((await put('xB')).status).toBe(404);
        expect(db.updateOwner).not.toHaveBeenCalled();
        expect(db.updateEmployee).not.toHaveBeenCalled();
    });
});

describe('Da Cutzz (barbier seul = propriétaire, horaires sur sa fiche, grille 45 min)', () => {
    // Format enregistré par le portail pro (🕐 Mon équipe) : { open: bool, openTime, closeTime }
    const d = (a, b) => ({ open: true, openTime: a, closeTime: b });
    const OWNER_HOURS = {
        lundi: { open: false }, mardi: d('09:45', '18:00'), mercredi: d('09:45', '19:30'),
        jeudi: d('09:00', '19:30'), vendredi: d('09:00', '19:00'), samedi: d('08:15', '17:15'), dimanche: { open: false },
    };
    const SALON = { _id: 'sD', slug: 'dacutzz', name: 'Da Cutzz', active: true, hours: { mardi: { open: '09:00', close: '19:00' } }, services: [] };
    const divio = { _id: 'oD', hours: OWNER_HOURS };
    // 2026-12-08 = mardi … 2026-12-12 = samedi, 2026-12-07 = lundi
    test.each([
        ['2026-12-08', '09:45', null], ['2026-12-08', '17:15', null], ['2026-12-08', '17:30', 'hours'], ['2026-12-08', '09:00', 'hours'],
        ['2026-12-09', '18:45', null], ['2026-12-10', '09:00', null], ['2026-12-11', '18:15', null],
        ['2026-12-12', '08:15', null], ['2026-12-12', '16:30', null], ['2026-12-12', '17:00', 'hours'],
        ['2026-12-07', '10:00', 'closed'], ['2026-12-13', '10:00', 'closed'],
    ])('%s %s (45 min) → %s', (date, time, expected) => {
        expect(_test.openingHoursError(SALON, divio, date, time, 45)).toBe(expected);
    });

    test('page publique : propriétaire avec horaires {} → horaires du salon (pas « fermé tous les jours »)', async () => {
        db.findSalonBySlug.mockResolvedValue(SALON);
        db.findOwners.mockResolvedValue([{ _id: 'oD', salon: 'sD', name: 'Divio', hours: {} }]);
        db.findEmployees.mockResolvedValue([]);
        const res = await request(server).get('/api/salon/dacutzz');
        expect(res.status).toBe(200);
        expect(res.body.data.employees[0]).toMatchObject({ _id: 'oD', isOwner: true, hours: SALON.hours });
    });
});
