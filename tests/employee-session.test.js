/**
 * Employee tokens are revoked once the employee is deleted, deactivated or
 * moved to another salon (security audit, Dec 2026).
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    employeeSessionValid: jest.fn(),
    findOwnerById: jest.fn(),
    findEmployeeById: jest.fn(),
    updateOwner: jest.fn(),
    updateEmployee: jest.fn(),
    findSalonById: jest.fn().mockResolvedValue({ _id: 's1', name: 'Demo' }),
    addSalonLog: jest.fn(),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findBookings: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue({}) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const { server, createToken } = require('../server');

const url = '/api/pro/account/delete-request';
const empAuth = `Bearer ${createToken({ employeeId: 'e1', salonId: 's1', role: 'employee' })}`;
beforeEach(() => {
    jest.clearAllMocks();
    db.findEmployeeById.mockResolvedValue({ _id: 'e1', name: 'Yanis', email: 'yanis@salon.ch' });
});

test('an existing, active employee keeps access', async () => {
    db.employeeSessionValid.mockResolvedValue(true);
    const res = await request(server).post(url).set('Authorization', empAuth).send({});
    expect(res.status).toBe(200);
    expect(db.employeeSessionValid).toHaveBeenCalledWith('e1', 's1');
});

test('a deleted or deactivated employee is rejected (401)', async () => {
    db.employeeSessionValid.mockResolvedValue(false);
    const res = await request(server).post(url).set('Authorization', empAuth).send({});
    expect(res.status).toBe(401);
    expect(db.updateEmployee).not.toHaveBeenCalled();
});

test('a revoked token does not break public routes', async () => {
    db.employeeSessionValid.mockResolvedValue(false);
    const res = await request(server).get('/api/health').set('Authorization', empAuth);
    expect(res.status).toBe(200);
});

test('a database error does not log employees out', async () => {
    db.employeeSessionValid.mockRejectedValue(new Error('timeout'));
    const res = await request(server).post(url).set('Authorization', empAuth).send({});
    expect(res.status).toBe(200);
});

test('owner tokens are not checked against employees', async () => {
    db.findOwnerById.mockResolvedValue({ _id: 'o1', name: 'Emma', email: 'emma@salon.ch' });
    const res = await request(server).post(url)
        .set('Authorization', `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`).send({});
    expect(res.status).toBe(200);
    expect(db.employeeSessionValid).not.toHaveBeenCalled();
});
