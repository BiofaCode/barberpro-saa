/**
 * E-mail « après la prestation » (retour de Da Cutzz, déc. 2026) :
 * expéditeur au nom du salon, Reply-To, bouton vers le formulaire d'avis Google.
 * Réglage par salon : un salon sans réglage garde l'e-mail d'avant.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonById: jest.fn(),
    findOwnerById: jest.fn(),
    updateSalon: jest.fn(),
    addSalonLog: jest.fn().mockResolvedValue(),
    findBookings: jest.fn().mockResolvedValue([]),
    updateBooking: jest.fn().mockResolvedValue({}),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue({ id: 'em_1', from: 'x', replyTo: null })) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const request = require('supertest');
const db = require('../db');
const email = require('../email');
const { server, createToken, _test } = require('../server');
const settingsLib = require('../lib/email-settings');

afterAll(() => server.close());

const owner = () => `Bearer ${createToken({ ownerId: 'o1', salonId: 's1', role: 'owner' })}`;
const employee = () => `Bearer ${createToken({ employeeId: 'e1', salonId: 's1', role: 'employee' })}`;
const GOOGLE = 'https://g.page/r/CdaCutzz123/review';

let current;
beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.RESEND_VERIFIED_DOMAINS;
    process.env.RESEND_FROM_EMAIL = 'noreply@kreno.ch';
    current = { _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', email: 'dacutzz@gmail.com' };
    db.findSalonById.mockImplementation(async () => current);
    db.updateSalon.mockImplementation(async (id, upd) => (current = { ...current, ...upd }));
    db.findOwnerById.mockResolvedValue({ _id: 'o1', name: 'Divio', email: 'divio@example.ch' });
});

describe('expéditeur', () => {
    test('sans réglage : rien ne change (expéditeur d\'avant)', () => {
        expect(settingsLib.salonSender({ name: 'Autre salon', email: 'a@b.ch' })).toBeNull();
        expect(settingsLib.senderFields({ name: 'Autre salon' }, 'Kreno <noreply@kreno.ch>')).toEqual({ from: 'Kreno <noreply@kreno.ch>' });
    });

    test('nom du salon + adresse Kreno vérifiée + Reply-To du salon', () => {
        process.env.RESEND_FROM_EMAIL = 'Osmo <noreply@kreno.ch>'; // nom éventuel ignoré, seule l'adresse compte
        const s = { ...current, emailSettings: { senderName: 'Da Cutzz' } };
        expect(settingsLib.senderFields(s, 'legacy')).toEqual({ from: 'Da Cutzz <noreply@kreno.ch>', replyTo: 'dacutzz@gmail.com' });
    });

    test('adresse du salon en From seulement si son domaine est vérifié chez Resend', () => {
        const s = { ...current, email: 'info@dacutzz.ch', emailSettings: { senderName: 'Da Cutzz' } };
        expect(settingsLib.salonSender(s).from).toBe('Da Cutzz <noreply@kreno.ch>');
        process.env.RESEND_VERIFIED_DOMAINS = 'kreno.ch, dacutzz.ch';
        expect(settingsLib.senderFields(s, 'legacy')).toEqual({ from: 'Da Cutzz <info@dacutzz.ch>' });
    });

    test('pas d\'injection d\'en-tête dans le nom', () => {
        expect(settingsLib.cleanSenderName('Da Cutzz\r\nBcc: x <a@b>')).toBe('Da Cutzz Bcc x ab');
    });
});

describe('lien d\'avis Google', () => {
    test.each([
        [GOOGLE, GOOGLE],
        ['ChIJN1t_tDeuEmsRUsoyG83frY4', 'https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4'],
        ['search.google.com/local/writereview?placeid=ChIJabc', 'https://search.google.com/local/writereview?placeid=ChIJabc'],
        ['', ''],
    ])('%s accepté', (input, out) => expect(settingsLib.normalizeGoogleReviewUrl(input)).toBe(out));

    test.each(['https://evil.com/g.page', 'javascript:alert(1)', 'https://google.xy.ch/r', 'https://g.page.evil.io/r'])('%s refusé', (input) => {
        expect(settingsLib.normalizeGoogleReviewUrl(input)).toBeNull();
    });
});

describe('réglages (portail / app)', () => {
    test('un employé ne peut pas les changer', async () => {
        const r = await request(server).put('/api/pro/salon/s1/email-settings').set('Authorization', employee()).send({ senderName: 'X' });
        expect(r.status).toBe(403);
    });

    test('lien non Google refusé', async () => {
        const r = await request(server).put('/api/pro/salon/s1/email-settings').set('Authorization', owner()).send({ googleReviewUrl: 'https://evil.com' });
        expect(r.status).toBe(400);
        expect(db.updateSalon).not.toHaveBeenCalled();
    });

    test('enregistrés sur le salon seulement, avec aperçu de l\'expéditeur', async () => {
        const r = await request(server).put('/api/pro/salon/s1/email-settings').set('Authorization', owner())
            .send({ senderName: 'Da Cutzz', googleReviewUrl: GOOGLE });
        expect(r.status).toBe(200);
        expect(db.updateSalon).toHaveBeenCalledWith('s1', { emailSettings: { senderName: 'Da Cutzz', replyTo: '', googleReviewUrl: GOOGLE } });
        expect(r.body.data.preview).toEqual({ from: 'Da Cutzz <noreply@kreno.ch>', replyTo: 'dacutzz@gmail.com', ownAddress: false });
        const g = await request(server).get('/api/pro/salon/s1/email-settings').set('Authorization', owner());
        expect(g.body.data).toMatchObject({ senderName: 'Da Cutzz', googleReviewUrl: GOOGLE });
    });

    test('e-mail de test envoyé au propriétaire avec le bouton Google', async () => {
        current.emailSettings = { senderName: 'Da Cutzz', googleReviewUrl: GOOGLE };
        const r = await request(server).post('/api/pro/salon/s1/email-settings/test').set('Authorization', owner());
        expect(r.status).toBe(200);
        expect(r.body.data).toMatchObject({ to: 'divio@example.ch', reviewUrl: GOOGLE, google: true });
        const [booking, salon, url, opts] = email.sendReviewRequestEmail.mock.calls[0];
        expect(booking.clientEmail).toBe('divio@example.ch');
        expect(salon.name).toBe('Da Cutzz');
        expect(url).toBe(GOOGLE);
        expect(opts).toEqual({ google: true });
    });
});

describe('envoi automatique après la prestation', () => {
    const past = { _id: 'b1', salon: 's1', clientEmail: 'client@example.ch', clientName: 'Nico', date: '2026-01-05', time: '10:00', duration: 30, status: 'completed', cancelToken: 'tok' };

    test('lien Google configuré → le bouton y mène directement', async () => {
        current.emailSettings = { senderName: 'Da Cutzz', googleReviewUrl: GOOGLE };
        db.findBookings.mockResolvedValueOnce([past]);
        jest.useFakeTimers({ now: new Date('2026-01-05T15:00:00'), doNotFake: ['nextTick', 'setImmediate'] });
        try { await _test.sendPendingReviewRequests(); } finally { jest.useRealTimers(); }
        expect(email.sendReviewRequestEmail).toHaveBeenCalledWith(past, current, GOOGLE, { google: true });
        expect(db.updateBooking).toHaveBeenCalledWith('b1', { reviewEmailSent: true });
    });

    test('sans lien Google → page d\'avis Kreno comme avant', async () => {
        db.findBookings.mockResolvedValueOnce([past]);
        jest.useFakeTimers({ now: new Date('2026-01-05T15:00:00'), doNotFake: ['nextTick', 'setImmediate'] });
        try { await _test.sendPendingReviewRequests(); } finally { jest.useRealTimers(); }
        expect(email.sendReviewRequestEmail.mock.calls[0][2]).toMatch(/\/review\/b1\?t=tok$/);
        expect(email.sendReviewRequestEmail.mock.calls[0][3]).toEqual({ google: false });
    });
});

describe('contenu de l\'e-mail (Resend simulé)', () => {
    test('From « Da Cutzz », Reply-To du salon, bouton Google', async () => {
        jest.isolateModules(() => {
            jest.unmock('../email');
            const sent = [];
            jest.doMock('resend', () => ({ Resend: class { constructor() { this.emails = { send: async (p) => { sent.push(p); return { data: { id: 'em_42' }, error: null }; } }; } } }));
            process.env.RESEND_API_KEY = 're_test';
            const realEmail = require('../email');
            global.__sent = sent;
            global.__send = realEmail.sendReviewRequestEmail;
        });
        const salon = { ...current, emailSettings: { senderName: 'Da Cutzz', googleReviewUrl: GOOGLE } };
        const res = await global.__send({ clientName: 'Nico Rossi', clientEmail: 'client@example.ch', serviceName: 'Dégradé', date: '2026-12-20' }, salon, GOOGLE, { google: true });
        delete process.env.RESEND_API_KEY;
        expect(res).toEqual({ id: 'em_42', from: 'Da Cutzz <noreply@kreno.ch>', replyTo: 'dacutzz@gmail.com' });
        const p = global.__sent[0];
        expect(p).toMatchObject({ from: 'Da Cutzz <noreply@kreno.ch>', replyTo: 'dacutzz@gmail.com', to: 'client@example.ch' });
        expect(p.html).toContain(`href="${GOOGLE}"`);
        expect(p.html).toContain('Laisser un avis sur Google');
    });
});
