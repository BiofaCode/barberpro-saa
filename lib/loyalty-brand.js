/**
 * Marque du service de fidélité vendu à part (site dans fidelite/).
 * Changer le nom : NAME et SLUG ici, plus la lettre dans fidelite/logo.png et fidelite/icon.png.
 * Le domaine est HOSTS[0] : il doit être relié à Render avant d'ouvrir l'inscription.
 */
const fs = require('fs');
const path = require('path');

const NAME = 'Fidelmo';
const SLUG = 'fidelmo';
const BASE = `/${SLUG}`;
const HOSTS = [`${SLUG}.ch`, `www.${SLUG}.ch`];
// Adresse publique : retour de Stripe, e-mails, balise canonical.
const SITE = `https://${HOSTS[0]}`;
const DIR = path.join(__dirname, '..', 'fidelite');

// Inscription fermée et page cachée de Google tant que LOYALTY_SITE_LIVE ne vaut pas 1.
const isLive = () => process.env.LOYALTY_SITE_LIVE === '1';

const isBrandHost = host => HOSTS.includes(String(host || '').toLowerCase().split(':')[0]);

const ASSETS = {
    'style.css': 'text/css; charset=utf-8',
    'signup.js': 'text/javascript; charset=utf-8',
    'logo.png': 'image/png',
    'icon.png': 'image/png',
    'qr.svg': 'image/svg+xml',
};

const read = file => fs.readFileSync(path.join(DIR, file), 'utf8');
const fill = html => html.replaceAll('{{NAME}}', NAME).replaceAll('{{BASE}}', BASE).replaceAll('{{SITE}}', SITE);

/** Contenu de l'adresse demandée : { type, body }, ou null si elle n'existe pas. */
function loyaltySite(pathname) {
    const page = pathname.slice(BASE.length).replace(/^\/|\/$/g, '');
    if (Object.hasOwn(ASSETS, page)) return { type: ASSETS[page], body: fs.readFileSync(path.join(DIR, page)) };
    const type = 'text/html; charset=utf-8';
    if (page === 'merci') return { type, body: fill(read('merci.html')) };
    if (page !== '') return null;
    const live = isLive();
    return {
        type,
        body: fill(read('index.html')
            .replace('<!--SIGNUP-->', () => read(live ? 'inscription.html' : 'bientot.html').trim())
            .replace('<!--ROBOTS-->', live ? '' : '<meta name="robots" content="noindex">')),
    };
}

// Adresses courtes sur le domaine de la marque : / et /merci au lieu de /fidelmo et /fidelmo/merci.
const brandPath = pathname => ({ '/': BASE, '/merci': `${BASE}/merci` })[pathname] || pathname;

/** L'espace pro est le même que celui de Kreno : sur le domaine de la marque, il prend son nom et ses couleurs. */
function brandPortal(html) {
    return html
        .replace(/\s*<link rel="(?:canonical|manifest)"[^>]*>/g, '')
        .replaceAll('/pro/images/logo.png', `${BASE}/logo.png`)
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

module.exports = { NAME, BASE, SITE, brandPath, brandPortal, HOSTS, isLive, isBrandHost, loyaltySite };
