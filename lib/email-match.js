// Condition de recherche MongoDB : la même adresse, majuscules et espaces autour ignorés
// (des fiches et des rendez-vous plus anciens gardent l'adresse telle que tapée).
function sameEmail(email) {
    const text = String(email || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { $regex: `^\\s*${text}\\s*$`, $options: 'i' };
}

module.exports = { sameEmail };
