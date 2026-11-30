/**
 * Security audit, second pass (30 nov. 2026):
 * cross-salon IDOR on member/booking/client/block/review ids, password hash
 * leaks, NoSQL operator injection, mass assignment, cancel-link data leak,
 * webhook SSRF.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    findBookingById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    deleteBlock: jest.fn(),
    findOrCreateClient: jest.fn().mockResolvedValue({ _id: 'c1' }),
    createBooking: jest.fn(async b => ({ _id: 'b'.repeat(24), ...b })),
    updateBooking: jest.fn(async (id, u) => ({ _id: id, ...u })),
    findOwnerByEmail: jest.fn().mockResolvedValue(null),
    findOwnerBySalon: jest.fn().mockResolvedValue(null),
    findOwnerById: jest.fn().mockResolvedValue(null),
    findEmployeeByEmail: jest.fn().mockResolvedValue(null),
    findEmployeeById: jest.fn().mockResolvedValue(null),
    findClientById: jest.fn().mockResolvedValue(null),
    updateClient: jest.fn(),
    updateOwner: jest.fn(),
    updateEmployee: jest.fn(),
    deleteOwner: jest.fn(),
    deleteEmployee: jest.fn(),
    createEmployee: jest.fn(async e => ({ _id: 'e9', ...e })),
    countEmployees: jest.fn().mockResolvedValue(0),
    countClients: jest.fn().mockResolvedValue(0),
    updateSalon: jest.fn(async (id, u) => ({ _id: id, ...u })),
    addSalonLog: jest.fn(),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
    ownerToJSON: o => { const { password, ...r } = o; return r; },
    employeeToJSON: e => { const { password, ...r } = e; return r; },
}));
jest.mock('../email', () => {
    const fns = {};
    return new Proxy({}, { get: (_, k) => (fns[k] ||= jest.fn().mockResolvedValue({ success: true })) });
});
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const email = require('../email');
const { server, createToken } = require('../server');

const SALON_A = { _id: 'sA', slug: 'salon-a', name: 'A', active: true, adminNotes: 'interne', branding: { primaryColor: '#111111' },
    services: [{ _id: 'svc1', name: 'Coupe', price: 30, duration: 30, active: true }], hours: {} };
const ownerA = `Bearer ${createToken({ ownerId: 'oA', salonId: 'sA', role: 'owner' })}`;
const empA = `Bearer ${createToken({ employeeId: 'eA', salonId: 'sA', role: 'employee' })}`;
const tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);

beforeEach(() => {
    jest.clearAllMocks();
    db.findSalonById.mockResolvedValue(SALON_A);
    db.findSalonBySlug.mockResolvedValue(SALON_A);
    db.findOwnerById.mockResolvedValue(null);
    db.findEmployeeById.mockResolvedValue(null);
    db.findClientById.mockResolvedValue(null);
    db.findBlocks.mockResolvedValue([]);
    db.findOwners.mockResolvedValue([]);
    db.findEmployees.mockResolvedValue([]);
    db.findOwnerByEmail.mockResolvedValue(null);
    db.findEmployeeByEmail.mockResolvedValue(null);
});

describe('cross-salon IDOR: an id from salon B is refused in salon A routes', () => {
    test('cannot reset the password of another salon\'s owner (account takeover)', async () => {
        db.findOwnerById.mockResolvedValue({ _id: 'oB', salon: 'sB' });
        const res = await request(server).put('/api/pro/salon/sA/employees/oB/password?role=owner')
            .set('Authorization', ownerA).send({ password: 'hacked123' });
        expect(res.status).toBe(404);
        expect(db.updateOwner).not.toHaveBeenCalled();
    });

    test('cannot reset the password of another salon\'s employee', async () => {
        db.findEmployeeById.mockResolvedValue({ _id: 'eB', salon: 'sB' });
        const res = await request(server).put('/api/pro/salon/sA/employees/eB/password')
            .set('Authorization', ownerA).send({ password: 'hacked123' });
        expect(res.status).toBe(404);
        expect(db.updateEmployee).not.toHaveBeenCalled();
    });

    test('can still reset the password of an own employee', async () => {
        db.findEmployeeById.mockResolvedValue({ _id: 'e1', salon: 'sA' });
        const res = await request(server).put('/api/pro/salon/sA/employees/e1/password')
            .set('Authorization', ownerA).send({ password: 'nouveau123' });
        expect(res.status).toBe(200);
        expect(db.updateEmployee).toHaveBeenCalledWith('e1', { password: 'nouveau123' });
    });

    test('cannot delete another salon\'s employee or owner', async () => {
        db.findEmployeeById.mockResolvedValue({ _id: 'eB', salon: 'sB' });
        let res = await request(server).delete('/api/pro/salon/sA/employees/eB').set('Authorization', ownerA);
        expect(res.status).toBe(404);
        db.findOwnerById.mockResolvedValue({ _id: 'oB', salon: 'sB' });
        db.findOwners.mockResolvedValue([{ _id: 'oA' }, { _id: 'oA2' }]);
        res = await request(server).delete('/api/pro/salon/sA/employees/oB?role=owner').set('Authorization', ownerA);
        expect(res.status).toBe(404);
        expect(db.deleteEmployee).not.toHaveBeenCalled();
        expect(db.deleteOwner).not.toHaveBeenCalled();
    });

    test('cannot change another salon\'s employee hours', async () => {
        db.findEmployeeById.mockResolvedValue({ _id: 'eB', salon: 'sB' });
        const res = await request(server).put('/api/pro/salon/sA/employees/eB/hours')
            .set('Authorization', ownerA).send({ hours: { lundi: { open: '09:00', close: '18:00' } } });
        expect(res.status).toBe(404);
        expect(db.updateEmployee).not.toHaveBeenCalled();
    });

    test('owner hours are saved on the owner (bookable staff)', async () => {
        db.findOwnerById.mockResolvedValue({ _id: 'oA', salon: 'sA' });
        const hours = { lundi: { open: '10:00', close: '18:00' } };
        const res = await request(server).put('/api/pro/salon/sA/employees/oA/hours').set('Authorization', ownerA).send({ hours });
        expect(res.status).toBe(200);
        expect(db.updateOwner).toHaveBeenCalledWith('oA', { hours });
    });

    test('cannot delete another salon\'s block', async () => {
        db.findBlocks.mockResolvedValue([{ _id: 'blk', salonId: 'sB' }]);
        const res = await request(server).delete('/api/pro/salon/sA/blocks/blk').set('Authorization', ownerA);
        expect(res.status).toBe(404);
        expect(db.deleteBlock).not.toHaveBeenCalled();
    });

    test('can delete an own block', async () => {
        db.findBlocks.mockResolvedValue([{ _id: 'blk', salonId: 'sA' }]);
        const res = await request(server).delete('/api/pro/salon/sA/blocks/blk').set('Authorization', ownerA);
        expect(res.status).toBe(200);
        expect(db.deleteBlock).toHaveBeenCalledWith('blk');
    });

    test('cannot write notes on another salon\'s client', async () => {
        db.findClientById.mockResolvedValue({ _id: 'cB', salon: 'sB' });
        const res = await request(server).put('/api/pro/salon/sA/clients/cB/notes').set('Authorization', ownerA).send({ notes: 'x' });
        expect(res.status).toBe(404);
        expect(db.updateClient).not.toHaveBeenCalled();
    });

    test('cannot moderate another salon\'s review', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'bB', salon: 'sB', reviewed: true });
        const res = await request(server).put('/api/pro/salon/sA/reviews/bB/moderate').set('Authorization', ownerA).send({ approved: true });
        expect(res.status).toBe(404);
        expect(db.updateBooking).not.toHaveBeenCalled();
    });

    test('an employee cannot modify a colleague\'s booking', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'b1', salon: 'sA', employeeId: 'eOther', status: 'confirmed' });
        const res = await request(server).put('/api/pro/salon/sA/bookings/b1').set('Authorization', empA).send({ status: 'cancelled' });
        expect(res.status).toBe(403);
        expect(db.updateBooking).not.toHaveBeenCalled();
    });

    test('an employee can still update his own booking', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'b1', salon: 'sA', employeeId: 'eA', status: 'confirmed' });
        const res = await request(server).put('/api/pro/salon/sA/bookings/b1').set('Authorization', empA).send({ status: 'completed' });
        expect(res.status).toBe(200);
    });
});

describe('data leakage', () => {
    test('salon + bootstrap never send password hashes nor admin notes', async () => {
        db.findEmployees.mockResolvedValue([{ _id: 'e1', salon: 'sA', name: 'Léo', password: '$2a$10$hash' }]);
        for (const path of ['/api/pro/salon/sA', '/api/pro/salon/sA/bootstrap']) {
            const res = await request(server).get(path).set('Authorization', empA);
            expect(res.status).toBe(200);
            expect(res.text).not.toContain('$2a$10$hash');
            expect(res.text).not.toContain('interne');
        }
    });

    test('the public cancel link does not expose the salon\'s internal data', async () => {
        db.findBookings.mockResolvedValue([{ _id: 'b1', salon: 'sA', clientName: 'Jean', date: '2030-01-01', time: '09:00', status: 'confirmed' }]);
        db.findSalonById.mockResolvedValue({ ...SALON_A, subscription: { stripeCustomerId: 'cus_SECRET' }, smsSettings: { ownerPhone: '+41790000000' } });
        const res = await request(server).get('/api/cancel-token/' + 'f'.repeat(32));
        expect(res.status).toBe(200);
        expect(res.body.data.salon.name).toBe('A');
        expect(res.body.data.booking.clientName).toBe('Jean');
        expect(res.text).not.toMatch(/cus_SECRET|\+41790000000|interne/);
    });

    test('the public review lookup does not return the client name', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'b1', salon: 'sA', clientName: 'Jean Secret', serviceName: 'Coupe', date: '2030-01-01' });
        const res = await request(server).get('/api/review/b1');
        expect(res.status).toBe(200);
        expect(res.text).not.toContain('Jean Secret');
    });
});

describe('NoSQL operator injection / type confusion', () => {
    test('a booking with object fields stores plain strings only', async () => {
        const res = await request(server).post('/api/salon/salon-a/book').send({
            clientName: 'Jean', clientEmail: { $ne: '' }, clientPhone: { $gt: '' },
            serviceName: 'Coupe', date: tomorrow(), time: '10:00', employeeId: { $ne: null },
        });
        expect(res.status).toBe(201);
        const client = db.findOrCreateClient.mock.calls[0][1];
        expect(typeof client.email).toBe('string');
        expect(typeof client.phone).toBe('string');
        const saved = db.createBooking.mock.calls[0][0];
        expect(saved.employeeId).toBeNull();
    });

    test('login with an object e-mail is a clean 400', async () => {
        const res = await request(server).post('/api/pro/login').send({ email: { $ne: '' }, password: 'x' });
        expect(res.status).toBe(400);
        expect(db.findOwnerByEmail).not.toHaveBeenCalled();
    });

    test('a booking never e-mails a member of another salon', async () => {
        db.findEmployeeById.mockResolvedValue({ _id: 'eB', salon: 'sB', email: 'victim@b.ch' });
        await request(server).post('/api/salon/salon-a/book').send({
            clientName: 'Spam', serviceName: 'Coupe', date: tomorrow(), time: '11:00', employeeId: 'eB',
        });
        await new Promise(r => setTimeout(r, 20));
        expect(email.sendEmployeeBookingNotification).not.toHaveBeenCalled();
    });

    test('"__proto__" is not an SMS pack', async () => {
        const res = await request(server).post('/api/pro/sms/buy').set('Authorization', ownerA).send({ pack: '__proto__' });
        expect(res.status).toBe(400);
    });
});

describe('mass assignment / shape validation', () => {
    test('branding colours must be hex', async () => {
        await request(server).put('/api/pro/salon/sA/branding').set('Authorization', ownerA)
            .send({ primaryColor: 'red" onmouseover="alert(1)', accentColor: '#abcdef' });
        const { branding } = db.updateSalon.mock.calls[0][1];
        expect(branding.primaryColor).toBe('#111111');
        expect(branding.accentColor).toBe('#abcdef');
    });

    test('a colour typed without # in the app is accepted', async () => {
        await request(server).put('/api/pro/salon/sA/branding').set('Authorization', ownerA)
            .send({ primaryColor: 'ff66c4' });
        const { branding } = db.updateSalon.mock.calls[0][1];
        expect(branding.primaryColor).toBe('#ff66c4');
    });

    test('closed dates must be a list of dates', async () => {
        let res = await request(server).put('/api/pro/salon/sA').set('Authorization', ownerA).send({ closedDates: 'oops' });
        expect(res.status).toBe(400);
        res = await request(server).put('/api/pro/salon/sA/closed-dates').set('Authorization', ownerA)
            .send([{ start: '2030-12-24', end: '2030-12-26', reason: 'Noël' }]);
        expect(res.status).toBe(200);
        expect(db.updateSalon).toHaveBeenCalledWith('sA', { closedDates: [{ start: '2030-12-24', end: '2030-12-26', reason: 'Noël' }] });
    });

    test('employees cannot edit closed dates', async () => {
        const res = await request(server).put('/api/pro/salon/sA/closed-dates').set('Authorization', empA).send([]);
        expect(res.status).toBe(403);
    });

    test('a service update cannot change its id', async () => {
        const res = await request(server).put('/api/pro/salon/sA/services/svc1').set('Authorization', ownerA).send({ _id: 'other', price: 35 });
        expect(res.status).toBe(200);
        const { services } = db.updateSalon.mock.calls[0][1];
        expect(services[0]).toMatchObject({ _id: 'svc1', price: 35 });
    });

    test('an employee cannot be created with an e-mail already in use', async () => {
        db.findOwnerByEmail.mockResolvedValue({ _id: 'oB', salon: 'sB' });
        const res = await request(server).post('/api/pro/salon/sA/employees').set('Authorization', ownerA)
            .send({ name: 'X', email: 'boss@b.ch', password: 'secret12' });
        expect(res.status).toBe(409);
        expect(db.createEmployee).not.toHaveBeenCalled();
    });
});

describe('webhook SSRF guard', () => {
    const premium = { ...SALON_A, subscription: { plan: 'premium' }, webhooks: [] };
    test.each([
        'https://127.0.0.1/x', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/x',
        'https://10.0.0.5/x', 'https://localhost/x', 'https://foo.internal/x', 'https://8.8.8.8:8443/x',
    ])('refuses %s', async url => {
        db.findSalonById.mockResolvedValue(premium);
        const res = await request(server).post('/api/pro/salon/sA/webhooks').set('Authorization', ownerA).send({ url });
        expect(res.status).toBe(400);
        expect(db.updateSalon).not.toHaveBeenCalled();
    });

    test('accepts a public IP', async () => {
        db.findSalonById.mockResolvedValue(premium);
        const res = await request(server).post('/api/pro/salon/sA/webhooks').set('Authorization', ownerA).send({ url: 'https://8.8.8.8/hook' });
        expect(res.status).toBe(201);
    });
});
