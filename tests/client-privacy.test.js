/**
 * Audit du 23.12.2026, avant l'envoi des premières cartes de fidélité :
 *  - réserver avec le numéro d'un autre client envoyait le lien de sa carte ;
 *  - « Lea@Mail.ch » et « lea@mail.ch » étaient deux personnes ;
 *  - un rappel était noté « envoyé » même si l'envoi avait échoué ;
 *  - le motif d'une absence (« Médecin ») était lisible par tous.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    findClientById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    findOrCreateClient: jest.fn(),
    createBooking: jest.fn(async b => ({ _id: 'b1', ...b })),
    updateBooking: jest.fn().mockResolvedValue({}),
    consumeSmsCredit: jest.fn().mockResolvedValue(true),
    refundSmsCredit: jest.fn().mockResolvedValue(),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => new Proxy({ SMS_PACKS: {} }, { get: (t, k) => (k in t ? t[k] : (t[k] = jest.fn().mockResolvedValue({ success: true }))) }));

const request = require('supertest');
const db = require('../db');
const email = require('../email');
const sms = require('../sms');
const { sameEmail } = require('../lib/email-match');
const { server, createToken, _test } = require('../server');

const SALON = {
    _id: 's1', slug: 'demo', name: 'Demo', active: true, subscription: { plan: 'pro' },
    services: [{ name: 'Coupe', price: 40, duration: 30, active: true }],
    loyalty: { enabled: true, stampsRequired: 10, reward: 'Coupe offerte' },
};
const DATE = '2030-12-12';
const flush = () => new Promise(r => setTimeout(r, 20));
let ip = 0;
const book = extra => request(server).post('/api/salon/demo/book').set('X-Forwarded-For', `10.7.0.${++ip}`)
    .send({ clientName: 'Léa', serviceName: 'Coupe', date: DATE, time: '10:00', ...extra });
const cardSent = () => email.sendBookingConfirmation.mock.calls[0][4];

beforeEach(() => {
    jest.clearAllMocks();
    db.findSalonBySlug.mockResolvedValue(SALON);
    db.findSalonById.mockResolvedValue(SALON);
    db.findBookings.mockResolvedValue([]);
    db.findBlocks.mockResolvedValue([]);
    db.findOrCreateClient.mockResolvedValue({ _id: 'c1' });
});
afterEach(() => jest.useRealTimers());
afterAll(() => server.close());

describe('carte de fidélité dans l\'e-mail de confirmation', () => {
    test('numéro d\'un autre client : confirmation sans sa carte', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', name: 'Jean', email: 'jean@mail.ch', phone: '079 123 45 67' });
        expect((await book({ clientEmail: 'autre@mail.ch', clientPhone: '079 123 45 67' })).status).toBe(201);
        await flush();
        expect(email.sendBookingConfirmation).toHaveBeenCalledTimes(1);
        expect(cardSent()).toBeNull();
    });

    test('fiche sans adresse : pas de carte non plus', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', name: 'Jean', email: '', phone: '079 123 45 67' });
        await book({ clientEmail: 'autre@mail.ch', clientPhone: '079 123 45 67' });
        await flush();
        expect(cardSent()).toBeNull();
    });

    test('le client lui-même reçoit sa carte, majuscules ou non', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', name: 'Léa', email: 'Lea@Mail.ch' });
        await book({ clientEmail: 'lea@mail.CH' });
        await flush();
        expect(cardSent()).toEqual(expect.objectContaining({ url: expect.stringContaining('/fidelite/c1/') }));
    });

    test('RDV ajouté par le salon : la carte part toujours', async () => {
        db.findClientById.mockResolvedValue({ _id: 'c1', name: 'Jean', email: '' });
        await request(server).post('/api/pro/salon/s1/bookings')
            .set('Authorization', `Bearer ${createToken({ role: 'owner', salonId: 's1' })}`)
            .send({ clientName: 'Jean', clientEmail: 'jean@mail.ch', date: DATE, time: '11:00' });
        await flush();
        expect(cardSent()).toEqual(expect.objectContaining({ url: expect.any(String) }));
    });
});

describe('même adresse e-mail', () => {
    test('enregistrée en minuscules', async () => {
        await book({ clientEmail: ' Lea@Mail.ch ' });
        expect(db.createBooking).toHaveBeenCalledWith(expect.objectContaining({ clientEmail: 'lea@mail.ch' }));
        expect(db.findOrCreateClient).toHaveBeenCalledWith('s1', expect.objectContaining({ email: 'lea@mail.ch' }));
    });

    test('retrouve les anciennes fiches, et seulement cette adresse', () => {
        const { $regex, $options } = sameEmail('lea.m+1@mail.ch');
        const re = new RegExp($regex, $options);
        expect(re.test('Lea.M+1@Mail.ch')).toBe(true);
        for (const other of ['leaxm+1@mail.ch', 'xlea.m+1@mail.ch', 'lea.m+1@mail.ch.fr', '']) expect(re.test(other)).toBe(false);
    });
});

describe('rappel de RDV', () => {
    const due = extra => {
        jest.useFakeTimers({ now: new Date('2030-12-11T10:00:00+01:00'), doNotFake: ['nextTick', 'setImmediate'] });
        db.findBookings.mockImplementation(async q => (q.date === DATE ? [{ _id: 'r1', salon: 's1', date: DATE, time: '10:00', ...extra }] : []));
        return _test.sendPendingReminders();
    };

    test('e-mail en échec : pas noté envoyé, donc nouvel essai', async () => {
        email.sendReminderEmail.mockResolvedValueOnce({ error: 'panne' });
        await due({ clientEmail: 'a@b.ch' });
        expect(db.updateBooking).not.toHaveBeenCalled();
    });

    test('e-mail en échec mais SMS parti : noté envoyé, pas de doublon', async () => {
        db.findSalonById.mockResolvedValue({ ...SALON, smsSettings: { clientReminder: true } });
        email.sendReminderEmail.mockResolvedValueOnce({ error: 'panne' });
        await due({ clientEmail: 'a@b.ch', clientPhone: '079' });
        expect(sms.sendSMSReminder).toHaveBeenCalledTimes(1);
        expect(db.updateBooking).toHaveBeenCalledWith('r1', { reminderSent: true });
    });

    test('client sans e-mail ni téléphone : noté, rien à envoyer', async () => {
        await due({});
        expect(db.updateBooking).toHaveBeenCalledWith('r1', { reminderSent: true });
    });
});

describe('motif d\'absence', () => {
    test('absent des heures libres publiques', async () => {
        db.findBlocks.mockResolvedValue([{ startTime: '14:00', endTime: '15:00', reason: 'Médecin' }]);
        const res = await request(server).get(`/api/salon/demo/available-slots?date=${DATE}`);
        expect(res.body.data.blockedSlots).toEqual([{ start: '14:00', duration: 60 }]);
    });

    test('absent de la fiche publique du salon', async () => {
        db.findSalonBySlug.mockResolvedValue({
            ...SALON, closedDates: [{ start: DATE, end: DATE, reason: 'Opération' }],
            openDates: [{ date: DATE, open: true, openTime: '10:00', closeTime: '16:00', reason: 'Rattrapage' }],
        });
        const res = await request(server).get('/api/salon/demo');
        expect(res.body.data.closedDates).toEqual([{ start: DATE, end: DATE }]);
        expect(JSON.stringify(res.body)).not.toMatch(/Opération|Rattrapage|reason/);
    });
});
