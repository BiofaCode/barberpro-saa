/**
 * Public salon page: reviews show "Prénom N.", never the client's full name.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue() }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const { server, _test: { publicReviewName } } = require('../server');

test('publicReviewName keeps the first name and the initial of the last name', () => {
    expect(publicReviewName('Sophie Dubois')).toBe('Sophie D.');
    expect(publicReviewName('  marc   de la tour ')).toBe('Marc T.');
    expect(publicReviewName('Jean-Pierre Müller')).toBe('Jean-Pierre M.');
    expect(publicReviewName('Inès')).toBe('Inès');
    expect(publicReviewName('')).toBe('');
    expect(publicReviewName(undefined)).toBe('');
});

test('GET /api/salon/:slug sends shortened names only', async () => {
    db.findSalonBySlug.mockResolvedValue({ _id: 's1', slug: 'demo', name: 'Demo', active: true, services: [] });
    db.findBookings.mockResolvedValue([
        { reviewed: true, reviewApproved: true, reviewRating: 5, reviewComment: 'Top', clientName: 'Sophie Dubois', clientEmail: 'sophie@example.com', reviewDate: '2026-12-01' },
    ]);
    const res = await request(server).get('/api/salon/demo');
    expect(res.status).toBe(200);
    const reviews = res.body.data.approvedReviews;
    expect(reviews).toHaveLength(1);
    expect(reviews[0].clientName).toBe('Sophie D.');
    expect(JSON.stringify(res.body)).not.toContain('Dubois');
});
