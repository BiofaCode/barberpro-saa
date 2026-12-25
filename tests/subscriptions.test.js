/**
 * Abonnements des salons : inscription reprise, statut après paiement,
 * parrainage, changement chez Stripe, suppression d'un salon.
 */
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_dummy';
process.env.ADMIN_PASSWORD = 'admin-test';

const mockStripe = {
    checkout: { sessions: { create: jest.fn(), retrieve: jest.fn(), expire: jest.fn() } },
    subscriptions: { cancel: jest.fn() },
    customers: { createBalanceTransaction: jest.fn() },
    webhooks: { constructEvent: raw => JSON.parse(raw) },
};
jest.mock('stripe', () => jest.fn(() => mockStripe));
const mockSalons = new Map();
const mockOwners = new Map();
jest.mock('../db', () => {
    const at = (o, path) => path.split('.').reduce((v, k) => v?.[k], o);
    return {
        connectDB: jest.fn(), seedIfEmpty: jest.fn(),
        addSalonLog: jest.fn().mockResolvedValue(),
        findSalonBySlug: jest.fn().mockResolvedValue(null),
        findSalonById: jest.fn(async id => mockSalons.get(id) || null),
        findSalons: jest.fn(async q => [...mockSalons.values()].filter(s => Object.entries(q).every(([k, v]) => at(s, k) === v))),
        createSalon: jest.fn(async s => { const salon = { _id: 'new', ...s }; mockSalons.set('new', salon); return salon; }),
        updateSalon: jest.fn(async (id, updates) => {
            const salon = structuredClone(mockSalons.get(id));
            for (const [path, v] of Object.entries(updates)) {
                const keys = path.split('.');
                const last = keys.pop();
                keys.reduce((o, k) => (o[k] = o[k] || {}), salon)[last] = v;
            }
            mockSalons.set(id, salon);
            return salon;
        }),
        deleteSalon: jest.fn(async id => { mockSalons.delete(id); }),
        findOwnerByEmail: jest.fn(async e => [...mockOwners.values()].find(o => o.email === e) || null),
        findOwnerById: jest.fn(async id => mockOwners.get(id) || null),
        findOwners: jest.fn(async q => [...mockOwners.values()].filter(o => o.salon === q.salon)),
        createOwner: jest.fn(async o => { const owner = { _id: 'onew', ...o }; mockOwners.set('onew', owner); return owner; }),
        comparePassword: jest.fn(async (o, p) => o.password === p),
    };
});
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const email = require('../email');
const { server, createToken } = require('../server');

const { sessions } = mockStripe.checkout;
const sub = id => mockSalons.get(id).subscription;
const webhook = (type, object, previous) => request(server).post('/api/stripe/webhook').set('stripe-signature', 'x')
    .send({ type, data: { object, ...(previous ? { previous_attributes: previous } : {}) } });
const invoice = extra => webhook('invoice.payment_succeeded', { customer: 'cus1', billing_reason: 'subscription_cycle', total: 5900, amount_paid: 5900, currency: 'chf', ...extra });
let ip = 0;
const signup = extra => request(server).post('/api/stripe/register-and-checkout').set('X-Forwarded-For', `10.0.0.${++ip}`)
    .send({ salonName: 'Salon Test', ownerName: 'Test', email: 'test@example.com', password: 'secret1', plan: 'pro', ...extra });
const resume = body => request(server).post('/api/stripe/resume-checkout')
    .set('Authorization', `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`).send(body || {});

const put = (id, subscription, extra) => mockSalons.set(id, { _id: id, slug: id, name: id, active: true, subscription, ...extra });
const pending = extra => {
    put('s1', { plan: 'pro', price: 59, status: 'pending_payment', checkoutSessionId: 'cs_old', ...extra }, { active: false });
    mockOwners.set('o1', { _id: 'o1', salon: 's1', name: 'Test', email: 'test@example.com', password: 'secret1' });
};
const paying = (status, extra) => put('s1', { plan: 'pro', price: 59, status, stripeCustomerId: 'cus1', stripeSubscriptionId: 'sub1' }, extra);

