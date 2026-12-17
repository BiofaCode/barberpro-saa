/**
 * « Mes rendez-vous » on the salon site: cancel after signing in with the email code.
 *
 * Regression (17 déc. 2026, Da Cutzz): the client signed in with the code,
 * clicked « Annuler » then OK, and nothing was cancelled. The page called the
 * cancel route without any proof (no cancelToken), so the server refused with
 * 403, and the list refresh reused the single-use code.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    findBookingById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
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
const email = require('../email');
const { server } = require('../server');

const SALON = { _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', active: true, services: [], hours: {} };
const OTHER_SALON = { _id: 's2', slug: 'autre', name: 'Autre', active: true, services: [], hours: {} };
const inDays = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const booking = over => ({
    _id: 'b'.repeat(24), salon: 's1', clientName: 'Biofa', clientEmail: 'Client@Mail.ch',
    serviceName: 'Coupe', date: inDays(3), time: '10:00', duration: 30, price: 30,
    status: 'confirmed', cancelToken: 'f'.repeat(32), adminNotes: 'interne', ...over,
});

let ip = 0;
// Ask for a code, read it from the email mock, verify it: returns the response.
async function signIn(addr = 'client@mail.ch', slug = 'dacutzz') {
    const xff = `10.77.0.${++ip}`;
    await request(server).post(`/api/salon/${slug}/my-bookings/otp`).set('X-Forwarded-For', xff).send({ email: addr });
    const code = email.sendOTPEmail.mock.calls.at(-1)[1];
    return request(server).post(`/api/salon/${slug}/my-bookings`).set('X-Forwarded-For', xff).send({ email: addr, code });
}
const cancel = (token, id = 'b'.repeat(24), slug = 'dacutzz') => {
    const r = request(server).put(`/api/salon/${slug}/bookings/${id}/cancel`).send({});
    return token ? r.set('X-Client-Token', token) : r;
};

beforeEach(() => {
    jest.clearAllMocks();
    db.findSalonBySlug.mockImplementation(async s => (s === 'dacutzz' ? SALON : s === 'autre' ? OTHER_SALON : null));
    db.findSalonById.mockResolvedValue(SALON);
    db.findBookings.mockResolvedValue([booking()]);
    db.findBookingById.mockResolvedValue(booking());
});

test('the code sign-in returns a pass and only the fields the list shows', async () => {
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(typeof res.body.clientToken).toBe('string');
    expect(res.body.data[0]).not.toHaveProperty('cancelToken');
    expect(res.body.data[0]).not.toHaveProperty('adminNotes');
    expect(res.body.data[0]).toMatchObject({ serviceName: 'Coupe', status: 'confirmed' });
});

test('a signed-in client cancels their booking: status cancelled, salon and client told', async () => {
    const { body } = await signIn();
    const res = await cancel(body.clientToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(db.updateBooking).toHaveBeenCalledWith('b'.repeat(24), expect.objectContaining({ status: 'cancelled', cancelledBy: 'client' }));
    expect(email.sendCancellationConfirmation).toHaveBeenCalled();
    expect(email.sendCancellationAlertToOwner).toHaveBeenCalled();
});

test('the list refreshes with the pass, without a new code', async () => {
    const { body } = await signIn();
    db.findBookings.mockResolvedValue([booking({ status: 'cancelled' })]);
    const res = await request(server).get('/api/salon/dacutzz/my-bookings').set('X-Client-Token', body.clientToken);
    expect(res.status).toBe(200);
    expect(res.body.data[0].status).toBe('cancelled');
    expect(db.findBookings).toHaveBeenLastCalledWith({ salon: 's1', clientEmail: 'client@mail.ch' });
});

test('the freed slot: availability only counts confirmed/pending bookings', async () => {
    db.findSalonBySlug.mockResolvedValue({ ...SALON, services: [{ name: 'Coupe', price: 30, duration: 30, active: true }] });
    db.findBookings.mockResolvedValue([]);
    await request(server).get(`/api/salon/dacutzz/available-slots?date=${inDays(3)}&service=Coupe`);
    const queries = db.findBookings.mock.calls.map(c => c[0]).filter(q => q && q.date);
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) expect(q.status).toEqual({ $in: ['confirmed', 'pending'] });
});

test('without proof, cancelling is refused with a clear message', async () => {
    const res = await cancel(null);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/code/);
    expect(db.updateBooking).not.toHaveBeenCalled();
});

test('a client cannot cancel someone else\'s booking', async () => {
    const { body } = await signIn('autre@mail.ch');
    const res = await cancel(body.clientToken);
    expect(res.status).toBe(403);
    expect(db.updateBooking).not.toHaveBeenCalled();
});

test('a pass from another salon does not work here', async () => {
    const { body } = await signIn('client@mail.ch', 'autre');
    const res = await cancel(body.clientToken);
    expect(res.status).toBe(403);
    expect(db.updateBooking).not.toHaveBeenCalled();
});

test('a tampered pass is refused', async () => {
    const { body } = await signIn('autre@mail.ch');
    const [payload, sig] = body.clientToken.split('.');
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    data.email = 'client@mail.ch';
    const forged = `${Buffer.from(JSON.stringify(data)).toString('base64url')}.${sig}`;
    expect((await cancel(forged)).status).toBe(403);
});

test('a past booking cannot be cancelled online, with a clear message', async () => {
    db.findBookingById.mockResolvedValue(booking({ date: inDays(-2) }));
    const { body } = await signIn();
    const res = await cancel(body.clientToken);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/déjà passé/);
    expect(db.updateBooking).not.toHaveBeenCalled();
});

test('an already cancelled booking says so', async () => {
    db.findBookingById.mockResolvedValue(booking({ status: 'cancelled' }));
    const { body } = await signIn();
    const res = await cancel(body.clientToken);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/déjà annulé/);
});

test('the email link (cancelToken) still works', async () => {
    const res = await request(server).put(`/api/salon/dacutzz/bookings/${'b'.repeat(24)}/cancel`).send({ token: 'f'.repeat(32) });
    expect(res.status).toBe(200);
});
