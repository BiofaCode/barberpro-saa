/**
 * Version intégrée (/s/<slug>?embed=1, ouverte par embed.js) : tout le contenu
 * de <body> est masqué sauf la fenêtre. Les petits messages de showToast sont
 * ajoutés directement dans <body> : ils doivent rester visibles eux aussi.
 */
const fs = require('fs');
const path = require('path');

const read = p => fs.readFileSync(path.join(__dirname, '../website', p), 'utf8');

test.each([
    ['réservation', 'kreno-embed', '#bookingModal'],
    ['Mes RDV', 'kreno-embed-mb', '#myBookingsModal'],
])('embed « %s »: only the modal and the toasts stay visible', (_name, cls, modal) => {
    const rules = read('css/style.css').split('\n').filter(l => l.startsWith(`html.${cls} body > *`));
    expect(rules).toEqual([`html.${cls} body > *:not(${modal}):not(.toast) { display: none !important; }`]);
});

test('showToast adds a .toast directly in <body>', () => {
    const fn = read('js/app.js').match(/function showToast\([\s\S]*?\n\}/)[0];
    expect(fn).toContain("classList.add('toast')");
    expect(fn).toContain('document.body.appendChild(t)');
});
