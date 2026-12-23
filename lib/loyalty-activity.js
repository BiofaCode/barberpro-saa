// Ce qui s'est passé au comptoir, lu dans client.loyaltyEvents (voir server.js et lib/loyalty-points.js).
const HISTORY_MAX = 30;

const eventsOf = client => (Array.isArray(client?.loyaltyEvents) ? client.loyaltyEvents : []).filter(e => e?.at);
const isReward = e => e.type === 'redeem' || e.type === 'spend';
const valueOf = e => Number(e.type === 'points' ? e.points : e.stamps) || 0;

// Derniers mouvements d'une carte, du plus récent au plus ancien.
//   { at, kind: 'stamps'|'points', value, amount? } ou { at, kind: 'reward', name, points? }
function cardHistory(client, max = HISTORY_MAX) {
    return eventsOf(client).slice(-max).reverse().map(e => {
        if (isReward(e)) return { at: e.at, kind: 'reward', name: e.reward || '', ...(e.type === 'spend' ? { points: Number(e.points) || 0 } : {}) };
        return { at: e.at, kind: e.type === 'points' ? 'points' : 'stamps', value: valueOf(e), ...(e.amount ? { amount: e.amount } : {}) };
    });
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
            else seen += Math.sign(valueOf(e));
        }
        visits += Math.max(0, seen);
    }
    return { visits, rewards, newClients };
}

module.exports = { cardHistory, monthSummary };
