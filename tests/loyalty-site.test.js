/**
 * Site de la marque fidélité : fermé et caché de Google par défaut, nom modifiable
 * à un seul endroit, inscription à 29 CHF seulement une fois LOYALTY_SITE_LIVE=1.
 */
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_dummy';
process.env.RESEND_API_KEY = 're_dummy';
const mockCreate = jest.fn().mockResolvedValue({ id: 'cs_1', url: 'https://checkout.stripe.com/x' });
// Le vrai Stripe vérifie la signature ; ici l'événement est lu tel quel.
jest.mock('stripe', () => jest.fn(() => ({
    checkout: { sessions: { create: mockCreate } },
    webhooks: { constructEvent: raw => JSON.parse(raw) },
})));
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findOwnerByEmail: jest.fn().mockResolvedValue(null),
    findSalonBySlug: jest.fn().mockResolvedValue(null),
    findSalons: jest.fn().mockResolvedValue([]),
    createSalon: jest.fn(async s => ({ _id: 's1', ...s })),
    updateSalon: jest.fn().mockResolvedValue({}),
    addSalonLog: jest.fn().mockResolvedValue(),
    createOwner: jest.fn(async o => ({ _id: 'o1', ...o })),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
const mockSend = jest.fn().mockResolvedValue({ data: { id: 'm1' } });
jest.mock('resend', () => ({ Resend: jest.fn(() => ({ emails: { send: mockSend } })) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const email = require('../email');
const { server } = require('../server');
const { NAME, BASE, HOSTS, SITE } = require('../lib/loyalty-brand');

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
    expect(session.success_url).toBe(`${SITE}/merci`);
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

test('sur le domaine de la marque, l’accueil est son site ; ailleurs, celui de Kreno', async () => {
    for (const h of HOSTS) expect((await request(server).get('/').set('Host', h)).text).toContain('La fidélité, en un scan.');
    expect((await request(server).get('/').set('Host', 'kreno.ch')).text).not.toContain('La fidélité, en un scan.');
});

test('après le paiement, chaque marque envoie son e-mail de bienvenue', async () => {
    process.env.LOYALTY_SITE_LIVE = '1';
    const pay = metadata => request(server).post('/api/stripe/webhook').set('stripe-signature', 'x')
        .send({ type: 'checkout.session.completed', data: { object: { customer: 'c1', subscription: 'sub1', metadata } } });
    await signup();
    const metadata = mockCreate.mock.calls[0][0].metadata;
    expect((await pay(metadata)).status).toBe(200);
    expect(email.sendLoyaltyWelcomeEmail).toHaveBeenCalledWith('test@example.com', 'Test', 'Kebab Test', 14);
    expect(email.sendWelcomeEmail).not.toHaveBeenCalled();

    const { brand, ...kreno } = metadata;
    await pay(kreno);
    expect(email.sendWelcomeEmail).toHaveBeenCalledTimes(1);
    expect(email.sendLoyaltyWelcomeEmail).toHaveBeenCalledTimes(1);
});

test('e-mail de bienvenue : au nom de la marque, sans Kreno, noms échappés', async () => {
    await jest.requireActual('../email').sendLoyaltyWelcomeEmail('a@example.com', '<b>Léa</b>', 'Kebab Test');
    const m = mockSend.mock.calls[0][0];
    expect(m.from).toMatch(new RegExp(`^${NAME} <`));
    expect(m.subject + m.html).not.toMatch(/Kreno|<b>Léa/);
});

test('espace pro : au nom de la marque sur son domaine, inchangé sur celui de Kreno', async () => {
    const brand = await request(server).get('/pro').set('Host', HOSTS[0]);
    expect(brand.text).toContain(`<h1>${NAME}</h1>`);
    expect(brand.text).not.toMatch(/kreno/i);
    expect((await request(server).get('/merci').set('Host', HOSTS[0])).text).toContain('Votre compte est prêt.');
    const kreno = await request(server).get('/pro').set('Host', 'kreno.ch');
    expect(kreno.text).toBe(require('fs').readFileSync(require('path').join(__dirname, '../pro/index.html'), 'utf8'));
});
