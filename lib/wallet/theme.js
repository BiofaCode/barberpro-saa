// Look de la carte de fidélité, tiré des couleurs du salon (Wallet, page client, app).
//   style 'site'  : fond du site du salon, tampons dans la couleur principale
//   style 'color' : fond dans la couleur principale (ou loyalty.cardColor), tampons clairs (ou foncés)
const DEFAULT_COLOR = '#2448e0';

function normHex(hex) {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return '';
    return '#' + (m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1]).toLowerCase();
}
const hexToRgb = hex => { const h = normHex(hex) || DEFAULT_COLOR; return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); };

function luminance(hex) {
    const [r, g, b] = hexToRgb(hex).map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}
const readableOn = bg => (contrast('#ffffff', bg) >= contrast('#111111', bg) ? '#ffffff' : '#111111');
function mix(a, b, t) {
    const x = hexToRgb(a), y = hexToRgb(b);
    return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

const CARD_STYLES = ['site', 'color'];
const BARBER_ICONS = ['✂️', '✂', '💈', '🪒', '💇', '💇‍♀️', '💇‍♂️'];

function cardTheme(salon) {
    const b = (salon && salon.branding) || {};
    const primary = normHex(b.primaryColor) || DEFAULT_COLOR;
    const cardColor = normHex(salon && salon.loyalty && salon.loyalty.cardColor);
    // Formule Fidélité hors coiffure (café, restaurant…) : jamais de ciseaux par défaut.
    const notHair = salon?.subscription?.plan === 'fidelite' && salon.sector !== 'coiffure';
    const siteBg = normHex(b.backgroundColor);
    const wanted = salon && salon.loyalty && CARD_STYLES.includes(salon.loyalty.cardStyle) ? salon.loyalty.cardStyle : 'site';
    // Fond du site absent, ou trop proche de la couleur principale : tampons illisibles.
    const style = !cardColor && wanted === 'site' && siteBg && contrast(siteBg, primary) >= 2 ? 'site' : 'color';
    const bg = style === 'site' ? siteBg : cardColor || primary;
    const fg = readableOn(bg);
    const stamp = style === 'site' ? primary : fg;
    return {
        style, bg, fg, stamp,
        label: mix(fg, bg, 0.25),
        stampIcon: style === 'site' ? readableOn(primary) : bg,
        icon: BARBER_ICONS.includes(b.icon || '✂️') && !notHair ? 'scissors' : 'check',
    };
}

module.exports = { cardTheme, normHex, hexToRgb, contrast, readableOn, mix, CARD_STYLES };
