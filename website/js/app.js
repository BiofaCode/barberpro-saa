/* ============================================
   SALON PRO - Main Application Logic
   ============================================ */

let SALON_DATA = null;
let _salonDataResolve;

// Embed mode: page opened by /embed.js in a popup on the salon's own website.
// Only the booking modal is shown; closing it and payment redirects are
// handed to the parent page.
const KRENO_EMBED = new URLSearchParams(window.location.search).get('embed') === '1' && window.parent !== window;
const KRENO_EMBED_MY_BOOKINGS = KRENO_EMBED && new URLSearchParams(window.location.search).has('mes-rdv');
if (KRENO_EMBED) document.documentElement.classList.add(KRENO_EMBED_MY_BOOKINGS ? 'kreno-embed-mb' : 'kreno-embed');
function notifyParent(msg) {
  try { window.parent.postMessage(Object.assign({ source: 'kreno' }, msg), '*'); } catch (e) { /* ignore */ }
}
const salonDataReady = new Promise(resolve => { _salonDataResolve = resolve; });

document.addEventListener('DOMContentLoaded', async () => {
  if (window.SALON_SLUG) {
    try {
      const res = await fetch(`/api/salon/${window.SALON_SLUG}`);
      const data = await res.json();
      if (data.success) {
        SALON_DATA = data.data;
        applySalonBranding(SALON_DATA);
      }
    } catch (e) { console.warn('Could not load salon data:', e); }
  }
  _salonDataResolve();
  initNavbar();
  initParticles();
  initCounters();
  initScrollReveal();
  initBookingModal();
  initMobileStickyBtn();
  initScrollTopBtn();
  initGalleryLightbox();

  if (KRENO_EMBED && KRENO_EMBED_MY_BOOKINGS) {
    // Popup « Mes RDV » sur le site du salon (Kreno.openMyBookings)
    openMyBookings();
    notifyParent({ type: 'ready' });
  } else if (KRENO_EMBED) {
    // ?service=<name> pre-selects a service (one button per service on the site)
    window._krenoPresetService = (new URLSearchParams(window.location.search).get('service') || '').trim().toLowerCase();
    await openBooking(true);
    notifyParent({ type: 'ready' });
  }

  // Retour depuis Stripe Checkout (paiement booking)
  const urlP = new URLSearchParams(window.location.search);
  if (urlP.get('booking_success') === 'true') {
    window.history.replaceState({}, '', window.location.pathname);
    setTimeout(() => showPaymentSuccess(), 300);
  } else if (urlP.get('booking_cancel') === 'true') {
    window.history.replaceState({}, '', window.location.pathname);
    setTimeout(() => showPaymentCancelled(), 300);
  }
  // Lien « Mes RDV » direct (ex. ancienne page client du site du salon) : ?mes-rdv=1
  if (!KRENO_EMBED && urlP.has('mes-rdv') && document.getElementById('myBookingsModal')) {
    setTimeout(() => openMyBookings(), 300);
  }
});

function showPaymentSuccess() {
  const modal = document.getElementById('bookingModal');
  if (!modal) return;
  document.getElementById('bookingModalBody').style.display = 'none';
  const stepsEl = document.querySelector('.booking-modal-steps');
  const footerEl = document.querySelector('.booking-modal-footer');
  if (stepsEl) stepsEl.style.display = 'none';
  if (footerEl) footerEl.style.display = 'none';
  // Rebuild the calendar buttons from the context saved before the Stripe redirect.
  let calHtml = '';
  try {
    const raw = sessionStorage.getItem('kreno_pending_cal');
    if (raw) {
      const c = JSON.parse(raw);
      if (c.d && c.t) {
        const [h, mn] = c.t.split(':').map(Number);
        const start = new Date(c.d);
        start.setHours(h, mn, 0, 0);
        const title = `${c.name || 'RDV'} @ ${c.salon || ''}`;
        const desc = c.emp ? `avec ${c.emp}` : '';
        calHtml = calendarButtonsHtml(start, c.dur || 60, title, desc, c.salon || '', { id: c.id, token: c.token });
      }
      sessionStorage.removeItem('kreno_pending_cal');
    }
  } catch (e) { /* non-blocking */ }

  const successView = document.getElementById('bmSuccessView');
  if (successView) {
    successView.style.display = 'flex';
    successView.innerHTML = `
      <div style="text-align:center;padding:2rem 1rem">
        <span class="bm-success-icon">💳</span>
        <h3 style="margin-bottom:0.5rem;font-size:1.3rem;color:var(--color-text-primary)">Paiement reçu — Rendez-vous confirmé !</h3>
        <p style="color:var(--color-text-muted);font-size:0.82rem;margin-bottom:${calHtml ? '1.25rem' : '2rem'}">Vous recevrez une confirmation par email avec tous les détails.</p>
        ${calHtml}
        <button class="btn btn-primary" onclick="closeBooking()" style="margin:0.75rem auto 0">Super, merci !</button>
      </div>
    `;
  }
  modal.classList.add('active');
}

function showPaymentCancelled() {
  // Paiement annulé — on ouvre juste le modal de réservation pour qu'ils réessaient
  openBooking();
}

/* ============================================
   SEO / OG META TAGS
   ============================================ */
function updateMetaTags(salon) {
  const setMeta = (prop, content, attr = 'name') => {
    let el = document.querySelector(`meta[${attr}="${prop}"]`);
    if (!el) { el = document.createElement('meta'); el.setAttribute(attr, prop); document.head.appendChild(el); }
    el.setAttribute('content', content);
  };
  const desc = salon.description || `Prenez rendez-vous en ligne chez ${salon.name}. Réservation rapide, disponible 24h/24.`;
  const img = salon.branding?.heroImage || salon.logo || '';
  const url = window.location.origin + window.location.pathname;

  // Standard meta
  setMeta('description', desc);

  // Open Graph
  setMeta('og:type', 'website', 'property');
  setMeta('og:title', `${salon.name} | Réservation en ligne`, 'property');
  setMeta('og:description', desc, 'property');
  setMeta('og:url', url, 'property');
  if (img) setMeta('og:image', img, 'property');

  // Twitter Card
  setMeta('twitter:card', img ? 'summary_large_image' : 'summary');
  setMeta('twitter:title', `${salon.name} | Réservation en ligne`);
  setMeta('twitter:description', desc);
  if (img) setMeta('twitter:image', img);

  // Canonical
  // Canonical : celui du serveur (sans ?paramètres) fait foi.
  if (!document.querySelector('link[rel="canonical"]')) {
    const canonical = document.createElement('link'); canonical.rel = 'canonical';
    canonical.href = location.origin + location.pathname; document.head.appendChild(canonical);
  }
}

/* ============================================
   SALON BRANDING
   ============================================ */

// --- Safe rendering helpers (salon name/logo/services are owner-controlled) ---
function _esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function _isSafeImgUrl(u) {
  return /^(https?:\/\/|data:image\/)/i.test((u || '').trim());
}
// Renders "Word0 <span>Word1</span> <span>Word2</span>" without HTML injection.
function _renderSalonName(el, name) {
  el.textContent = '';
  const words = String(name || '').split(' ');
  words.forEach((w, i) => {
    if (i > 0) el.appendChild(document.createTextNode(' '));
    if (i === 0) {
      el.appendChild(document.createTextNode(w));
    } else {
      const span = document.createElement('span');
      span.textContent = w;
      el.appendChild(span);
    }
  });
}

