// Système de points : le commerce donne des points selon le montant payé, le client les
// échange contre la récompense de son choix (l'autre système, les tampons, compte les visites).
//   salon.loyalty = { mode: 'points', pointsPerChf, rewards: [{ id, name, points }] }
//   client.loyaltyEvents = [{ type: 'points', points, amount?, at, by } | { type: 'spend', points, reward, at, by }]
// Tampons et points sont comptés à part : changer de système n'efface rien.
const crypto = require('crypto');

const MODES = ['stamps', 'points'];
const MAX_REWARDS = 12, MAX_POINTS = 100000, MAX_AMOUNT = 10000;

const intIn = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

// Récompenses enregistrées ou envoyées par l'app, de la moins chère à la plus chère. null si invalides.
function cleanRewards(list) {
    if (!Array.isArray(list) || list.length > MAX_REWARDS) return null;
    const ids = new Set(), out = [];
    for (const r of list) {
        const name = typeof r?.name === 'string' ? r.name.trim().slice(0, 80) : '';
        const points = intIn(r?.points, 1, MAX_POINTS);
        if (!name || !points) return null;
        let id = typeof r.id === 'string' && /^[\w-]{1,32}$/.test(r.id) ? r.id : '';
        if (!id || ids.has(id)) id = crypto.randomBytes(6).toString('hex');
        ids.add(id);
        out.push({ id, name, points });
    }
    return out.sort((a, b) => a.points - b.points);
}

const pointsPerChfOf = v => intIn(v, 1, 100);

// Montant payé en CHF, au centime. null si invalide.
function cleanAmount(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    const cents = Math.round(v * 100);
    return cents > 0 && cents <= MAX_AMOUNT * 100 ? cents / 100 : null;
}
// Calcul en centimes : 0.29 × 100 donne 28.999… en virgule flottante.
const pointsFor = (amount, perChf) => Math.floor(Math.round(amount * 100) * perChf / 100);

function pointsCard(client, settings) {
    let balance = 0, rewardsRedeemed = 0, lastRedeemedAt = null;
    for (const e of Array.isArray(client?.loyaltyEvents) ? client.loyaltyEvents : []) {
        const p = Number(e?.points) || 0;
        if (e?.type === 'points') balance += p;
        else if (e?.type === 'spend') { balance -= p; rewardsRedeemed++; lastRedeemedAt = e.at || lastRedeemedAt; }
    }
    balance = Math.max(0, balance);
    const available = settings.rewards.filter(r => r.points <= balance);
    const next = settings.rewards.find(r => r.points > balance) || null;
    return {
        mode: 'points', enabled: settings.enabled,
        points: balance, balance, pointsPerChf: settings.pointsPerChf,
        rewards: settings.rewards,
        next: next && { ...next, missing: next.points - balance },
        progress: next ? balance / next.points : 1,
        rewardsAvailable: available.length,
        reward: (available.at(-1) || next)?.name || '',
        rewardsRedeemed, lastRedeemedAt,
        // Écrans qui ne connaissent que les tampons (app Kreno déjà installée) : l'avancée sur 10.
        stampsRequired: 10, stamps: next ? Math.floor(balance / next.points * 10) : 10, remaining: next ? next.points - balance : 0,
        version: Number(client?.loyaltyVersion) || 0,
    };
}

const pts = n => `${n} point${n > 1 ? 's' : ''}`;
function pointsText(card) {
    const next = card.next ? `Encore ${pts(card.next.missing)} avant : ${card.next.name}` : '';
    if (!card.rewardsAvailable) return next;
    return [`À vous offrir : ${card.reward}`, next].filter(Boolean).join('. ');
}
const earnText = perChf => `1 CHF dépensé = ${pts(perChf)}`;

module.exports = { MODES, MAX_POINTS, cleanRewards, pointsPerChfOf, cleanAmount, pointsFor, pointsCard, pointsText, earnText, pts, intIn };
