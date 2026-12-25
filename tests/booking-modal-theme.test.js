/**
 * Fenêtre de réservation publique : en thème clair, son fond doit être opaque
 * (elle est posée sur un voile noir). Le thème sombre garde --color-bg-card.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = p => fs.readFileSync(path.join(__dirname, '../website', p), 'utf8');

// Exécute applySalonBranding (website/js/app.js) avec un document minimal et
// renvoie les variables CSS posées sur <html>.
function brandingVars(branding) {
    const vars = {};
    const el = () => ({ style: {}, setAttribute() {}, appendChild() {} });
    const location = { search: '', origin: 'http://localhost', pathname: '/s/test', href: 'http://localhost/s/test' };
    const window = { location };
    window.parent = window;
    const context = vm.createContext({
        window, location, URLSearchParams, console,
        document: {
            documentElement: { style: { setProperty: (k, v) => { vars[k] = v; } } },
            body: el(), head: el(), createElement: el, createTextNode: el,
            addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
        },
    });
    vm.runInContext(read('js/app.js'), context);
    context.applySalonBranding({ name: 'Salon Test', branding });
    return vars;
}

test('light background: the modal gets the opaque salon background', () => {
    const vars = brandingVars({ primaryColor: '#8B5E3C', backgroundColor: '#FAF7F2' });
    expect(vars['--color-bg-card']).toMatch(/^rgba/); // cartes translucides : pas utilisable sur le voile
    expect(vars['--color-bg-modal']).toBe('#FAF7F2');
});

test('light background with transparency: the modal stays opaque', () => {
    expect(brandingVars({ backgroundColor: '#FAF7F280' })['--color-bg-modal']).toBe('#FAF7F2');
});

test('dark background or no background: nothing changes', () => {
    for (const branding of [{ backgroundColor: '#0D0D0D' }, { primaryColor: '#6366F1' }]) {
        expect(brandingVars(branding)).not.toHaveProperty('--color-bg-modal');
    }
});

test('modal and toast use the opaque background, with the dark colours as fallback', () => {
    expect(read('css/style.css')).toMatch(/\.booking-modal \{[^}]*background: var\(--color-bg-modal, var\(--color-bg-card\)\)/);
    expect(read('js/app.js')).toContain('background:var(--color-bg-modal, var(--color-bg-elevated))');
});
