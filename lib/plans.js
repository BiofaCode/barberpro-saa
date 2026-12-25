// Abonnements Kreno : prix et ce que chaque formule contient. Source unique côté serveur.
const PLANS = {
    fidelite: { amount: 2900, name: 'Pack Fidélité', employees: 999, booking: false, loyalty: true },
    starter: { amount: 3900, name: 'Pack Starter', employees: 1, booking: true, loyalty: false },
    pro: { amount: 5900, name: 'Pack Pro', employees: 5, booking: true, loyalty: true },
    premium: { amount: 8900, name: 'Pack Premium', employees: 999, booking: true, loyalty: true },
};
const DEFAULT_PLAN = 'pro';

function planOf(salon) {
    const p = salon?.subscription?.plan || salon?.plan;
    return Object.hasOwn(PLANS, p || '') ? p : DEFAULT_PLAN;
}
const hasBooking = salon => PLANS[planOf(salon)].booking;

// Un salon Starter qui utilisait déjà la carte avant qu'elle soit réservée à Pro la garde
// (kept : il peut aussi la désactiver puis la remettre).
const mayUseLoyalty = salon => PLANS[planOf(salon)].loyalty || salon?.loyalty?.enabled === true || salon?.loyalty?.kept === true;

// Prix mensuel en CHF pour un nouvel abonné.
const PLAN_CHF = Object.fromEntries(Object.entries(PLANS).map(([k, p]) => [k, p.amount / 100]));

// Tarifs d'avant le 23 décembre 2026. Les abonnés de cette époque les gardent (Stripe ne change pas
// un abonnement en cours) et leur prix n'était pas toujours enregistré sur le salon.
const OLD_PLAN_CHF = { fidelite: 20, starter: 39, pro: 49, premium: 89 };

// Ce qu'un salon paie par mois : le prix enregistré à l'inscription (ou négocié), sinon l'ancien tarif.
const monthlyPrice = salon => {
    const p = salon?.subscription?.price;
    return typeof p === 'number' && p >= 0 ? p : OLD_PLAN_CHF[planOf(salon)];
};

// La formule qui correspond à un montant Stripe (en centimes), au tarif actuel ou à l'ancien.
const planForAmount = amount => [PLAN_CHF, OLD_PLAN_CHF]
    .map(prices => Object.keys(prices).find(k => prices[k] * 100 === amount)).find(Boolean) || null;

// Statut Stripe d'un abonnement → statut Kreno (null : on garde le statut en place).
const statusFromStripe = status => ({ trialing: 'trial', active: 'active', past_due: 'past_due', unpaid: 'past_due' })[status] || null;

module.exports = { PLANS, PLAN_CHF, monthlyPrice, planOf, planForAmount, statusFromStripe, hasBooking, mayUseLoyalty };
