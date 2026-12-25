/**
 * Un client inscrit à la carte de fidélité puis qui réserve garde une seule fiche,
 * même si son numéro ou son e-mail est écrit autrement.
 */
const { intlPhone } = require('../lib/phone');

let db;
beforeAll(() => { db = require('../db'); });

const SALON = `match-${Date.now()}`;

test('numéros suisses et étrangers', () => {
    expect(['079 123 45 67', '+41 79 123 45 67', '0041791234567', '+41 (0)79 123 45 67'].map(intlPhone)).toEqual(Array(4).fill('41791234567'));
    expect(intlPhone('+33 6 12 34 56 78')).toBe('33612345678');
    expect(intlPhone('12')).toBeNull();
});

test('même client si le numéro ou l\'e-mail est écrit autrement', async () => {
    const card = await db.createClient(SALON, { name: 'Léa', phone: '079 123 45 67', email: 'lea@example.com' });
    for (const contact of [{ phone: '+41791234567' }, { phone: '0041 79 123 45 67' }, { email: 'Lea@Example.com', phone: '' }]) {
        expect((await db.findOrCreateClient(SALON, { name: 'Léa M.', ...contact }))._id).toBe(card._id);
    }
});

test('ancienne fiche avec des majuscules dans l\'e-mail', async () => {
    const old = await db.createClient(SALON, { name: 'Zoé', email: 'Zoe.K@Example.com' });
    expect((await db.findOrCreateClient(SALON, { name: 'Zoé K.', email: 'zoe.k@example.com' }))._id).toBe(old._id);
    expect((await db.findOrCreateClient(SALON, { name: 'Autre', email: 'zoexk@example.com' }))._id).not.toBe(old._id);
});

test('autre numéro, autre pays ou autre salon : nouvelle fiche', async () => {
    const a = await db.createClient(SALON, { name: 'A', phone: '078 000 11 22' });
    const others = [[SALON, '078 000 11 23'], [SALON, '+33780001122'], [`${SALON}-2`, '0780001122']];
    for (const [salon, phone] of others) {
        expect((await db.findOrCreateClient(salon, { name: 'B', phone }))._id).not.toBe(a._id);
    }
});