function applySalonBranding(salon) {
  if (salon.branding) {
    const b = salon.branding;
    document.documentElement.style.setProperty('--color-primary', b.primaryColor || '#6366F1');
    document.documentElement.style.setProperty('--color-primary-light', b.accentColor || '#818CF8');
    const hex = b.primaryColor || '#6366F1';
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), bl = parseInt(hex.slice(5, 7), 16);
    document.documentElement.style.setProperty('--color-primary-glow', `rgba(${r},${g},${bl},0.25)`);
    document.documentElement.style.setProperty('--color-primary-dark', b.accentColor || '#A88B52');
    if (b.textColor) {
      document.documentElement.style.setProperty('--color-text-primary', b.textColor);
      document.documentElement.style.setProperty('--color-text-secondary', b.textColor.startsWith('#') ? b.textColor + '99' : b.textColor);
      document.documentElement.style.setProperty('--color-text-muted',    b.textColor.startsWith('#') ? b.textColor + '66' : b.textColor);
    }
    if (b.backgroundColor) {
      document.documentElement.style.setProperty('--color-bg', b.backgroundColor);
      document.documentElement.style.setProperty('--color-bg-secondary', b.backgroundColor);
      document.body.style.background = b.backgroundColor;

      // Detect light vs dark theme and adapt CSS variables
      const isLight = _isLightColor(b.backgroundColor);
      if (isLight) {
        document.documentElement.style.setProperty('--color-bg-dark', b.backgroundColor);
        document.documentElement.style.setProperty('--color-bg-card', 'rgba(255,255,255,0.85)');
        document.documentElement.style.setProperty('--color-bg-card-hover', '#FFFFFF');
        // Fenêtres et messages posés sur le voile noir : fond du salon, toujours opaque
        // (slice : le serveur accepte aussi #RRGGBBAA).
        document.documentElement.style.setProperty('--color-bg-modal', b.backgroundColor.slice(0, 7));
        document.documentElement.style.setProperty('--color-bg-elevated', `rgba(${r},${g},${bl},0.06)`);
        document.documentElement.style.setProperty('--color-bg-glass', 'rgba(255,255,255,0.7)');
        document.documentElement.style.setProperty('--hero-overlay',
          `linear-gradient(135deg, rgba(${r},${g},${bl},0.12) 0%, rgba(${r},${g},${bl},0.04) 60%, rgba(${r},${g},${bl},0.08) 100%)`);
        document.documentElement.style.setProperty('--navbar-scrolled-bg', 'rgba(255,255,255,0.92)');
        document.documentElement.style.setProperty('--navbar-scrolled-border', `rgba(${r},${g},${bl},0.15)`);
        document.documentElement.style.setProperty('--badge-bg', `rgba(${r},${g},${bl},0.10)`);
        document.documentElement.style.setProperty('--badge-border', `rgba(${r},${g},${bl},0.20)`);
        document.documentElement.style.setProperty('--map-filter', 'grayscale(0.1)');
        // Slightly tinted text for secondary elements
        if (!b.textColor) {
          // Default text colour is white (dark theme): on a light background
          // titles and names were near-invisible.
          document.documentElement.style.setProperty('--color-text-primary', '#1F2937');
          document.documentElement.style.setProperty('--color-text-secondary', 'rgba(0,0,0,0.5)');
          document.documentElement.style.setProperty('--color-text-muted', 'rgba(0,0,0,0.35)');
        }
      }
    }
  }

  function _isLightColor(hex) {
    if (!hex || !hex.startsWith('#')) return false;
    const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
    // Perceived luminance
    return (r*299 + g*587 + b*114) / 1000 > 150;
  }

  const logoEl = document.querySelector('.nav-logo-text');
  const salonIcon = salon.branding?.icon || '✨';
  document.querySelectorAll('.nav-logo-icon').forEach(el => {
    el.textContent = '';
    if (salon.logo && _isSafeImgUrl(salon.logo)) {
      const img = document.createElement('img');
      img.src = salon.logo.trim();
      img.alt = salon.name || '';
      img.style.cssText = 'width:36px;height:36px;object-fit:cover;border-radius:8px';
      el.appendChild(img);
    } else {
      // Pas de logo : le nom du salon suffit (pas d'emoji générique)
      el.style.display = 'none';
    }
  });
  if (logoEl) _renderSalonName(logoEl, salon.name);

  // Update booking CTA button icon
  const ctaBtn = document.querySelector('.booking-cta-card .btn');
  if (ctaBtn) ctaBtn.textContent = `${salonIcon} Réserver Maintenant`;

  // Update favicon dynamically
  const faviconLink = document.getElementById('faviconLink');
  if (faviconLink) {
    faviconLink.href = salon.logo
      ? salon.logo
      : `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90'%3E${encodeURIComponent(salonIcon)}%3C/text%3E%3C/svg%3E`;
  }


  const stats = salon.branding?.heroStats;
  const statsBlock = document.getElementById('heroStatsBlock');
  // Hide hero stats by default; only show when salon has explicitly configured heroStats
  if (statsBlock) {
    // Valeurs d'exemple du formulaire (2500+ / 8+ / 15+) jamais modifiées :
    // ce ne sont pas de vrais chiffres, on ne les affiche pas.
    const placeholderStats = stats && ['2500+', '8+', '15+'].every((v, i) => String(stats[`stat${i + 1}Value`] || v) === v);
    if (!stats || stats.hide || placeholderStats) {
      statsBlock.style.display = 'none';
    } else {
      statsBlock.style.display = '';
      const el1Val = document.getElementById('heroStat1Value');
      const el1Lab = document.getElementById('heroStat1Label');
      if (el1Val) { el1Val.dataset.count = stats.stat1Value || '2500'; el1Val.textContent = '0'; }
      if (el1Lab) el1Lab.textContent = stats.stat1Label || 'Clients satisfaits';

      const el2Val = document.getElementById('heroStat2Value');
      const el2Lab = document.getElementById('heroStat2Label');
      if (el2Val) { el2Val.dataset.count = stats.stat2Value || '8'; el2Val.textContent = '0'; }
      if (el2Lab) el2Lab.textContent = stats.stat2Label || 'Années d\'expérience';

      const el3Val = document.getElementById('heroStat3Value');
      const el3Lab = document.getElementById('heroStat3Label');
      if (el3Val) { el3Val.dataset.count = stats.stat3Value || '15'; el3Val.textContent = '0'; }
      if (el3Lab) el3Lab.textContent = stats.stat3Label || 'Services uniques';
    }
  }

  document.title = `${salon.name} | Réservation en ligne`;
  updateMetaTags(salon);

  // Footer: nom du salon + badge "Propulsé par Kreno" (masqué si marque blanche Premium)
  const footerNameEl = document.getElementById('footerSalonName');
  if (footerNameEl) footerNameEl.textContent = `© ${new Date().getFullYear()} ${salon.name}. Tous droits réservés.`;
  const poweredEl = document.getElementById('poweredByKreno');
  if (poweredEl && salon.subscription?.plan === 'premium' && salon.whiteLabel?.enabled) {
    poweredEl.style.display = 'none';
  }

  // En-tête, tarifs, accès & horaires (website/js/site.js)
  if (window.KrenoSite) window.KrenoSite.render(salon);

  // Dynamic Gallery
  const gallerySection = document.getElementById('gallery');
  if (gallerySection) {
    const isStarter = salon.subscription?.plan === 'starter' || salon.plan === 'starter';
    if (isStarter || !salon.gallery?.length) {
      gallerySection.style.display = 'none';
      document.querySelectorAll('a[href="#gallery"]').forEach(el => el.style.display = 'none');
    } else {
      gallerySection.style.display = '';
      const galleryGrid = gallerySection.querySelector('.gallery-grid');
      if (galleryGrid) {
        galleryGrid.innerHTML = salon.gallery.map(p => `
          <div class="gallery-item">
            <img src="${_isSafeImgUrl(p.url) ? _esc(p.url) : ''}" alt="${_esc(p.title || ('Réalisation ' + (salon.name || '')))}" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover">
            <div class="gallery-item-overlay"><span>${_esc(p.title || '')}</span></div>
          </div>
        `).join('');
      }
    }
  }

  // Dynamic Testimonials
  const testimonialsSection = document.getElementById('testimonials');
  if (testimonialsSection) {
    const isStarter = salon.subscription?.plan === 'starter' || salon.plan === 'starter';
    if (isStarter) {
      testimonialsSection.style.display = 'none';
      document.querySelectorAll('a[href="#testimonials"]').forEach(el => el.style.display = 'none');
    } else {
      const testimonialsGrid = testimonialsSection.querySelector('.testimonials-grid');
      if (testimonialsGrid) {
        const stars = n => '★'.repeat(Math.max(0, Math.min(5, n || 5))) + '☆'.repeat(5 - Math.max(0, Math.min(5, n || 5)));

        // Merge owner-written testimonials + approved client reviews
        const ownerTestimonials = (salon.testimonials || []).map(t => ({
          stars: t.stars || 5, text: t.text, name: t.name || 'Client', role: t.role || 'Client', isOwnerAdded: true
        }));
        const clientReviews = (salon.approvedReviews || []).map(r => ({
          stars: r.rating, text: r.comment, name: r.clientName || 'Client',
          role: r.service || 'Client vérifié ✓', isOwnerAdded: false
        }));
        const allCards = [...ownerTestimonials, ...clientReviews];

        if (allCards.length === 0) {
          // No reviews configured — keep section hidden
          testimonialsSection.style.display = 'none';
          document.querySelectorAll('a[href="#testimonials"]').forEach(el => el.style.display = 'none');
        } else {
          // Show the section and populate cards
          testimonialsSection.style.display = '';
          testimonialsGrid.innerHTML = allCards.map(t => `
            <div class="testimonial-card reveal active">
              <div class="testimonial-stars" role="img" aria-label="${Math.max(0, Math.min(5, t.stars || 5))} sur 5">${stars(t.stars)}</div>
              <p class="testimonial-text">"${_esc(t.text)}"</p>
              <div class="testimonial-author">
                <div class="testimonial-avatar" style="background:linear-gradient(135deg,var(--color-primary),var(--color-primary-dark));display:flex;align-items:center;justify-content:center;font-size:1.2rem;color:var(--color-bg-dark);">
                  ${t.name ? _esc(t.name[0].toUpperCase()) : '?'}
                </div>
                <div>
                  <div class="testimonial-name">${_esc(t.name)}</div>
                  <div class="testimonial-role">${_esc(t.role)}</div>
                </div>
              </div>
            </div>
          `).join('');
          // Setup dot indicators for mobile carousel
          const dotsEl = document.getElementById('testimonialsDots');
          if (dotsEl) setupTestimonialDots(testimonialsGrid, dotsEl, allCards.length);

          // Pas de `return` ici : il sautait updateFooter / badge / équipe pour les salons à >3 avis.
          if (allCards.length > 3) {
            initTestimonialCarousel(testimonialsGrid);
          } else if (window.innerWidth > 768) {
            // ≤3 cards → grid layout on desktop only; carousel CSS handles mobile
            const cols = 'repeat(auto-fit,minmax(260px,1fr))';
            testimonialsGrid.style.cssText = `display:grid;grid-template-columns:${cols};gap:20px;overflow:visible;scroll-snap-type:none;padding:0`;
          }
        }
      }
    }
  }

  updateFooter(salon);
  updateAvailabilityBadge(salon);
  renderTeamSection(salon);
}

