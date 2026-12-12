/**
 * Page publique d'un salon (kreno.ch/s/<slug>) : balises SEO écrites par le
 * serveur (lib/salon-seo.js) et page commune website/index.html.
 */
jest.mock('../db', () => ({
    connectDB: jest.fn(),
    seedIfEmpty: jest.fn(),
    findSalons: jest.fn().mockResolvedValue([]),
    findSalonBySlug: jest.fn(),
    findOwners: jest.fn().mockResolvedValue([]),
    findEmployees: jest.fn().mockResolvedValue([]),
    findBookings: jest.fn().mockResolvedValue([]),
    findPushTokensBySalon: jest.fn().mockResolvedValue([]),
}));
jest.mock('../email', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue() }));
jest.mock('../push', () => ({ init: jest.fn(), sendToSalon: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) }));

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const db = require('../db');
const { server } = require('../server');
const { salonSeoHead, parseAddress, businessType, openingHours } = require('../lib/salon-seo');

const SALON = {
    _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', active: true, category: 'Coiffure mixte',
    description: 'Barber et coiffure à Neuchâtel.',
    address: 'Rue du Clos-de-Serrières 31, 2000 Neuchâtel', phone: '076 841 23 80',
    logo: 'https://res.cloudinary.com/x/logo.png',
    branding: { instagram: 'https://instagram.com/da_cutzz', facebook: 'javascript:alert(1)' },
    services: [
        { name: 'Coupe homme', price: 35, duration: 45, active: true },
        { name: 'Ancienne', price: 5, duration: 10, active: false },
    ],
    hours: {
        mardi: { open: '09:00', close: '19:00', breakStart: '12:45', breakEnd: '14:00' },
        samedi: { open: true, openTime: '09:00', closeTime: '17:00' },
        dimanche: { open: false, openTime: '09:00', closeTime: '12:00' },
    },
};
const ldOf = head => JSON.parse(head.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);

describe('parseAddress', () => {
    test.each([
        ['Rue du Clos-de-Serrières 31, 2000 Neuchâtel', { streetAddress: 'Rue du Clos-de-Serrières 31', postalCode: '2000', addressLocality: 'Neuchâtel' }],
        ['Grand-Rue 12, 1630 Bulle, Suisse', { streetAddress: 'Grand-Rue 12', postalCode: '1630', addressLocality: 'Bulle' }],
        ['Bahnhofstrasse 1 8001 Zürich', { streetAddress: 'Bahnhofstrasse 1', postalCode: '8001', addressLocality: 'Zürich' }],
        ['Centre commercial', { streetAddress: 'Centre commercial' }],
    ])('%s', (addr, expected) => expect(parseAddress(addr)).toEqual(expected));
    test('empty → null', () => expect(parseAddress('')).toBeNull());
});

test('businessType follows the salon category', () => {
    expect(businessType({ category: 'Barbier / Coiffure homme' })).toBe('HairSalon');
    expect(businessType({ category: 'Onglerie & Beauté des mains' })).toBe('NailSalon');
    expect(businessType({ category: 'Massage & Spa' })).toBe('DaySpa');
    expect(businessType({ category: 'Institut de beauté' })).toBe('BeautySalon');
    expect(businessType({ sector: 'coiffure' })).toBe('HairSalon');
    expect(businessType({})).toBe('HealthAndBeautyBusiness');
});

test('openingHours reads both stored formats and splits the lunch break', () => {
    const h = openingHours(SALON.hours);
    expect(h.map(s => [s.dayOfWeek.split('/').pop(), s.opens, s.closes])).toEqual([
        ['Tuesday', '09:00', '12:45'], ['Tuesday', '14:00', '19:00'], ['Saturday', '09:00', '17:00'],
    ]);
});

