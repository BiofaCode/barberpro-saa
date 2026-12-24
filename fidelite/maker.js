// Carte d'essai de la page d'accueil : rien n'est enregistré.
const maker = document.getElementById('maker');
const card = document.getElementById('preview');
const poster = document.getElementById('poster');
const info = document.getElementById('scan-info');
// Carte gardée : signup.js l'envoie avec l'inscription.
let keptCard = null;
const NEED = { stamps: 10, points: 200 };
const START = { stamps: 6, points: 140 };
const EXAMPLES = {
  scissors: ['Barbier Nord', 'stamps', 'Une coupe offerte'],
  utensils: ['Kebab du Lac', 'points', 'Un menu offert'],
  'flower-2': ['Institut Rosa', 'stamps', 'Un soin offert'],
  coffee: ['Café Central', 'stamps', 'Un café offert'],
};
let count = { ...START };

// Texte noir ou blanc selon la clarté du fond.
const inkOn = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#1D1420' : '#fff';
};
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;

function draw() {
  const { shop, trade, mode, reward, color } = Object.fromEntries(new FormData(maker));
  const n = count[mode];
  const ink = inkOn(color);
  card.style.cssText = `--c:${color};--t:${ink};--s:${ink}`;
  card.querySelector('b').textContent = shop || 'Votre commerce';
  card.querySelector('strong').textContent = reward || 'Votre récompense';
  card.querySelector('em').textContent = mode === 'stamps' ? `${n} sur ${NEED.stamps}` : `À ${NEED.points} points`;
  poster.style.cssText = `--c:${color};--t:${ink}`;
  poster.querySelector('b').textContent = shop || 'Votre commerce';
  poster.querySelector('strong').textContent = reward || 'Votre récompense';
  poster.querySelector('span').textContent = mode === 'stamps' ? `Après ${NEED.stamps} passages` : `1 CHF = 1 point. À ${NEED.points} points`;
  const stamps = card.querySelector('.stamps');
  stamps.hidden = mode !== 'stamps';
  card.querySelector('.score').hidden = mode !== 'points';
  stamps.innerHTML = Array.from({ length: NEED.stamps }, (_, i) =>
    i < n ? `<span class="on">${icon(trade)}</span>` : `<span>${i === NEED.stamps - 1 ? icon('gift') : ''}</span>`).join('');
  card.querySelector('.pts').firstChild.textContent = `${n} `;
  card.querySelector('.bar').style.setProperty('--p', `${Math.min(100, n / NEED.points * 100)}%`);
}

const SECTORS = { scissors: 'coiffure', utensils: 'kebab', 'flower-2': 'beaute', coffee: 'restaurant' };
function keep() {
  const { shop, trade, mode, reward, color } = Object.fromEntries(new FormData(maker));
  keptCard = { mode, reward, color };
  const kept = document.getElementById('kept'); // absent tant que l'inscription est fermée
  if (!kept) return;
  const el = document.getElementById('signup').elements;
  // Un nom d'exemple n'est pas celui du commerce.
  if (!Object.values(EXAMPLES).some(x => x[0] === shop)) el.salonName.value = shop;
  el.sector.value = SECTORS[trade];
  kept.style.setProperty('--c', color);
  kept.textContent = `Votre carte est gardée : ${reward || 'votre récompense'}, ${mode === 'stamps' ? `après ${NEED.stamps} passages` : `à ${NEED.points} points`}.`;
  kept.hidden = false;
}
document.getElementById('keep').addEventListener('click', keep);

maker.addEventListener('submit', e => e.preventDefault());
maker.addEventListener('input', e => {
  const el = maker.elements;
  if (e.target.name === 'trade') {
    // Les exemples changent avec l'activité, jamais ce que le visiteur a écrit.
    const known = i => Object.values(EXAMPLES).some(x => x[i] === (i ? el.reward : el.shop).value);
    const [shop, mode, reward] = EXAMPLES[e.target.value];
    if (known(0)) el.shop.value = shop;
    if (known(2)) el.reward.value = reward;
    el.mode.value = mode;
  }
  info.textContent = '';
  draw();
  if (keptCard) keep();
});
document.getElementById('scan').addEventListener('click', () => {
  const { mode } = Object.fromEntries(new FormData(maker));
  if (count[mode] >= NEED[mode]) {
    count[mode] = 0;
    info.textContent = 'Récompense donnée, la carte repart à zéro.';
  } else if (mode === 'stamps') {
    count.stamps += 1;
    info.textContent = '1 tampon de plus.';
  } else {
    count.points = Math.min(NEED.points, count.points + 24);
    info.textContent = 'Addition de 24 CHF, 24 points de plus.';
  }
  if (count[mode] >= NEED[mode]) info.textContent = "Carte pleine, la récompense est gagnée.";
  draw();
});
for (const tab of document.querySelectorAll('.views button')) {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('.views button')) {
      t.setAttribute('aria-pressed', t === tab);
      document.getElementById(t.dataset.view).hidden = t !== tab;
    }
    document.getElementById('scan').hidden = tab.dataset.view !== 'preview';
    info.textContent = '';
  });
}
// Page d'un métier : l'essai s'ouvre sur son exemple.
if (maker.dataset.trade) {
  const el = maker.elements;
  el.trade.value = maker.dataset.trade;
  el.color.value = maker.dataset.color;
  [el.shop.value, el.mode.value, el.reward.value] = EXAMPLES[maker.dataset.trade];
}
draw();
