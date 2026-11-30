/**
 * scripts/import-bookings-csv.js — import Amelia (CSV phpMyAdmin) → Kreno, sans notification.
 * Couvre les pièges réels de l'export phpMyAdmin : en-tête absent, cellules « NULL »,
 * heures UTC d'Amelia, identifiant en double dans le fichier, relance sans doublon.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    findSalonBySlug: jest.fn(),
    findOwners: jest.fn(),
    findEmployees: jest.fn(),
    findBookings: jest.fn(),
    findOrCreateClient: jest.fn(),
    createBooking: jest.fn(),
    updateBooking: jest.fn(),
}));

const db = require('../db');
const { parseCSV, utcToZurich, importRows } = require('../scripts/import-bookings-csv');

const HEADER = '"id","date","time","duration","service","staff","client_name","client_email","client_phone","price","status","notes"';
const quiet = { log: () => {}, warn: () => {} };

beforeEach(() => {
    jest.clearAllMocks();
    db.findSalonBySlug.mockResolvedValue({ _id: 'salon1', name: 'Da Cutzz', services: [{ name: 'Coupe + barbe', duration: 60, price: 48, icon: '💈' }] });
    db.findOwners.mockResolvedValue([{ _id: 'owner1', name: 'Divio' }]);
    db.findEmployees.mockResolvedValue([]);
    db.findBookings.mockResolvedValue([]);
    db.findOrCreateClient.mockResolvedValue({ _id: 'client1' });
    db.createBooking.mockImplementation(async (b) => ({ _id: 'b_' + b.externalId, ...b }));
});

describe('parseCSV (export phpMyAdmin)', () => {
    test('les cellules « NULL » deviennent vides', () => {
        const rows = parseCSV(`${HEADER}\n"12","2026-12-08","09:00","60","Coupe + barbe","Divio","Jean Dupont","NULL","NULL","48.00","approved","NULL"\n`);
        expect(rows[0].client_email).toBe('');
        expect(rows[0].client_phone).toBe('');
        expect(rows[0].notes).toBe('');
        expect(rows[0].client_name).toBe('Jean Dupont');
    });

    test('refuse un fichier sans ligne de noms de colonnes (case non cochée dans phpMyAdmin)', () => {
        expect(() => parseCSV('"12","2026-12-08","09:00","60","Coupe","Divio","Jean","","","48","approved",""\n'))
            .toThrow(/noms des colonnes/);
    });

    test('accepte le séparateur ; et les guillemets doublés', () => {
        const rows = parseCSV('id;date;time;client_name;notes\n1;08.12.2026;9:15;"Léa ""Lili"" M.";"a;b"\n');
        expect(rows[0]).toMatchObject({ date: '08.12.2026', time: '9:15', client_name: 'Léa "Lili" M.', notes: 'a;b' });
    });
});

describe('utcToZurich', () => {
    test('hiver : UTC+1', () => expect(utcToZurich('2026-12-08', '08:45')).toEqual({ date: '2026-12-08', time: '09:45' }));
    test('été : UTC+2', () => expect(utcToZurich('2027-04-06', '07:45')).toEqual({ date: '2027-04-06', time: '09:45' }));
    test('changement de jour', () => expect(utcToZurich('2026-12-08', '23:30')).toEqual({ date: '2026-12-09', time: '00:30' }));
});

describe('importRows', () => {
    const csv = (...lines) => parseCSV([HEADER, ...lines].join('\n'));

    test('simulation : n\'écrit rien et compte les nouveaux RDV', async () => {
        const rows = csv('"1","2026-12-08","08:45","60","Coupe + barbe","Divio","Jean Dupont","j@x.ch","+41791112233","48","approved",""');
        const r = await importRows({ slug: 'dacutzz', rows, from: '2026-12-01', ...quiet });
        expect(r.created).toBe(1);
        expect(db.createBooking).not.toHaveBeenCalled();
        expect(db.findOrCreateClient).not.toHaveBeenCalled();
    });

    test('--commit --utc : heure suisse, prestataire et prestation reconnus, aucun rappel', async () => {
        const rows = csv('"1","2026-12-08","08:45","60","coupe + BARBE","Divio","Jean Dupont","j@x.ch","+41791112233","48.00","approved","NULL"');
        const r = await importRows({ slug: 'dacutzz', rows, commit: true, utc: true, from: '2026-12-01', ...quiet });
        expect(r.created).toBe(1);
        expect(r.preview[0]).toBe('2026-12-08 09:45 — Jean Dupont — Coupe + barbe');
        const b = db.createBooking.mock.calls[0][0];
        expect(b).toMatchObject({
            date: '2026-12-08', time: '09:45', employeeId: 'owner1', serviceName: 'Coupe + barbe',
            price: 48, duration: 60, status: 'confirmed', notes: '', source: 'import',
            externalId: 'csv:1', reminderSent: true, reviewEmailSent: true,
        });
    });

    test('identifiant en double dans le fichier : 1 seul RDV créé', async () => {
        const rows = csv(
            '"7","2026-12-08","09:00","60","Coupe + barbe","Divio","Jean Dupont","","","48","approved",""',
            '"7","2026-12-08","09:00","60","Coupe + barbe","Divio","Jean Dupont","","","48","approved",""',
        );
        const r = await importRows({ slug: 'dacutzz', rows, commit: true, from: '2026-12-01', ...quiet });
        expect(r.created).toBe(1);
        expect(r.duplicates).toBe(1);
        expect(db.createBooking).toHaveBeenCalledTimes(1);
    });

    test('relance : un RDV annulé dans Amelia est mis à jour, pas dupliqué', async () => {
        db.findBookings.mockResolvedValue([{ _id: 'k1', externalId: 'csv:1', date: '2026-12-08', time: '09:00', duration: 60, status: 'confirmed', employeeId: 'owner1', serviceName: 'Coupe + barbe' }]);
        const rows = csv('"1","2026-12-08","09:00","60","Coupe + barbe","Divio","Jean Dupont","","","48","canceled",""');
        const r = await importRows({ slug: 'dacutzz', rows, commit: true, from: '2026-12-01', ...quiet });
        expect(r.updated).toBe(1);
        expect(db.updateBooking).toHaveBeenCalledWith('k1', expect.objectContaining({ status: 'cancelled' }));
        expect(db.createBooking).not.toHaveBeenCalled();
    });

    test('signale un chevauchement avec un RDV déjà pris dans Kreno', async () => {
        db.findBookings.mockResolvedValue([{ _id: 'k9', date: '2026-12-08', time: '09:30', duration: 45, status: 'confirmed', clientName: 'Client Kreno' }]);
        const rows = csv('"2","2026-12-08","09:00","60","Coupe + barbe","Divio","Jean Dupont","","","48","approved",""');
        const r = await importRows({ slug: 'dacutzz', rows, from: '2026-12-01', ...quiet });
        expect(r.conflicts).toHaveLength(1);
    });

    test('ignore les RDV passés et les lignes incomplètes', async () => {
        const rows = csv(
            '"3","2026-11-20","09:00","60","Coupe + barbe","Divio","Ancien","","","48","approved",""',
            '"4","","09:00","60","Coupe + barbe","Divio","Sans date","","","48","approved",""',
        );
        const r = await importRows({ slug: 'dacutzz', rows, from: '2026-12-01', ...quiet });
        expect(r.skipped).toBe(2);
        expect(r.created).toBe(0);
    });

    test('salon inconnu → erreur claire', async () => {
        db.findSalonBySlug.mockResolvedValue(null);
        await expect(importRows({ slug: 'nope', rows: [], ...quiet })).rejects.toThrow(/Salon introuvable/);
    });
});