function toggleServices(extra) {
  const hidden = document.querySelectorAll('.service-card-hidden');
  const btn = document.getElementById('svcToggleBtn');
  const isOpen = hidden[0]?.style.display !== 'none';
  hidden.forEach(el => el.style.display = isOpen ? 'none' : '');
  if (btn) btn.innerHTML = isOpen
    ? `Voir les ${extra} autres prestations ▾`
    : `Réduire ▴`;
}

function initTestimonialCarousel(grid) {
  let isHovered = false;
  let index = 0;

  grid.addEventListener('mouseenter', () => isHovered = true);
  grid.addEventListener('mouseleave', () => isHovered = false);

  const cards = () => Array.from(grid.children);

  // Garde les dots synchronisés quand l'utilisateur scrolle à la main.
  const syncDotsToScroll = () => {
    const list = cards();
    if (list.length === 0) return;
    const center = grid.scrollLeft + grid.clientWidth / 2;
    let nearest = 0, best = Infinity;
    list.forEach((card, i) => {
      const cardCenter = card.offsetLeft + card.offsetWidth / 2;
      const d = Math.abs(cardCenter - center);
      if (d < best) { best = d; nearest = i; }
    });
    index = nearest;
    updateDots(nearest);
  };
  grid.addEventListener('scroll', () => {
    window.clearTimeout(grid._scrollSyncT);
    grid._scrollSyncT = window.setTimeout(syncDotsToScroll, 120);
  });

  setInterval(() => {
    if (isHovered) return;
    const list = cards();
    if (list.length <= 1) return;
    index = (index + 1) % list.length;
    const target = list[index];
    // Centre la carte cible dans le viewport du carrousel.
    grid.scrollTo({ left: target.offsetLeft - (grid.clientWidth - target.offsetWidth) / 2, behavior: 'smooth' });
    updateDots(index);
  }, 4000);
}

// Met à jour la classe .active sur les dots (no-op si pas de dots).
function updateDots(activeIndex) {
  const dotsEl = document.getElementById('testimonialsDots');
  if (!dotsEl) return;
  Array.from(dotsEl.children).forEach((dot, i) => {
    dot.classList.toggle('active', i === activeIndex);
  });
}

// Contact, horaires et réseaux sont dans « Accès & horaires » (site.js).
function updateFooter(salon) { /* conservé pour compatibilité */ }

/* ============================================
   NAVIGATION
   ============================================ */
function initNavbar() {
  const navbar = document.getElementById('navbar');
  const hamburger = document.getElementById('navHamburger');
  const navLinks = document.getElementById('navLinks');
  window.addEventListener('scroll', () => navbar.classList.toggle('scrolled', window.scrollY > 50));
  hamburger.addEventListener('click', () => { hamburger.classList.toggle('active'); navLinks.classList.toggle('open'); });
  navLinks.querySelectorAll('a:not(.nav-cta)').forEach(link => {
    link.addEventListener('click', () => { hamburger.classList.remove('active'); navLinks.classList.remove('open'); });
  });
}

function initParticles() {
  const c = document.getElementById('heroParticles'); if (!c) return;
  for (let i = 0; i < 30; i++) {
    const p = document.createElement('div'); p.classList.add('particle');
    p.style.left = Math.random() * 100 + '%'; p.style.animationDelay = Math.random() * 6 + 's';
    p.style.animationDuration = (4 + Math.random() * 4) + 's';
    p.style.width = (2 + Math.random() * 4) + 'px'; p.style.height = p.style.width;
    c.appendChild(p);
  }
}

function initCounters() {
  const observer = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        const raw = e.target.dataset.count;
        const cleanNumber = parseInt(raw.replace(/[^0-9]/g, ''));
        if (isNaN(cleanNumber)) {
          e.target.textContent = raw;
        } else {
          const t = cleanNumber;
          let cur = 0; const inc = t / 60;
          const suffix = raw.replace(/[0-9]/g, ''); // kept non-numbers
          const timer = setInterval(() => { 
            cur += inc; 
            if (cur >= t) { cur = t; clearInterval(timer); } 
            e.target.textContent = Math.floor(cur) + suffix; 
          }, 30);
        }
        observer.unobserve(e.target);
      }
    });
  }, { threshold: 0.5 });
  document.querySelectorAll('[data-count]').forEach(c => observer.observe(c));
}

function initScrollReveal() {
  const observer = new IntersectionObserver(entries => {
    entries.forEach(e => { if (e.isIntersecting) e.target.classList.add('active'); });
  }, { threshold: 0.1, rootMargin: '0px 0px -50px 0px' });
  document.querySelectorAll('.reveal').forEach(r => observer.observe(r));
}

/* ============================================
   BOOKING MODAL — Dynamic Steps
   ============================================ */
let bmState = {};
let bmSteps = [];

function getEmployees() { return SALON_DATA?.employees || []; }
function hasEmployees() { return getEmployees().length >= 1; }
// A "who?" step only makes sense with a choice: a solo barber skips it.
function needsEmployeeStep() { return getEmployees().length > 1; }
function localDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function buildSteps() {
  const steps = [];
  if (needsEmployeeStep()) steps.push({ id: 'employee', label: 'Pro' });
  steps.push({ id: 'service', label: 'Prestation' });
  steps.push({ id: 'datetime', label: 'Date' });
  steps.push({ id: 'info', label: 'Infos' });
  steps.push({ id: 'confirm', label: 'Confirmer' });
  return steps;
}

function renderStepsBar() {
  const bar = document.getElementById('bmStepsBar');
  bar.innerHTML = bmSteps.map((s, i) =>
    (i > 0 ? '<div class="bm-step-line"></div>' : '') +
    `<div class="bm-step" data-step-id="${s.id}">
      <div class="bm-step-num">${i + 1}</div>
      <span>${s.label}</span>
    </div>`
  ).join('');
}

async function openBooking(keepPreset) {
  // Bouton « Réserver » général : aucune prestation présélectionnée.
  if (keepPreset !== true) { window._krenoPresetService = ''; window._krenoPresetAdvance = false; }
  document.getElementById('navHamburger')?.classList.remove('active');
  document.getElementById('navLinks')?.classList.remove('open');
  await salonDataReady;
  bmState = { stepIdx: 0, employee: null, service: null, date: null, time: null, month: new Date().getMonth(), year: new Date().getFullYear() };
  bmSteps = buildSteps();
  renderStepsBar();
  if (needsEmployeeStep()) populateEmployees();
  else {
    // Single pro: chosen automatically (their hours and bookings still apply).
    const only = getEmployees()[0];
    if (only) bmState.employee = { id: only._id, name: only.name };
    populateServices();
  }

  // Reset form fields
  ['bmFirstName', 'bmLastName', 'bmEmail', 'bmPhone', 'bmNotes'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });

  // Hide success, show normal content
  document.getElementById('bmSuccessView').style.display = 'none';
  document.getElementById('bookingModalBody').style.display = 'block';
  document.querySelector('.booking-modal-steps').style.display = 'flex';
  document.querySelector('.booking-modal-footer').style.display = 'flex';

  goToStep(0);
  document.getElementById('bookingModal').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeBooking() {
  document.getElementById('bookingModal').classList.remove('active');
  document.body.style.overflow = '';
  if (KRENO_EMBED) notifyParent({ type: 'close' });
}

