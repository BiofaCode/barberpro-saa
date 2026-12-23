// Numéro au format international, sans « + » : « 079 123 45 67 » et « +41 79 123 45 67 » donnent
// 41791234567 (suisse par défaut). null si ce n'est pas un numéro.
function intlPhone(phone) {
    let n = String(phone || '').replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
    if (n.startsWith('+')) n = n.slice(1);
    else if (n.startsWith('00')) n = n.slice(2);
    else if (n.startsWith('0')) n = `41${n.slice(1)}`;
    return /^\d{8,15}$/.test(n) ? n : null;
}

module.exports = { intlPhone };
