/**
 * Site de la marque fidélité : fermé et caché de Google par défaut, nom modifiable
 * à un seul endroit, inscription à 29 CHF seulement une fois LOYALTY_SITE_LIVE=1.
 */
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
const mockCreate = jest.fn().mockResolvedValue({ id: 'cs_1', url: 'https://checkout.stripe.com/x' });
jest.mock('stripe', () => jest.fn(() => ({ checkout: { sessions: { create: mockCreate } } })));
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findOwnerByEmail: jest.fn().mockResolvedValue(null),
    findSalonBySlug: jest.fn().mockResolvedValue(null),
    findSalons: jest.fn().mockResolvedValue([]),
    createSalon: jest.fn(async s => ({ _id: 's1', ...s })),
    createOwner: jest.fn(async o => ({ _id: 'o1', ...o })),
}));
jest.mock('../email', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue() }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const { server } = require('../server');
const { NAME, BASE } = require('../lib/loyalty-brand');

const signup = extra => request(server).post('/api/stripe/register-and-checkout')
    .send({ salonName: 'Kebab Test', ownerName: 'Test', email: 'test@example.com', password: 'secret1', sector: 'kebab', plan: 'fidelite', brand: 'loyalty', ...extra });

beforeEach(() => { jest.clearAllMocks(); delete process.env.LOYALTY_SITE_LIVE; });
afterAll(() => { delete process.env.LOYALTY_SITE_LIVE; server.close(); });

test('fermé : page visible mais noindex, sans formulaire', async () => {
    const res = await request(server).get(BASE);
    expect(res.status).toBe(200);
    expect(res.text).toContain('noindex');
    expect(res.text).toContain('Ouverture bientôt');
    expect(res.text).not.toContain('id="signup"');
    expect(res.text).not.toMatch(/\{\{|<!--(SIGNUP|ROBOTS)/);
    expect(res.text).toContain(NAME);
});

test("fermé : l'API refuse aussi, rien n'est créé", async () => {
    expect((await signup()).status).toBe(403);
    expect(db.createSalon).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
});

test('ouvert : formulaire, et paiement au nom de la marque', async () => {
    process.env.LOYALTY_SITE_LIVE = '1';
    const page = await request(server).get(BASE);
    expect(page.text).toContain('id="signup"');
    expect(page.text).not.toContain('noindex');

    const res = await signup();
    expect(res.body.data.url).toBe('https://checkout.stripe.com/x');
    expect(db.createSalon.mock.calls[0][0]).toMatchObject({ sector: 'kebab', plan: 'fidelite', loyalty: { enabled: true } });
    const session = mockCreate.mock.calls[0][0];
    expect(session.line_items[0].price_data).toMatchObject({ unit_amount: 2900, currency: 'chf' });
    expect(JSON.stringify(session)).not.toContain('Kreno');
    expect(session.success_url).toMatch(new RegExp(`${BASE}/merci$`));
});

test('ouvert : une autre formule est refusée, et Kreno garde ses pages', async () => {
    process.env.LOYALTY_SITE_LIVE = '1';
    expect((await signup({ plan: 'pro' })).status).toBe(400);
    expect((await signup({ plan: 'pro', brand: undefined })).status).toBe(200);
    const session = mockCreate.mock.calls[0][0];
    expect(session.success_url).toContain('/saas/success.html');
    expect(session.line_items[0].price_data.product_data.description).toMatch(/^Kreno/);
});

test('fichiers du site : servis, et rien d’autre', async () => {
    for (const f of ['style.css', 'signup.js', 'logo.png', 'icon.png', 'qr.svg', 'merci']) {
        expect({ f, status: (await request(server).get(`${BASE}/${f}`)).status }).toEqual({ f, status: 200 });
    }
    for (const f of ['inscription.html', 'constructor', '..%2Fserver.js']) {
        expect({ f, status: (await request(server).get(`${BASE}/${f}`)).status }).toEqual({ f, status: 404 });
    }
});