function populateEmployees() {
  const grid = document.getElementById('bmEmployeeGrid');
  const emps = getEmployees();

  if (emps.length === 0) {
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:20px;color:var(--text-sec)">Aucun professionnel disponible.</div>';
    return;
  }

  grid.innerHTML = emps.map((e, i) => `
    <button type="button" class="bm-service-card${bmState.employee?.id === e._id ? ' selected' : ''}" onclick="selectEmployee(getEmployees()[${i}]._id, getEmployees()[${i}].name, this, true)">
      <span class="bm-emp-avatar" aria-hidden="true">${_esc((e.name || '?')[0].toUpperCase())}</span>
      <span class="bm-service-name">${_esc(e.name)}</span>
      <span class="bm-service-dur">${_esc((e.specialties || []).join(', ') || 'Toutes prestations')}</span>
    </button>
  `).join('');
}

function selectEmployee(id, name, el, byTap) {
  document.querySelectorAll('#bmEmployeeGrid .bm-service-card').forEach(c => c.classList.remove('selected'));
  el.classList.add('selected');
  bmState.employee = { id, name };
  // Un choix = une étape : on passe directement à la suite.
  if (byTap) setTimeout(() => { if (currentStepId() === 'employee') bmNextStep(); }, 180);
}

function populateServices() {
  const grid = document.getElementById('bmServiceGrid');
  let services = SALON_DATA?.services || [];
  // If an employee is selected, only show services assigned to them (or to everyone = no assignment)
  if (bmState.employee?.id) {
    services = services.filter(s =>
      !s.assignedEmployees || s.assignedEmployees.length === 0 ||
      s.assignedEmployees.includes(bmState.employee.id)
    );
  }
  if (services.length === 0) {
    grid.innerHTML = '<p style="text-align:center;color:var(--color-text-secondary,#888);padding:1.5rem 0">Aucune prestation disponible pour le moment.</p>';
    return;
  }
  // Store services in a lookup so onclick can reference full object
  window._bmServices = {};
  grid.innerHTML = services.map((s, idx) => {
    const pm = s.paymentMode || 'none';
    window._bmServices[idx] = s;
    const payBadge = pm === 'full_online'
      ? `<div style="font-size:.7rem;color:var(--color-primary);margin-top:3px;font-weight:500">💳 Paiement en ligne</div>`
      : '';
    return `
    <button type="button" class="bm-service-card bm-service-row" onclick="selectService(${idx},this,true)">
      <span class="bm-service-name">${_esc(s.name)}</span>
      <span class="bm-service-dur">${_esc(s.duration)} min</span>
      <span class="bm-service-price">${_esc(s.price)} CHF</span>
      ${payBadge}
    </button>
  `}).join('');
  // Embed ?service=<name>: pre-select it whenever the service step is rendered
  const preset = window._krenoPresetService;
  if (preset && !bmState.service) {
    const idx = services.findIndex(s => (s.name || '').toLowerCase() === preset);
    if (idx >= 0) {
      selectService(idx, grid.children[idx]);
      // Venu de la liste des tarifs : on saute l'étape déjà faite.
      if (window._krenoPresetAdvance) {
        window._krenoPresetAdvance = false;
        setTimeout(() => { if (currentStepId() === 'service' && bmState.service) bmNextStep(); }, 0);
      }
    }
  }
}

function selectService(idx, el, byTap) {
  document.querySelectorAll('#bmServiceGrid .bm-service-card').forEach(c => c.classList.remove('selected'));
  el.classList.add('selected');
  bmState.service = window._bmServices[idx];
  if (byTap) setTimeout(() => { if (currentStepId() === 'service') bmNextStep(); }, 180);
}

// Réserver depuis la liste des tarifs : la prestation est déjà choisie.
// Salon à une personne → on va directement au calendrier ; sinon on choisit
// d'abord avec qui (la prestation reste présélectionnée à l'étape suivante).
async function openBookingWithService(idx) {
  const svc = (SALON_DATA?.services || [])[idx];
  window._krenoPresetService = svc ? String(svc.name || '').trim().toLowerCase() : '';
  window._krenoPresetAdvance = !!svc;
  await openBooking(true);
}

function initBookingModal() {
  document.getElementById('bmCalPrev').addEventListener('click', () => {
    bmState.month--; if (bmState.month < 0) { bmState.month = 11; bmState.year--; } renderBmCalendar();
  });
  document.getElementById('bmCalNext').addEventListener('click', () => {
    // Pas de mois entièrement au-delà de la limite de réservation du salon.
    const last = SALON_DATA?.lastBookableDate;
    if (last && new Date(bmState.year, bmState.month + 1, 1) > new Date(`${last}T12:00:00`)) return;
    bmState.month++; if (bmState.month > 11) { bmState.month = 0; bmState.year++; } renderBmCalendar();
  });
  document.getElementById('bookingModal').addEventListener('click', e => { if (e.target === e.currentTarget) closeBooking(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeBooking(); });
}

/* ---- Step Nav ---- */
function currentStepId() { return bmSteps[bmState.stepIdx]?.id; }

function goToStep(idx) {
  bmState.stepIdx = idx;
  const stepId = bmSteps[idx].id;
  document.querySelectorAll('.bm-section').forEach(s => { s.classList.remove('active'); s.style.display = 'none'; });
  const sec = document.querySelector(`.bm-section[data-section="${stepId}"]`);
  if (sec) { sec.style.display = 'block'; sec.classList.add('active'); }

  document.querySelectorAll('.bm-step').forEach(s => {
    const sIdx = bmSteps.findIndex(st => st.id === s.dataset.stepId);
    s.classList.remove('active', 'completed');
    if (sIdx === idx) s.classList.add('active');
    else if (sIdx < idx) s.classList.add('completed');
  });

  document.getElementById('bmPrev').style.display = idx === 0 ? 'none' : '';
  document.getElementById('bmNext').textContent = idx === bmSteps.length - 1 ? '✓ Confirmer' : 'Suivant →';
  if (stepId === 'employee') populateEmployees();
  if (stepId === 'service') populateServices();
  if (stepId === 'datetime') renderBmCalendar();
  if (stepId === 'confirm') populateConfirmation();
}

function bmNextStep() {
  const stepId = currentStepId();
  if (stepId === 'employee' && !bmState.employee) { showToast('Choisissez un professionnel'); return; }
  if (stepId === 'service' && !bmState.service) { showToast('Choisissez une prestation'); return; }
  if (stepId === 'employee' && bmState.employee) { bmState.service = null; }
  if (stepId === 'datetime' && (!bmState.date || !bmState.time)) { showToast('Choisissez une date et un créneau'); return; }
  if (stepId === 'info') {
    const fn = document.getElementById('bmFirstName').value.trim();
    const ln = document.getElementById('bmLastName').value.trim();
    const em = document.getElementById('bmEmail').value.trim();
    const ph = document.getElementById('bmPhone').value.trim();
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em);
    const phoneOk = /^[\d\s\+\-\(\)]{7,}$/.test(ph);
    // Clear previous errors
    ['bmFirstName','bmLastName','bmEmail','bmPhone'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.style.borderColor = ''; el.removeAttribute('data-error'); }
    });
    let hasError = false;
    if (!fn) { markFieldError('bmFirstName'); hasError = true; }
    if (!ln) { markFieldError('bmLastName'); hasError = true; }
    if (!em || !emailOk) { markFieldError('bmEmail', em ? 'Email invalide' : ''); hasError = true; }
    if (!ph || !phoneOk) { markFieldError('bmPhone', ph ? 'Téléphone invalide' : ''); hasError = true; }
    if (hasError) { showToast('Vérifiez les champs en rouge'); return; }
  }
  if (stepId === 'confirm') { submitBooking(); return; }
  goToStep(bmState.stepIdx + 1);
}

function initScrollTopBtn() {
  const btn = document.getElementById('scrollTopBtn');
  if (!btn) return;
  window.addEventListener('scroll', () => {
    btn.classList.toggle('visible', window.scrollY > 400);
  }, { passive: true });
}

function markFieldError(id, msg) {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.borderColor = 'var(--color-error)';
  el.style.boxShadow = '0 0 0 2px rgba(248,113,113,0.2)';
  // Live-clear on input
  const clear = () => { el.style.borderColor = ''; el.style.boxShadow = ''; el.removeEventListener('input', clear); };
  el.addEventListener('input', clear);
}

function bmPrevStep() { if (bmState.stepIdx > 0) goToStep(bmState.stepIdx - 1); }

/* ---- Calendar ---- */
const MONTH_NAMES = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const DAY_MAP = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function isDateClosed(date) {
  const closedDates = SALON_DATA?.closedDates || [];
  const dateStr = localDateStr(date); // not toISOString(): local midnight is the previous UTC day
  return closedDates.some(cd => dateStr >= cd.start && dateStr <= cd.end);
}

// Ouverture exceptionnelle (portail / app) : cette date est ouverte avec ses
// propres horaires, même si ce jour de la semaine est fermé d'habitude.
function openDateOf(date) {
  const dateStr = localDateStr(date);
  return (SALON_DATA?.openDates || []).find(od => od && od.date === dateStr) || null;
}

// Au-delà de la limite choisie par le salon (Réglages → réserver jusqu'à …).
function isBeyondLimit(date) {
  const last = SALON_DATA?.lastBookableDate;
  return !!last && localDateStr(date) > last;
}