beforeEach(() => {
    jest.clearAllMocks();
    mockSalons.clear();
    mockOwners.clear();
    sessions.create.mockResolvedValue({ id: 'cs_new', url: 'https://checkout.stripe.com/new' });
    sessions.retrieve.mockResolvedValue({ id: 'cs_old', status: 'open' });
    sessions.expire.mockResolvedValue({});
    mockStripe.subscriptions.cancel.mockResolvedValue({});
    mockStripe.customers.createBalanceTransaction.mockResolvedValue({});
});
afterAll(() => server.close());

describe('inscription abandonnée', () => {
    test('même e-mail, même mot de passe : retour au paiement, sans second salon', async () => {
        pending();
        const res = await signup({ plan: 'starter' });
        expect(res.body.data.url).toBe('https://checkout.stripe.com/new');
        expect(db.createSalon).not.toHaveBeenCalled();
        expect(sessions.expire).toHaveBeenCalledWith('cs_old');
        expect(sub('s1')).toMatchObject({ plan: 'starter', price: 39, status: 'pending_payment', checkoutSessionId: 'cs_new' });
        expect(sessions.create.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(3900);
    });

    test('mauvais mot de passe : rien ne bouge', async () => {
        pending();
        expect((await signup({ password: 'autre-chose' })).status).toBe(400);
        expect(sessions.create).not.toHaveBeenCalled();
    });

    test('un salon déjà actif ne peut pas repasser au paiement', async () => {
        pending({ status: 'trial' });
        expect((await signup()).status).toBe(400);
        expect((await resume()).status).toBe(409);
        expect(sessions.create).not.toHaveBeenCalled();
    });

    test("depuis l'Espace Pro : connexion exigée, formule modifiable", async () => {
        pending();
        expect((await request(server).post('/api/stripe/resume-checkout').send({})).status).toBe(401);
        expect((await resume({ plan: 'gratuit' })).status).toBe(400);
        expect((await resume({ plan: 'fidelite' })).body.data.url).toBe('https://checkout.stripe.com/new');
        expect(sub('s1')).toMatchObject({ plan: 'fidelite', price: 29 });
        expect(mockSalons.get('s1').loyalty).toBeTruthy();
    });

    test('déjà payé mais confirmation perdue : activé, sans second abonnement', async () => {
        pending();
        sessions.retrieve.mockResolvedValue({ id: 'cs_old', status: 'complete', customer: 'cus1', subscription: 'sub1', metadata: { salonId: 's1', plan: 'pro' } });
        expect((await resume()).body.data).toEqual({ active: true, url: '/pro' });
        expect(sessions.create).not.toHaveBeenCalled();
        expect(sub('s1')).toMatchObject({ status: 'trial', stripeSubscriptionId: 'sub1' });
    });

    test("l'ancienne page de paiement ne se ferme pas : on n'en ouvre pas une deuxième", async () => {
        pending();
        sessions.expire.mockRejectedValue(new Error('panne'));
        expect((await resume()).status).toBe(502);
        expect(sessions.create).not.toHaveBeenCalled();
    });
});

describe('statut', () => {
    test("fin d'essai payée ou carte remise en ordre : actif, avec les SMS du mois", async () => {
        for (const status of ['trial', 'past_due']) {
            paying(status);
            await invoice();
            expect(sub('s1').status).toBe('active');
            expect(mockSalons.get('s1').smsCredits).toBe(200);
        }
    });

    test("la facture à 0 du début d'essai ne change rien", async () => {
        paying('trial');
        await invoice({ billing_reason: 'subscription_create', total: 0, amount_paid: 0 });
        expect(sub('s1').status).toBe('trial');
    });

    test('mois offert (payé par le crédit) : actif, avec ses SMS', async () => {
        paying('past_due');
        await invoice({ amount_paid: 0 });
        expect(sub('s1').status).toBe('active');
        expect(mockSalons.get('s1').smsCredits).toBe(200);
    });

    test('confirmation de paiement reçue deux fois : un salon payant ne repasse pas en essai', async () => {
        paying('active');
        await webhook('checkout.session.completed', { customer: 'cus1', subscription: 'sub1', metadata: { salonId: 's1', plan: 'pro' } });
        expect(sub('s1').status).toBe('active');
        expect(email.sendWelcomeEmail).not.toHaveBeenCalled();
    });

    test('changement de formule chez Stripe : suivi ; prix négocié : gardé', async () => {
        const update = (unit_amount, previous) => webhook('customer.subscription.updated', { id: 'sub1', status: 'active', items: { data: [{ price: { unit_amount } }] } }, previous);
        paying('active');
        await update(8900, { items: {} });
        expect(sub('s1')).toMatchObject({ plan: 'premium', price: 89, stripeCustomerId: 'cus1' });
        paying('active');
        await update(3900, { status: 'trialing' });
        expect(sub('s1')).toMatchObject({ plan: 'pro', price: 59 });
        await update(4500, { items: {} });
        expect(sub('s1')).toMatchObject({ plan: 'pro', price: 45 });
    });

    test('résiliation prévue puis retirée', async () => {
        paying('active');
        await webhook('customer.subscription.updated', { id: 'sub1', status: 'active', cancel_at: 1800000000 }, {});
        expect(sub('s1')).toMatchObject({ status: 'active', cancelAt: new Date(1800000000000).toISOString() });
        await webhook('customer.subscription.updated', { id: 'sub1', status: 'active', cancel_at: null }, {});
        expect(sub('s1').cancelAt).toBeNull();
    });
});

describe('parrainage', () => {
    beforeEach(() => {
        paying('trial', { referral: { code: 'FILS22', referredBy: 'PERE22', rewardGranted: false } });
        put('p1', { plan: 'premium', price: 89, status: 'active', stripeCustomerId: 'cusP' }, { referral: { code: 'PERE22' } });
        mockOwners.set('op', { _id: 'op', salon: 'p1', name: 'Parrain', email: 'p@example.com' });
    });

    test("au premier vrai paiement après l'essai : un mois du parrain, une seule fois", async () => {
        await invoice();
        await invoice();
        expect(mockStripe.customers.createBalanceTransaction).toHaveBeenCalledTimes(1);
        expect(mockStripe.customers.createBalanceTransaction).toHaveBeenCalledWith('cusP', expect.objectContaining({ amount: -8900 }), { idempotencyKey: 'referral-s1' });
        expect(email.sendReferralRewardEmail).toHaveBeenCalledTimes(1);
    });

    test("Stripe en panne : pas d'e-mail, nouvel essai au paiement suivant", async () => {
        mockStripe.customers.createBalanceTransaction.mockRejectedValueOnce(new Error('panne'));
        await invoice();
        expect(email.sendReferralRewardEmail).not.toHaveBeenCalled();
        await invoice();
        expect(email.sendReferralRewardEmail).toHaveBeenCalledTimes(1);
    });

    test("30 jours d'essai seulement avec un code qui existe", async () => {
        await signup({ email: 'a@example.com', referralCode: 'pere22' });
        await signup({ email: 'b@example.com', referralCode: 'FAUX99' });
        expect(sessions.create.mock.calls.map(c => c[0].subscription_data.trial_period_days)).toEqual([30, 14]);
    });
});

describe("suppression d'un salon par l'admin", () => {
    const remove = async () => {
        const { body } = await request(server).post('/api/admin/login').send({ password: 'admin-test' });
        return request(server).delete('/api/admin/salons/s1').set('Authorization', `Bearer ${body.token || body.data?.token}`);
    };

    test("l'abonnement s'arrête avant la suppression", async () => {
        paying('active');
        expect((await remove()).status).toBe(200);
        expect(mockStripe.subscriptions.cancel).toHaveBeenCalledWith('sub1');
        expect(mockSalons.has('s1')).toBe(false);
    });

    test('Stripe refuse : le salon reste ; abonnement déjà disparu : il part', async () => {
        paying('active');
        mockStripe.subscriptions.cancel.mockRejectedValueOnce(new Error('panne'));
        expect((await remove()).status).toBe(502);
        expect(mockSalons.has('s1')).toBe(true);
        mockStripe.subscriptions.cancel.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'resource_missing' }));
        expect((await remove()).status).toBe(200);
        expect(mockSalons.has('s1')).toBe(false);
    });
});
