/**
 * Go-live Da Cutzz (Divio, barbier seul = le propriétaire) — flux métier.
 *
 * Régressions couvertes :
 *  - le serveur acceptait un RDV en ligne hors horaires, un jour fermé
 *    (lundi/dimanche) ou à une heure déjà passée aujourd'hui ;
 *  - un employeeId inconnu contournait la détection de conflit ;
 *  - la demande d'avis ne partait jamais (auto-complétion → 'completed'
 *    avant le délai de +2 h, la requête ne cherchait que 'confirmed') ;
 *  - un RDV déplacé après son rappel n'était plus jamais rappelé ;
 *  - 🕐 sur la fiche du propriétaire (Mon équipe) ne changeait rien ;
 *  - import Amelia : « NULL » phpMyAdmin, noms de prestations, prestataire,
 *    doublons d'id, idempotence, annulations, aucune notification.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalonBySlug: jest.fn(),
    findSalonById: jest.fn(),
    findBookingById: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBlocks: jest.fn().mockResolvedValue([]),
    findOrCreateClient: jest.fn().mockResolvedValue({ _id: 'client_1' }),
    createBooking: jest.fn(async b => ({ _id: 'bk_' + Math.random().toString(36).slice(2), ...b })),
    updateBooking: jest.fn(async (id, u) => ({ _id: id, ...u })),
    consumeSmsCredit: jest.fn().mockResolvedValue(true),
    refundSmsCredit: jest.fn(),
    findSalons: jest.fn().mockResolvedValue([]),
    findOwners: jest.fn().mockResolvedValue([]),
    findOwnerById: jest.fn(),
    findOwnerBySalon: jest.fn(),
    updateOwner: jest.fn(),
    updateEmployee: jest.fn(),
    findEmployees: jest.fn().mockResolvedValue([]),
    findEmployeeById: jest.fn(),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: (t, k) => (t[k] = t[k] || jest.fn().mockResolvedValue()) }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));
jest.mock('../sms', () => ({
    sendSMSConfirmation: jest.fn().mockResolvedValue({ success: true }),
    sendSMSReminder: jest.fn().mockResolvedValue({ success: true }),
    sendSMSCancellation: jest.fn(), sendSMSReschedule: jest.fn(), sendSMSOwnerNotification: jest.fn(),
    SMS_PACKS: {},
}));

const request = require('supertest');
const db = require('../db');
const sms = require('../sms');
const email = require('../email');
const { server, createToken, _test } = require('../server');
const importer = require('../scripts/import-bookings-csv');

// Horaires Divio (format pro portal / app).
const day = (o, c) => ({ open: true, openTime: o, closeTime: c });
const CLOSED = { open: false, openTime: '09:00', closeTime: '19:00' };
const HOURS = {
    lundi: CLOSED, mardi: day('09:45', '18:00'), mercredi: day('09:45', '19:30'),
    jeudi: day('09:00', '19:30'), vendredi: day('09:00', '19:00'), samedi: day('08:15', '17:15'), dimanche: CLOSED,
};
const SALON = {
    _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', active: true, hours: HOURS,
    services: [
        { name: 'Couronne', price: 25, duration: 20, active: true },
        { name: 'Coupe + coiffage', price: 32, duration: 45, active: true },
        { name: 'Coupe + barbe', price: 48, duration: 60, active: true },
        { name: 'Coupe transformation complète', price: 95, duration: 75, active: true },
    ],
    closedDates: [{ start: '2030-12-25', end: '2030-12-25' }],
    bookingSettings: { slotInterval: 45, minGap: 45 },
    smsSettings: { clientConfirmation: false, clientReminder: true },
    smsCredits: 0,
};
const OWNER = { _id: 'owner_divio', salon: 's1', name: 'Divio', role: 'owner' };

// 2030-12-03 = mardi, 2030-12-02 = lundi, 2030-12-07 = samedi, 2030-12-08 = dimanche.
let ip = 0;
const book = body => request(server).post('/api/salon/dacutzz/book')
    .set('X-Forwarded-For', `10.77.${Math.floor(++ip / 250)}.${ip % 250}`)
    .send({ clientName: 'Jean Test', serviceName: 'Coupe + coiffage', employeeId: 'owner_divio', ...body });

beforeEach(() => {
    jest.clearAllMocks();
    db.findSalonBySlug.mockResolvedValue(SALON);
    db.findSalonById.mockResolvedValue(SALON);
    db.findOwners.mockResolvedValue([OWNER]);
    db.findEmployees.mockResolvedValue([]);
    db.findBookings.mockResolvedValue([]);
    db.findBlocks.mockResolvedValue([]);
});
afterEach(() => jest.useRealTimers());

describe('réservation en ligne — horaires côté serveur', () => {
    test('créneau valide dans les horaires du mardi → 201', async () => {
        const res = await book({ date: '2030-12-03', time: '09:45' });
        expect(res.status).toBe(201);
        expect(res.body.data.employeeId).toBe('owner_divio');
    });
    test('avant l\'ouverture (mardi 09:00, ouvre 09:45) → 400', async () => {
        const res = await book({ date: '2030-12-03', time: '09:00' });
        expect(res.status).toBe(400);
        expect(db.createBooking).not.toHaveBeenCalled();
    });
    test('prestation qui déborde la fermeture (mardi 17:30 + 45 min > 18:00) → 400', async () => {
        expect((await book({ date: '2030-12-03', time: '17:30' })).status).toBe(400);
        expect((await book({ date: '2030-12-03', time: '17:15' })).status).toBe(201); // finit pile à 18:00
    });
    test('lundi et dimanche fermés → 400', async () => {
        expect((await book({ date: '2030-12-02', time: '10:00' })).status).toBe(400);
        expect((await book({ date: '2030-12-08', time: '10:00' })).status).toBe(400);
    });
    test('samedi 08:15 accepté (format horaire ancien aussi)', async () => {
        expect((await book({ date: '2030-12-07', time: '08:15' })).status).toBe(201);
        db.findSalonBySlug.mockResolvedValue({ ...SALON, hours: { samedi: { open: '08:15', close: '17:15' } } });
        expect((await book({ date: '2030-12-07', time: '08:00' })).status).toBe(400);
        expect((await book({ date: '2030-12-07', time: '16:30' })).status).toBe(201);
    });
    test('25 décembre (fermeture exceptionnelle) → 400', async () => {
        expect((await book({ date: '2030-12-25', time: '10:00' })).status).toBe(400);
    });
    test('les horaires propres du propriétaire priment sur ceux du salon', async () => {
        db.findOwners.mockResolvedValue([{ ...OWNER, hours: { ...HOURS, mardi: day('12:00', '18:00') } }]);
        expect((await book({ date: '2030-12-03', time: '10:00' })).status).toBe(400);
        expect((await book({ date: '2030-12-03', time: '12:00' })).status).toBe(201);
    });
    test('sans prestataire choisi : horaires du salon', async () => {
        expect((await book({ employeeId: null, date: '2030-12-03', time: '09:00' })).status).toBe(400);
        expect((await book({ employeeId: null, date: '2030-12-03', time: '10:00' })).status).toBe(201);
    });
    test('prestataire inconnu → 400 (ne contourne plus le contrôle de conflit)', async () => {
        const res = await book({ employeeId: 'ghost', date: '2030-12-03', time: '10:00' });
        expect(res.status).toBe(400);
    });
    test('salon sans horaires configurés : pas de blocage', async () => {
        db.findSalonBySlug.mockResolvedValue({ ...SALON, hours: undefined });
        expect((await book({ date: '2030-12-08', time: '07:00' })).status).toBe(201);
    });
    test('heure déjà passée aujourd\'hui → 400, plus tard aujourd\'hui → 201', async () => {
        jest.useFakeTimers({ now: new Date('2030-12-03T13:00:00+01:00'), doNotFake: ['nextTick', 'setImmediate'] });
        expect((await book({ date: '2030-12-03', time: '11:00' })).status).toBe(400);
        expect((await book({ date: '2030-12-03', time: '14:00' })).status).toBe(201);
    });
    test('checkout (paiement en ligne) applique les mêmes horaires', () => {
        // Route Stripe non testable sans clé : la fonction partagée est vérifiée directement.
        expect(_test.openingHoursError(SALON, null, '2030-12-02', '10:00', 45)).toBe('closed');
        expect(_test.openingHoursError(SALON, null, '2030-12-03', '17:30', 45)).toBe('hours');
        expect(_test.openingHoursError(SALON, null, '2030-12-03', '17:15', 45)).toBeNull();
    });
});

describe('conflits — barbier seul', () => {
    test('un RDV sans prestataire bloque le créneau de Divio', async () => {
        db.findBookings.mockResolvedValue([{ _id: 'x', date: '2030-12-03', time: '10:00', duration: 45, status: 'confirmed', employeeId: null }]);
        expect((await book({ date: '2030-12-03', time: '10:30' })).status).toBe(409);
    });
    test('un RDV de Divio bloque une réservation sans prestataire', async () => {
        db.findBookings.mockResolvedValue([{ _id: 'x', date: '2030-12-03', time: '10:00', duration: 45, status: 'confirmed', employeeId: 'owner_divio' }]);
        expect((await book({ employeeId: null, date: '2030-12-03', time: '10:30' })).status).toBe(409);
    });
    test('un blocage (pause) de Divio bloque le créneau', async () => {
        db.findBlocks.mockResolvedValue([{ startTime: '12:00', endTime: '13:00', employeeId: 'owner_divio' }]);
        expect((await book({ date: '2030-12-03', time: '11:30' })).status).toBe(409);
    });
});

describe('SMS — 0 crédit, confirmation désactivée', () => {
    test('le RDV est créé, aucun SMS de confirmation (réglage off)', async () => {
        const res = await book({ date: '2030-12-03', time: '10:00', clientPhone: '0791234567' });
        expect(res.status).toBe(201);
        await new Promise(r => setImmediate(r));
        expect(sms.sendSMSConfirmation).not.toHaveBeenCalled();
        expect(db.consumeSmsCredit).not.toHaveBeenCalled();
    });
    test('rappel à 0 crédit : pas d\'envoi, RDV marqué rappelé (pas de boucle)', async () => {
        jest.useFakeTimers({ now: new Date('2030-12-02T09:00:00+01:00'), doNotFake: ['nextTick', 'setImmediate'] });
        db.consumeSmsCredit.mockResolvedValue(false);
        db.findBookings.mockImplementation(async q => q.date === '2030-12-03'
            ? [{ _id: 'r1', salon: 's1', date: '2030-12-03', time: '10:00', clientPhone: '079', clientEmail: 'a@b.ch' }] : []);
        await _test.sendPendingReminders();
        await new Promise(r => setImmediate(r));
        expect(db.consumeSmsCredit).toHaveBeenCalledTimes(1);
        expect(sms.sendSMSReminder).not.toHaveBeenCalled();
        expect(email.sendReminderEmail).toHaveBeenCalledTimes(1);
        expect(db.updateBooking).toHaveBeenCalledWith('r1', { reminderSent: true });
    });
    test('relance du cron (redémarrage) : la requête exclut les RDV déjà rappelés', async () => {
        jest.useFakeTimers({ now: new Date('2030-12-02T10:00:00+01:00'), doNotFake: ['nextTick', 'setImmediate'] });
        await _test.sendPendingReminders();
        for (const [q] of db.findBookings.mock.calls) expect(q.reminderSent).toEqual({ $ne: true });
    });
});

describe('demande d\'avis après le RDV', () => {
    test('un RDV auto-complété reçoit quand même la demande d\'avis', async () => {
        jest.useFakeTimers({ now: new Date('2030-12-03T15:00:00+01:00'), doNotFake: ['nextTick', 'setImmediate'] });
        const done = { _id: 'v1', salon: 's1', date: '2030-12-03', time: '10:00', duration: 45, status: 'completed', clientEmail: 'a@b.ch', cancelToken: 't' };
        db.findBookings.mockImplementation(async q => (q.status.$in || [q.status]).includes(done.status) ? [done] : []);
        await _test.sendPendingReviewRequests();
        expect(email.sendReviewRequestEmail).toHaveBeenCalledTimes(1);
        expect(db.updateBooking).toHaveBeenCalledWith('v1', { reviewEmailSent: true });
    });
});

describe('pro : déplacement d\'un RDV', () => {
    const put = body => request(server).put('/api/pro/salon/s1/bookings/b1')
        .set('Authorization', `Bearer ${createToken({ ownerId: 'owner_divio', salonId: 's1', role: 'owner' })}`)
        .send(body);
    test('déplacé après son rappel → rappel réarmé', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'b1', salon: 's1', date: '2030-12-03', time: '10:00', duration: 45, status: 'confirmed', reminderSent: true, source: 'website' });
        expect((await put({ date: '2030-12-05' })).status).toBe(200);
        expect(db.updateBooking).toHaveBeenCalledWith('b1', expect.objectContaining({ date: '2030-12-05', reminderSent: false }));
    });
    test('RDV importé : flag inchangé', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'b1', salon: 's1', date: '2030-12-03', time: '10:00', duration: 45, status: 'confirmed', reminderSent: true, source: 'import' });
        await put({ date: '2030-12-05' });
        expect(db.updateBooking.mock.calls[0][1].reminderSent).toBeUndefined();
    });
    test('créneau occupé → 409', async () => {
        db.findBookingById.mockResolvedValue({ _id: 'b1', salon: 's1', date: '2030-12-03', time: '10:00', duration: 45, status: 'confirmed', employeeId: 'owner_divio' });
        db.findBookings.mockResolvedValue([{ _id: 'o', date: '2030-12-05', time: '10:00', duration: 45, status: 'confirmed', employeeId: null }]);
        expect((await put({ date: '2030-12-05' })).status).toBe(409);
    });
});

describe('pro : horaires du propriétaire (🕐 Mon équipe)', () => {
    test('enregistrés sur la fiche propriétaire', async () => {
        db.findOwnerById.mockResolvedValue(OWNER);
        const res = await request(server).put('/api/pro/salon/s1/employees/owner_divio/hours')
            .set('Authorization', `Bearer ${createToken({ ownerId: 'owner_divio', salonId: 's1', role: 'owner' })}`)
            .send({ hours: HOURS });
        expect(res.status).toBe(200);
        expect(db.updateOwner).toHaveBeenCalledWith('owner_divio', { hours: HOURS });
        expect(db.updateEmployee).not.toHaveBeenCalled();
    });
});

describe('auto-complétion des RDV passés', () => {
    test('confirmé terminé depuis > 2 min → completed ; futur inchangé', async () => {
        jest.useFakeTimers({ now: new Date('2030-12-03T11:00:00+01:00'), doNotFake: ['nextTick', 'setImmediate'] });
        db.findBookings.mockResolvedValue([
            { _id: 'past', date: '2030-12-03', time: '10:00', duration: 45, status: 'confirmed' },
            { _id: 'later', date: '2030-12-03', time: '10:30', duration: 45, status: 'confirmed' },
        ]);
        await _test.autoCompletePastBookings();
        expect(db.updateBooking).toHaveBeenCalledWith('past', { status: 'completed' });
        expect(db.updateBooking).not.toHaveBeenCalledWith('later', expect.anything());
    });
});

describe('import Amelia (simulation, base mockée)', () => {
    const CSV = [
        'id;date;time;duration;service;staff;client_name;client_email;client_phone;price;status;notes',
        '101;2030-12-03;09:45;45;Coupe coiffage;Divio Rossi;Luc A;NULL;+41790000001;32;approved;NULL',
        '102;2030-12-03;10:30;20;Couronne;Divio Rossi;Marc B;marc@example.com;NULL;25;canceled;',
        '103;2030-12-03;11:00;60;Coupe + barbe;Ottilie;Zoe C;z@example.com;;40;approved;',
        '104;03.12.2030;14:00;30;Coupe + Bouc/Moustache;;Paul D;;;35;approved;',
        '105;2030-12-04;10:00;45;Coupe coiffage (-15 ans);Divio Rossi;Kid E;;;25;no-show;',
        '106;2030-12-04;11:00;45;Coupe coiffage;Divio Rossi;Ann F;;;32;canceled;',
        '106;2030-12-04;11:00;45;Coupe coiffage;Divio Rossi;Bob G;;;32;approved;',
        '107;2020-01-01;10:00;45;Coupe coiffage;Divio Rossi;Old H;;;32;approved;',
    ].join('\r\n');
    const run = (opts = {}) => importer.importBookings({ slug: 'dacutzz', rows: importer.parseCSV(CSV), from: '2030-12-01', ...opts });

    test('simulation : rien n\'est écrit, rapport correct', async () => {
        const r = await run();
        expect(db.createBooking).not.toHaveBeenCalled();
        expect(db.updateBooking).not.toHaveBeenCalled();
        expect(r.created).toBe(5); // 101,102,104,105,106 ; 103 (Ottilie) et 107 (passé) ignorés
        expect([...r.unknownStaff]).toEqual(['Ottilie']);
        expect([...r.unknownService].sort()).toEqual(['Coupe + Bouc/Moustache', 'Coupe coiffage (-15 ans)']);
    });

    test('commit : propriétaire attribué, noms reliés, NULL vidé, annulés gardés annulés, aucune notif', async () => {
        await run({ commit: true });
        const made = db.createBooking.mock.calls.map(c => c[0]);
        const by = n => made.find(b => b.clientName === n);
        expect(made.every(b => b.employeeId === 'owner_divio')).toBe(true); // 104 sans staff → seul prestataire
        expect(by('Luc A')).toMatchObject({ serviceName: 'Coupe + coiffage', clientEmail: '', notes: '', time: '09:45', status: 'confirmed', source: 'import', reminderSent: true, reviewEmailSent: true });
        expect(by('Marc B')).toMatchObject({ status: 'cancelled', clientPhone: '' });
        expect(by('Paul D')).toMatchObject({ date: '2030-12-03', serviceName: 'Coupe + Bouc/Moustache', duration: 30 });
        expect(by('Kid E').status).toBe('cancelled');
        expect(by('Bob G')).toMatchObject({ status: 'confirmed', externalId: 'csv:106' }); // ligne non annulée gagne
        expect(made.filter(b => b.externalId === 'csv:106')).toHaveLength(1);
        expect(db.findOrCreateClient.mock.calls.every(c => c[1].email !== 'NULL')).toBe(true);
        for (const fn of Object.values(sms)) if (jest.isMockFunction(fn)) expect(fn).not.toHaveBeenCalled();
        expect(email.sendBookingConfirmation).not.toHaveBeenCalled();
    });

    test('ré-import : aucun doublon ; un changement Amelia met à jour', async () => {
        await run({ commit: true });
        const existing = db.createBooking.mock.calls.map(c => ({ _id: 'id_' + c[0].externalId, ...c[0] }));
        jest.clearAllMocks();
        db.findOwners.mockResolvedValue([OWNER]);
        db.findBookings.mockResolvedValue(existing);
        let r = await run({ commit: true });
        expect(db.createBooking).not.toHaveBeenCalled();
        expect(r.unchanged).toBe(5);

        const moved = CSV.replace('101;2030-12-03;09:45', '101;2030-12-03;15:00').replace('104;03.12.2030;14:00;30;Coupe + Bouc/Moustache;;Paul D;;;35;approved', '104;03.12.2030;14:00;30;Coupe + Bouc/Moustache;;Paul D;;;35;canceled');
        db.findBookings.mockResolvedValue(existing.map(b => ({ ...b })));
        r = await importer.importBookings({ slug: 'dacutzz', rows: importer.parseCSV(moved), from: '2030-12-01', commit: true });
        expect(db.createBooking).not.toHaveBeenCalled();
        expect(r.updated).toBe(2);
        expect(db.updateBooking).toHaveBeenCalledWith('id_csv:101', expect.objectContaining({ time: '15:00' }));
        expect(db.updateBooking).toHaveBeenCalledWith('id_csv:104', expect.objectContaining({ status: 'cancelled' }));
    });

    test('RDV auto-complété par Kreno : pas remis à « confirmé »', async () => {
        db.findBookings.mockResolvedValue([{ _id: 'k', externalId: 'csv:101', date: '2030-12-03', time: '09:45', duration: 45, status: 'completed', employeeId: 'owner_divio', serviceName: 'Coupe + coiffage' }]);
        const r = await run({ commit: true });
        expect(db.updateBooking).not.toHaveBeenCalledWith('k', expect.anything());
        expect(r.unchanged).toBe(1);
    });

    test('--utc : heure UTC Amelia convertie en heure suisse', () => {
        expect(importer.utcToLocal('2030-12-03', '08:45')).toEqual({ date: '2030-12-03', time: '09:45' });
        expect(importer.utcToLocal('2030-06-03', '23:30')).toEqual({ date: '2030-06-04', time: '01:30' });
    });

    test('CSV sans ligne d\'en-tête → erreur claire', async () => {
        const noHeader = CSV.split('\r\n').slice(1).join('\r\n');
        // parseCSV refuse désormais le fichier dès la lecture (en-tête vérifié à la source, branche golive)
        expect(() => importer.parseCSV(noHeader)).toThrow(/en-tête|première ligne/);
    });

    test('correspondances de noms Amelia → Kreno', () => {
        const svcs = [{ name: 'Coupe + coiffage' }, { name: 'Coupe + barbe' }, { name: 'Jeunes -15 ans : Coupe + coiffage' }, { name: 'Coupe transformation complète' }];
        expect(importer.matchService(svcs, 'Coupe coiffage').name).toBe('Coupe + coiffage');
        expect(importer.matchService(svcs, 'coupe + BARBE').name).toBe('Coupe + barbe');
        expect(importer.matchService(svcs, 'Coupe coiffage (-15 ans)')).toBeNull(); // → --map
        expect(importer.matchService(svcs, 'Prestation Premium', { 'Prestation Premium': 'Coupe transformation complète' }).name).toBe('Coupe transformation complète');
        expect(importer.matchStaff([OWNER], 'Divio Rossi')).toBe(OWNER);
        expect(importer.matchStaff([OWNER], '')).toBe(OWNER);
        expect(importer.matchStaff([OWNER], 'Ottilie Martin')).toBeNull();
    });
});