function isDayClosed(date) {
  if (isDateClosed(date)) return true;
  if (isBeyondLimit(date)) return true;
  if (openDateOf(date)) return false;
  const dayName = DAY_MAP[date.getDay()];

  if (bmState.employee && bmState.employee.id) {
    const emp = (SALON_DATA?.employees || []).find(e => e._id === bmState.employee.id);
    if (emp && emp.hours) return !normalizeHours(emp.hours[dayName]).isOpen;
  }

  if (!SALON_DATA?.hours) return date.getDay() === 0;
  return !normalizeHours(SALON_DATA.hours[dayName]).isOpen;
}

// Normalize a day hours entry to { open: '09:00', close: '19:00', isOpen: bool }
function normalizeHours(h) {
  if (!h) return { open: '09:00', close: '19:00', isOpen: false };
  // New format: { open: bool, openTime: 'HH:MM', closeTime: 'HH:MM' }
  if (typeof h.open === 'boolean') {
    return { open: h.openTime || '09:00', close: h.closeTime || '19:00', isOpen: h.open };
  }
  // Old format: { open: 'HH:MM', close: 'HH:MM' }
  return { open: h.open || '09:00', close: h.close || '19:00', isOpen: !!(h.open) };
}

function getOpenHours(date) {
  const od = openDateOf(date);
  if (od) return normalizeHours(od);
  const dayName = DAY_MAP[date.getDay()];

  if (bmState.employee && bmState.employee.id) {
    const emp = (SALON_DATA?.employees || []).find(e => e._id === bmState.employee.id);
    if (emp && emp.hours && emp.hours[dayName]) {
      const norm = normalizeHours(emp.hours[dayName]);
      if (norm.isOpen) return norm;
    }
  }

  if (!SALON_DATA?.hours) return { open: '09:00', close: '19:00', isOpen: true };
  return normalizeHours(SALON_DATA.hours[dayName]) || { open: '09:00', close: '19:00', isOpen: true };
}

function renderBmCalendar() {
  const grid = document.getElementById('bmCalGrid');
  const monthEl = document.getElementById('bmCalMonth');
  const dayNames = grid.querySelectorAll('.bm-cal-dayname');
  grid.innerHTML = ''; dayNames.forEach(dn => grid.appendChild(dn));
  monthEl.textContent = `${MONTH_NAMES[bmState.month]} ${bmState.year}`;
  const firstDay = new Date(bmState.year, bmState.month, 1);
  const lastDay = new Date(bmState.year, bmState.month + 1, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let startDay = firstDay.getDay() === 0 ? 6 : firstDay.getDay() - 1;
  for (let i = 0; i < startDay; i++) { const b = document.createElement('div'); b.classList.add('bm-cal-day', 'empty'); grid.appendChild(b); }
  for (let d = 1; d <= lastDay.getDate(); d++) {
    const el = document.createElement('button'); el.classList.add('bm-cal-day'); el.textContent = d;
    const date = new Date(bmState.year, bmState.month, d);
    el.dataset.date = localDateStr(date);
    if (date < today || isDayClosed(date)) { el.classList.add('disabled'); el.disabled = true; }
    else {
      el.addEventListener('click', () => {
        grid.querySelectorAll('.bm-cal-day').forEach(x => x.classList.remove('selected'));
        el.classList.add('selected'); bmState.date = date; bmState.time = null; renderBmTimeSlots();
      });
    }
    if (date.getTime() === today.getTime()) el.classList.add('today');
    if (bmState.date && date.getTime() === bmState.date.getTime()) el.classList.add('selected');
    grid.appendChild(el);
  }
  // Limite de réservation : on l'écrit sous le calendrier (sinon les jours grisés surprennent).
  const last = SALON_DATA?.lastBookableDate;
  let note = document.getElementById('bmCalLimit');
  if (last && !note) {
    note = document.createElement('p');
    note.id = 'bmCalLimit';
    note.style.cssText = 'font-size:.8rem;color:var(--color-text-muted);text-align:center;margin:.6rem 0 0';
    grid.insertAdjacentElement('afterend', note);
  }
  if (note) {
    note.hidden = !last;
    if (last) {
      note.textContent = `Réservations en ligne ouvertes jusqu'au ${new Date(`${last}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}.`;
    }
    const nextBtn = document.getElementById('bmCalNext');
    if (nextBtn) nextBtn.disabled = !!last && new Date(bmState.year, bmState.month + 1, 1) > new Date(`${last}T12:00:00`);
  }
  greyOutFullDays();
}

// Jours complets du mois affiché : grisés et bloqués, comme les jours fermés.
// Calculés par le serveur pour la prestation et le professionnel choisis. Si la
// réponse n'arrive pas, le calendrier reste utilisable comme avant.
async function greyOutFullDays() {
  if (!bmState.service || !SALON_DATA?.slug) return;
  const month = `${bmState.year}-${String(bmState.month + 1).padStart(2, '0')}`;
  const query = `month=${month}&employeeId=${encodeURIComponent(bmState.employee?.id || '')}&service=${encodeURIComponent(bmState.service.name)}`;
  bmState.fullDaysQuery = query;
  let fullDays = [];
  try {
    const r = await fetch(`/api/salon/${SALON_DATA.slug}/full-days?${query}`);
    if (r.ok) fullDays = (await r.json()).data?.fullDays || [];
  } catch (e) { return; }
  if (bmState.fullDaysQuery !== query) return; // mois ou prestation changés entre-temps
  for (const day of fullDays) {
    const el = document.querySelector(`#bmCalGrid .bm-cal-day[data-date="${day}"]`);
    if (!el) continue;
    el.classList.add('disabled');
    el.classList.remove('selected');
    el.disabled = true;
    el.title = 'Complet';
    el.setAttribute('aria-label', `${Number(day.slice(8))}, complet`);
    if (bmState.date && localDateStr(bmState.date) === day) {
      bmState.date = null; bmState.time = null;
      document.getElementById('bmTimeSlots').style.display = 'none';
    }
  }
}

function slotToMin(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function isSlotUnavailable(slotTime, takenSlots, blockedSlots, serviceDuration) {
  const sStart = slotToMin(slotTime);
  const sEnd = sStart + (serviceDuration || 30);
  const all = [...takenSlots, ...blockedSlots];
  return all.some(s => {
    const tStart = slotToMin(s.start);
    const tEnd = tStart + (s.duration || 30);
    return sStart < tEnd && sEnd > tStart;
  });
}

async function renderBmTimeSlots() {
  const container = document.getElementById('bmTimeSlots');
  const grid = document.getElementById('bmTimeSlotsGrid');
  container.style.display = 'block';
  // Skeleton shimmer while loading
  grid.innerHTML = Array(8).fill(0).map(() =>
    '<div class="bm-timeslot bm-timeslot-skeleton"></div>'
  ).join('');

  // Fetch taken + blocked slots from server
  let takenSlots = [], blockedSlots = [], serverSlots = null;
  try {
    const dateStr = localDateStr(bmState.date);
    const empId = bmState.employee?.id || '';
    const svc = bmState.service?.name || '';
    const r = await fetch(`/api/salon/${SALON_DATA.slug}/available-slots?date=${dateStr}&employeeId=${encodeURIComponent(empId)}&service=${encodeURIComponent(svc)}`);
    if (r.ok) {
      const d = await r.json();
      takenSlots = d.data?.takenSlots || [];
      blockedSlots = d.data?.blockedSlots || [];
      // Liste calculée par le serveur (même calcul que l'app du salon).
      if (Array.isArray(d.data?.slots)) serverSlots = d.data.slots;
    }
  } catch (e) { /* fallback: show all slots */ }

  grid.innerHTML = '';

  const hours = getOpenHours(bmState.date);

  const now = new Date();
  const isToday = bmState.date.toDateString() === now.toDateString();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const serviceDuration = bmState.service?.duration || 30;

  const bs = SALON_DATA?.bookingSettings || {};
  const slots = serverSlots || window.KrenoSlots.computeSlots({
    open: hours.open, close: hours.close,
    duration: serviceDuration,
    interval: bs.slotInterval || 30,
    minGap: bs.minGap || 0,
    busy: [...takenSlots, ...blockedSlots],
    nowMin: isToday ? currentMinutes : null,
  });
  // Matin / Après-midi / Soir headings: a long list of times is easier to scan.
  let lastGroup = null;
  for (const t of slots) {
    const hh = Number(t.slice(0, 2));
    const group = hh < 12 ? 'Matin' : hh < 17 ? 'Après-midi' : 'Soir';
    if (group !== lastGroup) {
      const g = document.createElement('div'); g.className = 'bm-slot-group'; g.textContent = group;
      grid.appendChild(g); lastGroup = group;
    }
    const el = document.createElement('button'); el.type = 'button'; el.classList.add('bm-timeslot'); el.textContent = t;
    el.addEventListener('click', () => {
      grid.querySelectorAll('.bm-timeslot').forEach(s => s.classList.remove('selected'));
      el.classList.add('selected'); bmState.time = t;
    });
    grid.appendChild(el);
  }

  if (grid.children.length === 0) {
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--color-text-muted);padding:1rem;font-size:0.85rem">Aucun créneau disponible pour cette date</div>';
  }
}

function populateConfirmation() {
  document.getElementById('bmSendError')?.remove();
  document.getElementById('bmConfService').textContent = bmState.service?.name || '-';
  document.getElementById('bmConfDuration').textContent = bmState.service ? bmState.service.duration + ' min' : '-';

  // Affiche le bon montant selon le mode de paiement
  const pm = bmState.service?.paymentMode || 'none';
  const price = bmState.service?.price || 0;
  const totalLabel = pm === 'full_online' ? `${price} CHF (paiement en ligne)` : `${price} CHF`;
  document.getElementById('bmConfTotal').textContent = totalLabel;

  if (bmState.date) document.getElementById('bmConfDate').textContent = bmState.date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  document.getElementById('bmConfTime').textContent = bmState.time || '-';
  const fn = document.getElementById('bmFirstName').value, ln = document.getElementById('bmLastName').value;
  document.getElementById('bmConfName').textContent = fn && ln ? `${fn} ${ln}` : '-';
  document.getElementById('bmConfEmail').textContent = document.getElementById('bmEmail').value || '-';
  document.getElementById('bmConfPhone').textContent = document.getElementById('bmPhone').value || '-';

  // Change le bouton si paiement requis
  const nextBtn = document.getElementById('bmNext');
  if (nextBtn && pm === 'full_online') {
    nextBtn.textContent = '💳 Payer maintenant';
  }
}

/* ---- Submit ---- */
let bmSubmitting = false;
async function submitBooking() {
  if (bmSubmitting) return; // double tap
  bmSubmitting = true;
  const btn = document.getElementById('bmNext');
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Envoi en cours…'; }
  try {
    const result = await sendBooking();
    if (btn && result === 'unsent') btn.textContent = '↻ Réessayer';
    else if (btn && btn.textContent === 'Envoi en cours…') btn.textContent = label;
  } finally {
    bmSubmitting = false;
    if (btn) btn.disabled = false;
  }
}

async function sendBooking() {
  document.getElementById('bmSendError')?.remove();
  const slug = window.SALON_SLUG;
  const booking = {
    serviceName: bmState.service?.name || '',
    serviceIcon: bmState.service?.icon || '✂️',
    price: bmState.service?.price || 0,
    duration: bmState.service?.duration || 30,
    date: bmState.date ? localDateStr(bmState.date) : '',
    time: bmState.time,
    employeeId: bmState.employee?.id || null,
    employeeName: bmState.employee?.name || null,
    clientName: `${document.getElementById('bmFirstName').value} ${document.getElementById('bmLastName').value}`,
    clientEmail: document.getElementById('bmEmail').value,
    clientPhone: document.getElementById('bmPhone').value,
    notes: document.getElementById('bmNotes').value || '',
    // Same id on every retry: if the first try was saved but its answer got lost,
    // the server confirms it instead of answering "slot taken".
    requestId: (bmState.requestId = bmState.requestId || newRequestId()),
  };

  const paymentMode = bmState.service?.paymentMode || 'none';

  // Si paiement en ligne requis → Stripe Checkout
  if (slug && paymentMode === 'full_online') {
    try {
      const res = await fetch(`/api/salon/${slug}/payment/checkout`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(booking)
      });
      const data = await res.json();
      if (data.success && data.data?.checkoutUrl) {
        // Persist the event so we can still offer "add to calendar" after the
        // Stripe round-trip (bmState is lost on redirect).
        try {
          sessionStorage.setItem('kreno_pending_cal', JSON.stringify({
            d: bmState.date ? bmState.date.toISOString() : null,
            t: bmState.time,
            name: bmState.service?.name || '',
            dur: bmState.service?.duration || 60,
            emp: bmState.employee?.name || '',
            salon: SALON_DATA?.name || '',
            id: data.data.bookingId || '', token: data.data.token || '',
          }));
        } catch (e) { /* sessionStorage unavailable — non-blocking */ }
        // Stripe Checkout refuses to load inside an iframe: the parent page
        // (embed.js) navigates to it instead.
        if (KRENO_EMBED) notifyParent({ type: 'redirect', url: data.data.checkoutUrl });
        else window.location.href = data.data.checkoutUrl;
        return;
      }
      // Si erreur paiement (ex: Stripe non configuré), bascule sur réservation classique
    } catch (e) { /* bascule sur flow classique */ }
  }

  // Flow standard (sans paiement en ligne)
  try {
    const endpoint = slug ? `/api/salon/${slug}/book` : '/api/bookings';
    const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(booking) });
    const d = await r.json().catch(() => null);
    // Server down (5xx, or an error page instead of our JSON): nothing is confirmed.
    if (!d || r.status >= 500) return bookingNotSent();
    // Refused (slot just taken, closed day...): never show "confirmed".
    if (d.success !== true) {
      showToast(d.error || "Ce créneau n'est plus disponible. Choisissez un autre horaire.", 'error');
      const idx = bmSteps.findIndex(st => st.id === 'datetime');
      if (idx >= 0) { bmState.time = null; goToStep(idx); renderBmTimeSlots(); }
      return;
    }
    if (d.data?._id && d.data.cancelToken) bmState.created = { id: d.data._id, token: d.data.cancelToken };
  } catch (e) {
    return bookingNotSent(); // network cut
  }

  showBookingSuccess();
}