describe('salonSeoHead', () => {
    const head = salonSeoHead(SALON, { slug: 'dacutzz', baseUrl: 'https://kreno.ch' });
    test('title, description, canonical, Open Graph', () => {
        expect(head).toContain('<title>Da Cutzz – Coiffure mixte à Neuchâtel | Réservation en ligne</title>');
        expect(head).toContain('<link rel="canonical" href="https://kreno.ch/s/dacutzz">');
        expect(head).toContain('<meta property="og:type" content="website">');
        expect(head).toContain('<meta property="og:image" content="https://res.cloudinary.com/x/logo.png">');
        expect(head).not.toContain('noindex');
    });
    test('JSON-LD: type, address, hours, only active services, safe links', () => {
        const ld = ldOf(head);
        expect(ld['@type']).toBe('HairSalon');
        expect(ld.address).toMatchObject({ postalCode: '2000', addressLocality: 'Neuchâtel', addressCountry: 'CH' });
        expect(ld.openingHoursSpecification).toHaveLength(3);
        expect(ld.hasOfferCatalog.itemListElement.map(o => o.itemOffered.name)).toEqual(['Coupe homme']);
        expect(ld.sameAs).toEqual(['https://instagram.com/da_cutzz']);
        expect(ld).not.toHaveProperty('aggregateRating');
    });
    test('salon text cannot break out of the tags', () => {
        const evil = salonSeoHead({ ...SALON, name: 'X</script><script>alert(1)</script>', description: 'a" onload="b' }, { slug: 'x', baseUrl: 'https://kreno.ch' });
        expect(evil).not.toMatch(/<\/script><script>alert/);
        expect(evil).not.toContain('a" onload');
        expect(ldOf(evil).name).toBe('X</script><script>alert(1)</script>');
    });
    test('demo / pre-launch salons stay noindex', () => {
        expect(salonSeoHead({ ...SALON, demoSeed: true }, { slug: 'x', baseUrl: 'https://kreno.ch' })).toContain('noindex');
        expect(salonSeoHead({ ...SALON, hideFromSearch: true }, { slug: 'x', baseUrl: 'https://kreno.ch' })).toContain('noindex');
    });
    test('without description, a factual one is written', () => {
        const h = salonSeoHead({ ...SALON, description: '' }, { slug: 'x', baseUrl: 'https://kreno.ch' });
        expect(h).toContain('content="Da Cutzz à Neuchâtel : tarifs, horaires et prise de rendez-vous en ligne 24h/24."');
    });
});

describe('GET /s/:slug', () => {
    beforeEach(() => db.findSalonBySlug.mockResolvedValue(SALON));

    test('one canonical, one title, JSON-LD right after <meta charset>', async () => {
        const res = await request(server).get('/s/dacutzz');
        expect(res.status).toBe(200);
        expect(res.text.match(/rel="canonical"/g)).toHaveLength(1);
        expect(res.text.match(/<title>/g)).toHaveLength(1);
        expect(res.text.indexOf('<meta charset="UTF-8">')).toBeLessThan(res.text.indexOf('<title>'));
        expect(res.text).toContain('window.SALON_SLUG="dacutzz"');
        // Fichiers de la page servis sous /s/<slug>/ (polices comprises)
        expect(res.text).toContain('href="/s/dacutzz/css/site.css');
        expect(res.text).toContain('href="/s/dacutzz/fonts/archivo-latin.woff2"');
    });

    test('page files answer 200', async () => {
        for (const p of ['/s/dacutzz/css/site.css', '/s/dacutzz/js/site.js', '/s/dacutzz/fonts/archivo-latin.woff2']) {
            expect({ p, status: (await request(server).get(p)).status }).toEqual({ p, status: 200 });
        }
    });

    test('public API gives the category (used for the page style)', async () => {
        const res = await request(server).get('/api/salon/dacutzz');
        expect(res.body.data.category).toBe('Coiffure mixte');
    });
});

test('the shared page carries no fake salon data and no Google Fonts', () => {
    const html = fs.readFileSync(path.join(__dirname, '../website/index.html'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '../website/css/style.css'), 'utf8') +
        fs.readFileSync(path.join(__dirname, '../website/css/site.css'), 'utf8');
    for (const fake of ['Paris', '06 12 34 56 78', 'depuis 2018', 'Clients satisfaits']) expect(html).not.toContain(fake);
    expect(html).not.toContain('kreno.ch/book');
    expect(css).not.toContain('fonts.googleapis.com');
});
