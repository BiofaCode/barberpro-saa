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
    findSalonById: jest.fn().mockResolvedValue({ _id: 's1' }),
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
const { server, _test } = require('../server');
const { NAME, BASE, HOSTS, SITE, COMPANY, isLive } = require('../lib/loyalty-brand');

const signup = extra => request(server).post('/api/stripe/register-and-checkout')
    .send({ salonName: 'Kebab Test', ownerName: 'Test', email: 'test@example.com', password: 'secret1', sector: 'kebab', plan: 'fidelite', brand: 'loyalty', ...extra });

// Ouvrir demande la variable ET toutes les informations de l'éditeur.
const legal = { ...COMPANY };
const open = () => {
    process.env.LOYALTY_SITE_LIVE = '1';
    Object.assign(COMPANY, { address: 'Rue du Test 1, 1000 Lausanne', uid: 'CHE-000.000.000', responsible: 'Test Test' });
};
beforeEach(() => { jest.clearAllMocks(); delete process.env.LOYALTY_SITE_LIVE; Object.assign(COMPANY, legal); });
afterAll(() => { delete process.env.LOYALTY_SITE_LIVE; server.close(); });

test('fermé : page de maintenance, le vrai site seulement dans l’aperçu', async () => {
    for (const p of [BASE, `${BASE}/conditions`, `${BASE}/merci`]) {
        const res = await request(server).get(p);
        expect(res.text).toContain('arrive bientôt');
        expect(res.text).toContain('noindex');
        expect(res.text).not.toMatch(/\{\{/);
    }
    const preview = (await request(server).get(`${BASE}/apercu`)).text;
    expect(preview).toContain('La fidélité, en un scan.');
    expect(preview).toContain('noindex');
    expect(preview).toContain(`href="${BASE}/apercu/conditions"`);
    expect(preview).not.toMatch(/id="signup"|\{\{|<!--(SIGNUP|ROBOTS)/);
});

test('il manque une information légale : le site reste fermé', async () => {
    process.env.LOYALTY_SITE_LIVE = '1';
    expect((await request(server).get(BASE)).text).toContain('arrive bientôt');
    expect(isLive()).toBe(false); // l'inscription se ferme avec la même règle
    expect((await request(server).get(`${BASE}/apercu/mentions-legales`)).text).toContain('à compléter');
});

test('pages légales : complètes une fois le site ouvert', async () => {
    open();
    for (const p of ['conditions', 'confidentialite', 'mentions-legales']) {
        const res = await request(server).get(`/${p}`).set('Host', HOSTS[0]);
        expect({ p, status: res.status }).toEqual({ p, status: 200 });
        expect(res.text).not.toMatch(/à compléter|noindex|\{\{|<!--|undefined/);
    }
    expect((await request(server).get('/mentions-legales').set('Host', HOSTS[0])).text).toContain('CHE-000.000.000');
});

test("fermé : l'API refuse aussi, rien n'est créé", async () => {
    expect((await signup()).status).toBe(403);
    expect(db.createSalon).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
});

test('ouvert : formulaire, et paiement au nom de la marque', async () => {
    open();
    const page = await request(server).get(BASE);
    expect(page.text).toContain('id="signup"');
    expect(page.text).not.toContain('noindex');

    const res = await signup({ card: { mode: 'points', reward: 'Un menu offert', color: '#0F4C3A' } });
    expect(res.body.data.url).toBe('https://checkout.stripe.com/x');
    expect(db.createSalon.mock.calls[0][0]).toMatchObject({ sector: 'kebab', plan: 'fidelite', loyalty: { enabled: true, mode: 'points', cardStyle: 'color' } });
    const session = mockCreate.mock.calls[0][0];
    expect(session.line_items[0].price_data).toMatchObject({ unit_amount: 2900, currency: 'chf' });
    expect(JSON.stringify(session)).not.toContain('Kreno');
    expect(session.success_url).toBe(`${SITE}/merci`);
});

test('carte dessinée sur le site : elle suit à l’inscription, et une carte invalide ne bloque rien', () => {
    const kept = _test.loyaltyFromDraft({ mode: 'points', reward: 'Un menu offert', color: '#0F4C3A' });
    expect(kept).toMatchObject({
        enabled: true, setup: false, mode: 'points', rewards: [{ name: 'Un menu offert', points: 200 }],
        pointsRates: [{ perChf: 1 }], cardStyle: 'color',
    });
    expect(kept.cardColor.toLowerCase()).toBe('#0f4c3a');
    // Direct : la limite d'inscriptions par adresse ne laisse pas la place à un appel de plus.
    expect(_test.loyaltyFromDraft({ mode: 'x', reward: { $ne: 1 }, color: 'red' })).toMatchObject({ setup: true, mode: 'stamps', reward: 'Une prestation offerte', cardColor: '' });
});

test('ouvert : une autre formule est refusée, et Kreno garde ses pages', async () => {
    open();
    expect((await signup({ plan: 'pro' })).status).toBe(400);
    expect((await signup({ plan: 'pro', brand: undefined })).status).toBe(200);
    const session = mockCreate.mock.calls[0][0];
    expect(session.success_url).toContain('/saas/success.html');
    expect(session.line_items[0].price_data.product_data.description).toMatch(/^Kreno/);
});

test('fichiers du site : servis, et rien d’autre', async () => {
    for (const f of ['style.css', 'signup.js', 'logo.png', 'icon.png', 'qr.svg', 'logo.svg', 'maker.js', 'fonts/outfit-400.woff2', 'merci']) {
        expect({ f, status: (await request(server).get(`${BASE}/${f}`)).status }).toEqual({ f, status: 200 });
    }
    for (const f of ['inscription.html', 'legal.html', 'apercu/legal', 'constructor', '..%2Fserver.js']) {
        expect({ f, status: (await request(server).get(`${BASE}/${f}`)).status }).toEqual({ f, status: 404 });
    }
});

test('sur le domaine de la marque, l’accueil est son site ; ailleurs, celui de Kreno', async () => {
    open();
    for (const h of HOSTS) expect((await request(server).get('/').set('Host', h)).text).toContain('La fidélité, en un scan.');
    expect((await request(server).get('/').set('Host', 'kreno.ch')).text).not.toContain('La fidélité, en un scan.');
});

test('pages par métier : leur titre et leur exemple, cachées tant que le site est fermé', async () => {
    expect((await request(server).get(`${BASE}/institut`)).text).toContain('arrive bientôt');
    const draft = (await request(server).get(`${BASE}/apercu/institut`)).text;
    expect(draft).toContain('La fidélité pour votre institut.');
    expect(draft).toContain('noindex');
    open();
    for (const [page, shop] of [['restaurant', 'Kebab du Lac'], ['barbier', 'Barbier Nord'], ['institut', 'Institut Rosa']]) {
        const { text } = await request(server).get(`/${page}`).set('Host', HOSTS[0]);
        expect(text).toContain(`<link rel="canonical" href="${SITE}/${page}">`);
        expect(text).toContain(`<b>${shop}</b>`);
        expect(text).not.toMatch(/\{\{|noindex|<!--(STAGE|SIGNUP)/);
    }
});

test('après le paiement, chaque marque envoie son e-mail de bienvenue', async () => {
    open();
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
    open();
    const brand = await request(server).get('/pro').set('Host', HOSTS[0]);
    expect(brand.text).toContain(`<h1>${NAME}</h1>`);
    expect(brand.text).not.toMatch(/kreno/i);
    expect((await request(server).get('/merci').set('Host', HOSTS[0])).text).toContain('Votre compte est prêt.');
    const kreno = await request(server).get('/pro').set('Host', 'kreno.ch');
    expect(kreno.text).toBe(require('fs').readFileSync(require('path').join(__dirname, '../pro/index.html'), 'utf8'));
});
