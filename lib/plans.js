// Abonnements Kreno : prix et ce que chaque formule contient. Source unique côté serveur.
const PLANS = {
    fidelite: { amount: 2000, name: 'Pack Fidélité', employees: 1, booking: false, loyalty: true },
    starter: { amount: 3900, name: 'Pack Starter', employees: 1, booking: true, loyalty: false },
    pro: { amount: 4900, name: 'Pack Pro', employees: 5, booking: true, loyalty: true },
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

// Prix mensuel en CHF, pour les totaux.
const PLAN_CHF = Object.fromEntries(Object.entries(PLANS).map(([k, p]) => [k, p.amount / 100]));

module.exports = { PLANS, PLAN_CHF, planOf, hasBooking, mayUseLoyalty };
