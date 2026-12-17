/* ============================================
   Kreno — page publique d'un salon (kreno.ch/s/<slug>)
   Rendu des sections : en-tête, tarifs, équipe, accès & horaires.
   Tout ce qui vient du salon est échappé (textes saisis par le salon).
   La réservation elle-même reste dans app.js.
   ============================================ */
(function () {
  const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  const DAY_LABEL = { lundi: 'Lundi', mardi: 'Mardi', mercredi: 'Mercredi', jeudi: 'Jeudi', vendredi: 'Vendredi', samedi: 'Samedi', dimanche: 'Dimanche' };
  const JS_DAY = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

  // Phrases génériques des modèles : on préfère la vraie description du salon.
  const GENERIC = [
    'votre salon de coiffure premium', 'excellence, style et précision',
    'coiffure & barber — excellence et style sur mesure', 'institut beauté & spa — prenez soin de vous',
    'épilation douce et professionnelle', "manucure & nail art — l'art à portée de main",
    'massage & bien-être — votre sanctuaire de détente', 'réservez votre rendez-vous en quelques secondes',
  ];
  const isGeneric = s => !s || GENERIC.includes(String(s).trim().toLowerCase()) ||
    /^bienvenue chez\b/i.test(String(s).trim()) || /^l'art d/i.test(String(s).trim());

  // Salons « beauté » : titres en serif ; coiffure/barbier : grotesque étroite.
  const SOFT = /beaut|ongl|onglerie|épil|epil|visage|massage|spa|institut|femme/i;

  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const stripTags = s => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const telHref = p => 'tel:' + String(p || '').replace(/[^\d+]/g, '');
  const httpsUrl = u => /^https:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : '';

  // Jour de la semaine → { open, close } ou null (fermé). Deux formats stockés :
  // { open: 'HH:MM', close } et { open: bool, openTime, closeTime }.
  function dayWindow(h) {
    if (!h) return null;
    if (typeof h.open === 'boolean') return h.open ? { open: h.openTime || '09:00', close: h.closeTime || '19:00' } : null;
    return h.open ? { open: h.open, close: h.close || '19:00' } : null;
  }
  const hhmm = t => String(t || '').replace(/^0(\d)/, '$1').replace(':', 'h').replace(/h00$/, 'h');
  const fmtCHF = n => {
    const v = Number(n);
    if (!isFinite(v)) return esc(n);
    return (Number.isInteger(v) ? String(v) : v.toFixed(2)) + ' CHF';
  };
  const fmtDur = m => {
    const v = Number(m) || 0;
    if (v < 60) return v + ' min';
    const h = Math.floor(v / 60), r = v % 60;
    return h + ' h' + (r ? ' ' + String(r).padStart(2, '0') : '');
  };
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dmy = s => { const [y, m, d] = String(s).split('-'); return `${d}.${m}.${y}`; };

  function cityOf(salon) {
    if (salon.city) return salon.city;
    const m = String(salon.address || '').match(/\b\d{4}\s+([^,\d]+?)\s*(?:,|$)/);
    return m ? m[1].trim() : '';
  }

  // Couleur de texte lisible sur la couleur principale (boutons).
  function readableOn(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return '#111';
    const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return L > 0.35 ? '#111111' : '#FFFFFF';
  }

  // Horaires d'une date : ouverture exceptionnelle, sinon horaire de la semaine.
  function windowOn(salon, d) {
    const od = (salon.openDates || []).find(o => o && o.date === ymd(d));
    return dayWindow(od || (salon.hours && salon.hours[JS_DAY[d.getDay()]]));
  }

  // Statut du jour, d'après les horaires et les fermetures / ouvertures exceptionnelles.
  function todayStatus(salon, now) {
    now = now || new Date();
    const today = ymd(now);
    const closedToday = (salon.closedDates || []).some(c => c && today >= c.start && today <= c.end);
    const w = closedToday ? null : windowOn(salon, now);
    const min = now.getHours() * 60 + now.getMinutes();
    const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
    if (w && min < toMin(w.open)) return { state: 'later', text: `Ouvre aujourd'hui à ${hhmm(w.open)}` };
    if (w && min < toMin(w.close)) return { state: 'open', text: `Ouvert aujourd'hui jusqu'à ${hhmm(w.close)}` };
    // Prochaine ouverture
    for (let i = 1; i <= 14; i++) {
      const d = new Date(now); d.setDate(d.getDate() + i);
      const ds = ymd(d);
      if ((salon.closedDates || []).some(c => c && ds >= c.start && ds <= c.end)) continue;
      const nw = windowOn(salon, d);
      if (nw) {
        const when = i === 1 ? 'demain' : DAY_LABEL[JS_DAY[d.getDay()]].toLowerCase();
        return { state: 'closed', text: `Fermé — rouvre ${when} à ${hhmm(nw.open)}` };
      }
    }
    return salon.hours ? { state: 'closed', text: "Fermé aujourd'hui" } : null;
  }

  function renderHero(salon) {
    const b = salon.branding || {};
    const city = cityOf(salon);
    const category = salon.category && salon.category !== 'Autre' ? salon.category : '';
    const eyebrow = document.getElementById('heroEyebrow');
    if (eyebrow) eyebrow.textContent = [category, city].filter(Boolean).join(' · ');

    const nameEl = document.getElementById('heroName');
    if (nameEl) nameEl.textContent = salon.name || 'Réservation en ligne';

    const lead = !isGeneric(stripTags(b.heroTitle)) ? stripTags(b.heroTitle) : '';
    const sub = !isGeneric(b.heroSubtitle) ? b.heroSubtitle : (salon.description || '');
    const desc = document.querySelector('.hero-description');
    if (desc) {
      desc.textContent = [lead, sub].filter(Boolean).join(' — ');
      desc.hidden = !desc.textContent;
    }

    const st = todayStatus(salon);
    const badge = document.getElementById('heroBadge');
    if (badge) {
      badge.textContent = st ? st.text : '';
      badge.dataset.state = st ? st.state : '';
      badge.hidden = !st;
    }

    if (salon.phone) {
      ['heroCall', 'stickyCall'].forEach(id => {
        const a = document.getElementById(id);
        if (a) { a.href = telHref(salon.phone); a.hidden = false; }
      });
    }

    const facts = document.getElementById('heroFacts');
    if (facts) {
      const items = [];
      if (salon.address) {
        items.push(`<li><a href="#contact"><span class="fact-k">Adresse</span> ${esc(salon.address)}</a></li>`);
      }
      const prices = (salon.services || []).map(s => Number(s.price)).filter(p => p > 0);
      if (prices.length) items.push(`<li><a href="#services"><span class="fact-k">Tarifs</span> dès ${fmtCHF(Math.min(...prices))}</a></li>`);
      facts.innerHTML = items.join('');
      facts.hidden = !items.length;
    }

    const media = document.getElementById('heroMedia');
    const img = document.getElementById('heroBgImage');
    const hero = httpsUrl(b.heroImage) || (/^data:image\//.test(b.heroImage || '') ? b.heroImage : '');
    if (media && img && hero) {
      img.src = hero;
      img.alt = `${salon.name || 'Salon'}${city ? ', ' + city : ''}`;
      media.hidden = false;
      document.getElementById('hero')?.classList.add('has-media');
    }
  }

  function renderPriceList(salon) {
    const list = document.getElementById('priceList');
    if (!list) return;
    const services = salon.services || [];
    if (!services.length) {
      list.innerHTML = '<li class="price-empty">Les prestations seront bientôt affichées. Vous pouvez déjà réserver en ligne.</li>';
      return;
    }
    const MAX = 10;
    list.innerHTML = services.map((s, i) => `
      <li class="price-row${i >= MAX ? ' is-extra' : ''}"${i >= MAX ? ' hidden' : ''}>
        <button type="button" class="price-btn" onclick="openBookingWithService(${i})">
          <span class="price-main">
            <span class="price-name">${esc(s.name)}</span>
            ${s.description ? `<span class="price-desc">${esc(s.description)}</span>` : ''}
          </span>
          <span class="price-meta">
            <span class="price-amount">${fmtCHF(s.price)}</span>
            <span class="price-dur">${fmtDur(s.duration)}</span>
          </span>
          <span class="price-go" aria-hidden="true">›</span>
        </button>
      </li>`).join('') + (services.length > MAX ? `
      <li class="price-more"><button type="button" class="btn btn-ghost" id="priceMoreBtn"
        onclick="this.parentNode.parentNode.querySelectorAll('.is-extra').forEach(e=>e.hidden=false);this.parentNode.remove()">
        Voir toutes les prestations (${services.length})</button></li>` : '');
    const note = document.getElementById('servicesNote');
    if (note && services.some(s => s.paymentMode === 'full_online')) note.textContent = 'Touchez une prestation pour réserver. Certaines se paient en ligne.';
  }

  function renderInfos(salon) {
    const addrEl = document.getElementById('infosAddress');
    if (addrEl && salon.address) {
      const q = encodeURIComponent(`${salon.name || ''} ${salon.address}`.trim());
      addrEl.innerHTML = `
        <h3>Adresse</h3>
        <address>${esc(salon.address)}</address>
        <p class="infos-actions">
          <a class="btn btn-outline btn-sm" href="https://www.google.com/maps/search/?api=1&query=${q}" target="_blank" rel="noopener">Itinéraire Google Maps</a>
          <a class="btn btn-ghost btn-sm" href="https://maps.apple.com/?q=${q}" target="_blank" rel="noopener">Plans (iPhone)</a>
        </p>`;
      addrEl.hidden = false;
    }

    const hoursEl = document.getElementById('infosHours');
    if (hoursEl && salon.hours && Object.keys(salon.hours).length) {
      const todayKey = JS_DAY[new Date().getDay()];
      const rows = DAYS.map(d => {
        const w = dayWindow(salon.hours[d]);
        const h = salon.hours[d] || {};
        let txt = 'Fermé';
        if (w) {
          const bs = h.breakStart, be = h.breakEnd;
          txt = bs && be && bs > w.open && be < w.close
            ? `${hhmm(w.open)} – ${hhmm(bs)}, ${hhmm(be)} – ${hhmm(w.close)}`
            : `${hhmm(w.open)} – ${hhmm(w.close)}`;
        }
        return `<tr${d === todayKey ? ' class="is-today" aria-current="date"' : ''}${w ? '' : ' data-closed'}><th scope="row">${DAY_LABEL[d]}</th><td>${txt}</td></tr>`;
      }).join('');
      hoursEl.innerHTML = `<h3>Horaires</h3><table class="hours-table">${rows}</table>`;
      hoursEl.hidden = false;
    }

    const contactEl = document.getElementById('infosContact');
    if (contactEl) {
      const items = [];
      if (salon.phone) items.push(`<li><a href="${telHref(salon.phone)}">${esc(salon.phone)}</a></li>`);
      if (salon.email && /^[^\s@<>"]+@[^\s@<>"]+$/.test(salon.email)) items.push(`<li><a href="mailto:${esc(salon.email)}">${esc(salon.email)}</a></li>`);
      const b = salon.branding || {};
      const socials = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok'], ['youtube', 'YouTube']]
        .map(([k, label]) => httpsUrl(b[k]) ? `<li><a href="${esc(httpsUrl(b[k]))}" target="_blank" rel="noopener">${label}</a></li>` : '')
        .join('');
      if (items.length || socials) {
        contactEl.innerHTML = `<h3>Contact</h3><ul class="infos-list">${items.join('')}${socials}</ul>`;
        contactEl.hidden = false;
      }
    }

    // Fermetures exceptionnelles à venir (dans les 60 prochains jours)
    const closedEl = document.getElementById('infosClosed');
    if (closedEl) {
      const today = ymd(new Date());
      const limit = ymd(new Date(Date.now() + 60 * 864e5));
      const next = (salon.closedDates || []).filter(c => c && c.end >= today && c.start <= limit)
        .sort((a, b) => a.start.localeCompare(b.start)).slice(0, 3);
      const opens = (salon.openDates || []).filter(o => o && o.date >= today && o.date <= limit).slice(0, 3);
      const parts = [];
      if (next.length) {
        parts.push('Fermeture exceptionnelle : ' + next.map(c =>
          c.start === c.end ? `le ${dmy(c.start)}` : `du ${dmy(c.start)} au ${dmy(c.end)}`).join(' ; ') + '.');
      }
      if (opens.length) {
        parts.push('Ouverture exceptionnelle : ' + opens.map(o =>
          `le ${dmy(o.date)} de ${hhmm(o.openTime)} à ${hhmm(o.closeTime)}`).join(' ; ') + '.');
      }
      if (parts.length) {
        closedEl.textContent = parts.join(' ');
        closedEl.hidden = false;
      }
    }
  }

  function renderReviewsNote(salon) {
    const note = document.getElementById('reviewsNote');
    const reviews = salon.approvedReviews || [];
    if (!note || reviews.length < 3) return;
    const avg = reviews.reduce((s, r) => s + (Number(r.rating) || 0), 0) / reviews.length;
    note.textContent = `${avg.toFixed(1).replace('.', ',')} / 5 sur les ${reviews.length} derniers avis laissés après un rendez-vous.`;
  }

  function applyTheme(salon) {
    const root = document.documentElement;
    const b = salon.branding || {};
    root.style.setProperty('--on-primary', readableOn(b.primaryColor || '#6366F1'));
    // Style et police choisis dans le portail / l'app (lib/site-themes.js) ;
    // sinon selon la catégorie du salon.
    const STYLE_FONT = { affiche: 'archivo', elegant: 'newsreader', epure: 'manrope' };
    const FONTS = ['archivo', 'newsreader', 'dmserif', 'manrope'];
    const auto = SOFT.test(`${salon.category || ''} ${salon.sector || ''}`) ? 'elegant' : 'affiche';
    const style = STYLE_FONT[b.style] ? b.style : auto;
    root.dataset.style = style;
    root.dataset.font = FONTS.includes(b.font) ? b.font : STYLE_FONT[style];
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && /^#[0-9a-f]{6}$/i.test(b.backgroundColor || '')) meta.content = b.backgroundColor;
  }

  window.KrenoSite = {
    render(salon) {
      applyTheme(salon);
      renderHero(salon);
      renderPriceList(salon);
      renderInfos(salon);
      renderReviewsNote(salon);
    },
    // exposés pour les tests
    _dayWindow: dayWindow, _todayStatus: todayStatus, _cityOf: cityOf, _readableOn: readableOn, _isGeneric: isGeneric,
  };
})();
