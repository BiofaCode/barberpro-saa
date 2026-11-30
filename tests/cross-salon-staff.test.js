/**
 * Hotfix 30 nov. 2026: an owner of salon A must not delete, re-password or
 * re-schedule staff of salon B by putting B's staff id under A's salon URL.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonById: jest.fn().mockResolvedValue({ _id: 'A' }),
    findOwnerById: jest.fn(),
    findEmployeeById: jest.fn(),
    findOwners: jest.fn().mockResolvedValue([{ _id: 'oA1' }, { _id: 'oA2' }]),
    updateOwner: jest.fn(),
    updateEmployee: jest.fn(),
    deleteOwner: jest.fn(),
    deleteEmployee: jest.fn(),
    addSalonLog: jest.fn(),
    findSalons: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findBookings: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue() }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const { server, createToken } = require('../server');

const ownerA = `Bearer ${createToken({ ownerId: 'oA1', salonId: 'A', role: 'owner' })}`;

beforeEach(() => {
    jest.clearAllMocks();
    // oB / eB belong to salon B; oA2 / eA belong to salon A.
    db.findOwnerById.mockImplementation(async id => ({ oB: { _id: 'oB', salon: 'B' }, oA2: { _id: 'oA2', salon: 'A' } })[id] || null);
    db.findEmployeeById.mockImplementation(async id => ({ eB: { _id: 'eB', salon: 'B' }, eA: { _id: 'eA', salon: 'A' } })[id] || null);
});

describe('another salon staff is out of reach', () => {
    test('cannot reset the password of salon B owner', async () => {
        const res = await request(server).put('/api/pro/salon/A/employees/oB/password?role=owner')
            .set('Authorization', ownerA).send({ password: 'hijacked1' });
        expect(res.status).toBe(404);
        expect(db.updateOwner).not.toHaveBeenCalled();
    });

    test('cannot reset the password of salon B employee', async () => {
        const res = await request(server).put('/api/pro/salon/A/employees/eB/password')
            .set('Authorization', ownerA).send({ password: 'hijacked1' });
        expect(res.status).toBe(404);
        expect(db.updateEmployee).not.toHaveBeenCalled();
    });

    test('cannot delete salon B staff', async () => {
        expect((await request(server).delete('/api/pro/salon/A/employees/oB?role=owner').set('Authorization', ownerA)).status).toBe(404);
        expect((await request(server).delete('/api/pro/salon/A/employees/eB').set('Authorization', ownerA)).status).toBe(404);
        expect(db.deleteOwner).not.toHaveBeenCalled();
        expect(db.deleteEmployee).not.toHaveBeenCalled();
    });

    test('cannot change salon B employee hours', async () => {
        const res = await request(server).put('/api/pro/salon/A/employees/eB/hours')
            .set('Authorization', ownerA).send({ hours: { lundi: { open: '09:00', close: '18:00' } } });
        expect(res.status).toBe(404);
        expect(db.updateEmployee).not.toHaveBeenCalled();
    });
});

describe('own salon staff still works', () => {
    test('owner resets the password of an employee of the same salon', async () => {
        const res = await request(server).put('/api/pro/salon/A/employees/eA/password')
            .set('Authorization', ownerA).send({ password: 'newpass1' });
        expect(res.status).toBe(200);
        expect(db.updateEmployee).toHaveBeenCalledWith('eA', { password: 'newpass1' });
    });

    test('owner deletes a co-owner of the same salon', async () => {
        const res = await request(server).delete('/api/pro/salon/A/employees/oA2?role=owner').set('Authorization', ownerA);
        expect(res.status).toBe(200);
        expect(db.deleteOwner).toHaveBeenCalledWith('oA2');
    });
});
