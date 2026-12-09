/* ============================================
   Calcul des créneaux proposés au client (page de réservation + popup).
   Fonction pure, partagée navigateur / Node (tests : tests/slots.test.js).

   Réglages du salon (salon.bookingSettings) :
   - interval : « tous les combien » on propose un horaire (5 à 60 min, défaut 30)
   - minGap   : trou minimum accepté entre deux RDV (0 = pas de règle).
                Ex. 30 → pas de coupe à 10h si la précédente finit à 9h45 (15 min perdues).
   La grille repart de chaque plage libre (ouverture, fin d'un RDV, fin de la pause)
   et on propose aussi l'horaire qui finit pile au début du RDV suivant, pour que
   les RDV s'enchaînent sans trou.
   Même calcul côté serveur (server.js daySlots) pour le site ET l'app mobile.
   ============================================ */
(function (root) {
  function toMin(t) {
    const [h, m] = String(t).split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }
  function toHHMM(n) {
    return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  }

  /**
   * @param {object} o
   * @param {string} o.open   'HH:MM'
   * @param {string} o.close  'HH:MM'
   * @param {number} o.duration  durée de la prestation (min)
   * @param {number} [o.interval=30]
   * @param {number} [o.minGap=0]
   * @param {{start:string,duration:number}[]} [o.busy]  RDV + blocages du jour
   * @param {number|null} [o.nowMin]  minutes écoulées aujourd'hui (null si autre jour)
   * @returns {string[]} horaires 'HH:MM' triés
   */
  function computeSlots(o) {
    const open = toMin(o.open);
    const close = toMin(o.close);
    const duration = Math.max(5, Number(o.duration) || 30);
    const interval = Math.max(5, Number(o.interval) || 30);
    const minGap = Math.max(0, Number(o.minGap) || 0);
    const nowMin = o.nowMin == null ? null : Number(o.nowMin);
    const busy = (o.busy || [])
      .map(b => ({ s: toMin(b.start), e: toMin(b.start) + (Number(b.duration) || 30) }))
      .filter(b => b.e > b.s);

    // Plages libres de la journée (entre l'ouverture, les RDV/pauses et la fermeture).
    // La grille repart du début de CHAQUE plage libre : après un RDV qui finit
    // à 10:45, on propose 10:45, 11:30… (pas 11:00, 11:15 qui laissent un trou).
    const merged = busy.slice().sort((a, b) => a.s - b.s).reduce((acc, b) => {
      const last = acc[acc.length - 1];
      if (last && b.s <= last.e) last.e = Math.max(last.e, b.e);
      else acc.push({ s: b.s, e: b.e });
      return acc;
    }, []);
    const windows = [];
    let cursor = open;
    for (const b of merged) {
      if (b.s > cursor) windows.push({ s: cursor, e: Math.min(b.s, close) });
      cursor = Math.max(cursor, b.e);
    }
    if (cursor < close) windows.push({ s: cursor, e: close });

    const cand = new Set();
    for (const w of windows) {
      for (let t = w.s; t + duration <= w.e; t += interval) cand.add(t);
      cand.add(w.e - duration); // finit pile quand le RDV suivant (ou la pause) commence
    }

    const out = [];
    for (const start of cand) {
      const end = start + duration;
      if (start < open || end > close) continue;
      if (nowMin != null && start <= nowMin) continue;
      if (busy.some(b => start < b.e && end > b.s)) continue;

      if (minGap > 0) {
        let prevEnd = open, nextStart = close;
        for (const b of busy) {
          if (b.e <= start && b.e > prevEnd) prevEnd = b.e;
          if (b.s >= end && b.s < nextStart) nextStart = b.s;
        }
        // Le temps déjà passé aujourd'hui n'est pas un « trou » à combler.
        const gapBefore = nowMin != null && prevEnd <= nowMin ? 0 : start - prevEnd;
        const gapAfter = nextStart - end;
        const ok = g => g === 0 || g >= minGap;
        // Si la plage libre est trop courte pour éviter un petit trou, on accepte
        // au moins l'horaire collé au RDV précédent (le meilleur possible).
        const leftover = nextStart - prevEnd - duration;
        const unavoidable = leftover < minGap && gapBefore === 0;
        if (!(ok(gapBefore) && ok(gapAfter)) && !unavoidable) continue;
      }
      out.push(start);
    }
    return out.sort((a, b) => a - b).map(toHHMM);
  }

  const api = { computeSlots, toMin, toHHMM };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KrenoSlots = api;
})(typeof window !== 'undefined' ? window : this);