// In the page rather than a toast: a toast disappears and covers the button.
function bookingNotSent() {
  const box = document.createElement('p');
  box.id = 'bmSendError';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'margin-top:1rem;padding:12px 16px;border:1px solid var(--color-error);border-radius:10px;color:var(--color-text-primary);font-size:0.9rem;line-height:1.5';
  box.textContent = "Votre rendez-vous n'est pas encore confirmé : la connexion a échoué. Vérifiez votre réseau, puis appuyez sur Réessayer.";
  document.querySelector('.bm-section[data-section="confirm"]')?.appendChild(box);
  box.scrollIntoView({ block: 'nearest' });
  return 'unsent';
}

function newRequestId() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, x => x.toString(16).padStart(2, '0')).join('');
}

// Builds the "add to calendar" buttons HTML from explicit event details, so it
// works both from live bmState and from values restored after a Stripe redirect.
function calendarButtonsHtml(start, durMin, title, desc, location, ref) {
  try {
    if (!(start instanceof Date) || isNaN(start.getTime())) return '';
    const end = new Date(start.getTime() + (durMin || 60) * 60000);
    // UTC timestamps: no timezone ambiguity in Google or in the .ics file.
    const utc = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    // .ics served by the server from the stored booking (needs its id + secret
    // token): data: URLs are blocked inside the embed iframe and by iOS Safari.
    // target=_blank so it opens outside the popup.
    const icsUrl = ref && ref.id && ref.token
      ? `/api/bookings/${encodeURIComponent(ref.id)}/ics?token=${encodeURIComponent(ref.token)}` : '';
    const gcUrl = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({
      action: 'TEMPLATE', text: title, dates: `${utc(start)}/${utc(end)}`, details: desc || '', location: location || '',
    }).toString();
    const btnStyle = `display:inline-flex;align-items:center;gap:6px;padding:10px 18px;background:var(--color-bg-elevated,rgba(255,255,255,0.08));border:1px solid var(--badge-border,rgba(255,255,255,0.15));border-radius:10px;text-decoration:none;color:var(--color-text-primary);font-size:0.82rem;font-weight:500`;
    const a = (href, label) => `<a href="${_esc(href)}" target="_blank" rel="noopener" style="${btnStyle}">${label}</a>`;
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/.test(navigator.userAgent);
    if (isIOS && icsUrl) return `<div style="margin-bottom:0.5rem">${a(icsUrl, '📅 Ajouter au calendrier')}</div>`;
    if (isAndroid || !icsUrl) return `<div style="margin-bottom:0.5rem">${a(gcUrl, '📅 Ajouter à Google Agenda')}</div>`;
    return `<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-bottom:0.5rem">
      ${a(icsUrl, '📅 Apple / Outlook')}
      ${a(gcUrl, '📅 Google Agenda')}
    </div>`;
  } catch(e) { return ''; }
}

function buildCalendarButtons() {
  if (!bmState.date || !bmState.time) return '';
  const [h, mn] = bmState.time.split(':').map(Number);
  const start = new Date(bmState.date);
  start.setHours(h, mn, 0, 0);
  const title = `${bmState.service?.name || 'RDV'} @ ${SALON_DATA?.name || ''}`;
  const desc = bmState.employee ? `avec ${bmState.employee.name}` : '';
  return calendarButtonsHtml(start, bmState.service?.duration || 60, title, desc, [SALON_DATA?.name, SALON_DATA?.address].filter(Boolean).join(', '), bmState.created);
}

