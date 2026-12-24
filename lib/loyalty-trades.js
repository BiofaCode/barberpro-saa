// Pages par métier du site de la marque fidélité (/restaurant, /barbier, /institut) : la page d'accueil,
// avec le titre, l'exemple et la carte d'essai du métier. L'accueil utilise HOME.
// trade : valeur de l'activité dans l'essai (fidelite/index.html) ; card, ink : couleur de la carte et de son texte.
const HOME = {
    title: 'la carte de fidélité dans le téléphone',
    description: 'La carte de fidélité dans le téléphone de vos clients, avec des tampons ou des points. Pour restaurants, barbiers, salons et instituts. 29 CHF par mois.',
    h1: 'La fidélité, en un scan.',
    lead: "Posez l'affiche au comptoir. Vos clients la scannent et gardent leur carte dans leur téléphone, avec des tampons ou des points.",
    shop: 'Kebab du Lac', reward: 'Un menu offert', mode: 'points', card: '#1D1420', ink: '#fff', mark: '#F99BBC', trade: '',
};
const TRADES = {
    restaurant: {
        title: 'la carte de fidélité pour restaurants et kebabs',
        description: "La carte de fidélité de votre restaurant ou kebab, dans le téléphone de vos clients. Des points selon l'addition, un menu offert. 29 CHF par mois.",
        h1: 'La fidélité pour votre restaurant.',
        lead: "Un franc dépensé donne un point, et les points donnent un menu. Vos clients gardent leur carte dans leur téléphone, sans app à installer.",
        shop: 'Kebab du Lac', reward: 'Un menu offert', mode: 'points', card: '#B3341F', ink: '#fff', mark: '#fff', trade: 'utensils',
    },
    barbier: {
        title: 'la carte de fidélité pour barbiers et salons',
        description: 'La carte de fidélité de votre barbershop ou salon de coiffure, dans le téléphone de vos clients. Un tampon par visite, une coupe offerte. 29 CHF par mois.',
        h1: 'La fidélité pour votre salon.',
        lead: 'Un tampon par visite, une coupe offerte après dix. Vos clients gardent leur carte dans leur téléphone, sans app à installer.',
        shop: 'Barbier Nord', reward: 'Une coupe offerte', mode: 'stamps', card: '#1D1420', ink: '#fff', mark: '#F99BBC', trade: 'scissors',
    },
    institut: {
        title: 'la carte de fidélité pour instituts de beauté',
        description: 'La carte de fidélité de votre institut de beauté, dans le téléphone de vos clientes et clients. Un tampon par visite, un soin offert. 29 CHF par mois.',
        h1: 'La fidélité pour votre institut.',
        lead: 'Un tampon par visite, un soin offert après dix. Votre clientèle garde sa carte dans son téléphone, sans app à installer.',
        shop: 'Institut Rosa', reward: 'Un soin offert', mode: 'stamps', card: '#F99BBC', ink: '#1D1420', mark: '#1D1420', trade: 'flower-2',
    },
};

/** Affiche et carte du haut de la page. */
function stage(t) {
    const icon = name => `<svg><use href="#i-${name}"/></svg>`;
    const stamps = Array.from({ length: 10 }, (_, i) =>
        i < 6 ? `<span class="on">${icon(t.trade)}</span>` : `<span>${i === 9 ? icon('gift') : ''}</span>`).join('');
    const points = t.mode === 'points';
    const body = points ? '<div class="pts">140 <small>points</small></div><div class="bar" style="--p:70%"></div>' : `<div class="stamps">${stamps}</div>`;
    return `<div class="poster" style="--c:${t.card};--t:${t.ink}"><b>${t.shop}</b><p>Votre carte de fidélité sur votre téléphone</p><img src="{{BASE}}/qr.svg" alt=""><small>${points ? '1 CHF = 1 point. À 200 points' : 'Après 10 passages'}<strong>${t.reward}</strong></small></div>
      <div class="hand"><div class="card" style="--c:${t.card};--t:${t.ink};--s:${t.mark}"><b>${t.shop}</b>${body}<div class="foot"><span>${points ? 'À 200 points' : '6 sur 10'}<strong>${t.reward}</strong></span></div><img class="code" src="{{BASE}}/qr.svg" alt=""></div></div>`;
}

module.exports = { HOME, TRADES, stage };
