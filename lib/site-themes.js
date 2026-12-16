/**
 * Styles, polices et thèmes prédéfinis du site public des salons
 * (kreno.ch/s/<slug>). Une seule liste, servie par GET /api/site-themes
 * au portail pro et à l'app : un nouveau thème ici apparaît partout,
 * sans nouvelle version de l'app.
 *
 * Enregistré dans salon.branding : style, font, theme (id du thème choisi)
 * + les 4 couleurs habituelles. Tout est facultatif : sans valeur, la page
 * choisit selon la catégorie du salon (comme avant).
 */

// Mise en page des titres. Le site (website/css/site.css) a une règle par id.
const STYLES = [
    { id: 'affiche', label: 'Affiche', description: 'Titres en grandes capitales, très contrasté', defaultFont: 'archivo' },
    { id: 'elegant', label: 'Élégant', description: 'Titres fins avec empattements, plus d’air', defaultFont: 'newsreader' },
    { id: 'epure', label: 'Épuré', description: 'Simple et doux, coins arrondis', defaultFont: 'manrope' },
];

// Police des titres (le texte courant reste lisible en Archivo).
// Fichiers dans website/fonts/ (licence OFL, voir LICENSE.txt).
const FONTS = [
    { id: 'archivo', label: 'Affiche', family: 'Archivo', googleFont: 'Archivo' },
    { id: 'newsreader', label: 'Classique', family: 'Newsreader', googleFont: 'Newsreader' },
    { id: 'dmserif', label: 'Chic', family: 'DM Serif Display', googleFont: 'DM Serif Display' },
    { id: 'manrope', label: 'Moderne', family: 'Manrope', googleFont: 'Manrope' },
];

const THEMES = [
    { id: 'barbier-noir', name: 'Noir & or', style: 'affiche', font: 'archivo', primaryColor: '#C9A55C', accentColor: '#E0C285', backgroundColor: '#0E0E10', textColor: '#F4EFE6' },
    { id: 'beton', name: 'Béton', style: 'affiche', font: 'archivo', primaryColor: '#151515', accentColor: '#3A3A3A', backgroundColor: '#ECEBE8', textColor: '#141414' },
    { id: 'atelier-rouge', name: 'Atelier rouge', style: 'affiche', font: 'archivo', primaryColor: '#C8102E', accentColor: '#E5484D', backgroundColor: '#F6F1EA', textColor: '#1B1B1B' },
    { id: 'salon-creme', name: 'Crème & bordeaux', style: 'elegant', font: 'newsreader', primaryColor: '#7A2E3A', accentColor: '#A45162', backgroundColor: '#F7F1EA', textColor: '#2A1E1B' },
    { id: 'rose-poudre', name: 'Rose poudré', style: 'elegant', font: 'dmserif', primaryColor: '#B4536B', accentColor: '#D98A9C', backgroundColor: '#FBF4F2', textColor: '#2B1D22' },
    { id: 'nuit-chic', name: 'Nuit chic', style: 'elegant', font: 'dmserif', primaryColor: '#D8B38A', accentColor: '#EBCFAE', backgroundColor: '#15161C', textColor: '#EFE9E1' },
    { id: 'spa-sauge', name: 'Sauge', style: 'epure', font: 'manrope', primaryColor: '#4F6F55', accentColor: '#8FAE93', backgroundColor: '#F3F5EF', textColor: '#1F2A21' },
    { id: 'minimal', name: 'Minimal', style: 'epure', font: 'manrope', primaryColor: '#111111', accentColor: '#555555', backgroundColor: '#FFFFFF', textColor: '#111111' },
    { id: 'bleu-nuit', name: 'Bleu nuit', style: 'epure', font: 'manrope', primaryColor: '#7FA7FF', accentColor: '#A9C3FF', backgroundColor: '#0D1424', textColor: '#E8EEF9' },
];

const STYLE_IDS = STYLES.map(s => s.id);
const FONT_IDS = FONTS.map(f => f.id);
const THEME_IDS = THEMES.map(t => t.id);

// Valeur envoyée par le portail / l'app → valeur enregistrée.
// '' = automatique. Inconnu = on garde l'ancienne valeur.
function cleanChoice(value, allowed, previous) {
    if (value === undefined) return previous || '';
    if (value === '' || value === null) return '';
    return allowed.includes(value) ? value : (previous || '');
}

module.exports = { STYLES, FONTS, THEMES, STYLE_IDS, FONT_IDS, THEME_IDS, cleanChoice };