function showBookingSuccess() {
  const bodyEl = document.getElementById('bookingModalBody');
  const stepsEl = document.querySelector('.booking-modal-steps');
  const footerEl = document.querySelector('.booking-modal-footer');
  if (bodyEl)  bodyEl.style.display  = 'none';
  if (stepsEl) stepsEl.style.display = 'none';
  if (footerEl) footerEl.style.display = 'none';

  const successView = document.getElementById('bmSuccessView');
  if (!successView) return;
  successView.style.display = 'flex';

  try {
    const _e = s => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const clientEmail = document.getElementById('bmEmail')?.value || '';
    const dateStr = bmState.date instanceof Date
      ? bmState.date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
      : '';
    successView.innerHTML = `
      <div style="text-align:center;padding:2rem 1.5rem;width:100%">
        <span class="bm-success-icon">🎉</span>
        <h3 style="margin-bottom:0.5rem;font-size:1.3rem;color:var(--color-text-primary)">Rendez-vous confirmé !</h3>
        <p style="color:var(--color-text-secondary);margin-bottom:0.25rem;font-size:0.9rem;font-weight:500">
          ${_e(bmState.service?.name)}
        </p>
        <p style="color:var(--color-text-secondary);font-size:0.85rem;margin-bottom:0.25rem">
          ${_e(dateStr)}${dateStr && bmState.time ? ' à ' : ''}${_e(bmState.time)}
        </p>
        ${bmState.employee ? `<p style="color:var(--color-text-secondary);font-size:0.82rem;margin-bottom:1.25rem">avec ${_e(bmState.employee.name)}</p>` : '<div style="margin-bottom:1rem"></div>'}
        ${clientEmail
          ? `<div style="background:rgba(99,102,241,0.12);border:1px solid rgba(99,102,241,0.25);border-radius:10px;padding:12px 16px;margin-bottom:1.25rem;font-size:0.82rem;color:var(--color-text-primary);line-height:1.6">
              📧 Confirmation envoyée à<br><strong style="color:var(--color-primary)">${_e(clientEmail)}</strong>
             </div>`
          : `<p style="color:var(--color-text-secondary);font-size:0.82rem;margin-bottom:1.5rem">Vous recevrez une confirmation par email.</p>`
        }
        ${buildCalendarButtons()}
        <button class="btn btn-primary" onclick="closeBooking()" style="margin:1rem auto 0;display:block">Super, merci !</button>
      </div>
    `;
  } catch (err) {
    // Fallback si la construction du HTML échoue
    successView.innerHTML = `
      <div style="text-align:center;padding:2rem 1.5rem;width:100%">
        <span class="bm-success-icon">🎉</span>
        <h3 style="color:var(--color-text-primary);margin-bottom:1rem">Rendez-vous confirmé !</h3>
        <p style="color:var(--color-text-secondary);margin-bottom:1.5rem">Vous recevrez une confirmation par email.</p>
        <button class="btn btn-primary" onclick="closeBooking()" style="display:block;margin:0 auto">Super, merci !</button>
      </div>
    `;
  }
}

/* ---- Toast ---- */
function showToast(msg, type = 'info') {
  const existing = document.querySelector('.toast'); if (existing) existing.remove();
  const t = document.createElement('div'); t.classList.add('toast');
  const borderColor = type === 'error' ? 'var(--color-error)' : 'var(--color-success)';
  const icon = type === 'error' ? '❌' : '✅';
  const displayMsg = msg.startsWith('🔔') ? msg : `${icon} ${msg}`;
  t.style.cssText = `position:fixed;bottom:30px;left:50%;transform:translateX(-50%);background:var(--color-bg-modal, var(--color-bg-elevated));color:var(--color-text-primary);padding:0.8rem 1.5rem;border-radius:var(--radius-md);border:1px solid ${borderColor};box-shadow:var(--shadow-lg);z-index:9999;animation:fadeInUp 0.3s ease-out;font-size:0.95rem;max-width:calc(100vw - 32px);width:max-content;text-align:center;font-weight:500;`;
  t.innerHTML = displayMsg; document.body.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity 0.3s ease'; setTimeout(() => t.remove(), 300); }, 4000);
}

/* ---- Smooth Scroll ---- */
document.querySelectorAll('a[href^="#"]').forEach(a => {
  a.addEventListener('click', function (e) {
    const href = this.getAttribute('href'); if (href === '#') return;
    e.preventDefault(); const target = document.querySelector(href);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
});

/* ============================================
   MY BOOKINGS LOGIC
   ============================================ */
function openMyBookings() {
  document.getElementById('myBookingsModal').classList.add('active');
  resetMyBookings();
}

function closeMyBookings() {
  document.getElementById('myBookingsModal').classList.remove('active');
  if (KRENO_EMBED) notifyParent({ type: 'close' });
}

function resetMyBookings() {
  document.getElementById('mbLookupView').style.display = 'block';
  document.getElementById('mbOtpView').style.display = 'none';
  document.getElementById('mbListView').style.display = 'none';
  document.getElementById('mbEmail').value = '';
  document.getElementById('mbOtp').value = '';
  document.getElementById('mbError').style.display = 'none';
  document.getElementById('mbOtpError').style.display = 'none';
}

async function requestMyBookingsOtp() {
  const email = document.getElementById('mbEmail').value.trim();
  const errEl = document.getElementById('mbError');
  if (!email || !email.includes('@')) {
    errEl.textContent = 'Veuillez entrer une adresse email valide.';
    errEl.style.display = 'block';
    return;
  }

  const btn = document.getElementById('mbLookupBtn');
  btn.textContent = 'Envoi en cours...';
  btn.disabled = true;
  errEl.style.display = 'none';

  try {
    const res = await fetch(`/api/salon/${window.SALON_SLUG}/my-bookings/otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    btn.textContent = 'Recevoir mon code';
    btn.disabled = false;

    if (!data.success) {
      errEl.textContent = data.error || 'Erreur lors de la demande.';
      errEl.style.display = 'block';
      return;
    }

    // Move to OTP step
    document.getElementById('mbLookupView').style.display = 'none';
    document.getElementById('mbOtpView').style.display = 'block';
    document.getElementById('mbOtpEmailDisplay').textContent = email;
    document.getElementById('mbOtp').focus();

    // TEMPORARY: Show code in toast for testing without email
    if (data._devCode) {
      showToast(`🔔 Pour tester, voici votre code : ${data._devCode}`);
    } else {
      showToast('Un code a été envoyé à votre adresse email.');
    }

  } catch (err) {
    btn.textContent = 'Recevoir mon code';
    btn.disabled = false;
    errEl.textContent = 'Erreur de connexion.';
    errEl.style.display = 'block';
  }
}

// « Mes rendez-vous » session after the email code: { email, token }.
let mbSession = null;

async function verifyMyBookingsOtp() {
  const email = document.getElementById('mbEmail').value.trim();
  const code = document.getElementById('mbOtp').value.trim();
  const errEl = document.getElementById('mbOtpError');

  if (!/^\d{6}$/.test(code)) {
    errEl.textContent = 'Veuillez entrer le code à 6 chiffres.';
    errEl.style.display = 'block';
    return;
  }

  const btn = document.getElementById('mbVerifyBtn');
  btn.textContent = 'Vérification...';
  btn.disabled = true;
  errEl.style.display = 'none';

  try {
    const res = await fetch(`/api/salon/${window.SALON_SLUG}/my-bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code })
    });
    const data = await res.json();
    btn.textContent = 'Vérifier et accéder';
    btn.disabled = false;

    if (!data.success) {
      errEl.textContent = data.error || 'Code invalide ou expiré.';
      errEl.style.display = 'block';
      return;
    }

    // Success: render bookings list. The code is single-use: keep the pass
    // the server gives to cancel and refresh without a new code.
    mbSession = { email, token: data.clientToken || null };
    document.getElementById('mbOtpView').style.display = 'none';
    renderMyBookings(email, data.data);
  } catch (err) {
    btn.textContent = 'Vérifier et accéder';
    btn.disabled = false;
    errEl.textContent = 'Erreur de connexion.';
    errEl.style.display = 'block';
  }
}

