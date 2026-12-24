/**
 * Marque du service de fidélité vendu à part (site dans fidelite/).
 * Changer le nom : NAME et SLUG ici, plus la lettre dans fidelite/logo.svg, logo.png et icon.png.
 * Le domaine est HOSTS[0] : il doit être relié à Render avant d'ouvrir l'inscription.
 */
const fs = require('fs');
const path = require('path');
const { HOME, TRADES, stage } = require('./loyalty-trades');

const NAME = 'Fidelmo';
const SLUG = 'fidelmo';
const BASE = `/${SLUG}`;
const HOSTS = [`${SLUG}.ch`, `www.${SLUG}.ch`];
// Adresse publique : retour de Stripe, e-mails, balise canonical.
const SITE = `https://${HOSTS[0]}`;
const DIR = path.join(__dirname, '..', 'fidelite');

// Éditeur affiché dans les pages légales. null = pas encore connu : le site ne peut pas ouvrir.
// La SNC n'est pas encore inscrite au registre du commerce : ne pas écrire « SNC » avant.
const COMPANY = {
    name: 'Osmo Digital',
    email: 'info@osmodigital.ch', // provisoire : l'adresse déjà publiée sur kreno.ch
    address: 'Rue des Noyers 1, 2000 Neuchâtel, Suisse',
    uid: null,
    responsible: null,
};

// Page de maintenance et inscription fermée tant que LOYALTY_SITE_LIVE ne vaut pas 1
// ou qu'il manque une information légale. Le vrai site se relit à /fidelmo/apercu.
const isLive = () => process.env.LOYALTY_SITE_LIVE === '1' && Object.values(COMPANY).every(Boolean);

const isBrandHost = host => HOSTS.includes(String(host || '').toLowerCase().split(':')[0]);

const ASSETS = {
    'style.css': 'text/css; charset=utf-8',
    'signup.js': 'text/javascript; charset=utf-8',
    'maker.js': 'text/javascript; charset=utf-8',
    'app-scan.webp': 'image/webp',
    'app-plus.webp': 'image/webp',
    'app-clients.webp': 'image/webp',
    'logo.svg': 'image/svg+xml',
    'fonts/outfit-400.woff2': 'font/woff2',
    'fonts/outfit-500.woff2': 'font/woff2',
    'fonts/outfit-600.woff2': 'font/woff2',
    'logo.png': 'image/png',
    'icon.png': 'image/png',
    'qr.svg': 'image/svg+xml',
};

const read = file => fs.readFileSync(path.join(DIR, file), 'utf8');
const isTrade = page => Object.hasOwn(TRADES, page);
const LEGAL = { conditions: 'Conditions générales', confidentialite: 'Confidentialité', 'mentions-legales': 'Mentions légales' };
const HTML = 'text/html; charset=utf-8';

/** Remplace {{NOM}} par sa valeur. link : début des adresses des pages (vide sur le domaine de la marque). */
function fill(html, link, title = '', page = '') {
    const t = isTrade(page) ? TRADES[page] : HOME;
    const legal = v => v || '<mark>à compléter</mark>';
    const values = {
        NAME, BASE, SITE, TITLE: title || t.title, LINK: link, PAGE: page,
        DESCRIPTION: t.description, HEADLINE: t.h1, LEAD: t.lead, TRADE: t.trade, CARD: t.card,
        COMPANY: COMPANY.name, EMAIL: COMPANY.email,
        ADDRESS: legal(COMPANY.address), UID: legal(COMPANY.uid), RESPONSIBLE: legal(COMPANY.responsible),
    };
    return html.replace(/\{\{([A-Z]+)\}\}/g, (_, key) => values[key]);
}

/** Contenu de l'adresse demandée : { type, body }, ou null si elle n'existe pas. */
function loyaltySite(pathname, onBrandHost = false) {
    let page = pathname.slice(BASE.length).replace(/^\/|\/$/g, '');
    if (Object.hasOwn(ASSETS, page)) return { type: ASSETS[page], body: fs.readFileSync(path.join(DIR, page)) };
    const live = isLive();
    const preview = /^apercu(\/|$)/.test(page);
    if (preview) page = page.replace(/^apercu\/?/, '');
    if (page !== '' && page !== 'merci' && !isTrade(page) && !Object.hasOwn(LEGAL, page)) return null;

    const root = onBrandHost ? '' : BASE;
    const link = preview ? `${root}/apercu` : root;
    if (!live && !preview) return { type: HTML, body: fill(read('maintenance.html'), link) };
    if (page === 'merci') return { type: HTML, body: fill(read('merci.html'), link) };

    const html = Object.hasOwn(LEGAL, page) ? read('legal.html').replace('<!--CONTENT-->', () => read(`${page}.html`))
        : read('index.html').replace('<!--STAGE-->', () => stage(isTrade(page) ? TRADES[page] : HOME)).replace('<!--SIGNUP-->', () => read(live ? 'inscription.html' : 'bientot.html').trim());
    const robots = live && !preview ? '' : '<meta name="robots" content="noindex">';
    return { type: HTML, body: fill(html.replace('<!--ROBOTS-->', robots), link, LEGAL[page], page) };
}

// Adresses courtes sur le domaine de la marque : /conditions au lieu de /fidelmo/conditions.
function brandPath(pathname) {
    const page = pathname.replace(/^\/|\/$/g, '');
    const known = page === '' || page === 'merci' || isTrade(page) || Object.hasOwn(LEGAL, page) || /^apercu(\/|$)/.test(page);
    return known ? `${BASE}/${page}` : pathname;
}

/** L'espace pro est le même que celui de Kreno : sur le domaine de la marque, il prend son nom et ses couleurs. */
function brandPortal(html) {
    return html
        .replace(/\s*<link rel="(?:canonical|manifest)"[^>]*>/g, '')
        .replaceAll('/pro/images/logo.png', `${BASE}/logo.svg`)
        .replaceAll('Kreno', NAME)
        .replace('</head>', `<style>
        :root { --primary: #C2286A; --primary-dim: rgba(194, 40, 106, .10); --primary-mid: #E0457F; --accent: #E0457F; }
        .login-screen { background: #FFE4EE; }
        .login-screen .login-logo h1 { color: #1D1420; }
        .login-screen .login-logo p { color: #5B4A60; }
        .btn-link-forgot { color: #C2286A !important; }
        .btn-primary:hover, .btn-primary:active { background: #A81F59; }
    </style>
</head>`);
}

module.exports = { NAME, BASE, SITE, COMPANY, brandPath, brandPortal, HOSTS, isLive, isBrandHost, loyaltySite };
