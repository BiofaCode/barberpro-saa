/**
 * Relance automatique des clients inactifs (lib/winback.js), avec une vraie base de test
 * et Resend remplacé par une boîte d'envoi : on vérifie qui reçoit quoi, et surtout qui ne reçoit rien.
 */
const mockOutbox = [];
let mockFail = null;
jest.mock('resend', () => ({
    Resend: class { constructor() { this.emails = { send: async m => { if (mockFail) return { data: null, error: { message: mockFail } }; mockOutbox.push(m); return { data: { id: `em_${mockOutbox.length}` }, error: null }; } }; } },
}));
process.env.RESEND_API_KEY = 're_test';
process.env.BASE_URL = 'https://kreno.test';

const request = require('supertest');
const lib = require('../lib/winback');

let server, db, createToken, t, ownerToken, employeeToken;
const DAY = 86400000;
const ago = n => t.localDateStr(new Date(Date.now() - n * DAY));
// Un mercredi à 11 h, heure du serveur.
const WORKING = new Date(2026, 11, 23, 11);

let n = 0;
async function salon(extra = {}) {
    const slug = extra.slug || `relance-${process.pid}-${++n}`;
    return db.createSalon({ name: 'Salon Test', slug, active: true, address: 'Rue 1', plan: 'pro', services: [], winback: { enabled: true, weeks: 4, since: ago(60) }, ...extra });
}
async function client(s, daysAgo, { name = 'Karim Test', email = `c${++n}@exemple.test`, created = daysAgo + 2, booking = {}, ...extra } = {}) {
    const c = await db.createClient(s._id, { name, email });
    if (Object.keys(extra).length) await db.updateClient(c._id, extra);
    if (daysAgo !== null) await visit(s, c, daysAgo, created, booking);
    return c;
}
async function visit(s, c, daysAgo, created = daysAgo + 2, extra = {}) {
    const b = await db.createBooking({ salon: s._id, client: c._id, clientName: c.name, clientEmail: c.email, serviceName: 'Dégradé', date: ago(daysAgo), time: '10:00', duration: 30, price: 40, status: daysAgo > 0 ? 'completed' : 'confirmed', ...extra });
    await db.updateBooking(b._id, { createdAt: new Date(Date.now() - created * DAY).toISOString() });
    return b;
}
const run = () => t.sendPendingWinbacks(WORKING);
const sentTo = () => mockOutbox.map(m => m.to[0]).sort();

beforeAll(async () => {
    const srv = require('../server');
    ({ server, db, createToken } = srv);
    t = srv._test;
    await db.connectDB();
});
afterAll(() => server.close());
beforeEach(async () => {
    mockOutbox.length = 0;
    mockFail = null;
    process.env.RELANCE_SALONS = '*';
    for (const s of await db.findSalons({ 'winback.enabled': true })) await db.updateSalon(s._id, { winback: { enabled: false } });
});

describe('verrous : aucun envoi sans autorisation', () => {
    test('variable RELANCE_SALONS absente : rien ne part, même si le salon est activé', async () => {
        await client(await salon(), 30);
        delete process.env.RELANCE_SALONS;
        await run();
        expect(mockOutbox).toHaveLength(0);
    });

    test('seuls les salons listés envoient', async () => {
        const allowed = await salon(), other = await salon();
        const c = await client(allowed, 30);
        await client(other, 30);
        process.env.RELANCE_SALONS = ` ${allowed.slug} , autre`;
        await run();
        expect(sentTo()).toEqual([c.email]);
    });

    test('salon qui n\'a rien activé, salon inactif, démo, pack Fidélité : rien', async () => {
        await client(await salon({ winback: undefined }), 30);
        await client(await salon({ active: false }), 30);
        await client(await salon({ isDemo: true }), 30);
        await client(await salon({ subscription: { plan: 'fidelite' } }), 30);
        await run();
        expect(mockOutbox).toHaveLength(0);
    });

    test('ni le soir, ni le matin tôt, ni le dimanche', async () => {
        await client(await salon(), 30);
        for (const d of [new Date(2026, 11, 23, 9), new Date(2026, 11, 23, 18), new Date(2026, 11, 27, 11)]) await t.sendPendingWinbacks(d);
        expect(mockOutbox).toHaveLength(0);
    });
});

