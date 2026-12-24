// Ce qui s'est passé au comptoir, lu dans client.loyaltyEvents (voir server.js et lib/loyalty-points.js).
const HISTORY_MAX = 30;

const eventsOf = client => (Array.isArray(client?.loyaltyEvents) ? client.loyaltyEvents : []).filter(e => e?.at);
const isReward = e => e.type === 'redeem' || e.type === 'spend';
const isGift = e => e.by === 'welcome'; // cadeau d'inscription : pas un passage
const valueOf = e => Number(e.type === 'points' ? e.points : e.stamps) || 0;

// Derniers mouvements d'une carte, du plus récent au plus ancien.
//   { at, kind: 'stamps'|'points', value, amount? } ou { at, kind: 'reward', name, points? }
// staff : { id: nom } de l'équipe. Donne « who » dès que ce n'est pas forcément la même personne.
function cardHistory(client, staff = {}, max = HISTORY_MAX) {
    const events = eventsOf(client).slice(-max).reverse();
    const ids = events.map(e => e.byId).filter(Boolean);
    const several = Object.keys(staff).length > 1 || ids.some(id => !Object.hasOwn(staff, id));
    const who = e => (several && e.byId ? { who: Object.hasOwn(staff, e.byId) ? staff[e.byId] : 'Ancien membre' } : {});
    return events.map(e => ({ ...line(e), ...who(e) }));
}
function line(e) {
    if (isReward(e)) return { at: e.at, kind: 'reward', name: e.reward || '', ...(e.type === 'spend' ? { points: Number(e.points) || 0 } : {}) };
    return { at: e.at, kind: e.type === 'points' ? 'points' : 'stamps', value: valueOf(e), ...(e.amount ? { amount: e.amount } : {}), ...(isGift(e) ? { gift: true } : {}) };
}

// Chiffres d'un mois. Un ajout annulé retire le passage qu'il avait compté.
function monthSummary(clients, inMonth) {
    let visits = 0, rewards = 0, newClients = 0;
    for (const c of clients || []) {
        if (c?.createdAt && inMonth(c.createdAt)) newClients++;
        let seen = 0;
        for (const e of eventsOf(c)) {
            if (!inMonth(e.at)) continue;
            if (isReward(e)) rewards++;
            else if (!isGift(e)) seen += Math.sign(valueOf(e));
        }
        visits += Math.max(0, seen);
    }
    return { visits, rewards, newClients };
}

// Dernier passage (ISO), ou null. Un ajout annulé ne compte pas. lastBooking : dernier rendez-vous fait.
// Un client qui s'est inscrit au comptoir était là ce jour-là.
function lastVisitAt(client, lastBooking = null) {
    const seen = [];
    for (const e of eventsOf(client)) {
        if (isGift(e)) continue;
        if (isReward(e) || valueOf(e) > 0) seen.push(e.at);
        else seen.pop();
    }
    const joined = client?.source === 'loyalty' ? client.createdAt : null;
    return [seen.at(-1), lastBooking, joined].filter(Boolean).sort().at(-1) || null;
}

module.exports = { cardHistory, monthSummary, lastVisitAt };
