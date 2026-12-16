/**
 * Balises SEO de la page publique d'un salon (kreno.ch/s/<slug>), écrites
 * par le serveur dans le <head> : titre, description, Open Graph, canonical
 * et données structurées schema.org (JSON-LD) pour Google.
 *
 * Tout ce qui vient du salon est échappé (HTML et JSON dans <script>).
 */

const DAY_EN = { lundi: 'Monday', mardi: 'Tuesday', mercredi: 'Wednesday', jeudi: 'Thursday', vendredi: 'Friday', samedi: 'Saturday', dimanche: 'Sunday' };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const escHtml = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// JSON sûr dans un <script> : « </script> » ou « <!-- » ne peuvent pas fermer la balise.
const jsonForScript = obj => JSON.stringify(obj)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const httpsUrl = u => (typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(u.trim())) ? u.trim() : '';

// Jour → { open, close } ou null. Deux formats stockés :
// { open: 'HH:MM', close } et { open: bool, openTime, closeTime }.
function dayWindow(h) {
    if (!h) return null;
    if (typeof h.open === 'boolean') return h.open ? { open: h.openTime || '09:00', close: h.closeTime || '19:00' } : null;
    return h.open ? { open: h.open, close: h.close || '19:00' } : null;
}

// « Rue du Clos-de-Serrières 31, 2000 Neuchâtel » → rue, NPA, localité.
function parseAddress(address, city) {
    const raw = String(address || '').trim();
    if (!raw) return null;
    const m = raw.match(/^(.*?)[,\s]+(?:CH-)?(\d{4})\s+([^,\d]+?)\s*(?:,\s*(?:Suisse|Schweiz|Svizzera|Switzerland|CH))?\s*$/i);
    if (m) return { streetAddress: m[1].replace(/,\s*$/, '').trim(), postalCode: m[2], addressLocality: m[3].trim() };
    return { streetAddress: raw, ...(city ? { addressLocality: city } : {}) };
}

function businessType(salon) {
    const c = `${salon.category || ''} ${salon.sector || ''}`.toLowerCase();
    if (/ongl|nail/.test(c)) return 'NailSalon';
    if (/massage|spa/.test(c)) return 'DaySpa';
    if (/coiff|barb/.test(c)) return 'HairSalon';
    if (/beaut|épil|epil|visage|institut/.test(c)) return 'BeautySalon';
    return 'HealthAndBeautyBusiness';
}

function openingHours(hours) {
    if (!hours || typeof hours !== 'object') return [];
    const out = [];
    for (const [day, h] of Object.entries(hours)) {
        const w = dayWindow(h);
        if (!w || !DAY_EN[day] || !HHMM.test(w.open) || !HHMM.test(w.close)) continue;
        const spec = (opens, closes) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${DAY_EN[day]}`, opens, closes });
        // Pause de midi : deux plages, comme sur la fiche Google.
        if (HHMM.test(h.breakStart || '') && HHMM.test(h.breakEnd || '') && h.breakStart > w.open && h.breakEnd < w.close && h.breakStart < h.breakEnd) {
            out.push(spec(w.open, h.breakStart), spec(h.breakEnd, w.close));
        } else {
            out.push(spec(w.open, w.close));
        }
    }
    return out;
}

/**
 * @param {object} salon   document salon (base de données)
 * @param {object} opts    { slug, baseUrl }
 * @returns {string} balises à insérer dans <head>
 */
function salonSeoHead(salon, { slug, baseUrl }) {
    const name = String(salon.name || 'Kreno').trim();
    const addr = parseAddress(salon.address, salon.city);
    const city = salon.city || (addr && addr.addressLocality) || '';
    const category = salon.category && salon.category !== 'Autre' ? String(salon.category) : '';
    const pageUrl = `${baseUrl}/s/${slug}`;
    const image = httpsUrl(salon.branding && salon.branding.heroImage) || httpsUrl(salon.logo);

    const title = `${name}${category ? ` – ${category}` : ''}${city ? ` à ${city}` : ''} | Réservation en ligne`;
    let desc = String(salon.description || '').replace(/\s+/g, ' ').trim();
    if (!desc) {
        desc = `${name}${city ? ` à ${city}` : ''} : tarifs, horaires et prise de rendez-vous en ligne 24h/24.`;
    }
    if (desc.length > 160) desc = desc.slice(0, 157).replace(/\s+\S*$/, '') + '…';

    const services = (salon.services || []).filter(s => s && s.active !== false && s.name);
    const prices = services.map(s => Number(s.price)).filter(p => isFinite(p) && p > 0);
    const b = salon.branding || {};
    const sameAs = ['instagram', 'facebook', 'tiktok', 'youtube'].map(k => httpsUrl(b[k])).filter(Boolean);
    const hours = openingHours(salon.hours);

    const ld = {
        '@context': 'https://schema.org',
        '@type': businessType(salon),
        '@id': `${pageUrl}#salon`,
        name,
        url: pageUrl,
        description: desc,
        ...(image && { image }),
        ...(httpsUrl(salon.logo) && { logo: httpsUrl(salon.logo) }),
        ...(salon.phone && { telephone: String(salon.phone) }),
        ...(salon.email && { email: String(salon.email) }),
        ...(addr && { address: { '@type': 'PostalAddress', ...addr, addressCountry: 'CH' } }),
        ...(hours.length && { openingHoursSpecification: hours }),
        ...(prices.length && { priceRange: `CHF ${Math.min(...prices)}–${Math.max(...prices)}`, currenciesAccepted: 'CHF' }),
        ...(sameAs.length && { sameAs }),
        ...(services.length && {
            hasOfferCatalog: {
                '@type': 'OfferCatalog', name: 'Prestations',
                itemListElement: services.map(s => ({
                    '@type': 'Offer',
                    itemOffered: { '@type': 'Service', name: String(s.name), ...(s.description && { description: String(s.description) }) },
                    ...(isFinite(Number(s.price)) && Number(s.price) > 0 && { price: Number(s.price), priceCurrency: 'CHF' }),
                })),
            },
        }),
        potentialAction: { '@type': 'ReserveAction', target: pageUrl },
    };

    return [
        // Salons de démo prospect (scripts/seed-*.js) et salons en préparation
        // (hideFromSearch, avant la bascule) : jamais indexés.
        (salon.demoSeed || salon.hideFromSearch) ? '<meta name="robots" content="noindex, nofollow">' : '',
        `<title>${escHtml(title)}</title>`,
        `<meta name="description" content="${escHtml(desc)}">`,
        `<link rel="canonical" href="${escHtml(pageUrl)}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:locale" content="fr_CH">`,
        `<meta property="og:site_name" content="${escHtml(name)}">`,
        `<meta property="og:title" content="${escHtml(title)}">`,
        `<meta property="og:description" content="${escHtml(desc)}">`,
        `<meta property="og:url" content="${escHtml(pageUrl)}">`,
        image ? `<meta property="og:image" content="${escHtml(image)}">` : '',
        `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
        `<script type="application/ld+json">${jsonForScript(ld)}</script>`,
    ].filter(Boolean).join('\n  ');
}

module.exports = { salonSeoHead, parseAddress, businessType, openingHours, jsonForScript };