describe('qui est relancé', () => {
    test('le bon client, avec le bon contenu', async () => {
        const s = await salon({ name: 'Chez <Léo>', winback: { enabled: true, weeks: 4, since: ago(60), subject: '{prenom}, on te refait ce dégradé ?', message: 'Salut {prenom} !' } });
        const c = await client(s, 28);
        await run();
        expect(mockOutbox).toHaveLength(1);
        const m = mockOutbox[0];
        expect(m.to).toEqual([c.email]);
        expect(m.subject).toBe('Karim, on te refait ce dégradé ?');
        expect(m.html).toContain('Salut Karim !');
        expect(m.html).toContain(`https://kreno.test/s/${s.slug}`);
        expect(m.html).toContain(`https://kreno.test/stop/${c._id}/`);
        expect(m.html).toContain('Chez &lt;Léo&gt;');
        expect(m.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    });

    test('trop tôt, trop tard, RDV prévu, absent, annulé, sans e-mail, désinscrit : personne', async () => {
        const s = await salon();
        await client(s, 27);
        await client(s, 43);
        await visit(s, await client(s, 30), -5, 1);
        await client(s, 30, { booking: { status: 'no_show' } });
        await client(s, 30, { booking: { status: 'cancelled' } });
        await client(s, 30, { email: '' });
        await client(s, 30, { winbackOptOut: { at: 'x', by: 'client' } });
        await client(s, null);
        await run();
        expect(mockOutbox).toHaveLength(0);
    });

    test('les anciens clients (avant l\'activation) ne reçoivent jamais rien', async () => {
        const s = await salon({ winback: { enabled: true, weeks: 4, since: ago(35) } });
        await client(s, 40, { created: 45 });              // venu avant l'activation
        await client(s, 30, { created: 50 });              // venu après, mais réservé avant l'information
        await client(s, 40, { created: 1 });               // ancien RDV importé aujourd'hui
        const ok = await client(s, 30, { created: 33 });
        await run();
        expect(sentTo()).toEqual([ok.email]);
    });

    test('même personne sur deux fiches : le RDV prévu ou le refus de l\'une compte pour l\'autre', async () => {
        const s = await salon();
        const a = await client(s, 30, { email: 'Double@exemple.test' });
        await visit(s, await client(s, null, { email: 'double@exemple.test' }), -3, 1);
        await client(s, 30, { email: 'refus@exemple.test' });
        await client(s, null, { email: 'refus@exemple.test', winbackOptOut: { at: 'x', by: 'client' } });
        await client(s, 30, { email: 'une-fois@exemple.test' });
        await client(s, 31, { email: 'UNE-FOIS@exemple.test' });
        await run();
        expect(a.email).toBe('Double@exemple.test');
        expect(sentTo()).toEqual(['une-fois@exemple.test']);
    });
});

describe('jamais deux fois', () => {
    test('une seule relance par absence, une nouvelle après une nouvelle visite', async () => {
        const s = await salon();
        const c = await client(s, 35);
        await run(); await run();
        await Promise.all([run(), run()]);
        expect(mockOutbox).toHaveLength(1);
        await visit(s, c, 29);
        await run();
        expect(mockOutbox).toHaveLength(2);
    });

    test('la réservation en base est atomique (deux serveurs en même temps)', async () => {
        const c = await client(await salon(), 30);
        const r = await Promise.all([1, 2, 3, 4].map(() => db.claimWinback(c._id, ago(30))));
        expect(r.filter(Boolean)).toHaveLength(1);
    });

    test('en cas de panne : arrêt après 3 échecs, pas de nouvel essai pour ceux-là', async () => {
        const s = await salon();
        for (let i = 0; i < 5; i++) await client(s, 30);
        mockFail = 'quota';
        await run();
        mockFail = null;
        await run();
        expect(mockOutbox).toHaveLength(2);
    });

    test('au plus 30 par jour et par salon', async () => {
        const s = await salon();
        for (let i = 0; i < 33; i++) await client(s, 30);
        await run(); await run();
        expect(mockOutbox).toHaveLength(lib.DAILY_MAX);
    });
});

describe('désinscription', () => {
    test('le lien arrête les relances ; un faux lien est refusé', async () => {
        const s = await salon();
        const c = await client(s, 30);
        expect((await request(server).post(`/api/winback/stop/${c._id}/${'0'.repeat(32)}`)).status).toBe(404);
        const url = `/${c._id}/${t.winbackSig(c._id)}`;
        const page = await request(server).get(`/stop${url}`);
        expect(page.status).toBe(200);
        expect((await db.findClientById(c._id)).winbackOptOut).toBeFalsy(); // ouvrir la page ne suffit pas
        // Bouton de Gmail : corps de formulaire, pas de JSON.
        const r = await request(server).post(`/api/winback/stop${url}`).type('form').send('List-Unsubscribe=One-Click');
        expect(r.status).toBe(200);
        await run();
        expect(mockOutbox).toHaveLength(0);
    });

    test('le salon peut aussi noter le refus, mais pas pour le client d\'un autre salon', async () => {
        const s = await salon(), other = await salon();
        const c = await client(s, 30), foreign = await client(other, 30);
        const auth = `Bearer ${createToken({ ownerId: 'o1', salonId: s._id, role: 'owner' })}`;
        const put = (id, optOut) => request(server).put(`/api/pro/salon/${s._id}/clients/${id}/winback`).set('Authorization', auth).send({ optOut });
        expect((await put(c._id, true)).status).toBe(200);
        expect((await put(foreign._id, true)).status).toBe(404);
        await run();
        expect(sentTo()).toEqual([foreign.email]);
    });
});

describe('réglages du portail', () => {
    const api = s => {
        const auth = `Bearer ${createToken({ ownerId: 'o1', salonId: s._id, role: 'owner' })}`;
        const url = `/api/pro/salon/${s._id}/winback-settings`;
        return { get: () => request(server).get(url).set('Authorization', auth), put: b => request(server).put(url).set('Authorization', auth).send(b), test: b => request(server).post(`${url}/test`).set('Authorization', auth).send(b) };
    };

    test('salon non autorisé : invisible, impossible à activer ou à tester', async () => {
        const s = await salon({ winback: undefined, email: 'patron@exemple.test' });
        process.env.RELANCE_SALONS = 'autre-salon';
        expect((await api(s).get()).body.data).toEqual({ available: false });
        await api(s).put({ enabled: true });
        await api(s).test({});
        expect((await db.findSalonById(s._id)).winback).toBeFalsy();
        expect(mockOutbox).toHaveLength(0);
    });

    test('activer : départ aujourd\'hui, aucun envoi aux clients déjà inactifs', async () => {
        const s = await salon({ winback: undefined });
        await client(s, 30);
        const r = await api(s).put({ enabled: true, weeks: 5 });
        expect(r.body.data).toMatchObject({ enabled: true, weeks: 5, since: ago(0), nextCount: 0 });
        await run();
        expect(mockOutbox).toHaveLength(0);
        const pub = await request(server).get(`/api/salon/${s.slug}`);
        expect(pub.body.data.winback).toBe(true); // la page de réservation prévient le client
    });

    test('valeurs refusées, employé refusé', async () => {
        const s = await salon();
        for (const weeks of [1, 27, 4.5, 'x']) expect((await api(s).put({ weeks })).status).toBe(400);
        expect((await api(s).put({ message: ' ' })).status).toBe(400);
        const e = await db.createEmployee({ salon: s._id, name: 'Employé', email: `e${++n}@exemple.test` });
        const emp = createToken({ employeeId: e._id, salonId: s._id, role: 'employee' });
        const r = await request(server).put(`/api/pro/salon/${s._id}/winback-settings`).set('Authorization', `Bearer ${emp}`).send({ enabled: false });
        expect(r.status).toBe(403);
    });

    test('l\'e-mail de test part au salon, à personne d\'autre', async () => {
        const s = await salon({ email: 'patron@exemple.test' });
        await client(s, 30);
        const r = await api(s).test({ subject: 'Essai', message: 'Bonjour' });
        expect(r.body.data).toEqual({ to: 'patron@exemple.test' });
        expect(sentTo()).toEqual(['patron@exemple.test']);
        expect(mockOutbox[0].subject).toBe('Essai');
    });

    test('la liste annonce les prochaines relances et compte les retours', async () => {
        const s = await salon();
        await client(s, 20, { name: 'Bientôt' });
        const back = await client(s, 30, { name: 'Revenu' });
        await run();
        await visit(s, back, -2, -0.01);
        const d = (await api(s).get()).body.data;
        expect(d.next).toEqual([{ name: 'Bientôt', lastVisit: ago(20), sendOn: new Date(Date.now() + 8 * DAY).getDay() === 0 ? ago(-9) : ago(-8) }]);
        expect(d.stats).toEqual({ sent: 1, back: 1 });
    });
});

test('texte sans prénom', () => {
    expect(lib.fillText('{prenom}, on se revoit bientôt ?', '')).toBe('On se revoit bientôt ?');
    expect(lib.fillText('Salut {prenom} !', 'Léa Dupont')).toBe('Salut Léa !');
});