function renderMyBookings(email, bookings) {
  document.getElementById('mbLookupView').style.display = 'none';
  document.getElementById('mbListView').style.display = 'block';
  document.getElementById('mbListSubtitle').textContent = `Rendez-vous pour : ${email}`;

  const container = document.getElementById('mbListContainer');
  if (bookings.length === 0) {
    container.innerHTML = '<div style="text-align:center; padding:var(--space-xl) 0; color:var(--text-muted)">Aucun rendez-vous trouvé pour cet email.</div>';
    return;
  }

  const statusMap = {
    'confirmed': { label: 'Confirmé', color: 'var(--color-success)' },
    'pending': { label: 'En attente', color: 'var(--color-warning)' },
    'completed': { label: 'Terminé', color: 'var(--color-info)' },
    'cancelled': { label: 'Annulé', color: 'var(--color-error)' }
  };

  container.innerHTML = bookings.map(b => {
    const st = statusMap[b.status] || { label: b.status, color: 'gray' };
    const canCancel = (b.status === 'confirmed' || b.status === 'pending');

    // Format date string from YYYY-MM-DD to DD/MM/YYYY
    let dateStr = b.date;
    try {
      const [y, m, d] = b.date.split('-');
      if (y && m && d) dateStr = `${d}/${m}/${y}`;
    } catch (e) { }

    return `
      <div style="border:1px solid var(--color-bg-elevated); border-radius:var(--radius-md); padding:var(--space-md); background:var(--color-bg-card)">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:var(--space-sm)">
          <div>
            <div style="font-weight:600; font-size:1.1rem; margin-bottom:4px">${b.serviceIcon} ${b.serviceName}</div>
            <div style="font-size:0.9rem; color:var(--color-text-secondary)">Le ${dateStr} à ${b.time}</div>
          </div>
          <span style="font-size:0.75rem; font-weight:600; padding:4px 8px; border-radius:12px; border:1px solid ${st.color}40; color:${st.color}; background:${st.color}15">
            ${st.label}
          </span>
        </div>
        ${b.employeeName ? `<div style="font-size:0.85rem; color:var(--color-text-secondary); margin-bottom:8px">👤 Avec ${b.employeeName}</div>` : ''}
        
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:12px; padding-top:12px; border-top:1px solid rgba(255,255,255,0.05)">
          <div style="font-weight:700">${b.price} CHF</div>
          ${canCancel ? `<button class="btn btn-sm" style="background:transparent; border:1px solid var(--color-error); color:var(--color-error); padding:6px 12px; font-size:0.8rem" onclick="cancelBooking('${b._id}', this)">Annuler</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function cancelBooking(id, btn) {
  if (!confirm('Êtes-vous sûr de vouloir annuler ce rendez-vous ?')) return;
  if (!mbSession || !mbSession.token) {
    showToast('Session expirée : redemandez un code pour annuler.', 'error');
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Annulation…'; }

  try {
    const res = await fetch(`/api/salon/${window.SALON_SLUG}/bookings/${encodeURIComponent(id)}/cancel`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Client-Token': mbSession.token },
      body: '{}'
    });
    const data = await res.json().catch(() => ({}));

    if (data.success) {
      showToast('Rendez-vous annulé. Le créneau est libéré.', 'success');
      await refreshMyBookings();
    } else {
      if (btn) { btn.disabled = false; btn.textContent = 'Annuler'; }
      showToast(data.error || 'Erreur lors de l\'annulation', 'error');
    }
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = 'Annuler'; }
    showToast('Erreur de connexion', 'error');
  }
}

async function refreshMyBookings() {
  if (!mbSession || !mbSession.token) return;
  try {
    const res = await fetch(`/api/salon/${window.SALON_SLUG}/my-bookings`, {
      headers: { 'X-Client-Token': mbSession.token }
    });
    const data = await res.json();
    if (data.success) renderMyBookings(mbSession.email, data.data);
  } catch (e) { /* the toast already confirmed the cancellation */ }
}

/* ============================================
   TEAM SECTION
   ============================================ */
function renderTeamSection(salon) {
  const employees = salon.employees || [];
  const teamSection = document.getElementById('team');
  if (!teamSection) return;

  // Une seule personne : la section n'apporte rien (pas de choix à faire).
  if (employees.length < 2) {
    teamSection.hidden = true;
    document.querySelectorAll('a[href="#team"]').forEach(el => el.style.display = 'none');
    return;
  }

  const grid = document.getElementById('teamGrid');
  if (!grid) return;

  grid.innerHTML = employees.map((emp, i) => {
    const initial = _esc((emp.name || '?')[0].toUpperCase());
    const avatarHtml = emp.photo && _isSafeImgUrl(emp.photo)
      ? `<img src="${_esc(emp.photo)}" alt="" loading="lazy">`
      : initial;
    const specialties = (emp.specialties || []).filter(Boolean).map(_esc).join(' · ');
    return `
      <li class="team-card">
        <span class="team-avatar" aria-hidden="true">${avatarHtml}</span>
        <span class="team-text">
          <span class="team-name">${_esc(emp.name || 'Professionnel')}</span>
          ${specialties ? `<span class="team-specialties">${specialties}</span>` : ''}
        </span>
        <button type="button" class="btn btn-outline btn-sm" onclick="openBookingWithEmployee(${i})">Réserver</button>
      </li>
    `;
  }).join('');
  teamSection.hidden = false;
}

// Réserver directement avec une personne de l'équipe (étape « Pro » déjà remplie).
async function openBookingWithEmployee(i) {
  const emp = getEmployees()[i];
  await openBooking();
  if (!emp || !needsEmployeeStep()) return;
  bmState.employee = { id: emp._id, name: emp.name };
  bmState.service = null;
  goToStep(bmSteps.findIndex(s => s.id === 'service'));
}

/* ============================================
   BADGE "DISPONIBLE AUJOURD'HUI"
   ============================================ */
// Statut « ouvert / fermé » : affiché par site.js (todayStatus), qui gère
// les deux formats d'horaires et les fermetures exceptionnelles.
function updateAvailabilityBadge(salon) { /* conservé pour compatibilité */ }

/* ============================================
   MOBILE STICKY BTN — hide when modal open
   ============================================ */
function initMobileStickyBtn() {
  const fab = document.getElementById('mobileStickyBtn');
  if (!fab) return;

  let heroCTAVisible = true;
  let modalOpen = false;

  function updateFAB() {
    if (!heroCTAVisible && !modalOpen) {
      fab.classList.add('visible');
    } else {
      fab.classList.remove('visible');
    }
  }

  // Hide when hero CTA is visible, show when scrolled past it
  const heroCta = document.querySelector('.hero-actions');
  if (heroCta) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => { heroCTAVisible = e.isIntersecting; updateFAB(); });
    }, { threshold: 0.3 });
    io.observe(heroCta);
  }

  // Hide when booking modal opens
  const modal = document.getElementById('bookingModal');
  if (modal) {
    const mo = new MutationObserver(() => {
      modalOpen = modal.classList.contains('active');
      updateFAB();
    });
    mo.observe(modal, { attributes: true, attributeFilter: ['class'] });
  }
}

/* ============================================
   GALLERY LIGHTBOX
   ============================================ */
function setupTestimonialDots(grid, dotsEl, count) {
  dotsEl.textContent = '';
  if (count <= 1) return;
  const dots = Array.from({ length: count }, (_, i) => {
    const d = document.createElement('span');
    d.className = 'dot' + (i === 0 ? ' active' : '');
    d.addEventListener('click', () => {
      const card = grid.children[i];
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    });
    dotsEl.appendChild(d);
    return d;
  });
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        const idx = Array.from(grid.children).indexOf(e.target);
        if (idx >= 0) dots.forEach((d, i) => d.classList.toggle('active', i === idx));
      }
    });
  }, { root: grid, threshold: 0.6 });
  Array.from(grid.children).forEach(c => io.observe(c));
}

function initGalleryLightbox() {
  // Create lightbox element
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  lb.innerHTML = '<img id="lightboxImg" src="" alt="Photo"><button class="lightbox-close" aria-label="Fermer">&#x2715;</button>';
  document.body.appendChild(lb);

  const lbImg = lb.querySelector('#lightboxImg');

  const open = (src) => {
    lbImg.src = src;
    lb.classList.add('active');
    document.body.style.overflow = 'hidden';
  };
  const close = () => {
    lb.classList.remove('active');
    document.body.style.overflow = '';
  };

  lb.addEventListener('click', (e) => {
    if (e.target === lb || e.target.classList.contains('lightbox-close')) close();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  // Attach to already-present gallery items
  document.querySelectorAll('.gallery-item img').forEach(img => {
    img.style.cursor = 'zoom-in';
    img.dataset.lightbox = '1';
    img.addEventListener('click', (e) => { e.stopPropagation(); open(img.src); });
  });

  // Also observe for dynamically loaded gallery images (loaded after applySalonBranding)
  const observer = new MutationObserver(() => {
    document.querySelectorAll('.gallery-item img:not([data-lightbox])').forEach(img => {
      img.dataset.lightbox = '1';
      img.style.cursor = 'zoom-in';
      img.addEventListener('click', (e) => { e.stopPropagation(); open(img.src); });
    });
  });
  const grid = document.querySelector('.gallery-grid');
  if (grid) observer.observe(grid, { childList: true, subtree: true });
}
