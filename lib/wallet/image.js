// Images de la carte Wallet : bande de tampons, logo et icône du salon.
// Dessinées en SVG puis converties en PNG. Jamais de texte dans le SVG : le
// serveur n'a pas forcément de police installée.
const sharp = require('sharp');
const { mix } = require('./theme');

// Tracés sur une grille 24×24 (Lucide, licence ISC).
const ICONS = {
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
};
function icon(name, cx, cy, size, color, opacity = 1) {
    const k = size / 24;
    return `<g transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${k})" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`;
}

// Tampons par rangée : 10 → 5+5, 8 → 4+4, 12 → 6+6 ; plus de rangées au-delà de 16.
function layout(n, W, H) {
    let best = null;
    for (let rows = 1; rows <= 5; rows++) {
        const perRow = Math.ceil(n / rows);
        const cell = Math.min(W * 0.94 / perRow, H * 0.94 / rows);
        if (!best || cell > best.cell * 1.02) best = { rows, perRow, cell };
    }
    return best;
}

// Système de points : une barre vers la prochaine récompense (progress de 0 à 1).
function progressSvg({ progress, theme, width, height }) {
    const h = height * 0.2, x = width * 0.08, w = width - 2 * x - h * 2.2, cy = height / 2, r = h * 0.95;
    const done = Math.max(h, w * Math.min(1, Math.max(0, progress)));
    const full = progress >= 1, gx = width - x - r;
    return `<rect x="${x}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${theme.fg}" fill-opacity=".2"/>`
        + (progress > 0 ? `<rect x="${x}" y="${cy - h / 2}" width="${done}" height="${h}" rx="${h / 2}" fill="${theme.stamp}"/>` : '')
        + `<circle cx="${gx}" cy="${cy}" r="${r}" fill="${full ? theme.stamp : 'none'}" stroke="${theme.stamp}" stroke-width="1.5"/>`
        + icon('gift', gx, cy, r * 1.1, full ? theme.stampIcon : theme.stamp);
}

function stripSvg({ stamps, stampsRequired, progress, theme, width, height }) {
    const n = Math.max(1, Math.min(50, stampsRequired | 0));
    const { rows, perRow, cell } = layout(n, width, height);
    const r = cell * 0.41;
    const y0 = (height - rows * cell) / 2 + cell / 2;
    const usesPoints = typeof progress === 'number';
    let out = usesPoints ? progressSvg({ progress, theme, width, height }) : '';
    for (let i = 0; i < n && !usesPoints; i++) {
        const row = Math.floor(i / perRow);
        const inRow = row === rows - 1 ? n - perRow * (rows - 1) : perRow; // dernière rangée centrée
        const cx = (width - inRow * cell) / 2 + cell / 2 + (i % perRow) * cell;
        const cy = y0 + row * cell;
        const last = i === n - 1;
        if (i < stamps) {
            out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${theme.stamp}"/>` + icon(last ? 'gift' : theme.icon, cx, cy, r * 1.1, theme.stampIcon);
        } else {
            const next = i === stamps; // la prochaine visite ressort un peu
            out += `<circle cx="${cx}" cy="${cy}" r="${r - 0.75}" fill="${theme.fg}" fill-opacity=".07" stroke="${next || last ? theme.stamp : theme.fg}" stroke-opacity="${next || last ? 1 : 0.35}" stroke-width="1.5"${next ? ` stroke-dasharray="${r * 0.32} ${r * 0.22}"` : ''}/>`;
            out += last ? icon('gift', cx, cy, r * 1.05, theme.stamp) : icon(theme.icon, cx, cy, r * 0.95, theme.fg, 0.2);
        }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${mix(theme.bg, theme.stamp, 0.05)}"/><stop offset="1" stop-color="${mix(theme.bg, theme.stamp, 0.2)}"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/>${out}</svg>`;
}

// width/height en points ; scale 2 ou 3 pour @2x/@3x.
function stampStripPng({ width = 375, height = 144, scale = 1, ...opts }) {
    return sharp(Buffer.from(stripSvg({ ...opts, width, height })), { density: 72 * scale })
        .resize(Math.round(width * scale), Math.round(height * scale), { fit: 'fill' }).png().toBuffer();
}

// Marges vides du logo retirées ; null si l'image est illisible.
async function trimLogo(buffer) {
    try {
        const img = sharp(buffer, { limitInputPixels: 40e6, density: 200 }).rotate().ensureAlpha();
        const png = await img.resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
        return await sharp(png).trim().png().toBuffer().catch(() => png);
    } catch { return null; }
}

// Logo en haut à gauche de la carte Apple (160×50 points au maximum).
function logoPng(logo, scale) {
    return sharp(logo).resize(160 * scale, 50 * scale, { fit: 'inside' }).png().toBuffer();
}

// Icône carrée (notifications Apple, logo rond Google) : logo du salon, sinon ciseaux.
// safe = part de l'image utilisable (Google découpe un cercle).
async function iconPng({ theme, logo = null, size = 29, safe = 0.86 }) {
    if (logo) {
        const inner = Math.max(1, Math.round(size * safe));
        const img = await sharp(logo).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
        return sharp({ create: { width: size, height: size, channels: 4, background: theme.bg } }).composite([{ input: img }]).png().toBuffer();
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><rect width="100" height="100" fill="${theme.bg}"/>${icon(theme.icon, 50, 50, 56, theme.stamp)}</svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = { stampStripPng, iconPng, logoPng, trimLogo };
