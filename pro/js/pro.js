/* ============================================
  * SALON PRO - Espace Pro JS
   ============================================ */

const API = '';
let token = null;
let salonId = null;
let currentUser = null;
let currentSalon = null;

// Escape user-controlled text before inserting it into innerHTML (XSS).
function esc(v) {
    return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ---- JWT helpers (client-side) ----
function getTokenPayload(t) {
    try {
        const parts = (t || '').split('.');
        if (parts.length !== 3) return null;
        return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    } catch { return null; }
}
function isTokenExpired(t) {
    const p = getTokenPayload(t);
    if (!p || !p.exp) return false; // legacy token sans exp → considéré valide
    return Date.now() > p.exp;
}

// ---- Custom Fetch that injects the auth token + enforces timeout ----
async function apiFetch(url, options = {}, timeoutMs = 25000) {
    const headers = options.headers || {};
    if (token) {
        if (isTokenExpired(token)) { doLogout(); throw new Error('Session expirée — veuillez vous reconnecter'); }
        headers['Authorization'] = `Bearer ${token}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { ...options, headers, signal: controller.signal });
        clearTimeout(timer);
        if (res.status === 401) {
            doLogout();
            throw new Error('Session expirée — veuillez vous reconnecter');
        }
        return res;
    } catch (e) {
        clearTimeout(timer);
        if (e.name === 'AbortError') throw new Error('Timeout — serveur trop long à répondre');
        throw e;
    }
}

// ---- Login ----
async function doLogin() {
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value.trim();
    const errEl = document.getElementById('loginError');

    if (!email || !password) {
        errEl.style.display = 'block';
        errEl.textContent = 'Veuillez remplir tous les champs';
        return;
    }

    try {
        const res = await fetch(`${API}/api/pro/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        const data = await res.json();
        if (data.success) {
            token = data.token;
            currentUser = data.user;
            salonId = data.user.salonId;
            currentSalon = data.salon;
            errEl.style.display = 'none';

            // Check subscription status
            const sub = data.subscription || data.salon?.subscription;
            if (sub && sub.status === 'pending_payment') {
                document.getElementById('loginScreen').innerHTML = `
                    <div class="login-card" style="max-width:480px;text-align:center">
                        <div style="font-size:48px;margin-bottom:16px">⚠️</div>
                        <h2 style="margin-bottom:8px;font-size:22px">Paiement en attente</h2>
                        <p style="color:var(--text-muted);margin-bottom:24px;line-height:1.6;font-size:14px">
                            Votre salon <strong>${esc(currentSalon?.name || 'Mon Salon')}</strong> a été créé, il manque seulement la carte de paiement.
                            Rien n'est débité pendant l'essai gratuit.
                        </p>
                        ${sub.brand === 'loyalty' ? '' : `<select id="resumePlan" class="form-input" aria-label="Formule" style="width:100%;margin-bottom:12px">
                            ${[['fidelite', 'Fidélité, 29 CHF/mois'], ['starter', 'Starter, 39 CHF/mois'], ['pro', 'Pro, 59 CHF/mois'], ['premium', 'Premium, 89 CHF/mois']]
                                .map(([k, l]) => `<option value="${k}"${k === sub.plan ? ' selected' : ''}>${l}</option>`).join('')}
                        </select>`}
                        <button class="btn btn-primary" id="resumeBtn" style="width:100%;justify-content:center;padding:14px" onclick="resumeSignup()">Terminer mon inscription →</button>
                        <p id="resumeError" role="alert" style="display:none;color:#ef4444;font-size:13px;margin-top:12px"></p>
                    </div>
                `;
                return;
            }
            if (sub && sub.status === 'past_due') {
                // Let them in but show a sticky alert — Stripe will cancel eventually
                setTimeout(() => {
                    const existing = document.getElementById('pastDueBanner');
                    if (existing) return;
                    const banner = document.createElement('div');
                    banner.id = 'pastDueBanner';
                    banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:#dc2626;color:#fff;padding:10px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:13px;font-weight:600;';
                    banner.innerHTML = `<span>⚠️ Échec du paiement de votre abonnement. Mettez à jour votre moyen de paiement pour éviter toute interruption.</span><button onclick="manageSubscription()" style="background:#fff;color:#dc2626;border:none;padding:6px 14px;border-radius:8px;font-weight:700;cursor:pointer;font-size:12px;white-space:nowrap">Mettre à jour →</button>`;
                    document.body.prepend(banner);
                }, 1000);
            }

            document.getElementById('loginScreen').style.display = 'none';
            document.getElementById('appScreen').style.display = 'flex';
            
            // Save session
            localStorage.setItem('proSession', JSON.stringify({ token, user: currentUser, salonId, salon: currentSalon }));
            
            initApp();
        } else {
            errEl.style.display = 'block';
            errEl.textContent = data.error || 'Email ou mot de passe incorrect';
        }
    } catch (e) {
        errEl.style.display = 'block';
        errEl.textContent = 'Impossible de se connecter au serveur';
    }
}

// Inscription abandonnée sur la page de paiement : on y retourne.
async function resumeSignup() {
    const btn = document.getElementById('resumeBtn');
    const err = document.getElementById('resumeError');
    err.style.display = 'none';
    btn.disabled = true;
    try {
        const res = await fetch(`${API}/api/stripe/resume-checkout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ plan: document.getElementById('resumePlan')?.value }),
        });
        const data = await res.json();
        if (data.success) { window.location.href = data.data.url; return; }
        err.textContent = data.error || 'Réessayez dans un instant.';
    } catch (e) {
        err.textContent = 'Connexion impossible. Vérifiez votre réseau et réessayez.';
    }
    err.style.display = 'block';
    btn.disabled = false;
}

function doLogout() {
    token = null; salonId = null; currentUser = null; currentSalon = null;
    localStorage.removeItem('proSession');
    document.getElementById('appScreen').style.display = 'none';
    document.getElementById('loginScreen').style.display = 'flex';
}

// ---- Init ----
function initApp() {
    // Update sidebar
    if (currentSalon) {
        const name = currentSalon.name || 'Mon Salon';
        const words = name.split(' ');
        document.getElementById('sidebarSalonName').innerHTML = words[0] + (words.length > 1 ? ' <span>' + words.slice(1).join(' ') + '</span>' : '');

        // Show salon logo in sidebar if available
        if (currentSalon.logo) {
            const logoIconEl = document.getElementById('sidebarLogoIcon');
            if (logoIconEl) {
                logoIconEl.innerHTML = `<img src="${currentSalon.logo}" style="width:28px;height:28px;border-radius:7px;object-fit:cover;display:block">`;
                logoIconEl.style.fontSize = '0';
            }
        }

        // Apply salon colors to admin panel
        if (currentSalon.branding?.primaryColor) {
            const hex = currentSalon.branding.primaryColor;
            document.documentElement.style.setProperty('--primary', hex);
            const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
            document.documentElement.style.setProperty('--primary-glow', `rgba(${r},${g},${b},0.3)`);
            document.documentElement.style.setProperty('--primary-light', `rgba(${r},${g},${b},0.1)`);
        }
        if (currentSalon.branding?.accentColor) {
            document.documentElement.style.setProperty('--accent', currentSalon.branding.accentColor);
        }
    }
    if (currentUser) {
        const salonName = currentSalon.name || 'Mon Salon';
        const words = salonName.split(' ');
        document.getElementById('sidebarSalonName').innerHTML = words[0] + (words.length > 1 ? ' <span>' + words.slice(1).join(' ') + '</span>' : '');

        // Check Role and adjust UI
        const isEmployee = currentUser.role === 'employee';
        document.getElementById('userName').textContent = currentUser.name || (isEmployee ? 'Employé' : 'Propriétaire');
        document.getElementById('userAvatar').textContent = currentUser.name ? currentUser.name[0].toUpperCase() : '?';
        document.querySelector('.user-role').textContent = isEmployee ? 'Employé' : 'Propriétaire';

        const sidebarNav = document.querySelector('.sidebar-nav');
        if (isEmployee) {
            const linksToHide = ['dashboard', 'clients', 'employees', 'services', 'settings'];
            Array.from(sidebarNav.querySelectorAll('a.nav-item')).forEach(link => {
                const oc = link.getAttribute('onclick') || '';
                if (linksToHide.some(p => oc.includes(`'${p}'`))) link.style.display = 'none';
            });
            // Also hide dashboard/clients/settings in bottom nav
            ['bnav-dashboard', 'bnav-clients', 'bnav-settings'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.display = 'none';
            });
            if (isLoyaltyOnly()) { activatePage('clients'); setTimeout(loadClients, 0); }
            else { activatePage('bookings'); setTimeout(loadBookings, 0); }
        } else {
            // Afficher les items standard
            Array.from(sidebarNav.querySelectorAll('a')).forEach(a => {
                const id = a.id;
                if (id === 'nav-branches' || id === 'nav-integrations') return; // géré ci-dessous
                a.style.display = 'flex';
            });
            // Afficher les features Premium si plan premium
            const isPremium = currentSalon?.subscription?.plan === 'premium';
            const navBranches = document.getElementById('nav-branches');
            const navIntegrations = document.getElementById('nav-integrations');
            if (navBranches) navBranches.style.display = isPremium ? 'flex' : 'none';
            if (navIntegrations) navIntegrations.style.display = isPremium ? 'flex' : 'none';

            if (isLoyaltyOnly()) {
                activatePage('clients');
                setTimeout(loadClients, 0);
            } else {
                activatePage('dashboard');
                setTimeout(loadDashboard, 0);
            }
        }
    }

    applyLoyaltyOnly();
    openScannedCard();

    // Setup push notifications (owner only, non-blocking)
    if (currentUser?.role !== 'employee') {
        setTimeout(setupPushNotifications, 3000);
    }
}

// ---- Formule « Fidélité » (sans rendez-vous) ----
const isLoyaltyOnly = () => currentSalon?.subscription?.plan === 'fidelite';

// Cache ce qui concerne les rendez-vous ; les employés gardent les clients pour donner les tampons.
function applyLoyaltyOnly() {
    const on = isLoyaltyOnly();
    document.body.classList.toggle('loyalty-only', on);
    if (!on) return;
    document.querySelectorAll('.sidebar-nav a.nav-item').forEach(a => {
        const oc = a.getAttribute('onclick') || '';
        if (oc.includes("'clients'")) a.style.display = 'flex';
        else if (['dashboard', 'bookings', 'services', 'reviews'].some(p => oc.includes(`'${p}'`))) a.style.display = 'none';
    });
    const c = document.getElementById('bnav-clients');
    if (c) c.style.display = '';
    const site = document.querySelector('.topbar [onclick="openWebsite()"]');
    if (site) site.textContent = 'Page d\'inscription';
}

// Carte scannée avec l'appareil photo (QR code du client → /pro?carte=<id>) : ouvre sa fiche.
function openScannedCard() {
    const id = new URLSearchParams(location.search).get('carte');
    if (!id || !/^[\w-]{1,64}$/.test(id)) return;
    history.replaceState(null, '', location.pathname);
    setTimeout(() => showClientProfile(id), 0);
}

// ---- Push Notifications ----
async function setupPushNotifications() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    try {
        // Register service worker
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });

        // Get VAPID public key from server
        const keyRes = await apiFetch('/api/pro/push/vapid-key');
        const { key } = await keyRes.json();
        if (!key) return;

        // Check existing subscription
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
            // Request permission only if not already granted/denied
            if (Notification.permission === 'default') {
                const perm = await Notification.requestPermission();
                if (perm !== 'granted') return;
            } else if (Notification.permission === 'denied') return;

            // Subscribe
            sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(key)
            });
        }

        // Save subscription to server
        await apiFetch('/api/pro/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sub.toJSON())
        });
        console.log('🔔 Push notifications activées');
    } catch (e) {
        console.warn('Push setup failed:', e.message);
    }
}

function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}

// Activate a page tab without triggering data load (used by initApp)
function activatePage(page) {
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById(`page-${page}`).classList.add('active');
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    Array.from(document.querySelectorAll('.nav-item')).forEach(n => {
        if ((n.getAttribute('onclick') || '').includes(`'${page}'`)) n.classList.add('active');
    });
    // Update bottom nav
    document.querySelectorAll('.bottom-nav-item').forEach(b => b.classList.remove('active'));
    const bnavId = { dashboard: 'bnav-dashboard', bookings: 'bnav-bookings', clients: 'bnav-clients', settings: 'bnav-settings' };
    if (bnavId[page]) document.getElementById(bnavId[page])?.classList.add('active');
    const titles = { dashboard: 'Tableau de bord', bookings: 'Rendez-vous', clients: 'Mes Clients', employees: 'Mon Équipe', services: 'Prestations', settings: 'Mon Salon' };
    const titleEl = document.getElementById('topbarTitle');
    if (titleEl) titleEl.textContent = titles[page] || page;
}

function copyShareLink() {
    if (!currentSalon?.slug) return showToast('Salon non chargé', 'error');
    const link = `${window.location.origin}/s/${currentSalon.slug}`;
    navigator.clipboard.writeText(link).then(() => {
        localStorage.setItem(`shared_${salonId}`, '1');
        showToast('Lien copié ✅ — ' + link);
        if (currentSalon) renderOnboardingChecklist(currentSalon);
    }).catch(() => showToast('Impossible de copier', 'error'));
}

function openWebsite() {
    if (currentSalon?.slug) {
        window.open(`/${isLoyaltyOnly() ? 'carte' : 's'}/${currentSalon.slug}`, '_blank');
    } else {
        alert('Impossible d\'ouvrir le site - aucun slug trouvé');
    }
}

// ---- Pages ----
function showPage(page) {
    activatePage(page);
    if (page === 'dashboard') loadDashboard();
    else if (page === 'bookings') loadBookings();
    else if (page === 'clients') loadClients();
    else if (page === 'employees') loadEmployees();
    else if (page === 'services') loadServices();
    else if (page === 'reviews') loadReviews();
    else if (page === 'settings') loadSettings();
    else if (page === 'branches') loadMySalons();
    else if (page === 'integrations') loadIntegrations();
}

// ---- Sidebar (mobile drawer) ----
function toggleSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    const isOpen = sidebar.classList.toggle('open');
    overlay.classList.toggle('active', isOpen);
    // Prevent body scroll when drawer is open
    document.body.style.overflow = isOpen ? 'hidden' : '';
}

function closeSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarOverlay')?.classList.remove('active');
    document.body.style.overflow = '';
}

// ---- CA par période (jour / semaine / mois / année, n'importe quelle date) ----
let revPeriod = 'month';
let revDate = null;
let _revReq = 0;

function setRevenuePeriod(p) { revPeriod = p; loadRevenue(); }

function shiftRevenue(step) {
    const [y, m, d] = (revDate || localYMD()).split('-').map(Number);
    let nd;
    if (revPeriod === 'day') nd = new Date(y, m - 1, d + step);
    else if (revPeriod === 'week') nd = new Date(y, m - 1, d + 7 * step);
    else if (revPeriod === 'month') nd = new Date(y, m - 1 + step, 1);
    else nd = new Date(y + step, 0, 1);
    revDate = localYMD(nd);
    loadRevenue();
}

function fmtChf(v) {
    const n = Number(v) || 0;
    return n.toLocaleString('fr-CH', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }) + ' CHF';
}

async function loadRevenue() {
    const el = document.getElementById('revenueReport');
    if (!el || !salonId) return;
    if (!revDate) revDate = localYMD();
    const input = document.getElementById('revDate');
    if (input) input.value = revDate;
    document.querySelectorAll('#revPeriods [data-period]').forEach(b => {
        b.classList.toggle('btn-primary', b.dataset.period === revPeriod);
        b.classList.toggle('btn-ghost', b.dataset.period !== revPeriod);
    });
    const id = ++_revReq;
    el.style.opacity = '.5';
    try {
        const r = await apiFetch(`${API}/api/pro/salon/${salonId}/revenue?period=${revPeriod}&date=${revDate}`).then(r => r.json());
        if (id !== _revReq) return;
        if (!r.success) throw new Error(r.error || 'Erreur');
        renderRevenueReport(r.data);
    } catch (e) {
        if (id !== _revReq) return;
        el.innerHTML = `<div class="empty-state" style="min-height:100px"><div class="empty-state-text">Impossible de charger le chiffre d'affaires</div><button class="btn btn-ghost btn-sm" onclick="loadRevenue()">Réessayer</button></div>`;
    } finally {
        if (id === _revReq) el.style.opacity = '';
    }
}

function renderRevenueReport(d) {
    const el = document.getElementById('revenueReport');
    if (!el) return;
    const prevLabel = { day: 'la veille', week: 'la semaine d\'avant', month: 'le mois d\'avant', year: 'l\'année d\'avant' }[d.period];
    let trend = '';
    if (d.previousRevenue > 0) {
        const pct = Math.round((d.revenue - d.previousRevenue) / d.previousRevenue * 100);
        trend = `<div style="font-size:12px;font-weight:600;color:${pct >= 0 ? 'var(--success, #00C48C)' : 'var(--danger, #EF4444)'}">${pct >= 0 ? '+' : ''}${pct} % par rapport à ${prevLabel} (${fmtChf(d.previousRevenue)})</div>`;
    }
    const today = localYMD();
    const maxRev = Math.max(...(d.buckets || []).map(b => b.revenue), 1);
    const dense = (d.buckets || []).length > 12;
    const bars = (d.buckets || []).map((b, i) => {
        const future = b.key.length === 10 ? b.key > today : b.key > today.slice(0, 7);
        const pct = Math.round(b.revenue / maxRev * 100);
        const showLabel = !dense || i === 0 || (i + 1) % 5 === 0;
        return `<div title="${esc(b.label)} : ${fmtChf(b.revenue)} · ${b.bookings} RDV" style="display:flex;flex-direction:column;align-items:center;gap:4px;flex:1;min-width:0">
            <div style="width:100%;height:100px;display:flex;align-items:flex-end">
                <div style="width:100%;border-radius:4px;height:${b.revenue > 0 ? Math.max(pct, 3) : 0}%;background:var(--primary);opacity:${future ? .4 : 1}"></div>
            </div>
            <div style="font-size:10px;color:var(--text-muted);white-space:nowrap;height:12px">${showLabel ? esc(b.label) : ''}</div>
        </div>`;
    }).join('');
    const list = (title, items) => items.length < 1 ? '' : `
        <div style="margin-top:14px"><div style="font-size:12px;font-weight:700;margin-bottom:6px">${title}</div>
        ${items.slice(0, 8).map(it => `<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0"><span>${esc(it.name)}</span><span style="color:var(--text-muted)">${it.bookings} RDV · ${fmtChf(it.revenue)}</span></div>`).join('')}</div>`;
    el.innerHTML = `
        <div style="font-size:28px;font-weight:800">${fmtChf(d.revenue)}</div>
        ${trend}
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:10px;margin-top:12px;font-size:12px">
            <div><div style="color:var(--text-muted)">Réalisé</div><b>${fmtChf(d.realizedRevenue)}</b></div>
            <div><div style="color:var(--text-muted)">Prévu</div><b>${fmtChf(d.expectedRevenue)}</b></div>
            <div><div style="color:var(--text-muted)">Rendez-vous</div><b>${d.bookings}</b></div>
            <div><div style="color:var(--text-muted)">Ticket moyen</div><b>${fmtChf(d.averageTicket)}</b></div>
        </div>
        ${bars ? `<div style="display:flex;gap:${dense ? 1 : 6}px;align-items:flex-end;margin-top:16px">${bars}</div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px">Barres claires = prévu (RDV réservés à venir). Les RDV annulés ne sont pas comptés.</div>` : ''}
        ${(d.byEmployee || []).length > 1 ? list('Par employé', d.byEmployee) : ''}
        ${list('Par prestation', d.byService || [])}`;
}

// ---- Analytics Charts ----
function renderRevenueChart(months) {
    const el = document.getElementById('chartRevenue');
    if (!el) return;
    if (!months.length) { el.innerHTML = '<div class="empty-state" style="min-height:120px"><div class="empty-state-icon">📊</div><div class="empty-state-text">Pas encore de données</div></div>'; return; }
    const maxRev = Math.max(...months.map(m => m.revenue), 1);
    const bars = months.map(m => {
        const pct = Math.round((m.revenue / maxRev) * 100);
        return `
        <div style="display:flex;flex-direction:column;align-items:center;gap:6px;flex:1;min-width:0">
            <div style="font-size:10px;color:var(--text-muted);font-weight:600">${m.revenue > 0 ? m.revenue + ' CHF' : ''}</div>
            <div style="width:100%;background:rgba(255,255,255,.05);border-radius:6px;height:100px;position:relative;display:flex;align-items:flex-end">
                <div style="width:100%;background:linear-gradient(180deg,var(--primary),var(--primary-mid));border-radius:6px;height:${Math.max(pct, 2)}%;transition:height .4s ease"></div>
            </div>
            <div style="font-size:11px;color:var(--text-sec);text-align:center">${m.label}</div>
            <div style="font-size:10px;color:var(--text-muted)">${m.bookings} RDV</div>
        </div>`;
    }).join('');
    el.innerHTML = `<div style="display:flex;gap:8px;align-items:flex-end;padding:0 4px">${bars}</div>`;
}

function renderTopServices(services) {
    const el = document.getElementById('chartTopServices');
    if (!el) return;
    if (!services.length) { el.innerHTML = '<div class="empty-state" style="min-height:120px"><div class="empty-state-icon">✂️</div><div class="empty-state-text">Pas encore de données</div></div>'; return; }
    const maxCount = Math.max(...services.map(s => s.count), 1);
    el.innerHTML = services.map(s => {
        const pct = Math.round((s.count / maxCount) * 100);
        return `
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
            <div style="font-size:18px;width:28px;text-align:center">${s.icon}</div>
            <div style="flex:1;min-width:0">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                    <span style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px">${esc(s.name)}</span>
                    <span style="color:var(--text-muted)">${s.count}× · ${s.revenue} CHF</span>
                </div>
                <div style="height:6px;background:rgba(255,255,255,.05);border-radius:4px;overflow:hidden">
                    <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--primary),var(--primary-mid));border-radius:4px;transition:width .4s ease"></div>
                </div>
            </div>
        </div>`;
    }).join('');
}

// ---- Dashboard ----
function renderOnboardingChecklist(salon) {
    const container = document.getElementById('onboardingChecklist');
    if (!container) return;

    // Don't show if user dismissed it
    const dismissedKey = `onboarding_dismissed_${salonId}`;
    if (localStorage.getItem(dismissedKey)) return;

    const steps = [
        { id: 'logo', label: 'Ajouter votre logo', done: !!salon.logo, action: "showPage('settings')", icon: '🖼' },
        { id: 'services', label: 'Configurer vos services', done: (salon.services?.length || 0) > 0, action: "showPage('services')", icon: '✨' },
        { id: 'hours', label: 'Renseigner vos horaires', done: !!(salon.hours?.lundi?.open), action: "showPage('settings')", icon: '🕐' },
        { id: 'address', label: 'Ajouter votre adresse', done: !!(salon.address && salon.address.trim()), action: "showPage('settings')", icon: '📍' },
        { id: 'share', label: 'Partager votre lien de réservation', done: !!localStorage.getItem(`shared_${salonId}`), action: `copyShareLink()`, icon: '🔗' },
    ];

    const allDone = steps.every(s => s.done);
    if (allDone) {
        container.style.display = 'none';
        return;
    }

    const completedCount = steps.filter(s => s.done).length;
    const progress = Math.round((completedCount / steps.length) * 100);

    container.style.display = 'block';
    container.innerHTML = `
        <div class="card" style="margin-bottom:16px;border:1px solid rgba(99,102,241,0.25);background:rgba(99,102,241,0.05)">
            <div class="card-header" style="padding-bottom:8px">
                <div>
                    <h3 style="margin:0">🚀 Démarrage — ${completedCount}/${steps.length} étapes</h3>
                    <div style="font-size:.8rem;color:var(--text-sec);margin-top:3px">Configurez votre salon pour le rendre visible et opérationnel.</div>
                </div>
                <button onclick="dismissOnboarding('${dismissedKey}')" style="background:none;border:none;color:var(--text-muted);font-size:1.1rem;cursor:pointer;padding:4px" title="Fermer">✕</button>
            </div>
            <div class="card-body" style="padding-top:4px">
                <div style="background:rgba(255,255,255,.06);border-radius:4px;height:6px;margin-bottom:14px;overflow:hidden">
                    <div style="background:var(--primary);height:100%;width:${progress}%;border-radius:4px;transition:width 0.5s ease"></div>
                </div>
                <div style="display:flex;flex-direction:column;gap:8px">
                    ${steps.map(s => `
                        <div style="display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:8px;background:rgba(255,255,255,${s.done ? '.03' : '.06'});border:1px solid rgba(255,255,255,${s.done ? '.04' : '.08'});cursor:${s.done ? 'default' : 'pointer'}" ${!s.done ? `onclick="${s.action}"` : ''}>
                            <span style="font-size:1.1rem">${s.done ? '✅' : s.icon}</span>
                            <span style="flex:1;font-size:.88rem;color:${s.done ? 'var(--text-muted)' : 'var(--text-color)'};${s.done ? 'text-decoration:line-through;' : ''}">${s.label}</span>
                            ${!s.done ? `<span style="font-size:.75rem;color:var(--primary)">Faire →</span>` : ''}
                        </div>
                    `).join('')}
                </div>
            </div>
        </div>`;
}

function dismissOnboarding(key) {
    localStorage.setItem(key, '1');
    const el = document.getElementById('onboardingChecklist');
    if (el) el.style.display = 'none';
}

async function loadDashboard(_retry = 0) {
    if (_retry === 0) {
        const tb = document.getElementById('todayBookings');
        if (tb) tb.innerHTML = '<div class="empty-state"><div class="empty-state-icon">⏳</div><div class="empty-state-text">Chargement…</div></div>';
        if (currentSalon) renderOnboardingChecklist(currentSalon);
    }
    try {
        // allSettled: analytics failure won't block stats + bookings
        const [statsResult, bookingsResult, analyticsResult] = await Promise.allSettled([
            apiFetch(`${API}/api/pro/salon/${salonId}/stats`).then(r => r.json()),
            apiFetch(`${API}/api/pro/salon/${salonId}/bookings?date=${todayStr()}`).then(r => r.json()),
            apiFetch(`${API}/api/pro/salon/${salonId}/analytics`).then(r => r.json())
        ]);

        // If both critical calls failed, trigger retry
        if (statsResult.status === 'rejected' && bookingsResult.status === 'rejected') {
            throw new Error(statsResult.reason?.message || 'Erreur réseau');
        }

        const stats = statsResult.status === 'fulfilled' ? (statsResult.value?.data || {}) : {};
        const bookings = bookingsResult.status === 'fulfilled' ? (bookingsResult.value?.data || []) : [];
        const analyticsData = analyticsResult.status === 'fulfilled'
            ? (analyticsResult.value?.data || { months: [], topServices: [] })
            : { months: [], topServices: [] };

        // Subscription banner
        let subBanner = '';
        const sub = currentSalon?.subscription;
        if (sub) {
            const planNames = { fidelite: 'Fidélité', starter: 'Starter', pro: 'Pro', premium: 'Premium' };
            const statusColors = {
                trial: 'rgba(99,102,241,0.15)',
                active: 'rgba(34,197,94,0.12)',
                pending_payment: 'rgba(245,158,11,0.12)',
                past_due: 'rgba(239,68,68,0.12)',
                cancelled: 'rgba(239,68,68,0.12)'
            };
            const statusTextColors = {
                trial: 'var(--primary)',
                active: '#4ade80',
                pending_payment: '#f59e0b',
                past_due: '#ef4444',
                cancelled: '#ef4444'
            };
            let statusLabel = '';
            if (sub.cancelAt && sub.status !== 'cancelled') {
                statusLabel = `S'arrête le ${new Date(sub.cancelAt).toLocaleDateString('fr-CH')}`;
            } else if (sub.status === 'trial' && sub.trialEnd) {
                const daysLeft = Math.max(0, Math.ceil((new Date(sub.trialEnd) - Date.now()) / (1000 * 60 * 60 * 24)));
                statusLabel = `Essai — ${daysLeft}j restant${daysLeft > 1 ? 's' : ''}`;
            } else {
                const labels = { active: 'Actif', pending_payment: 'En attente', past_due: '⚠️ Paiement échoué', cancelled: 'Annulé' };
                statusLabel = labels[sub.status] || sub.status;
            }
            const bgColor = statusColors[sub.status] || 'rgba(99,102,241,0.12)';
            const textColor = statusTextColors[sub.status] || 'var(--primary)';
            subBanner = `
                <div style="grid-column:1/-1;background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.2);border-radius:12px;padding:14px 18px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">
                    <div style="width:38px;height:38px;background:rgba(99,102,241,0.15);border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0">⭐</div>
                    <div style="flex:1;min-width:80px">
                        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.8px;font-weight:700;margin-bottom:2px">Abonnement</div>
                        <div style="font-weight:700;font-size:15px;color:var(--text)">${planNames[sub.plan] || sub.plan}</div>
                    </div>
                    <span style="font-size:12px;background:${bgColor};padding:5px 12px;border-radius:20px;color:${textColor};font-weight:600;white-space:nowrap;flex-shrink:0">${statusLabel}</span>
                </div>
            `;
        }

        // US-003: Compute monthly earnings from current month's bookings
        const now = new Date();
        const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        let monthlyEarnings = null;
        if (analyticsResult.status === 'fulfilled') {
            const months = analyticsResult.value?.data?.months || [];
            const monthEntry = months.find(m => m.month === currentMonthStr);
            monthlyEarnings = monthEntry ? monthEntry.revenue : 0;
        }
        const earningsDisplay = monthlyEarnings !== null ? `${monthlyEarnings} CHF` : '— CHF';

        const bookingPageUrl = `${location.origin}/s/${currentSalon?.slug || ''}`;
        document.getElementById('dashStats').innerHTML = subBanner + `
            <div class="stat-card gold">
                <div class="stat-icon">📅</div>
                <div class="stat-value">${stats.todayBookings ?? bookings.length}</div>
                <div class="stat-label">RDV aujourd'hui</div>
            </div>
            <div class="stat-card green">
                <div class="stat-icon">💰</div>
                <div class="stat-value">${stats.todayRevenue ?? 0} CHF</div>
                <div class="stat-label">CA du jour</div>
            </div>
            <div class="stat-card blue">
                <div class="stat-icon">👥</div>
                <div class="stat-value">${stats.totalClients ?? 0}</div>
                <div class="stat-label">Total clients</div>
            </div>
            <div class="stat-card orange">
                <div class="stat-icon">📈</div>
                <div class="stat-value">${stats.totalRevenue ?? 0} CHF</div>
                <div class="stat-label">CA total</div>
            </div>
            <div class="stat-card purple">
                <div class="stat-icon">🗓️</div>
                <div class="stat-value">${earningsDisplay}</div>
                <div class="stat-label">Revenus du mois (est.)</div>
            </div>
            <div style="grid-column:1/-1;background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.2);border-radius:12px;padding:14px 18px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
                <div>
                    <div style="font-size:.75rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;font-weight:600;margin-bottom:3px">🔗 Lien de réservation</div>
                    <div style="font-size:.85rem;color:var(--text-color);word-break:break-all">${bookingPageUrl}</div>
                </div>
                <div style="display:flex;gap:8px;flex-shrink:0">
                    <button class="btn btn-ghost btn-sm" onclick="navigator.clipboard.writeText('${bookingPageUrl}').then(()=>showToast('Lien copié ✅'))">📋 Copier</button>
                    <a href="${bookingPageUrl}" target="_blank" class="btn btn-ghost btn-sm" style="text-decoration:none">🌐 Voir</a>
                </div>
            </div>
        `;

        loadRevenue();
        // Analytics charts
        renderRevenueChart(analyticsData.months || []);
        renderTopServices(analyticsData.topServices || []);
        // Advanced stats use the full bookings list (loaded separately in loadBookings)
        if (_allBookings.length) renderAdvancedStats(_allBookings);

        const container = document.getElementById('todayBookings');
        if (bookings.length === 0) {
            container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📅</div><div class="empty-state-text">Aucun rendez-vous aujourd\'hui</div></div>';
        } else {
            container.innerHTML = bookings.map(b => `
                <div class="booking-row">
                    <div class="booking-icon">${b.serviceIcon || '✂️'}</div>
                    <div class="booking-info">
                        <div class="booking-name">${esc(b.clientName)}</div>
                        <div class="booking-detail">${esc(b.serviceName)} · ${b.time} · ${b.duration || 30}min</div>
                    </div>
                    <div><span class="badge badge-${b.status || 'confirmed'}">${statusLabel(b.status)}</span></div>
                    <div style="font-weight:700;color:var(--primary)">${b.price || 0} CHF</div>
                </div>
            `).join('');
        }

        // US-004: Upcoming bookings (next 7 days, excl. today)
        const upcomingEl = document.getElementById('upcomingBookings');
        if (upcomingEl) {
            try {
                const dates = [];
                for (let i = 1; i <= 7; i++) {
                    const d = new Date(now);
                    d.setDate(d.getDate() + i);
                    dates.push(localYMD(d));
                }
                const upcomingResults = await Promise.allSettled(
                    dates.map(date => apiFetch(`${API}/api/pro/salon/${salonId}/bookings?date=${date}`).then(r => r.json()))
                );
                const upcoming = upcomingResults
                    .filter(r => r.status === 'fulfilled')
                    .flatMap(r => r.value?.data || [])
                    .filter(b => b.status !== 'cancelled')
                    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
                    .slice(0, 3);

                if (upcoming.length === 0) {
                    upcomingEl.innerHTML = '<div class="empty-state"><div class="empty-state-icon">🗓️</div><div class="empty-state-text">Aucun rendez-vous dans les 7 prochains jours</div></div>';
                } else {
                    const fmt = dateStr => {
                        const d = new Date(dateStr + 'T00:00:00');
                        return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
                    };
                    upcomingEl.innerHTML = upcoming.map(b => `
                        <div class="booking-row">
                            <div class="booking-icon">${b.serviceIcon || '✂️'}</div>
                            <div class="booking-info">
                                <div class="booking-name">${esc(b.clientName)}</div>
                                <div class="booking-detail">${esc(b.serviceName)} · ${fmt(b.date)} ${b.time}${b.employeeName ? ' · ' + esc(b.employeeName) : ''}</div>
                            </div>
                            <div><span class="badge badge-${b.status || 'confirmed'}">${statusLabel(b.status)}</span></div>
                            <div style="font-weight:700;color:var(--primary)">${b.price || 0} CHF</div>
                        </div>
                    `).join('');
                }
                // Show the section only if there are upcoming bookings
                upcomingEl.closest('.upcoming-section')?.style.setProperty('display', upcoming.length ? 'block' : 'none');
            } catch (e) {
                console.warn('Upcoming bookings load error:', e.message);
            }
        }
    } catch (e) {
        console.error('Dashboard error:', e);
        if (_retry < 2) {
            setTimeout(() => loadDashboard(_retry + 1), (_retry + 1) * 2000);
        } else {
            document.getElementById('todayBookings').innerHTML =
                `<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">Impossible de charger les données<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadDashboard()">Réessayer</button></div></div>`;
        }
    }
}

// ---- Bookings ----
let _allBookings = [];

async function loadBookings(_retry = 0) {
    const listEl = document.getElementById('bookingsList');
    if (_retry === 0 && listEl) {
        listEl.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⏳</div><div class="empty-state-text">Chargement des rendez-vous…${_retry > 0 ? `<br><small style="color:var(--text-muted);margin-top:4px;display:block">Tentative ${_retry + 1}/3</small>` : ''}</div></div>`;
    }
    if (!salonId) {
        if (listEl) listEl.innerHTML = '<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">Session expirée — veuillez vous reconnecter</div></div>';
        return;
    }
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/bookings`);
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || `Erreur ${res.status}`);
        }
        const data = await res.json();
        _allBookings = data.data || [];
        populateEmployeeFilter(_allBookings);
        applyBookingFilters();
        renderAdvancedStats(_allBookings);
        loadBlocks();
    } catch (e) {
        console.error('Bookings error:', e.message);
        if (_retry < 2) {
            const delay = (_retry + 1) * 3000;
            if (listEl) listEl.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⏳</div><div class="empty-state-text">Connexion lente, nouvelle tentative…<br><small style="color:var(--text-muted);margin-top:4px;display:block">Tentative ${_retry + 2}/3</small></div></div>`;
            setTimeout(() => loadBookings(_retry + 1), delay);
        } else {
            if (listEl) listEl.innerHTML =
                `<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">Impossible de charger les rendez-vous<br><small style="color:var(--text-muted);font-size:.8rem;display:block;margin-top:4px">${e.message}</small><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadBookings()">Réessayer</button></div></div>`;
        }
    }
}

function renderBookingsList(bookings) {
    const container = document.getElementById('bookingsList');
    if (bookings.length === 0) {
        const isFirstTime = _allBookings.length === 0;
        const bookingUrl = `${location.origin}/s/${currentSalon?.slug || ''}`;
        container.innerHTML = isFirstTime
            ? `<div class="empty-state"><div class="empty-state-icon">🚀</div><div class="empty-state-text">Pas encore de rendez-vous<br><span style="font-size:.8rem;color:var(--text-muted);display:block;margin-top:4px">Partagez votre lien pour recevoir vos premiers RDVs</span><div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px"><button class="btn btn-primary btn-sm" onclick="navigator.clipboard.writeText('${bookingUrl}').then(()=>showToast('Lien copié ✅'))">🔗 Copier le lien</button><button class="btn btn-ghost btn-sm" onclick="showAddBooking()">+ RDV manuel</button></div></div></div>`
            : '<div class="empty-state"><div class="empty-state-icon">📅</div><div class="empty-state-text">Aucun rendez-vous correspondant</div></div>';
        return;
    }
    container.innerHTML = '<div class="data-grid">' + bookings.map(b => `
        <div class="data-card" style="cursor:pointer" onclick='showBookingDetail(${JSON.stringify(b).replace(/'/g,"&#39;")})'>
            <div class="data-card-icon">${b.serviceIcon || '✂️'}</div>
            <div class="data-card-info">
                <div class="data-card-name">${esc(b.clientName)}</div>
                <div class="data-card-sub">${esc(b.serviceName)} · ${b.date} à ${b.time} · ${b.duration || 30}min${b.employeeName ? ' · ' + esc(b.employeeName) : ''}</div>
            </div>
            <div><span class="badge badge-${b.status || 'confirmed'}">${statusLabel(b.status)}</span></div>
            <div class="data-card-right">
                <div class="data-card-value">${b.price || 0} CHF</div>
            </div>
        </div>
    `).join('') + '</div>';
}

function applyBookingFilters() {
    const search = (document.getElementById('bookingSearch')?.value || '').toLowerCase();
    const from = document.getElementById('bookingFrom')?.value || '';
    const to = document.getElementById('bookingTo')?.value || '';
    const status = document.getElementById('bookingStatus')?.value || '';
    const emp = document.getElementById('bookingEmployee')?.value || '';

    let filtered = _allBookings;
    if (search) filtered = filtered.filter(b =>
        (b.clientName || '').toLowerCase().includes(search) ||
        (b.serviceName || '').toLowerCase().includes(search) ||
        (b.clientPhone || '').includes(search)
    );
    if (from) filtered = filtered.filter(b => b.date >= from);
    if (to) filtered = filtered.filter(b => b.date <= to);
    if (status) filtered = filtered.filter(b => (b.status || 'confirmed') === status);
    if (emp) filtered = filtered.filter(b => b.employeeName === emp);
    if (_calendarView === 'calendar') renderCalendar(filtered);
    else renderBookingsList(filtered);
}

function resetBookingFilters() {
    ['bookingSearch', 'bookingFrom', 'bookingTo', 'bookingStatus', 'bookingEmployee'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    applyBookingFilters();
}

// Populate employee filter dropdown
function populateEmployeeFilter(bookings) {
    const sel = document.getElementById('bookingEmployee');
    if (!sel) return;
    const names = [...new Set(bookings.map(b => b.employeeName).filter(Boolean))].sort();
    // Keep current value; on first load for employees, default to their own name
    const isFirstLoad = sel.value === '' && sel.options.length <= 1;
    const defaultVal = (isFirstLoad && currentUser?.role === 'employee') ? (currentUser.name || '') : sel.value;
    sel.innerHTML = '<option value="">Tous</option>' + names.map(n => `<option value="${esc(n)}" ${n === defaultVal ? 'selected' : ''}>${esc(n)}</option>`).join('');
}

// ---- Blocks (indisponibilités) ----
let _allBlocks = [];

// Returns blocks visible for current user/filter context (used in calendar rendering)
function _calBlocks() {
    const isEmp = currentUser?.role === 'employee';
    const empFilterName = document.getElementById('bookingEmployee')?.value || '';
    return _allBlocks.filter(bl => {
        if (!bl.employeeId) return true; // whole-salon block always visible
        if (isEmp) return String(bl.employeeId) === String(currentUser.id);
        if (empFilterName) return bl.employeeName === empFilterName;
        return true;
    });
}

// Show a block detail modal (allows delete)
function showBlockDetail(bl) {
    const isEmp = currentUser?.role === 'employee';
    const canDelete = !isEmp || String(bl.employeeId) === String(currentUser?.id);
    document.getElementById('modalTitle').textContent = '🚫 Créneau bloqué';
    document.getElementById('modalBody').innerHTML = `
        <div style="display:grid;gap:8px;margin-bottom:16px">
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--text-muted)">Date</span><strong>${bl.date}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--text-muted)">Horaire</span><strong>${bl.startTime} – ${bl.endTime}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--text-muted)">Employé</span><strong>${esc(bl.employeeName || 'Tout le salon')}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0">
                <span style="color:var(--text-muted)">Motif</span><strong>${esc(bl.reason || '—')}</strong>
            </div>
        </div>
    `;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Fermer</button>
        ${canDelete ? `<button class="btn btn-danger" onclick="deleteBlock('${bl._id}',true);closeModal()">🗑 Supprimer</button>` : ''}
    `;
    document.getElementById('modal').classList.add('active');
}

async function loadBlocks() {
    try {
        const today = localYMD();
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/blocks?from=${today}`);
        if (!res.ok) return;
        const data = await res.json();
        _allBlocks = data.data || [];
        renderBlocksList();
        if (_calendarView === 'calendar') applyBookingFilters(); // refresh calendar with updated blocks
    } catch (e) { /* non-blocking */ }
}

function renderBlocksList() {
    const wrap = document.getElementById('blocksList');
    const container = document.getElementById('blocksListContent');
    if (!wrap || !container) return;
    const isEmployee = currentUser?.role === 'employee';
    const blocks = isEmployee
        ? _allBlocks.filter(bl => !bl.employeeId || String(bl.employeeId) === String(currentUser.id))
        : _allBlocks;
    if (blocks.length === 0) { wrap.style.display = 'none'; return; }
    wrap.style.display = 'block';
    container.innerHTML = '<div class="data-grid">' + blocks.map(bl => {
        const canDelete = !isEmployee || String(bl.employeeId) === String(currentUser.id);
        return `<div class="data-card" style="border-left:3px solid #ef4444">
            <div class="data-card-icon" style="background:#fee2e2;color:#ef4444;font-size:18px;flex-shrink:0">🚫</div>
            <div class="data-card-info" style="min-width:0;flex:1">
                <div class="data-card-name">${bl.date} · ${bl.startTime}–${bl.endTime}</div>
                <div class="data-card-sub">${esc(bl.reason || 'Indisponible')}${bl.employeeName ? ' · ' + esc(bl.employeeName) : ' · Tout le salon'}</div>
            </div>
            ${canDelete ? `<button class="btn btn-danger btn-sm" onclick="deleteBlock('${bl._id}')" title="Supprimer">🗑</button>` : ''}
        </div>
    `; }).join('') + '</div>';
}

async function showAddBlock() {
    const isEmployee = currentUser?.role === 'employee';
    const today = localYMD();

    let empSection = '';
    if (!isEmployee) {
        // Owner: fetch employees to let them choose who to block (or whole salon)
        try {
            const empRes = await apiFetch(`${API}/api/pro/salon/${salonId}/employees`);
            const empData = await empRes.json();
            const emps = (empData.data || []).filter(e => e.role === 'employee');
            if (emps.length > 0) {
                const opts = emps.map(e => `<option value="${esc(e._id)}" data-name="${esc(e.name)}">${esc(e.name)}</option>`).join('');
                empSection = `<div class="form-group">
                    <label class="form-label">Concerne</label>
                    <select class="form-input form-input-full" id="blockEmployee">
                        <option value="">Tout le salon</option>
                        ${opts}
                    </select>
                </div>`;
            }
        } catch (e) {}
    } else {
        empSection = `<div class="form-group" style="padding:8px 12px;background:var(--bg);border-radius:8px;font-size:.85rem;color:var(--text-muted)">
            🔒 Ce blocage sera appliqué à votre planning personnel
        </div>`;
    }

    document.getElementById('modalTitle').textContent = '🚫 Bloquer un créneau';
    document.getElementById('modalBody').innerHTML = `
        <div class="form-group">
            <label class="form-label">Date</label>
            <input type="date" class="form-input form-input-full" id="blockDate" value="${esc(today)}" min="${today}">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div class="form-group">
                <label class="form-label">De</label>
                <input type="time" class="form-input form-input-full" id="blockStart" value="09:00">
            </div>
            <div class="form-group">
                <label class="form-label">À</label>
                <input type="time" class="form-input form-input-full" id="blockEnd" value="10:00">
            </div>
        </div>
        <div class="form-group">
            <label class="form-label">Raison (optionnel)</label>
            <input type="text" class="form-input form-input-full" id="blockReason" placeholder="Ex: réunion, formation...">
        </div>
        ${empSection}
        <div id="blockError" style="display:none;color:#ef4444;font-size:13px;margin-top:4px"></div>
    `;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" onclick="submitBlock()">Bloquer</button>
    `;
    document.getElementById('modal').classList.add('active');
}

async function submitBlock() {
    const date = document.getElementById('blockDate').value;
    const startTime = document.getElementById('blockStart').value;
    const endTime = document.getElementById('blockEnd').value;
    const reason = document.getElementById('blockReason').value.trim();
    const isEmployee = currentUser?.role === 'employee';
    // Employees always block their own schedule; owners can pick or leave empty for whole salon
    const empSel = document.getElementById('blockEmployee');
    const employeeId = isEmployee ? (currentUser.id || null) : (empSel?.value || null);
    const employeeName = isEmployee ? (currentUser.name || null) : (empSel?.options[empSel?.selectedIndex]?.dataset?.name || null);
    const errEl = document.getElementById('blockError');

    if (!date || !startTime || !endTime) { errEl.style.display = 'block'; errEl.textContent = 'Veuillez remplir tous les champs'; return; }
    if (startTime >= endTime) { errEl.style.display = 'block'; errEl.textContent = 'L\'heure de fin doit être après le début'; return; }
    errEl.style.display = 'none';

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/blocks`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ date, startTime, endTime, reason, employeeId, employeeName })
        });
        const data = await res.json();
        if (data.success) {
            closeModal();
            loadBlocks();
            showToast('Créneau bloqué ✅');
        } else {
            errEl.style.display = 'block'; errEl.textContent = data.error || 'Erreur';
        }
    } catch (e) { errEl.style.display = 'block'; errEl.textContent = 'Erreur de connexion'; }
}

async function deleteBlock(blockId, skipConfirm = false) {
    if (!skipConfirm && !confirm('Supprimer ce créneau bloqué ?')) return;
    try {
        await apiFetch(`${API}/api/pro/salon/${salonId}/blocks/${blockId}`, { method: 'DELETE' });
        loadBlocks();
        showToast('Créneau débloqué');
    } catch (e) { showToast('Erreur', 'error'); }
}

// ---- Booking Detail Modal ----
function showBookingDetail(b) {
    const reviewLink = `${location.origin}/review/${b._id}`;
    document.getElementById('modalTitle').textContent = '📅 Détails du RDV';
    document.getElementById('modalBody').innerHTML = `
        <div style="display:grid;gap:8px;margin-bottom:16px">
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--text-muted)">Client</span><strong>${esc(b.clientName)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--text-muted)">Date</span><strong>${b.date} à ${b.time}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--text-muted)">Prestation</span><strong>${esc(b.serviceName || '—')}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--text-muted)">Durée</span><strong>${b.duration || 30} min</strong>
            </div>
            ${b.employeeName ? `<div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)"><span style="color:var(--text-muted)">Styliste</span><strong>${esc(b.employeeName)}</strong></div>` : ''}
            <div style="display:flex;justify-content:space-between;font-size:.9rem;padding:8px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--text-muted)">Prix</span><strong>${b.price || 0} CHF</strong>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:.9rem;padding:8px 0">
                <span style="color:var(--text-muted)">Statut</span>
                <select class="form-input" style="width:auto;padding:6px 10px;font-size:.85rem" onchange="updateBookingStatus('${b._id}',this.value)">
                    <option value="confirmed" ${(b.status||'confirmed')==='confirmed'?'selected':''}>Confirmé</option>
                    <option value="completed" ${b.status==='completed'?'selected':''}>Terminé</option>
                    <option value="pending" ${b.status==='pending'?'selected':''}>En attente</option>
                    <option value="cancelled" ${b.status==='cancelled'?'selected':''}>Annulé</option>
                    <option value="no_show" ${b.status==='no_show'?'selected':''}>Absent (pas venu)</option>
                </select>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:.9rem;padding:8px 0">
                <span style="color:var(--text-muted)">Arrivé en retard</span>
                <input type="checkbox" ${b.late ? 'checked' : ''} onchange="setBookingLate('${b._id}', this.checked)">
            </div>
            ${b.reviewRating ? `<div style="padding:8px 0;font-size:.9rem"><span style="color:var(--text-muted)">Avis client : </span><span class="review-stars">${'★'.repeat(b.reviewRating)}${'☆'.repeat(5-b.reviewRating)}</span>${b.reviewComment ? ' · ' + esc(b.reviewComment) : ''}</div>` : ''}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-ghost btn-sm" onclick="navigator.clipboard.writeText('${reviewLink}').then(()=>showToast('Lien copié ✅'))" style="flex:1">🔗 Lien avis</button>
            <button class="btn btn-ghost btn-sm" onclick="printInvoice(${JSON.stringify(b).replace(/"/g,'&quot;')})" style="flex:1">🖨 Facture</button>
        </div>
    `;
    document.getElementById('modalFooter').innerHTML = `<button class="btn btn-ghost" onclick="closeModal()">Fermer</button>`;
    document.getElementById('modal').classList.add('active');
}

async function updateBookingStatus(bookingId, status) {
    try {
        const r = await apiFetch(`${API}/api/pro/salon/${salonId}/bookings/${bookingId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status })
        }).then(r => r.json());
        // Refused (e.g. cancelled booking restored on a slot taken since): say why.
        if (r.success) showToast('Statut mis à jour ✅');
        else { showToast(r.error || 'Erreur', 'error'); closeModal(); }
        loadBookings();
    } catch (e) { showToast('Erreur', 'error'); }
}

async function setBookingLate(bookingId, late) {
    try {
        const r = await apiFetch(`${API}/api/pro/salon/${salonId}/bookings/${bookingId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ late })
        }).then(r => r.json());
        if (!r.success) throw new Error();
        showToast(late ? 'Retard noté ✅' : 'Retard retiré ✅');
    } catch (e) { showToast('Erreur', 'error'); }
}

// ---- PDF Invoice ----
function printInvoice(b) {
    window.open(`/receipt/${b._id}?token=${b.cancelToken || ''}`, '_blank', 'width=580,height=750');
}

// ---- Calendar View ----
let _calendarDate = new Date();
let _calendarView = 'list';       // 'list' | 'calendar'
let _calendarSubView = 'week';    // 'week' | 'day' | 'month'

function toggleCalendarView() {
    _calendarView = _calendarView === 'list' ? 'calendar' : 'list';
    const btn = document.getElementById('calViewBtn');
    const calEl = document.getElementById('calendarContainer');
    const listEl = document.getElementById('bookingsList');
    if (_calendarView === 'calendar') {
        if (btn) btn.textContent = '📋 Liste';
        if (listEl) listEl.style.display = 'none';
        if (calEl) calEl.style.display = 'block';
        renderCalendar(_allBookings);
    } else {
        if (btn) btn.textContent = '📅 Calendrier';
        if (calEl) calEl.style.display = 'none';
        if (listEl) listEl.style.display = 'block';
        renderBookingsList(_allBookings);
    }
}

function switchCalendarSubView(v) {
    _calendarSubView = v;
    renderCalendar(_allBookings);
}

function _weekDates(ref) {
    const d = new Date(ref);
    const dow = d.getDay(); // 0=Sun
    const diff = dow === 0 ? -6 : 1 - dow;
    const mon = new Date(d);
    mon.setDate(d.getDate() + diff);
    return Array.from({length: 7}, (_, i) => { const dd = new Date(mon); dd.setDate(mon.getDate() + i); return dd; });
}
function _isoDate(d) { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
function _fmtDay(d) { return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}`; }

function _isMobile() { return window.innerWidth < 640; }

const MONTH_NAMES_FULL = ['Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre'];

function _subViewBar() {
    const views = [
        { key: 'month', label: 'Mois' },
        { key: 'week',  label: 'Semaine' },
        { key: 'day',   label: 'Jour' },
    ];
    return `<div style="display:flex;gap:4px">
        ${views.map(v => `<button class="btn btn-sm ${_calendarSubView === v.key ? 'btn-primary' : 'btn-ghost'}"
            onclick="switchCalendarSubView('${v.key}')">${v.label}</button>`).join('')}
    </div>`;
}

function renderCalendar(bookings) {
    if (_calendarSubView === 'month') renderCalendarMonth(bookings);
    else if (_calendarSubView === 'day' || _isMobile()) renderCalendarDay(bookings);
    else renderCalendarWeek(bookings);
}

// --- WEEK VIEW (desktop) ---
function renderCalendarWeek(bookings) {
    const container = document.getElementById('calendarContainer');
    if (!container) return;
    const weekDays = _weekDates(_calendarDate);
    const dayNames = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
    const todayISO = todayStr();
    const hours = Array.from({length: 13}, (_, i) => i + 8);

    const navRow = `
        <div style="margin-bottom:12px">
            <div style="display:flex;justify-content:center;gap:6px;margin-bottom:8px;flex-wrap:wrap">
                ${_subViewBar()}
                <button class="btn btn-ghost btn-sm" onclick="navWeek(0)" style="font-size:.78rem">Aujourd'hui</button>
            </div>
            <div style="display:grid;grid-template-columns:1fr auto 1fr;align-items:center">
                <button class="btn btn-ghost btn-sm" onclick="navWeek(-1)" style="justify-self:start">‹ Préc.</button>
                <span style="font-weight:600;font-size:.88rem;text-align:center;padding:0 8px">${_fmtDay(weekDays[0])} — ${_fmtDay(weekDays[6])}</span>
                <button class="btn btn-ghost btn-sm" onclick="navWeek(1)" style="justify-self:end">Suiv. ›</button>
            </div>
        </div>`;

    const gridRows = hours.map(h => {
        const timeLbl = `<div class="cal-time-cell">${h}h</div>`;
        const hStr = String(h).padStart(2,'0');
        const slots = weekDays.map(d => {
            const iso = _isoDate(d);
            const slotBkgs = bookings.filter(b => b.date === iso && b.time && parseInt(b.time) === h);
            const visBlocks = _calBlocks();
            // Block starting at this hour → show card
            const startBlocks = visBlocks.filter(bl => bl.date === iso && bl.startTime && parseInt(bl.startTime) === h);
            // Block covering this hour (not start) → red background only
            const coverBlocks = visBlocks.filter(bl => bl.date === iso && bl.startTime && parseInt(bl.startTime) < h && parseInt(bl.endTime) > h);
            const isCovered = coverBlocks.length > 0;
            const bgStyle = isCovered ? 'background:rgba(239,68,68,0.12);' : '';
            const blockCards = startBlocks.map(bl => `<div class="cal-booking" style="background:rgba(239,68,68,0.22);border-left:3px solid #ef4444;color:#ef4444;font-size:.72rem;cursor:pointer" onclick="event.stopPropagation();showBlockDetail(${JSON.stringify(bl).replace(/"/g,'&quot;')})"><div class="cal-booking-name">🚫 ${esc(bl.reason || 'Bloqué')}</div><div class="cal-booking-svc">${bl.startTime}–${bl.endTime}${bl.employeeName ? ' · '+bl.employeeName : ''}</div></div>`).join('');
            return `<div class="cal-slot${iso === todayISO ? ' cal-today-col' : ''}" onclick="showAddBookingOnDate('${iso}','${hStr}:00')" style="${bgStyle}">
                ${blockCards}
                ${slotBkgs.map(b => `<div class="cal-booking cal-booking-${b.status||'confirmed'}" onclick="event.stopPropagation();showBookingDetail(${JSON.stringify(b).replace(/"/g,'&quot;')})"><div class="cal-booking-name">${esc(b.clientName)}</div><div class="cal-booking-svc">${esc(b.serviceName||'')}</div></div>`).join('')}
            </div>`;
        }).join('');
        return timeLbl + slots;
    }).join('');

    const headers = `<div class="cal-corner"></div>` + weekDays.map((d, i) => {
        const iso = _isoDate(d);
        return `<div class="cal-day-header${iso === todayISO ? ' cal-today' : ''}"><div class="cal-day-name">${dayNames[i]}</div><div class="cal-day-num">${d.getDate()}</div></div>`;
    }).join('');

    container.innerHTML = navRow + `<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;margin:0 -4px;padding:0 4px"><div class="cal-wrap"><div class="cal-grid">${headers}${gridRows}</div></div></div>`;
}

// --- MONTH VIEW ---
function renderCalendarMonth(bookings) {
    const container = document.getElementById('calendarContainer');
    if (!container) return;

    const yr = _calendarDate.getFullYear();
    const mo = _calendarDate.getMonth();
    const todayISO = todayStr();
    const title = `${MONTH_NAMES_FULL[mo]} ${yr}`;

    // Regrouper les bookings par date
    const byDate = {};
    bookings.forEach(b => {
        if (!b.date) return;
        if (!byDate[b.date]) byDate[b.date] = [];
        byDate[b.date].push(b);
    });

    // Premier jour du mois + décalage lundi
    const firstDay = new Date(yr, mo, 1);
    const lastDay  = new Date(yr, mo + 1, 0);
    let startOffset = firstDay.getDay() - 1; // lundi=0
    if (startOffset < 0) startOffset = 6;

    const dayHeaders = ['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'];

    // Construire toutes les cellules (jours vides + jours du mois)
    const totalCells = startOffset + lastDay.getDate();
    const rows = Math.ceil(totalCells / 7);
    let cells = '';

    for (let row = 0; row < rows; row++) {
        cells += '<tr>';
        for (let col = 0; col < 7; col++) {
            const cellIdx = row * 7 + col;
            const dayNum  = cellIdx - startOffset + 1;
            if (dayNum < 1 || dayNum > lastDay.getDate()) {
                cells += '<td style="background:var(--bg-alt);opacity:.3"></td>';
            } else {
                const iso   = `${yr}-${String(mo+1).padStart(2,'0')}-${String(dayNum).padStart(2,'0')}`;
                const bkgs  = byDate[iso] || [];
                const isToday = iso === todayISO;
                const statusColors = { confirmed:'#6366F1', completed:'#22c55e', cancelled:'#ef4444', no_show:'#ef4444', pending:'#f59e0b' };

                // Affiche jusqu'à 3 événements, puis "+X"
                const maxShow = 3;
                const shown   = bkgs.slice(0, maxShow);
                const extra   = bkgs.length - maxShow;

                const eventsHtml = shown.map(b => {
                    const color = statusColors[b.status || 'confirmed'] || '#6366F1';
                    return `<div onclick="event.stopPropagation();showBookingDetail(${JSON.stringify(b).replace(/"/g,'&quot;')})"
                        style="background:${color}22;border-left:2px solid ${color};border-radius:3px;padding:1px 5px;
                               font-size:.68rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
                               cursor:pointer;margin-bottom:2px;color:${color};font-weight:500">
                        ${b.time ? esc(b.time.substring(0,5))+' ' : ''}${esc(b.clientName || '')}
                    </div>`;
                }).join('');

                const extraHtml = extra > 0
                    ? `<div style="font-size:.68rem;color:var(--text-muted);padding:1px 4px">+${extra} autre${extra>1?'s':''}</div>`
                    : '';

                cells += `<td onclick="navToDay('${iso}')"
                    style="vertical-align:top;cursor:pointer;padding:4px 5px;min-height:80px;
                           ${isToday ? 'background:rgba(99,102,241,.08);' : ''}
                           transition:background .15s"
                    onmouseover="this.style.background='rgba(255,255,255,.04)'"
                    onmouseout="this.style.background='${isToday ? 'rgba(99,102,241,.08)' : ''}'">
                    <div style="font-size:.8rem;font-weight:${isToday?'700':'500'};
                                color:${isToday?'var(--primary)':'var(--text-color)'};
                                width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;
                                ${isToday?'background:var(--primary);color:#fff;':''}
                                margin-bottom:3px">${dayNum}</div>
                    ${eventsHtml}${extraHtml}
                </td>`;
            }
        }
        cells += '</tr>';
    }

    container.innerHTML = `
        <div style="margin-bottom:12px">
            <div style="display:flex;justify-content:center;gap:6px;margin-bottom:8px;flex-wrap:wrap">
                ${_subViewBar()}
                <button class="btn btn-ghost btn-sm" onclick="navMonth(0)" style="font-size:.78rem">Aujourd'hui</button>
            </div>
            <div style="display:grid;grid-template-columns:1fr auto 1fr;align-items:center">
                <button class="btn btn-ghost btn-sm" onclick="navMonth(-1)" style="justify-self:start">‹ Préc.</button>
                <span style="font-weight:700;font-size:.95rem;text-align:center;padding:0 8px">${title}</span>
                <div style="display:flex;align-items:center;gap:8px;justify-self:end">
                <button class="btn btn-ghost btn-sm" onclick="navMonth(1)">Suiv. ›</button>
                </div>
            </div>
        </div>
        <div style="overflow-x:auto">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed">
            <thead>
                <tr>${dayHeaders.map(d => `<th style="text-align:center;font-size:.75rem;font-weight:600;color:var(--text-muted);padding:6px 4px;border-bottom:1px solid var(--border)">${d}</th>`).join('')}</tr>
            </thead>
            <tbody style="border:1px solid var(--border)">
                ${cells}
            </tbody>
        </table>
        </div>
        <div style="display:flex;gap:12px;margin-top:12px;flex-wrap:wrap">
            ${[['confirmed','#6366F1','Confirmé'],['completed','#22c55e','Terminé'],['cancelled','#ef4444','Annulé'],['pending','#f59e0b','En attente']].map(([,c,l]) =>
                `<div style="display:flex;align-items:center;gap:5px;font-size:.75rem;color:var(--text-muted)">
                    <div style="width:10px;height:10px;border-radius:2px;background:${c}"></div>${l}
                </div>`).join('')}
        </div>`;
}

function navMonth(dir) {
    const d = new Date(_calendarDate);
    if (dir === 0) {
        _calendarDate = new Date();
    } else {
        d.setDate(1);
        d.setMonth(d.getMonth() + dir);
        _calendarDate = d;
    }
    renderCalendar(_allBookings);
}

function navToDay(iso) {
    _calendarDate = new Date(iso + 'T12:00:00');
    _calendarSubView = 'day';
    renderCalendar(_allBookings);
}

// --- DAY VIEW (mobile) ---
const DAY_NAMES_FULL = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const MONTH_NAMES = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun', 'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];

function renderCalendarDay(bookings) {
    const container = document.getElementById('calendarContainer');
    if (!container) return;
    const todayISO = todayStr();
    const dayISO = _isoDate(_calendarDate);
    const dayBookings = bookings.filter(b => b.date === dayISO).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const hours = Array.from({length: 13}, (_, i) => i + 8);
    const d = _calendarDate;
    const dayLabel = `${DAY_NAMES_FULL[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;

    const dayBlocks = _calBlocks().filter(bl => bl.date === dayISO);
    const slots = hours.map(h => {
        const hStr = String(h).padStart(2, '0');
        const slotBkgs = dayBookings.filter(b => b.time && parseInt(b.time) === h);
        const startBlocks = dayBlocks.filter(bl => bl.startTime && parseInt(bl.startTime) === h);
        const coverBlocks = dayBlocks.filter(bl => bl.startTime && parseInt(bl.startTime) < h && parseInt(bl.endTime) > h);
        const isCovered = coverBlocks.length > 0;
        return `
            <div style="display:flex;gap:0;border-top:1px solid var(--border);${isCovered ? 'background:rgba(239,68,68,0.08)' : ''}">
                <div style="width:44px;flex-shrink:0;padding:10px 6px 10px 0;text-align:right;color:${isCovered ? '#ef4444' : 'var(--text-muted)'};font-size:.7rem;padding-top:12px">${hStr}h</div>
                <div style="flex:1;padding:4px 0 4px 8px;min-height:48px;cursor:pointer" onclick="showAddBookingOnDate('${dayISO}','${hStr}:00')">
                    ${startBlocks.map(bl => `
                        <div class="cal-booking" style="background:rgba(239,68,68,0.22);border-left:3px solid #ef4444;color:#ef4444;font-size:.75rem;margin-bottom:4px;cursor:pointer"
                             onclick="event.stopPropagation();showBlockDetail(${JSON.stringify(bl).replace(/"/g,'&quot;')})">
                            <div class="cal-booking-name">🚫 ${esc(bl.reason || 'Bloqué')} · ${esc(bl.startTime)}–${esc(bl.endTime)}</div>
                            <div class="cal-booking-svc">${esc(bl.employeeName || 'Tout le salon')}</div>
                        </div>
                    `).join('')}
                    ${slotBkgs.map(b => `
                        <div class="cal-booking cal-booking-${b.status||'confirmed'}" style="margin-bottom:4px"
                             onclick="event.stopPropagation();showBookingDetail(${JSON.stringify(b).replace(/"/g,'&quot;')})">
                            <div class="cal-booking-name">${b.time} · ${esc(b.clientName)}</div>
                            <div class="cal-booking-svc">${esc(b.serviceName||'')} ${b.duration ? '· '+b.duration+'min' : ''} ${b.price ? '· '+b.price+' CHF' : ''}</div>
                        </div>
                    `).join('')}
                </div>
            </div>`;
    }).join('');

    container.innerHTML = `
        <div style="margin-bottom:12px;padding-top:4px">
            <div style="display:flex;justify-content:center;gap:6px;margin-bottom:8px;flex-wrap:wrap">
                ${_subViewBar()}
                ${dayISO !== todayISO ? `<button class="btn btn-ghost btn-sm" style="font-size:.78rem" onclick="navDay(0)">Aujourd'hui</button>` : ''}
            </div>
            <div style="display:grid;grid-template-columns:44px 1fr 44px;align-items:center">
                <button class="btn btn-ghost btn-sm" onclick="navDay(-1)" style="font-size:1.3rem;padding:4px 0;justify-self:start">‹</button>
                <div style="text-align:center;font-weight:700;font-size:.95rem${dayISO === todayISO ? ';color:var(--primary)' : ''}">${dayLabel}</div>
                <button class="btn btn-ghost btn-sm" onclick="navDay(1)" style="font-size:1.3rem;padding:4px 0;justify-self:end">›</button>
            </div>
        </div>
        <div style="background:var(--bg-card);border-radius:12px;overflow:hidden;border:1px solid var(--border)">
            ${dayBookings.length === 0 && slots.replace(/<[^>]+>/g,'').trim() === '' ? '' : ''}
            ${slots}
        </div>
        ${dayBookings.length === 0 ? `<div class="empty-state" style="margin-top:16px"><div class="empty-state-icon">😴</div><div class="empty-state-text">Aucun RDV ce jour<br><div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px"><button class="btn btn-primary btn-sm" onclick="showAddBookingOnDate('${dayISO}','10:00')">+ Ajouter un RDV</button><button class="btn btn-ghost btn-sm" onclick="navigator.clipboard.writeText(location.origin+'/s/'+(currentSalon?.slug||'')).then(()=>showToast('Lien copié ✅'))">🔗 Partager le lien</button></div></div></div>` : ''}
    `;
}

function navWeek(dir) {
    if (dir === 0) _calendarDate = new Date();
    else { _calendarDate = new Date(_calendarDate); _calendarDate.setDate(_calendarDate.getDate() + dir * 7); }
    renderCalendar(_allBookings);
}

function navDay(dir) {
    if (dir === 0) _calendarDate = new Date();
    else { _calendarDate = new Date(_calendarDate); _calendarDate.setDate(_calendarDate.getDate() + dir); }
    renderCalendar(_allBookings);
}

function showAddBookingOnDate(date, time) {
    showAddBooking();
    setTimeout(() => {
        const d = document.getElementById('mbDate'); if (d) d.value = date;
        const t = document.getElementById('mbTime'); if (t) t.value = time;
    }, 80);
}

// ---- Advanced Stats (occupancy + per-employee revenue) ----
function renderAdvancedStats(bookings) {
    const el = document.getElementById('advancedStats');
    if (!el) return;

    const active = bookings.filter(b => b.status !== 'cancelled' && b.status !== 'no_show');
    const cancelled = bookings.filter(b => b.status === 'cancelled');
    const cancelRate = bookings.length > 0 ? Math.round((cancelled.length / bookings.length) * 100) : 0;

    // Occupancy this week
    const weekDays = _weekDates(new Date());
    const weekISOs = weekDays.map(_isoDate);
    const weekBookings = active.filter(b => weekISOs.includes(b.date));
    const hoursArr = Array.isArray(currentSalon?.hours) ? currentSalon.hours : Object.values(currentSalon?.hours || {});
    const workDays = hoursArr.filter(h => h && h.open !== false && (h.open || h.openTime)).length || 5;
    const totalSlots = workDays * 8;
    const occ = totalSlots > 0 ? Math.min(100, Math.round((weekBookings.length / totalSlots) * 100)) : 0;

    // Revenue per employee
    const empMap = {};
    active.filter(b => b.employeeName).forEach(b => {
        empMap[b.employeeName] = (empMap[b.employeeName] || 0) + (b.price || 0);
    });
    const empEntries = Object.entries(empMap).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const maxEmp = empEntries[0]?.[1] || 1;

    // Best day of week
    const dayCount = { 0:0, 1:0, 2:0, 3:0, 4:0, 5:0, 6:0 };
    const dayNames = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
    active.forEach(b => { if (b.date) { const d = new Date(b.date + 'T12:00:00').getDay(); dayCount[d] = (dayCount[d] || 0) + 1; } });
    const bestDay = Object.entries(dayCount).sort((a, b) => b[1] - a[1])[0];
    const bestDayLabel = bestDay ? dayNames[bestDay[0]] : '—';

    // Best hour of day
    const hourCount = {};
    active.forEach(b => { if (b.time) { const h = b.time.split(':')[0]; hourCount[h] = (hourCount[h] || 0) + 1; } });
    const bestHour = Object.entries(hourCount).sort((a, b) => b[1] - a[1])[0];
    const bestHourLabel = bestHour ? `${bestHour[0]}h` : '—';

    // Returning clients (have > 1 booking)
    const clientBkgCount = {};
    active.forEach(b => { if (b.clientName) clientBkgCount[b.clientName] = (clientBkgCount[b.clientName] || 0) + 1; });
    const returningClients = Object.values(clientBkgCount).filter(c => c > 1).length;
    const totalClients = Object.keys(clientBkgCount).length;
    const retentionRate = totalClients > 0 ? Math.round((returningClients / totalClients) * 100) : 0;

    el.innerHTML = `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px">
            <div class="card" style="padding:0">
                <div class="card-body">
                    <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Occupation cette semaine</div>
                    <div style="font-size:28px;font-weight:700;color:${occ>70?'#22c55e':occ>40?'#f59e0b':'var(--text-muted)'}">${occ}%</div>
                    <div class="occ-bar-wrap" style="margin-top:8px"><div class="occ-bar" style="width:${occ}%;background:${occ>70?'#22c55e':occ>40?'#f59e0b':'#6366f1'}"></div></div>
                    <div style="font-size:11px;color:var(--text-muted);margin-top:6px">${weekBookings.length} RDV / ~${totalSlots} créneaux</div>
                </div>
            </div>
            <div class="card" style="padding:0">
                <div class="card-body">
                    <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Taux d'annulation</div>
                    <div style="font-size:28px;font-weight:700;color:${cancelRate>20?'#ef4444':cancelRate>10?'#f59e0b':'#22c55e'}">${cancelRate}%</div>
                    <div style="font-size:11px;color:var(--text-muted);margin-top:10px">${cancelled.length} annulé${cancelled.length>1?'s':''} / ${bookings.length} total</div>
                </div>
            </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px">
            <div class="card" style="padding:0">
                <div class="card-body">
                    <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Fidélisation clients</div>
                    <div style="font-size:28px;font-weight:700;color:var(--primary)">${retentionRate}%</div>
                    <div style="font-size:11px;color:var(--text-muted);margin-top:10px">${returningClients} client${returningClients>1?'s':''} revenu${returningClients>1?'s':''} / ${totalClients} total</div>
                </div>
            </div>
            <div class="card" style="padding:0">
                <div class="card-body">
                    <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Meilleur créneau</div>
                    <div style="font-size:22px;font-weight:700;color:var(--primary);margin-bottom:4px">${bestDayLabel}</div>
                    <div style="font-size:16px;font-weight:600;color:var(--text-sec)">${bestHourLabel}</div>
                    <div style="font-size:11px;color:var(--text-muted);margin-top:6px">Jour et heure les plus chargés</div>
                </div>
            </div>
        </div>
        <div class="card" style="padding:0">
            <div class="card-body">
                <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:12px">CA par styliste</div>
                ${empEntries.length ? empEntries.map(([name, rev]) => `
                    <div style="margin-bottom:10px">
                        <div style="display:flex;justify-content:space-between;font-size:.82rem;margin-bottom:4px">
                            <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:130px;font-weight:500">${esc(name)}</span>
                            <span style="font-weight:700;flex-shrink:0;color:var(--primary)">${rev} CHF</span>
                        </div>
                        <div class="occ-bar-wrap"><div class="occ-bar" style="width:${Math.round((rev/maxEmp)*100)}%;background:var(--primary)"></div></div>
                    </div>
                `).join('') : '<div style="color:var(--text-muted);font-size:.85rem">Aucune donnée — assignez des employés aux RDV</div>'}
            </div>
        </div>
    `;
}

// ---- PWA Install Banner ----
let _installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    _installPrompt = e;
    setTimeout(showInstallBanner, 3000);
});
function showInstallBanner() {
    if (!_installPrompt || localStorage.getItem('pwaInstallDismissed')) return;
    if (document.getElementById('pwaBanner')) return;
    const banner = document.createElement('div');
    banner.id = 'pwaBanner';
    banner.innerHTML = `
        <div><div style="font-size:.9rem;font-weight:600">📲 Installer l'appli</div><div style="font-size:.75rem;color:#9ca3af;margin-top:2px">Accès rapide depuis votre écran d'accueil</div></div>
        <div style="display:flex;gap:8px;flex-shrink:0">
            <button class="btn btn-ghost btn-sm" onclick="dismissInstallBanner()">Plus tard</button>
            <button class="btn btn-primary btn-sm" onclick="triggerInstall()">Installer</button>
        </div>`;
    document.body.appendChild(banner);
}
async function triggerInstall() {
    if (!_installPrompt) return;
    _installPrompt.prompt();
    await _installPrompt.userChoice;
    _installPrompt = null;
    document.getElementById('pwaBanner')?.remove();
}
function dismissInstallBanner() {
    localStorage.setItem('pwaInstallDismissed', '1');
    document.getElementById('pwaBanner')?.remove();
}

// ---- CSV Export ----
function downloadCSV(filename, rows) {
    const csv = rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
}

function exportBookingsCSV() {
    const data = _allBookings.length ? _allBookings : [];
    if (!data.length) { showToast('Aucun rendez-vous à exporter', 'error'); return; }
    const rows = [['Date', 'Heure', 'Client', 'Téléphone', 'Email', 'Prestation', 'Durée (min)', 'Prix (CHF)', 'Statut', 'Employé']];
    data.forEach(b => rows.push([b.date, b.time, b.clientName, b.clientPhone, b.clientEmail, b.serviceName, b.duration || 30, b.price || 0, statusLabel(b.status), b.employeeName || '']));
    downloadCSV(`rdv_${todayStr()}.csv`, rows);
    showToast('Export CSV téléchargé ✅');
}

async function exportClientsCSV() {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/clients`);
        const data = await res.json();
        const clients = data.data || [];
        if (!clients.length) { showToast('Aucun client à exporter', 'error'); return; }
        const rows = [['Nom', 'Email', 'Téléphone', 'Total RDV', 'Total dépensé (CHF)', 'Dernière visite', 'Notes']];
        clients.forEach(c => rows.push([c.name, c.email, c.phone, c.totalBookings || 0, c.totalSpent || 0, c.lastVisit ? c.lastVisit.split('T')[0] : '', c.notes || '']));
        downloadCSV(`clients_${todayStr()}.csv`, rows);
        showToast('Export CSV téléchargé ✅');
    } catch (e) {
        showToast('Erreur lors de l\'export', 'error');
    }
}

// ---- Manual Booking (phone call, walk-in) ----
async function showAddBooking() {
    // Fetch services and employees
    let services = [], employees = [];
    try {
        const [svcRes, empRes] = await Promise.all([
            apiFetch(`${API}/api/pro/salon/${salonId}/services`),
            apiFetch(`${API}/api/pro/salon/${salonId}/employees`),
        ]);
        services = (await svcRes.json()).data || [];
        employees = (await empRes.json()).data || [];
    } catch (e) { }

    const isEmp = currentUser?.role === 'employee';
    // Employees only see services assigned to them (or with no assignment = available to all)
    const visibleServices = isEmp
        ? services.filter(s => !s.assignedEmployees || s.assignedEmployees.length === 0 || s.assignedEmployees.includes(currentUser.id))
        : services;
    const svcOptions = visibleServices.map(s => `<option value="${esc(s.name)}" data-icon="${s.icon}" data-price="${s.price}" data-duration="${s.duration}">${s.icon} ${esc(s.name)} — ${s.price} CHF (${s.duration}min)</option>`).join('');

    window._mbEmployees = employees;
    window._mbServices = visibleServices;
    window.renderEmpOptions = (serviceName) => {
        if (isEmp) {
            // Employee always books for themselves
            return `<option value="${esc(currentUser.id)}" selected>${esc(currentUser.name || 'Moi')}</option>`;
        }
        if (window._mbEmployees.length === 0) return '<option value="">Aucun membre</option>';
        const validEmps = window._mbEmployees.filter(e => {
            if (!serviceName) return true;
            const service = window._mbServices.find(s => s.name === serviceName);
            if (service && service.assignedEmployees && service.assignedEmployees.length > 0) {
                return service.assignedEmployees.includes(e._id);
            }
            return true;
        });
        if (validEmps.length === 0) return '<option value="">— Aucun pro pour cette prestation —</option>';
        return '<option value="">— Non assigné —</option>' + validEmps.map(e => `<option value="${esc(e._id)}" data-name="${esc(e.name)}">${esc(e.name)}</option>`).join('');
    };

    const initialService = services.length > 0 ? services[0].name : null;
    const empOptions = renderEmpOptions(initialService);

    document.getElementById('modalTitle').textContent = '📅 Ajouter un rendez-vous';
    document.getElementById('modalBody').innerHTML = `
        <div class="form-group"><label class="form-label">Prestation</label>
            <select class="form-input form-input-full" id="mbService" onchange="document.getElementById('mbEmployee') ? document.getElementById('mbEmployee').innerHTML = window.renderEmpOptions(this.value) : null">${svcOptions}</select>
        </div>
        <div class="form-row">
            <div class="form-group" style="flex:1"><label class="form-label">Date</label>
                <input type="date" class="form-input form-input-full" id="mbDate" value="${esc(todayStr())}">
            </div>
            <div class="form-group" style="flex:1"><label class="form-label">Heure</label>
                <input type="time" class="form-input form-input-full" id="mbTime" value="10:00">
            </div>
        </div>
        ${(employees.length > 0 || isEmp) ? `<div class="form-group"><label class="form-label">Employé</label>
            <select class="form-input form-input-full" id="mbEmployee" ${isEmp ? 'disabled' : ''}>${empOptions}</select>
        </div>` : ''}
        <div class="form-group" style="position:relative">
            <label class="form-label">Nom du client *</label>
            <input class="form-input form-input-full" id="mbClientName" placeholder="Tapez pour rechercher ou créer…" autocomplete="off" oninput="clientSearchDebounce(this.value)">
            <div id="clientSuggestions" style="display:none;position:absolute;left:0;right:0;top:100%;background:var(--bg-card);border:1px solid var(--border);border-radius:10px;z-index:1000;max-height:200px;overflow-y:auto;box-shadow:0 8px 24px rgba(0,0,0,.4)"></div>
        </div>
        <div class="form-row">
            <div class="form-group" style="flex:1"><label class="form-label">Téléphone</label>
                <input class="form-input form-input-full" id="mbClientPhone" placeholder="06 12 34 56 78">
            </div>
            <div class="form-group" style="flex:1"><label class="form-label">Email (optionnel)</label>
                <input type="email" class="form-input form-input-full" id="mbClientEmail" placeholder="client@email.com">
            </div>
        </div>
        <div class="form-group"><label class="form-label">Notes</label>
            <input class="form-input form-input-full" id="mbNotes" placeholder="Notes internes...">
        </div>
    `;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" onclick="addManualBooking()">📅 Ajouter le RDV</button>
    `;
    document.getElementById('modal').classList.add('active');
}

// ---- Client autocomplete ----
let _clientSearchTimer = null;
function clientSearchDebounce(val) {
    clearTimeout(_clientSearchTimer);
    const box = document.getElementById('clientSuggestions');
    if (!box) return;
    if (val.length < 2) { box.style.display = 'none'; return; }
    _clientSearchTimer = setTimeout(() => runClientSearch(val), 280);
}

async function runClientSearch(q) {
    const box = document.getElementById('clientSuggestions');
    if (!box) return;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/clients/search?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        const clients = data.data || [];
        if (!clients.length) { box.style.display = 'none'; return; }
        box.innerHTML = clients.map(c => `
            <div onclick="selectClientSuggestion(${JSON.stringify(c).replace(/"/g,'&quot;')})"
                 style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--border);font-size:.88rem;transition:background .1s"
                 onmouseover="this.style.background='rgba(255,255,255,.05)'"
                 onmouseout="this.style.background=''">
                <div style="font-weight:600">${esc(c.name)}</div>
                <div style="color:var(--text-muted);font-size:.78rem">${[c.phone, c.email].filter(Boolean).join(' · ') || 'Pas de contact'}</div>
            </div>
        `).join('');
        box.style.display = 'block';
    } catch(e) { box.style.display = 'none'; }
}

function selectClientSuggestion(c) {
    const nameEl  = document.getElementById('mbClientName');
    const phoneEl = document.getElementById('mbClientPhone');
    const emailEl = document.getElementById('mbClientEmail');
    if (nameEl)  nameEl.value  = c.name  || '';
    if (phoneEl) phoneEl.value = c.phone || '';
    if (emailEl) emailEl.value = c.email || '';
    const box = document.getElementById('clientSuggestions');
    if (box) box.style.display = 'none';
}

// Hide suggestions when clicking outside
document.addEventListener('click', (e) => {
    if (!e.target.closest('#clientSuggestions') && e.target.id !== 'mbClientName') {
        const box = document.getElementById('clientSuggestions');
        if (box) box.style.display = 'none';
    }
});

async function addManualBooking() {
    const clientName = document.getElementById('mbClientName').value.trim();
    if (!clientName) { showToast('Entrez le nom du client', 'error'); return; }

    const svcSelect = document.getElementById('mbService');
    const opt = svcSelect.options[svcSelect.selectedIndex];
    const empSelect = document.getElementById('mbEmployee');
    const empOpt = empSelect ? empSelect.options[empSelect.selectedIndex] : null;

    const booking = {
        serviceName: svcSelect.value,
        serviceIcon: opt?.dataset.icon || '✂️',
        price: parseInt(opt?.dataset.price) || 0,
        duration: parseInt(opt?.dataset.duration) || 30,
        date: document.getElementById('mbDate').value,
        time: document.getElementById('mbTime').value,
        clientName: clientName,
        clientPhone: document.getElementById('mbClientPhone').value.trim(),
        clientEmail: document.getElementById('mbClientEmail').value.trim(),
        employeeId: empSelect?.value || null,
        employeeName: empOpt?.dataset.name || null,
        notes: document.getElementById('mbNotes').value.trim(),
        source: 'manual',
    };

    try {
        await apiFetch(`${API}/api/pro/salon/${salonId}/bookings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(booking)
        });
        closeModal();
        showToast('Rendez-vous ajouté ✅');
        loadBookings();
        loadDashboard();
    } catch (e) {
        showToast('Erreur lors de l\'ajout', 'error');
    }
}

// ---- Clients ----
let _allClientsCache = [];

// Catégories calculées par le serveur (c.insights) : nouveau, fidèle, inactif, à risque.
let _clientSegment = 'all';
const CLIENT_SEGMENTS = [
    ['all', 'Tous'], ['new', 'Nouveaux'], ['loyal', 'Fidèles'],
    ['inactive30', 'Inactifs 30 j'], ['inactive60', 'Inactifs 60 j'], ['inactive90', 'Inactifs 90 j'],
    ['at_risk', 'À risque'],
];

function clientInSegment(c, seg) {
    if (seg === 'all') return true;
    const i = c.insights || {};
    if (seg.startsWith('inactive')) return (i.inactiveDays || 0) >= Number(seg.slice(8));
    return (i.segments || []).includes(seg);
}

// ---- Carte de fidélité ----
function loyaltyBadge(c) {
    const l = c.loyalty;
    if (!l) return '';
    if (l.mode === 'points') return `<span class="badge ${l.rewardsAvailable > 0 ? 'badge-confirmed' : ''}" title="Carte de fidélité">🎟️ ${Number(l.points) || 0} points</span>`;
    if (l.rewardsAvailable > 0) return '<span class="badge badge-confirmed" title="Carte pleine">🎁 Récompense à offrir</span>';
    return `<span class="badge" style="background:var(--bg-surface);color:var(--text-muted)" title="Carte de fidélité">🎟️ ${l.stamps}/${l.stampsRequired}</span>`;
}

const LOYALTY_ICONS = { scissors: '✂', check: '✓' };
const _loyaltyHex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);

function loyaltyBoxHtml(clientId, l) {
    const t = l.theme || {};
    const bg = _loyaltyHex(t.bg, '#2448e0'), fg = _loyaltyHex(t.fg, '#ffffff');
    const stamp = _loyaltyHex(t.stamp, '#ffffff'), stampIcon = _loyaltyHex(t.stampIcon, '#2448e0');
    const points = l.mode === 'points'; // tampons remplacés par le solde
    let dots = '';
    for (let i = 0; i < l.stampsRequired && !points; i++) {
        const on = i < l.stamps, last = i === l.stampsRequired - 1;
        dots += `<span style="display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;margin:2px;font-size:13px;vertical-align:middle;box-sizing:border-box;${on ? `background:${stamp};color:${stampIcon}` : `border:2px solid ${last ? stamp : `${fg}59`}`}">${last ? '🎁' : (on ? (LOYALTY_ICONS[t.icon] || '✓') : '')}</span>`;
    }
    const full = l.rewardsAvailable > 0;
    const msg = points
        ? [full ? `À offrir : <strong>${esc(l.reward)}</strong>` : '', l.next ? `Encore ${Number(l.next.missing)} points avant : <strong>${esc(l.next.name)}</strong>` : ''].filter(Boolean).join('<br>')
        : full
        ? `<strong>Carte pleine : ${esc(l.reward)}</strong>`
        : `Encore ${l.remaining} visite${l.remaining > 1 ? 's' : ''} avant : <strong>${esc(l.reward)}</strong>`;
    const c = _currentLoyaltyClient && _currentLoyaltyClient._id === clientId ? _currentLoyaltyClient : {};
    const id = esc(clientId);
    const sent = l.sentAt ? `Dernier envoi le ${new Date(l.sentAt).toLocaleDateString('fr-CH')}` : '';
    return `
        <div style="background:var(--bg-surface);border-radius:12px;padding:12px;margin-bottom:14px">
            <div style="background:${bg};color:${fg};border-radius:12px;padding:14px">
                <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px;font-size:.85rem">
                    <span>Carte de fidélité</span><strong style="font-size:1.1rem">${points ? `${Number(l.points) || 0} points` : `${l.stamps}/${l.stampsRequired}`}</strong>
                </div>
                <div style="line-height:0">${dots}</div>
                <div style="font-size:.85rem;margin-top:10px">${msg}</div>
            </div>
            ${points ? `<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
                ${(l.rewards || []).filter(r => r.points <= l.points).map(r => `<button class="btn btn-primary btn-sm" onclick="redeemLoyaltyReward('${id}', '${esc(r.id)}')">Offrir : ${esc(r.name)}</button>`).join('')}
            </div>
            <form style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap;align-items:center" onsubmit="addLoyaltyPoints(event, '${id}')">
                <input class="form-input" name="amount" inputmode="decimal" placeholder="Montant payé (CHF)" aria-label="Montant payé en CHF" style="width:170px" required>
                <button class="btn btn-ghost btn-sm" type="submit">Ajouter les points</button>
                <button class="btn btn-ghost btn-sm" type="button" onclick="removeLoyaltyPoints('${id}')">Retirer des points</button>
            </form>
            ${isLoyaltyOnly() ? '' : '<div style="font-size:.85rem;color:var(--text-muted);margin-top:6px">Les rendez-vous donnent leurs points tout seuls. Ajoutez ici les autres achats.</div>'}` : `<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
                ${full ? `<button class="btn btn-primary btn-sm" onclick="redeemLoyalty('${id}')">✅ Récompense offerte</button>` : ''}
                <button class="btn ${isLoyaltyOnly() && !full ? 'btn-primary' : 'btn-ghost'} btn-sm" onclick="adjustLoyalty('${id}', 1)">+1 tampon</button>
                <button class="btn btn-ghost btn-sm" onclick="adjustLoyalty('${id}', -1)">−1 tampon</button>
            </div>`}
            ${l.rewardsRedeemed ? `<div style="font-size:.75rem;color:var(--text-muted);margin-top:6px">${l.rewardsRedeemed} récompense${l.rewardsRedeemed > 1 ? 's' : ''} déjà offerte${l.rewardsRedeemed > 1 ? 's' : ''}</div>` : ''}
            ${l.url ? `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
                <div style="font-size:.85rem;font-weight:600;margin-bottom:8px">Envoyer la carte au client</div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                    ${l.whatsapp ? `<a class="btn btn-sm" style="background:#25d366;color:#0b2b17;text-decoration:none" href="${esc(l.whatsapp)}" target="_blank" rel="noopener" onclick="sendLoyaltyCard('${id}', 'whatsapp')">WhatsApp</a>` : ''}
                    ${c.email ? `<button class="btn btn-ghost btn-sm" onclick="sendLoyaltyCard('${id}', 'email', this)">E-mail</button>` : ''}
                    ${c.phone ? `<button class="btn btn-ghost btn-sm" onclick="sendLoyaltyCard('${id}', 'sms', this)">SMS (1 crédit)</button>` : ''}
                    <button class="btn btn-ghost btn-sm" onclick="copyLoyaltyLink('${esc(l.url)}')">Copier le lien</button>
                </div>
                <div style="font-size:.75rem;color:var(--text-muted);margin-top:6px">${sent || (l.whatsapp ? 'WhatsApp s\'ouvre avec le message déjà écrit, il reste à appuyer sur Envoyer.' : '')}</div>
            </div>` : ''}
        </div>`;
}

// Client dont la fiche est ouverte (lien, couleurs et contacts de sa carte).
let _currentLoyaltyClient = null;
function _updateLoyalty(clientId, patch) {
    const row = _allClientsCache.find(c => c._id === clientId);
    if (row) row.loyalty = { ...row.loyalty, ...patch };
    const cur = _currentLoyaltyClient;
    if (!cur || cur._id !== clientId) return;
    cur.loyalty = { ...cur.loyalty, ...patch };
    const box = document.getElementById('loyaltyBox');
    if (box) box.innerHTML = loyaltyBoxHtml(clientId, cur.loyalty);
}

async function _loyaltyAction(clientId, action, body) {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/clients/${clientId}/loyalty/${action}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        });
        const data = await res.json();
        if (!data.success) { showToast(data.error || 'Erreur', 'error'); return; }
        if (data.data.result === 'recent') {
            const why = data.data.reason === 'booking'
                ? 'Ce client a un rendez-vous aujourd\'hui, qui donne ses points tout seul. Ajouter quand même, pour un autre achat ?'
                : 'Le même montant vient déjà d\'être ajouté. Ajouter quand même ?';
            if (confirm(why)) await _loyaltyAction(clientId, action, { ...body, force: true });
            return;
        }
        _updateLoyalty(clientId, data.data.card || data.data);
        filterClients();
        showToast(action !== 'redeem' ? 'Carte mise à jour ✅' : body ? 'Récompense offerte ✅' : 'Récompense offerte, nouvelle carte ✅');
    } catch (e) { showToast('Erreur réseau', 'error'); }
}
function redeemLoyalty(clientId) { _loyaltyAction(clientId, 'redeem'); }
function redeemLoyaltyReward(clientId, rewardId) { _loyaltyAction(clientId, 'redeem', { rewardId }); }
function addLoyaltyPoints(e, clientId) {
    e.preventDefault();
    const amount = Number(e.target.amount.value.trim().replace(',', '.'));
    if (!(amount > 0)) { showToast('Montant invalide', 'error'); return; }
    _loyaltyAction(clientId, 'scan', { amount });
}
function removeLoyaltyPoints(clientId) {
    const n = parseInt(prompt('Combien de points retirer ?') || '', 10);
    if (n > 0) _loyaltyAction(clientId, 'adjust', { points: -n });
}
function adjustLoyalty(clientId, delta) { _loyaltyAction(clientId, 'adjust', { delta }); }
// WhatsApp : le lien du bouton ouvre la discussion, cet appel note seulement la date.
async function sendLoyaltyCard(clientId, channel, btn) {
    if (btn) btn.disabled = true;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/clients/${clientId}/loyalty/send`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel }),
        });
        const data = await res.json();
        if (data.success) {
            _updateLoyalty(clientId, { sentAt: data.data.sentAt });
            if (channel !== 'whatsapp') showToast(channel === 'sms' ? 'Carte envoyée par SMS ✅' : 'Carte envoyée par e-mail ✅');
        } else if (channel !== 'whatsapp') showToast(data.error || 'Erreur', 'error');
    } catch (e) { if (channel !== 'whatsapp') showToast('Erreur réseau', 'error'); }
    if (btn) btn.disabled = false;
}
function copyLoyaltyLink(url) {
    navigator.clipboard?.writeText(url).then(() => showToast('Lien copié ✅'), () => prompt('Lien de la carte :', url));
}

// QR code à poser au comptoir : le client le scanne et crée sa carte.
function showLoyaltyQr() {
    const slug = encodeURIComponent(currentSalon?.slug || '');
    document.getElementById('modalTitle').textContent = 'QR code pour vos clients';
    document.getElementById('modalBody').innerHTML = `
        <div style="text-align:center">
            <img src="/api/salon/${slug}/loyalty/qr.svg" alt="QR code d'inscription à la carte de fidélité" style="width:240px;max-width:100%;border-radius:12px;background:#fff"
                onerror="this.replaceWith('Activez d\\'abord la carte de fidélité.')">
            <p style="font-size:.9rem;line-height:1.5;margin-top:12px">Imprimez-le et posez-le au comptoir. Le client le scanne avec son téléphone et crée sa carte.</p>
        </div>`;
    document.getElementById('modalFooter').innerHTML = `
        <a class="btn btn-ghost" href="/carte/${slug}" target="_blank" rel="noopener">Ouvrir la page</a>
        <button class="btn btn-primary" onclick="printLoyaltyQr()">Imprimer</button>`;
    document.getElementById('modal').classList.add('active');
}
function printLoyaltyQr() {
    const w = window.open('', '_blank');
    if (!w) { showToast('Autorisez les fenêtres pour imprimer', 'error'); return; }
    const src = `${location.origin}/api/salon/${encodeURIComponent(currentSalon.slug)}/loyalty/qr.svg`;
    w.document.write(`<!DOCTYPE html><title>QR code</title><body style="font-family:sans-serif;text-align:center;padding:40px">
        <h1 style="font-size:34px;margin:0 0 8px">${esc(currentSalon.name || '')}</h1>
        <p style="font-size:22px;margin:0 0 20px">Scannez pour créer votre carte de fidélité</p>
        <img src="${esc(src)}" style="width:420px;max-width:100%">`);
    w.document.close();
    w.document.querySelector('img').onload = () => w.print();
}

async function showLoyaltySettings() {
    if (currentUser?.role === 'employee') { showToast('Réservé au propriétaire', 'error'); return; }
    let s = { enabled: false, stampsRequired: 10, reward: '', countPastVisits: true };
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/loyalty-settings`);
        const data = await res.json();
        if (data.success) s = data.data;
    } catch (e) { /* valeurs par défaut */ }
    document.getElementById('modalTitle').textContent = '🎁 Carte de fidélité';
    document.getElementById('modalBody').innerHTML = `
        <label style="display:flex;gap:8px;align-items:center;margin-bottom:14px;font-weight:600">
            <input type="checkbox" id="loyEnabled" ${s.enabled ? 'checked' : ''} ${s.allowed === false ? 'disabled' : ''}> Activer la carte de fidélité
        </label>
        ${s.allowed === false ? '<p style="font-size:.85rem;line-height:1.5;margin-bottom:14px">La carte de fidélité est incluse dans les plans Pro et Premium. <a href="/#pricing" target="_blank" rel="noopener">Voir les plans</a></p>' : ''}
        <div class="form-group">
            <label class="form-label" for="loyMode">Système</label>
            <select class="form-input" id="loyMode" onchange="toggleLoyaltyMode()">
                <option value="stamps" ${s.mode !== 'points' ? 'selected' : ''}>Tampons : une visite, un tampon</option>
                <option value="points" ${s.mode === 'points' ? 'selected' : ''}>Points : selon le montant payé</option>
            </select>
            ${s.enabled ? `<p id="loySwitch" data-mode="${s.mode === 'points' ? 'points' : 'stamps'}" style="font-size:.85rem;line-height:1.5;margin-top:8px" hidden></p>` : ''}
        </div>
        <div id="loyStampsBox">
            <p style="font-size:.85rem;color:var(--text-muted);margin-bottom:14px;line-height:1.5">
                ${s.booking === false
                    ? 'À chaque visite, scannez la carte du client avec l\'appareil photo de votre téléphone, puis appuyez sur « +1 tampon ».'
                    : 'Un tampon est ajouté automatiquement après chaque visite (les RDV annulés ou « Absent » ne comptent pas).'}
                Quand la carte est pleine, la fiche du client affiche « Récompense à offrir ».
            </p>
            <div class="form-group">
                <label class="form-label" for="loyStamps">Nombre de visites pour la récompense</label>
                <input type="number" class="form-input" id="loyStamps" min="2" max="50" value="${Number(s.stampsRequired) || 10}">
            </div>
            <div class="form-group">
                <label class="form-label" for="loyReward">Récompense</label>
                <input type="text" class="form-input form-input-full" id="loyReward" maxlength="120" placeholder="Ex. 10e coupe offerte" value="${esc(s.reward || '')}">
            </div>
            <label style="display:${s.booking === false ? 'none' : 'flex'};gap:8px;align-items:flex-start;font-size:.85rem">
                <input type="checkbox" id="loyPast" ${s.countPastVisits ? 'checked' : ''}>
                <span>Compter aussi les visites déjà faites (sinon, les cartes démarrent à zéro aujourd'hui)</span>
            </label>
        </div>
        <div id="loyPointsBox">
            <p style="font-size:.85rem;color:var(--text-muted);margin-bottom:14px;line-height:1.5">
                ${s.booking === false
                    ? 'À chaque passage, scannez la carte du client et saisissez le montant payé.'
                    : 'Chaque rendez-vous fait donne des points selon son prix (les RDV annulés ou « Absent » ne comptent pas).'}
                Le client choisit ensuite sa récompense.
            </p>
            <div class="form-group">
                <label class="form-label" for="loyPerChf">Points pour 1 CHF</label>
                <input type="number" class="form-input" id="loyPerChf" min="1" max="100" value="${Number(s.pointsPerChf) || 1}">
            </div>
            <div class="form-label">Récompenses</div>
            <div id="loyRewards">${(s.rewards?.length ? s.rewards : [{}]).map(loyaltyRewardRow).join('')}</div>
            <button type="button" class="btn btn-ghost btn-sm" onclick="document.getElementById('loyRewards').insertAdjacentHTML('beforeend', loyaltyRewardRow({}))">Ajouter une récompense</button>
        </div>
        <div class="form-group" style="margin-top:14px">
            <label class="form-label" for="loyStyle">Couleur de la carte</label>
            <select class="form-input" id="loyStyle">
                <option value="site" ${s.cardStyle !== 'color' ? 'selected' : ''}>Fond de votre site, tampons dans votre couleur</option>
                <option value="color" ${s.cardStyle === 'color' ? 'selected' : ''}>${s.cardColor ? 'Fond dans la couleur choisie dans l\'app' : 'Fond dans votre couleur principale'}</option>
            </select>
            <div style="font-size:.75rem;color:var(--text-muted);margin-top:6px">Le logo et les couleurs viennent de votre page « Mon Salon ».</div>
        </div>`;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" onclick="saveLoyaltySettings()">💾 Enregistrer</button>`;
    toggleLoyaltyMode();
    document.getElementById('modal').classList.add('active');
}

const loyaltyRewardRow = r => `
    <div class="loy-reward" data-id="${esc(r.id || '')}" style="display:flex;gap:6px;margin-bottom:8px">
        <input type="text" class="form-input" name="name" maxlength="80" placeholder="Ex. Soin barbe offert" aria-label="Récompense" style="flex:1;min-width:0" value="${esc(r.name || '')}">
        <input type="number" class="form-input" name="points" min="1" placeholder="Points" aria-label="Nombre de points" style="width:100px" value="${Number(r.points) || ''}">
        <button type="button" class="btn btn-ghost btn-sm" aria-label="Retirer cette récompense" onclick="this.parentElement.remove()">✕</button>
    </div>`;

function toggleLoyaltyMode() {
    const mode = document.getElementById('loyMode').value;
    document.getElementById('loyStampsBox').hidden = mode === 'points';
    document.getElementById('loyPointsBox').hidden = mode !== 'points';
    const note = document.getElementById('loySwitch');
    if (!note) return;
    note.hidden = note.dataset.mode === mode;
    note.textContent = mode === 'points'
        ? 'Les cartes passeront aux points et commenceront à zéro dès aujourd\'hui. Les tampons restent enregistrés si vous revenez en arrière.'
        : 'Les cartes repasseront aux tampons. Les points restent enregistrés si vous revenez en arrière.';
}

async function saveLoyaltySettings() {
    const mode = document.getElementById('loyMode').value;
    const body = {
        enabled: document.getElementById('loyEnabled').checked,
        mode,
        ...(mode === 'points' ? {
            pointsPerChf: Number(document.getElementById('loyPerChf').value),
            rewards: [...document.querySelectorAll('.loy-reward')]
                .map(row => ({ id: row.dataset.id, name: row.querySelector('[name=name]').value.trim(), points: Number(row.querySelector('[name=points]').value) }))
                .filter(r => r.name || r.points),
        } : {
            stampsRequired: Number(document.getElementById('loyStamps').value),
            reward: document.getElementById('loyReward').value.trim(),
            countPastVisits: document.getElementById('loyPast').checked,
        }),
        cardStyle: document.getElementById('loyStyle').value,
    };
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/loyalty-settings`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!data.success) { showToast(data.error || 'Erreur', 'error'); return; }
        showToast(body.enabled ? 'Carte de fidélité activée ✅' : 'Réglages enregistrés ✅');
        closeModal();
        loadClients();
    } catch (e) { showToast('Erreur réseau', 'error'); }
}

function clientBadge(c) {
    const i = c.insights || {};
    const segs = i.segments || [];
    if (segs.includes('at_risk')) return `<span class="badge badge-cancelled" title="${esc((i.riskReasons || []).join(', '))}">⚠️ À risque</span>`;
    if (segs.includes('inactive')) return `<span class="badge badge-pending">💤 Inactif ${i.inactiveDays} j</span>`;
    if (segs.includes('loyal')) return '<span class="badge badge-confirmed">⭐ Fidèle</span>';
    if (segs.includes('new')) return '<span class="badge badge-completed">🆕 Nouveau</span>';
    return '';
}

function renderClientSegments() {
    const el = document.getElementById('clientSegments');
    if (!el) return;
    el.innerHTML = CLIENT_SEGMENTS.map(([key, label]) => {
        const n = _allClientsCache.filter(c => clientInSegment(c, key)).length;
        const active = key === _clientSegment;
        return `<button class="btn btn-sm ${active ? 'btn-primary' : 'btn-ghost'}" onclick="setClientSegment('${key}')">${label} (${n})</button>`;
    }).join('');
}

function setClientSegment(key) {
    _clientSegment = key;
    renderClientSegments();
    filterClients();
}

function _renderClientsList(clients) {
    const container = document.getElementById('clientsList');
    if (!container) return;
    if (clients.length === 0) {
        const empty = _allClientsCache.length ? 'Aucun client trouvé' : 'Aucun client pour le moment';
        container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">👥</div><div class="empty-state-text">${empty}</div></div>`;
        return;
    }
    container.innerHTML = '<div class="data-grid">' + clients.map(c => {
        const visits = c.insights ? c.insights.visits : (c.totalBookings ?? 0);
        return `
        <div class="data-card" style="cursor:pointer" onclick="showClientProfile('${esc(c._id)}')">
            <div class="data-card-icon" style="background:linear-gradient(135deg,var(--primary),var(--primary-mid));color:#fff;font-weight:700;font-size:16px">${esc((c.name || '?')[0].toUpperCase())}</div>
            <div class="data-card-info">
                <div class="data-card-name">${esc(c.name)} ${clientBadge(c)} ${loyaltyBadge(c)}</div>
                <div class="data-card-sub">${esc(c.email || '')} ${c.phone ? '· ' + esc(c.phone) : ''}</div>
            </div>
            <div class="data-card-right booking-only">
                <div class="data-card-value">${visits}</div>
                <div class="data-card-label">visite${visits === 1 ? '' : 's'}</div>
            </div>
        </div>`;
    }).join('') + '</div>';
}

function filterClients() {
    const q = (document.getElementById('clientSearch')?.value || '').toLowerCase().trim();
    const filtered = _allClientsCache.filter(c => clientInSegment(c, _clientSegment) && (!q ||
        (c.name || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.phone || '').includes(q)));
    _renderClientsList(filtered);
}

async function loadClients() {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/clients`);
        const data = await res.json();
        _allClientsCache = data.data || [];
        renderClientSegments();
        filterClients();
    } catch (e) { console.error(e); }
}

// ---- Client Profile (enriched) ----
async function showClientProfile(clientId) {
    document.getElementById('modalTitle').textContent = '👤 Fiche client';
    document.getElementById('modalBody').innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-muted)">Chargement…</div>';
    document.getElementById('modalFooter').innerHTML = '';
    document.getElementById('modal').classList.add('active');

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/clients/${clientId}`);
        const data = await res.json();
        if (!data.success) { showToast('Client introuvable', 'error'); closeModal(); return; }
        const c = data.data;
        _currentLoyaltyClient = c;
        const ins = c.insights || {};
        const visits = c.insights ? ins.visits : (c.totalBookings || 0);
        const loyaltyLabel = clientBadge(c) || '—';
        const insightLines = [];
        if ((ins.segments || []).includes('at_risk')) insightLines.push(`⚠️ À risque : ${esc((ins.riskReasons || []).join(', '))} sur 12 mois`);
        if ((ins.segments || []).includes('inactive')) insightLines.push(`💤 Pas venu depuis ${ins.inactiveDays} jours, aucun RDV prévu`);
        if ((ins.segments || []).includes('loyal')) insightLines.push(`⭐ ${ins.visitsLastYear} visites sur 12 mois`);

        document.getElementById('modalTitle').textContent = `👤 ${c.name}`;
        document.getElementById('modalBody').innerHTML = `
            <div class="booking-only" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:16px">
                <div style="background:var(--bg-surface);border-radius:10px;padding:12px;text-align:center">
                    <div style="font-size:20px;font-weight:700;color:var(--primary)">${visits}</div>
                    <div style="font-size:11px;color:var(--text-muted)">Visites</div>
                </div>
                <div style="background:var(--bg-surface);border-radius:10px;padding:12px;text-align:center">
                    <div style="font-size:18px;font-weight:700;color:#22c55e">${c.totalSpent || 0}</div>
                    <div style="font-size:11px;color:var(--text-muted)">CHF dépensé</div>
                </div>
                <div style="background:var(--bg-surface);border-radius:10px;padding:12px;text-align:center">
                    <div style="font-size:13px;font-weight:700">${loyaltyLabel}</div>
                    <div style="font-size:11px;color:var(--text-muted)">Catégorie</div>
                </div>
            </div>
            <div style="font-size:.85rem;margin-bottom:14px;color:var(--text-muted)">
                ${esc(c.email || '—')} ${c.phone ? '· ' + esc(c.phone) : ''}
                ${ins.lastVisit ? ' · Dernière visite : ' + ins.lastVisit : (c.lastVisit ? ' · Dernière visite : ' + c.lastVisit.split('T')[0] : '')}
            </div>
            ${insightLines.length ? `<div style="background:var(--bg-surface);border-radius:10px;padding:10px 12px;margin-bottom:14px;font-size:.85rem;line-height:1.6">${insightLines.join('<br>')}</div>` : ''}
            ${c.loyalty ? `<div id="loyaltyBox">${loyaltyBoxHtml(clientId, c.loyalty)}</div>` : ''}
            <div class="form-group">
                <label class="form-label">Notes internes</label>
                <textarea class="form-input form-input-full" id="clientNotesField" rows="3" placeholder="Allergies, préférences, notes…">${esc(c.notes || '')}</textarea>
            </div>
            ${(c.recentBookings || []).length ? `
                <div style="margin-top:14px">
                    <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Historique des visites</div>
                    ${c.recentBookings.slice(0, 6).map(b => `
                        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);font-size:.83rem">
                            <div>
                                <div style="font-weight:600">${esc(b.serviceName || '—')}</div>
                                <div style="color:var(--text-muted)">${b.date} à ${b.time}</div>
                            </div>
                            <div style="text-align:right;flex-shrink:0">
                                <div style="font-weight:600">${b.price || 0} CHF</div>
                                <span class="badge badge-${b.status || 'confirmed'}" style="font-size:10px">${statusLabel(b.status)}</span>
                                ${b.reviewRating ? '<div class="review-stars">' + '★'.repeat(b.reviewRating) + '</div>' : ''}
                            </div>
                        </div>
                    `).join('')}
                </div>
            ` : ''}
        `;
        document.getElementById('modalFooter').innerHTML = `
            <button class="btn btn-ghost" onclick="closeModal()">Fermer</button>
            <button class="btn btn-primary" onclick="saveClientNotes('${clientId}')">💾 Enregistrer</button>
        `;
    } catch (e) { showToast('Erreur de chargement', 'error'); closeModal(); }
}

async function saveClientNotes(clientId) {
    const notes = document.getElementById('clientNotesField')?.value || '';
    try {
        await apiFetch(`${API}/api/pro/salon/${salonId}/clients/${clientId}/notes`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notes })
        });
        showToast('Notes enregistrées ✅');
        closeModal();
        loadClients();
    } catch (e) { showToast('Erreur', 'error'); }
}

// ---- Employees ----
async function loadEmployees() {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/employees`);
        const data = await res.json();
        const emps = data.data || [];

        const plan = currentSalon?.subscription?.plan || 'pro';
        const isOwner = currentUser?.role === 'owner';

        // Limits count employees only: the owner is bookable on top (same rule as the server).
        let limit = 999;
        if (plan === 'starter') limit = 1;
        if (plan === 'pro') limit = 5;
        const employeeCount = emps.filter(e => e.role !== 'owner').length;

        const addBtn = document.querySelector('#page-employees .page-header button');
        const headerTitle = document.querySelector('#page-employees .page-header h2');

        if (headerTitle) {
            headerTitle.innerHTML = `💇 Mon Équipe <span class="badge badge-${plan === 'premium' ? 'confirmed' : plan === 'starter' ? 'pending' : 'active'}" style="margin-left: 10px; font-size: 0.8rem; vertical-align: middle;">Pack ${plan.toUpperCase()}</span>`;
        }

        if (isOwner) {
            if (employeeCount >= limit) {
                if (addBtn) {
                    addBtn.style.display = 'none';
                    // Optional: show a small info text next to title
                    if (!document.getElementById('upgradeMsg')) {
                        headerTitle.insertAdjacentHTML('afterend', `<div id="upgradeMsg" style="color:var(--text-muted); font-size: 0.9rem; margin-top: 4px;">Limite atteinte : vous + ${limit} employé${limit > 1 ? 's' : ''} sur ce pack. Passez au pack supérieur pour en ajouter.</div>`);
                    }
                }
            } else {
                if (addBtn) addBtn.style.display = 'inline-flex';
                const msg = document.getElementById('upgradeMsg');
                if (msg) msg.remove();
            }
        } else if (addBtn) {
            addBtn.style.display = 'none';
        }

        const container = document.getElementById('employeesList');
        if (emps.length === 0) {
            container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">💇</div><div class="empty-state-text">Aucun employé</div></div>';
        } else {
            container.innerHTML = '<div class="data-grid">' + emps.map(e => `
                <div class="data-card">
                    <div class="data-card-icon" style="background:linear-gradient(135deg,var(--primary),var(--primary-mid));color:#fff;font-weight:700;font-size:16px;flex-shrink:0">${(e.name || '?')[0].toUpperCase()}</div>
                    <div class="data-card-info" style="min-width:0;flex:1">
                        <div class="data-card-name">${esc(e.name)}</div>
                        <div class="data-card-sub">${e.role === 'owner' ? 'Propriétaire' : 'Employé'}${(e.specialties || []).length ? ' · ' + e.specialties.join(', ') : ''}</div>
                    </div>
                    <div style="display:flex;gap:6px;align-items:center;flex-shrink:0">
                        <button class="btn btn-outline btn-sm" onclick='showEditSchedule(${JSON.stringify(e).replace(/'/g, "&#39;")})' title="Modifier les horaires">🕐</button>
                        ${isOwner ? `<button class="btn btn-outline btn-sm" onclick="showChangePassword('${e._id}','${e.role || 'employee'}')" title="Changer mot de passe">🔑</button>` : ''}
                        ${isOwner ? `<button class="btn btn-danger btn-sm" onclick="deleteEmployee('${e._id}', '${e.role || 'employee'}')" title="Supprimer">🗑</button>` : ''}
                    </div>
                </div>
            `).join('') + '</div>';
        }
    } catch (e) { console.error(e); }
}

function showChangePassword(empId, role) {
    document.getElementById('modalTitle').textContent = '🔑 Changer le mot de passe';
    document.getElementById('modalBody').innerHTML = `
        <div class="form-group">
            <label class="form-label">Nouveau mot de passe</label>
            <input type="password" class="form-input form-input-full" id="newEmpPassword" placeholder="Minimum 6 caractères" autocomplete="new-password">
        </div>
        <div class="form-group">
            <label class="form-label">Confirmer</label>
            <input type="password" class="form-input form-input-full" id="newEmpPasswordConfirm" placeholder="••••••••" autocomplete="new-password">
        </div>
        <div id="changePwdError" style="display:none;color:#ef4444;font-size:13px;margin-top:4px"></div>
    `;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" onclick="submitChangePassword('${empId}','${role}')">Enregistrer</button>
    `;
    document.getElementById('modal').classList.add('active');
}

async function submitChangePassword(empId, role) {
    const pwd = document.getElementById('newEmpPassword').value;
    const confirm = document.getElementById('newEmpPasswordConfirm').value;
    const errEl = document.getElementById('changePwdError');
    if (pwd.length < 6) { errEl.style.display = 'block'; errEl.textContent = 'Minimum 6 caractères'; return; }
    if (pwd !== confirm) { errEl.style.display = 'block'; errEl.textContent = 'Les mots de passe ne correspondent pas'; return; }
    errEl.style.display = 'none';
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/employees/${empId}/password?role=${role}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: pwd })
        });
        const data = await res.json();
        if (data.success) { closeModal(); showToast('Mot de passe mis à jour ✅'); }
        else { errEl.style.display = 'block'; errEl.textContent = data.error || 'Erreur'; }
    } catch (e) {
        errEl.style.display = 'block'; errEl.textContent = 'Erreur de connexion';
    }
}

function toggleSpecsField() {
    const role = document.getElementById('empRole').value;
    document.getElementById('specsGroup').style.display = role === 'owner' ? 'none' : 'block';
}

function showAddEmployee() {
    document.getElementById('modalTitle').textContent = 'Ajouter un membre de l\'équipe';
    document.getElementById('modalBody').innerHTML = `
        <div class="form-group">
            <label class="form-label">Rôle</label>
            <select class="form-input form-input-full" id="empRole" onchange="toggleSpecsField()">
                <option value="employee">Employé (Gère ses RDV)</option>
                <option value="owner">Propriétaire (Accès total au salon)</option>
            </select>
        </div>
        <div class="form-group"><label class="form-label">Nom</label><input class="form-input form-input-full" id="empName" placeholder="Prénom Nom"></div>
        <div class="form-group"><label class="form-label">Email (pour la connexion)</label><input type="email" class="form-input form-input-full" id="empEmail" placeholder="employe@salon.com"></div>
        <div class="form-group"><label class="form-label">Mot de passe provisoire</label><input type="text" class="form-input form-input-full" id="empPassword" placeholder="motdepasse123"></div>
        <div class="form-group"><label class="form-label">Téléphone</label><input class="form-input form-input-full" id="empPhone" placeholder="06XXXXXXXX"></div>
        <div class="form-group" id="specsGroup"><label class="form-label">Prestations (séparées par virgule)</label><input class="form-input form-input-full" id="empSpecs" placeholder="Coupe, Barbe, Coloration"></div>
    `;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" onclick="addEmployee()">Ajouter</button>
    `;
    document.getElementById('modal').classList.add('active');
}

async function addEmployee() {
    const btn = document.querySelector('#modalFooter .btn-primary');
    if (btn?.disabled) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Ajout…'; }

    const role = document.getElementById('empRole').value;
    const name = document.getElementById('empName').value.trim();
    const email = document.getElementById('empEmail').value.trim();
    const password = document.getElementById('empPassword').value.trim();
    const phone = document.getElementById('empPhone').value.trim();
    const specs = role === 'owner' ? [] : document.getElementById('empSpecs').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!name) { if (btn) { btn.disabled = false; btn.textContent = 'Ajouter'; } return; }

    const res = await apiFetch(`${API}/api/pro/salon/${salonId}/employees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password, phone, role, specialties: specs })
    });

    const data = await res.json();
    if (!data.success) {
        if (btn) { btn.disabled = false; btn.textContent = 'Ajouter'; }
        alert(data.error || "Erreur lors de l'ajout");
        return;
    }

    closeModal();
    loadEmployees();
    showToast('Membre ajouté ✅');
}

async function deleteEmployee(id, role) {
    if (!confirm('Voulez-vous vraiment supprimer ce membre ?')) return;
    const res = await apiFetch(`${API}/api/pro/salon/${salonId}/employees/${id}?role=${role}`, { method: 'DELETE' });
    const data = await res.json();
    if (!data.success) {
        alert(data.error || 'Erreur lors de la suppression');
        return;
    }
    loadEmployees();
    showToast('Membre supprimé');
}

// Day entry in the { open: bool, openTime, closeTime } form used by this modal
// (older salons store { open: 'HH:MM', close: 'HH:MM' }).
function toEditableDay(h) {
    if (!h || typeof h.open === 'boolean') return h;
    return { open: !!h.open, openTime: h.open || '09:00', closeTime: h.close || '19:00' };
}

function showEditSchedule(emp) {
    // No personal hours yet (e.g. the owner): start from the salon's hours,
    // not from "closed every day".
    const src = emp.hours && Object.keys(emp.hours).length ? emp.hours : (currentSalon?.hours || {});
    const hours = {};
    Object.keys(src).forEach(d => { hours[d] = toEditableDay(src[d]); });
    const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
    const dayLabels = { lundi: 'Lundi', mardi: 'Mardi', mercredi: 'Mercredi', jeudi: 'Jeudi', vendredi: 'Vendredi', samedi: 'Samedi', dimanche: 'Dimanche' };

    const hoursRows = days.map(d => {
        const h = hours[d];
        const isClosed = !h || !h.open;
        return `
            <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border)">
                <div style="width:100px;font-weight:600;font-size:.88rem">${dayLabels[d]}</div>
                <label style="display:flex;align-items:center;gap:6px;font-size:.82rem;color:var(--text-sec);cursor:pointer;min-width:70px">
                    <input type="checkbox" class="hours-check-emp" data-day="${d}" ${!isClosed ? 'checked' : ''} onchange="toggleDayEmp('${d}', this.checked)" style="accent-color:var(--primary)">
                    ${!isClosed ? 'Ouvert' : 'Fermé'}
                </label>
                <input type="time" id="emp-hours-${d}-open" value="${esc(h?.openTime || '09:00')}" class="form-input" style="width:110px;${isClosed ? 'opacity:.3;pointer-events:none' : ''}" />
                <span style="color:var(--text-muted)">→</span>
                <input type="time" id="emp-hours-${d}-close" value="${esc(h?.closeTime || '19:00')}" class="form-input" style="width:110px;${isClosed ? 'opacity:.3;pointer-events:none' : ''}" />
            </div>
        `;
    }).join('');

    document.getElementById('modalTitle').textContent = `Horaires de ${emp.name}`;
    document.getElementById('modalBody').innerHTML = `
        <div style="margin-bottom: 12px; font-size: 0.85rem; color: var(--text-sec);">
            Personnalisez les horaires pour cet employé. Ces horaires sont prioritaires sur ceux du salon.
        </div>
        ${hoursRows}
    `;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" onclick="saveEmployeeSchedule('${emp._id}')">💾 Enregistrer</button>
    `;
    document.getElementById('modal').classList.add('active');
}

function toggleDayEmp(day, checked) {
    const open = document.getElementById(`emp-hours-${day}-open`);
    const close = document.getElementById(`emp-hours-${day}-close`);
    const label = event.currentTarget.parentElement;
    open.style.opacity = checked ? '1' : '.3';
    open.style.pointerEvents = checked ? 'auto' : 'none';
    close.style.opacity = checked ? '1' : '.3';
    close.style.pointerEvents = checked ? 'auto' : 'none';
    label.querySelector('input').nextSibling.textContent = checked ? ' Ouvert' : ' Fermé';
}

async function saveEmployeeSchedule(empId) {
    const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
    const newHours = {};
    days.forEach(d => {
        const cb = document.querySelector(`.hours-check-emp[data-day="${d}"]`);
        const isOpen = cb && cb.checked;
        newHours[d] = {
            open: isOpen,
            openTime: isOpen ? document.getElementById(`emp-hours-${d}-open`).value : '09:00',
            closeTime: isOpen ? document.getElementById(`emp-hours-${d}-close`).value : '19:00',
        };
    });

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/employees/${empId}/hours`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hours: newHours })
        });
        const data = await res.json();
        if (data.success) {
            closeModal();
            loadEmployees();
            showToast('Horaires mis à jour ✅');
        } else {
            showToast(data.error || 'Erreur', 'error');
        }
    } catch (e) {
        showToast('Erreur de connexion', 'error');
    }
}

// ---- Services ----
async function loadServices() {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/services`);
        const data = await res.json();
        const svcs = data.data || [];

        const container = document.getElementById('servicesList');
        if (svcs.length === 0) {
            container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">✨</div><div class="empty-state-text">Aucune prestation</div></div>';
        } else {
            container.innerHTML = '<div class="data-grid">' + svcs.map(s => `
                <div class="data-card">
                    <div class="data-card-icon">${s.icon || '✂️'}</div>
                    <div class="data-card-info">
                        <div class="data-card-name">${esc(s.name)}</div>
                        <div class="data-card-sub">${s.duration || 30}min · ${esc(s.description || '')}</div>
                    </div>
                    <div class="data-card-right">
                        <div class="data-card-value">${s.price || 0} CHF</div>
                    </div>
                    <div style="display:flex;gap:5px;">
                        <button class="btn btn-outline btn-sm" onclick='showEditService(${JSON.stringify(s).replace(/'/g, "&#39;")})'>✏️</button>
                        <button class="btn btn-danger btn-sm" onclick="deleteService('${s._id}')">🗑</button>
                    </div>
                </div>
            `).join('') + '</div>';
        }
    } catch (e) { console.error(e); }
}

async function showAddService() {
    document.getElementById('modalTitle').textContent = 'Ajouter une prestation';
    document.getElementById('modalBody').innerHTML = `
        <div class="form-group"><label class="form-label">Nom</label><input class="form-input form-input-full" id="svcName" placeholder="Coupe Classique"></div>
        <div class="form-row">
            <div class="form-group" style="flex:1"><label class="form-label">Prix (CHF)</label><input type="number" class="form-input form-input-full" id="svcPrice" placeholder="25"></div>
            <div class="form-group" style="flex:1"><label class="form-label">Durée (min)</label><input type="number" class="form-input form-input-full" id="svcDuration" placeholder="30"></div>
        </div>
        <div class="form-group">
            <label class="form-label">Icône (emoji)</label>
            <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
                <input class="form-input" id="svcIcon" value="✂️" placeholder="✂️" style="width:70px;text-align:center;font-size:1.4rem">
                <button type="button" class="btn btn-ghost btn-sm" onclick="document.getElementById('svcIcon').value='✂️'">Réinitialiser</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px">
                ${['✂️','💇','💅','🧖','💆','🪒','🧴','💋','👗','👠','💄','🌸','🧘','🪮','🧼','🌿','⭐','✨','💎','🔥'].map(e=>`<button type="button" onclick="document.getElementById('svcIcon').value='${e}'" style="font-size:1.3rem;padding:4px 6px;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;cursor:pointer;transition:transform .15s" onmouseover="this.style.transform='scale(1.2)'" onmouseout="this.style.transform='scale(1)'">${e}</button>`).join('')}
            </div>
        </div>
        <div class="form-group"><label class="form-label">Description</label><input class="form-input form-input-full" id="svcDesc" placeholder="Description courte"></div>
        <div class="form-group">
            <label class="form-label">Assigner à (laisser vide = tous)</label>
            <div id="svcEmployeesList"><div style="margin-top:10px;font-size:0.9rem;color:var(--text-sec)">Chargement des employés...</div></div>
        </div>
        <div class="form-group" style="border-top:1px solid var(--border);padding-top:16px;margin-top:4px">
            <label class="form-label">💳 Paiement en ligne</label>
            <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
                <label style="display:flex;align-items:center;gap:8px;font-size:.88rem;cursor:pointer"><input type="radio" name="svcPayMode" value="none" checked> Paiement sur place uniquement</label>
                <label style="display:flex;align-items:center;gap:8px;font-size:.88rem;cursor:pointer"><input type="radio" name="svcPayMode" value="full_online"> Paiement complet en ligne</label>
            </div>
        </div>
    `;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" onclick="addService()">Ajouter</button>
    `;
    document.getElementById('modal').classList.add('active');

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/employees`);
        const data = await res.json();
        const emps = data.data || [];
        if (emps.length === 0) {
            document.getElementById('svcEmployeesList').innerHTML = '<div style="font-size:0.9rem;color:var(--text-sec)">Aucun membre dans l\'équipe.</div>';
        } else {
            document.getElementById('svcEmployeesList').innerHTML = emps.map(e => `
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:0.9rem;cursor:pointer">
                    <input type="checkbox" class="svc-emp-cb" value="${esc(e._id)}"> ${esc(e.name)} (${e.role === 'owner' ? 'Propriétaire' : 'Employé'})
                </label>
            `).join('');
        }
    } catch {
        document.getElementById('svcEmployeesList').innerHTML = '<div style="color:var(--danger);font-size:0.9rem">Erreur de chargement.</div>';
    }
}

function getPaymentFields() {
    const modeEl = document.querySelector('input[name="svcPayMode"]:checked');
    const paymentMode = modeEl ? modeEl.value : 'none';
    return { paymentMode };
}

async function addService() {
    const name = document.getElementById('svcName').value.trim();
    const price = parseInt(document.getElementById('svcPrice').value) || 0;
    const duration = parseInt(document.getElementById('svcDuration').value) || 30;
    const icon = document.getElementById('svcIcon').value.trim() || '✂️';
    const description = document.getElementById('svcDesc').value.trim();
    const assignedEmployees = Array.from(document.querySelectorAll('.svc-emp-cb:checked')).map(cb => cb.value);
    const { paymentMode } = getPaymentFields();

    if (!name) return;

    await apiFetch(`${API}/api/pro/salon/${salonId}/services`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, price, duration, icon, description, assignedEmployees, paymentMode })
    });
    closeModal();
    loadServices();
    showToast('Prestation ajoutée ✅');
}

async function showEditService(svc) {
    document.getElementById('modalTitle').textContent = 'Modifier une prestation';
    document.getElementById('modalBody').innerHTML = `
        <div class="form-group"><label class="form-label">Nom</label><input class="form-input form-input-full" id="svcName" value="${esc(svc.name)}"></div>
        <div class="form-row">
            <div class="form-group" style="flex:1"><label class="form-label">Prix (CHF)</label><input type="number" class="form-input form-input-full" id="svcPrice" value="${esc(svc.price)}"></div>
            <div class="form-group" style="flex:1"><label class="form-label">Durée (min)</label><input type="number" class="form-input form-input-full" id="svcDuration" value="${esc(svc.duration)}"></div>
        </div>
        <div class="form-group">
            <label class="form-label">Icône (emoji)</label>
            <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
                <input class="form-input" id="svcIcon" value="${esc(svc.icon)}" placeholder="✂️" style="width:70px;text-align:center;font-size:1.4rem">
                <button type="button" class="btn btn-ghost btn-sm" onclick="document.getElementById('svcIcon').value='✂️'">Réinitialiser</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px">
                ${['✂️','💇','💅','🧖','💆','🪒','🧴','💋','👗','👠','💄','🌸','🧘','🪮','🧼','🌿','⭐','✨','💎','🔥'].map(e=>`<button type="button" onclick="document.getElementById('svcIcon').value='${e}'" style="font-size:1.3rem;padding:4px 6px;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;cursor:pointer;transition:transform .15s" onmouseover="this.style.transform='scale(1.2)'" onmouseout="this.style.transform='scale(1)'">${e}</button>`).join('')}
            </div>
        </div>
        <div class="form-group"><label class="form-label">Description</label><input class="form-input form-input-full" id="svcDesc" value="${esc(svc.description)}"></div>
        <div class="form-group">
            <label class="form-label">Assigner à (laisser vide = tous)</label>
            <div id="svcEmployeesList"><div style="margin-top:10px;font-size:0.9rem;color:var(--text-sec)">Chargement des employés...</div></div>
        </div>
        <div class="form-group" style="border-top:1px solid var(--border);padding-top:16px;margin-top:4px">
            <label class="form-label">💳 Paiement en ligne</label>
            <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
                <label style="display:flex;align-items:center;gap:8px;font-size:.88rem;cursor:pointer"><input type="radio" name="svcPayMode" value="none" ${(!svc.paymentMode || svc.paymentMode === 'none' || svc.paymentMode === 'deposit') ? 'checked' : ''}> Paiement sur place uniquement</label>
                <label style="display:flex;align-items:center;gap:8px;font-size:.88rem;cursor:pointer"><input type="radio" name="svcPayMode" value="full_online" ${svc.paymentMode === 'full_online' ? 'checked' : ''}> Paiement complet en ligne</label>
            </div>
        </div>
    `;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" onclick="editService('${svc._id}')">Enregistrer</button>
    `;
    document.getElementById('modal').classList.add('active');

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/employees`);
        const data = await res.json();
        const emps = data.data || [];
        if (emps.length === 0) {
            document.getElementById('svcEmployeesList').innerHTML = '<div style="font-size:0.9rem;color:var(--text-sec)">Aucun membre dans l\'équipe.</div>';
        } else {
            const assignedIds = svc.assignedEmployees || [];
            document.getElementById('svcEmployeesList').innerHTML = emps.map(e => `
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:0.9rem;cursor:pointer">
                    <input type="checkbox" class="svc-emp-cb" value="${esc(e._id)}" ${assignedIds.includes(e._id) ? 'checked' : ''}> ${esc(e.name)} (${e.role === 'owner' ? 'Propriétaire' : 'Employé'})
                </label>
            `).join('');
        }
    } catch {
        document.getElementById('svcEmployeesList').innerHTML = '<div style="color:var(--danger);font-size:0.9rem">Erreur de chargement.</div>';
    }
}

async function editService(id) {
    const name = document.getElementById('svcName').value.trim();
    const price = parseInt(document.getElementById('svcPrice').value) || 0;
    const duration = parseInt(document.getElementById('svcDuration').value) || 30;
    const icon = document.getElementById('svcIcon').value.trim() || '✂️';
    const description = document.getElementById('svcDesc').value.trim();
    const assignedEmployees = Array.from(document.querySelectorAll('.svc-emp-cb:checked')).map(cb => cb.value);
    const { paymentMode } = getPaymentFields();

    if (!name) return;

    await apiFetch(`${API}/api/pro/salon/${salonId}/services/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, price, duration, icon, description, assignedEmployees, paymentMode })
    });
    closeModal();
    loadServices();
    showToast('Prestation modifiée ✅');
}

async function deleteService(id) {
    if (!confirm('Supprimer cette prestation ?')) return;
    await apiFetch(`${API}/api/pro/salon/${salonId}/services/${id}`, { method: 'DELETE' });
    loadServices();
    showToast('Prestation supprimée');
}

// ---- Reviews (modération) ----
let _allReviews = [];
let _reviewFilter = 'pending';

// ---- E-mail après la prestation : expéditeur et lien d'avis Google (réglage du salon) ----
function reviewEmailPreviewHtml(d) {
    const p = d.preview;
    if (!p) return `<div style="font-size:.8rem;color:var(--text-muted)">Expéditeur actuel : réglage par défaut de Kreno. Renseignez le nom ci-dessus pour envoyer au nom du salon.</div>`;
    return `<div style="font-size:.8rem;color:var(--text-muted);line-height:1.6">
        Le client verra : <strong>${esc(p.from)}</strong><br>
        ${p.replyTo ? `S'il répond, sa réponse arrive à : <strong>${esc(p.replyTo)}</strong>` : (p.ownAddress ? 'Envoyé depuis l\'adresse du salon.' : 'Aucune adresse de réponse : renseignez l\'e-mail du salon.')}
    </div>`;
}

async function showReviewEmailSettings() {
    if (currentUser?.role === 'employee') { showToast('Réservé au propriétaire', 'error'); return; }
    let d = { senderName: '', replyTo: '', googleReviewUrl: '', salonEmail: '', preview: null };
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/email-settings`);
        const data = await res.json();
        if (data.success) d = data.data;
    } catch (e) { /* valeurs par défaut */ }
    const salonName = currentSalon?.name || '';
    document.getElementById('modalTitle').textContent = '✉️ E-mail après la prestation';
    document.getElementById('modalBody').innerHTML = `
        <p style="font-size:.85rem;color:var(--text-muted);margin-bottom:14px;line-height:1.5">
            Environ 2 h après chaque rendez-vous, le client reçoit un e-mail qui lui demande un avis.
            Ces réglages ne concernent que votre salon.
        </p>
        <div class="form-group">
            <label class="form-label">Nom de l'expéditeur</label>
            <input type="text" class="form-input form-input-full" id="reSender" maxlength="60" placeholder="${esc(salonName || 'Nom du salon')}" value="${esc(d.senderName || '')}">
        </div>
        <div class="form-group">
            <label class="form-label">Adresse e-mail du salon (réponses des clients)</label>
            <input type="email" class="form-input form-input-full" id="reReplyTo" maxlength="120" placeholder="${esc(d.salonEmail || 'contact@monsalon.ch')}" value="${esc(d.replyTo || '')}">
            <div style="font-size:.75rem;color:var(--text-muted);margin-top:4px">Vide = l'e-mail du salon (${esc(d.salonEmail || 'non renseigné')}).</div>
        </div>
        <div class="form-group">
            <label class="form-label">Lien pour laisser un avis Google</label>
            <input type="url" class="form-input form-input-full" id="reGoogle" maxlength="500" placeholder="https://g.page/r/…/review" value="${esc(d.googleReviewUrl || '')}">
            <div style="font-size:.75rem;color:var(--text-muted);margin-top:4px;line-height:1.5">
                Où le trouver : sur Google, cherchez votre salon (connecté au compte qui gère la fiche) →
                « Demander des avis » / « Obtenir plus d'avis » → copiez le lien. Un Place ID (ChIJ…) fonctionne aussi.
                Vide = le bouton mène à la page d'avis Kreno.
            </div>
        </div>
        <div id="rePreview">${reviewEmailPreviewHtml(d)}</div>`;
    document.getElementById('modalFooter').innerHTML = `
        <button class="btn btn-ghost" onclick="closeModal()">Fermer</button>
        <button class="btn btn-ghost" onclick="testReviewEmail()">📨 Envoyer un e-mail de test</button>
        <button class="btn btn-primary" onclick="saveReviewEmailSettings()">💾 Enregistrer</button>`;
    document.getElementById('modal').classList.add('active');
}

async function saveReviewEmailSettings(silent = false) {
    const body = {
        senderName: document.getElementById('reSender').value.trim(),
        replyTo: document.getElementById('reReplyTo').value.trim(),
        googleReviewUrl: document.getElementById('reGoogle').value.trim(),
    };
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/email-settings`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!data.success) { showToast(data.error || 'Erreur', 'error'); return false; }
        document.getElementById('reGoogle').value = data.data.googleReviewUrl || '';
        document.getElementById('rePreview').innerHTML = reviewEmailPreviewHtml(data.data);
        if (!silent) showToast('Réglages enregistrés ✅');
        return true;
    } catch (e) { showToast('Erreur réseau', 'error'); return false; }
}

async function testReviewEmail() {
    if (!(await saveReviewEmailSettings(true))) return;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/email-settings/test`, { method: 'POST' });
        const data = await res.json();
        if (!data.success) { showToast(data.error || 'Erreur', 'error'); return; }
        showToast(`E-mail de test envoyé à ${data.data.to} ✅`);
    } catch (e) { showToast('Erreur réseau', 'error'); }
}

async function loadReviews() {
    const container = document.getElementById('reviewsList');
    if (container) container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">⏳</div><div class="empty-state-text">Chargement…</div></div>';
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/reviews`);
        const data = await res.json();
        _allReviews = data.data || [];
        renderReviews();
    } catch (e) {
        if (container) container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">Erreur de chargement</div></div>';
    }
}

function filterReviews(filter) {
    _reviewFilter = filter;
    ['pending', 'approved', 'rejected', 'all'].forEach(f => {
        const btn = document.getElementById(`rtab-${f}`);
        if (btn) { btn.className = f === filter ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'; }
    });
    renderReviews();
}

function renderReviews() {
    const container = document.getElementById('reviewsList');
    if (!container) return;

    const filtered = _allReviews.filter(r => {
        if (_reviewFilter === 'pending') return r.reviewApproved === null || r.reviewApproved === undefined;
        if (_reviewFilter === 'approved') return r.reviewApproved === true;
        if (_reviewFilter === 'rejected') return r.reviewApproved === false;
        return true;
    });

    const pendingCount = _allReviews.filter(r => r.reviewApproved === null || r.reviewApproved === undefined).length;
    const pendingBtn = document.getElementById('rtab-pending');
    if (pendingBtn && pendingCount > 0) {
        pendingBtn.textContent = `⏳ En attente (${pendingCount})`;
    }

    if (filtered.length === 0) {
        const msgs = { pending: 'Aucun avis en attente de modération', approved: 'Aucun avis approuvé', rejected: 'Aucun avis rejeté', all: 'Aucun avis client pour le moment' };
        container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⭐</div><div class="empty-state-text">${msgs[_reviewFilter] || msgs.all}</div></div>`;
        return;
    }

    const stars = n => '★'.repeat(n) + '☆'.repeat(5 - n);
    const statusBadge = r => {
        if (r.reviewApproved === true) return '<span class="badge badge-confirmed" style="font-size:.7rem">Publié</span>';
        if (r.reviewApproved === false) return '<span class="badge badge-cancelled" style="font-size:.7rem">Rejeté</span>';
        return '<span class="badge badge-pending" style="font-size:.7rem">En attente</span>';
    };

    container.innerHTML = '<div class="data-grid">' + filtered.map(r => `
        <div class="data-card" style="flex-direction:column;align-items:flex-start;gap:8px">
            <div style="display:flex;justify-content:space-between;align-items:center;width:100%">
                <div style="display:flex;align-items:center;gap:8px">
                    <div class="data-card-icon" style="font-size:16px;background:var(--bg-surface);flex-shrink:0">
                        ${esc(r.clientName?.[0]?.toUpperCase() || '?')}
                    </div>
                    <div>
                        <div style="font-weight:600;font-size:.9rem">${esc(r.clientName)}</div>
                        <div style="font-size:.75rem;color:var(--text-muted)">${esc(r.serviceName || '')}${r.date ? ' · ' + esc(r.date) : ''}</div>
                    </div>
                </div>
                ${statusBadge(r)}
            </div>
            <div style="color:#f59e0b;font-size:1.1rem;letter-spacing:1px">${stars(r.reviewRating || 0)}</div>
            ${r.reviewComment ? `<div style="font-size:.85rem;color:var(--text-sec);font-style:italic;line-height:1.5">"${esc(r.reviewComment)}"</div>` : ''}
            ${r.reviewApproved === null || r.reviewApproved === undefined ? `
            <div style="display:flex;gap:8px;width:100%;margin-top:4px">
                <button class="btn btn-primary btn-sm" style="flex:1" onclick="moderateReview('${r._id}', true)">✅ Publier</button>
                <button class="btn btn-danger btn-sm" style="flex:1" onclick="moderateReview('${r._id}', false)">❌ Rejeter</button>
            </div>` : `
            <div style="display:flex;gap:8px;width:100%;margin-top:4px">
                ${r.reviewApproved === true
                    ? `<button class="btn btn-ghost btn-sm" style="flex:1" onclick="moderateReview('${r._id}', false)">Retirer</button>`
                    : `<button class="btn btn-outline btn-sm" style="flex:1" onclick="moderateReview('${r._id}', true)">✅ Publier quand même</button>`
                }
            </div>`}
        </div>
    `).join('') + '</div>';
}

async function moderateReview(bookingId, approved) {
    try {
        await apiFetch(`${API}/api/pro/salon/${salonId}/reviews/${bookingId}/moderate`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ approved })
        });
        showToast(approved ? 'Avis publié ✅' : 'Avis rejeté');
        loadReviews();
    } catch (e) { showToast('Erreur', 'error'); }
}

// ---- Settings ----
async function saveSMSSettings() {
    const settings = {
        clientConfirmation: document.getElementById('sms-toggle-confirm')?.checked ?? false,
        clientReminder: document.getElementById('sms-toggle-reminder')?.checked ?? true,
        ownerNotification: document.getElementById('sms-toggle-owner')?.checked ?? false,
        ownerPhone: document.getElementById('sms-owner-phone')?.value?.trim() || '',
    };
    const senderInput = document.getElementById('sms-sender-name');
    if (senderInput) settings.senderName = senderInput.value.trim();
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/sms-settings`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(settings)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) return showToast(data.error || 'Erreur de sauvegarde', 'error');
        showToast('Paramètres SMS enregistrés ✅');
        if (senderInput) loadSMSStatus();
    } catch { showToast('Erreur de sauvegarde', 'error'); }
}

async function loadSMSStatus() {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/sms-status`);
        const data = await res.json();
        const { credits = 0, packs = {}, configured = false, settings = {}, sender = {} } = data.data || {};
        // Values are already limited to A-Z 0-9 and spaces by the server.
        const senderField = sender.enabled ? `
                <div style="margin-top:12px">
                    <label for="sms-sender-name" style="font-size:.8rem;color:var(--text-muted);display:block;margin-bottom:4px">Nom affiché comme expéditeur des SMS</label>
                    <input type="text" id="sms-sender-name" maxlength="11" value="${esc(settings.senderName || '')}" placeholder="${esc(sender.default || 'Kreno')}"
                        class="form-input form-input-full" style="font-size:.85rem;padding:8px 12px">
                    <div style="font-size:.75rem;color:var(--text-muted);margin-top:4px">
                        Vos clients verront <strong>${sender.name || 'Kreno'}</strong> au lieu d'un numéro. 11 caractères max, lettres sans accents, chiffres et espaces. Laissez vide pour utiliser le nom du salon. Les clients ne peuvent pas répondre à ces SMS.
                    </div>
                </div>` : '';
        const el = document.getElementById('smsCardBody');
        if (!el) return;

        const creditColor = credits === 0 ? 'var(--error)' : credits < 20 ? '#f59e0b' : 'var(--success, #22c55e)';
        const configWarning = !configured
            ? `<div style="margin-bottom:16px;padding:10px 14px;background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.25);border-radius:10px;font-size:.82rem;color:#fbbf24">
                ⚠️ Twilio non configuré — ajoutez <code>TWILIO_ACCOUNT_SID</code>, <code>TWILIO_AUTH_TOKEN</code> et <code>TWILIO_PHONE_NUMBER</code> dans Render pour activer l'envoi SMS.
               </div>` : '';

        el.innerHTML = `
            ${configWarning}
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:20px;padding:14px 18px;background:var(--bg-surface);border-radius:12px;border:1px solid var(--border)">
                <span style="font-size:32px">📱</span>
                <div>
                    <div style="font-size:.8rem;color:var(--text-muted);margin-bottom:2px">Crédits SMS disponibles</div>
                    <div style="font-size:26px;font-weight:800;color:${creditColor}">${credits}</div>
                </div>
            </div>
            <p style="font-size:.82rem;color:var(--text-muted);margin-bottom:14px">
                Un crédit = 1 SMS envoyé. Par défaut, seul le rappel de la veille est envoyé par SMS (1 crédit par RDV) ; la confirmation part par email, gratuitement. Les crédits achetés n'expirent pas.
            </p>
            <div style="margin-bottom:20px;padding:16px;background:var(--bg-surface);border:1px solid var(--border);border-radius:12px">
                <div style="font-weight:600;font-size:.9rem;margin-bottom:12px">⚙️ Préférences d'envoi</div>
                ${[
                    { id: 'sms-toggle-confirm', label: 'SMS de confirmation au client (en plus de l\'email)', checked: settings.clientConfirmation === true },
                    { id: 'sms-toggle-reminder', label: 'SMS rappel J-1 au client', checked: settings.clientReminder !== false },
                    { id: 'sms-toggle-owner', label: 'SMS alerte nouveau RDV (vous) — 1 crédit par RDV', checked: !!settings.ownerNotification },
                ].map(t => `
                <label style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border-light,rgba(255,255,255,.06));cursor:pointer">
                    <span style="font-size:.85rem;color:var(--text-sec)">${t.label}</span>
                    <input type="checkbox" id="${t.id}" ${t.checked ? 'checked' : ''} style="width:16px;height:16px;cursor:pointer;accent-color:var(--primary,#6366f1)">
                </label>`).join('')}
                <div style="margin-top:12px">
                    <label style="font-size:.8rem;color:var(--text-muted);display:block;margin-bottom:4px">Votre numéro de téléphone (pour les alertes)</label>
                    <input type="tel" id="sms-owner-phone" value="${esc(settings.ownerPhone || '')}" placeholder="+41 79 000 00 00"
                        class="form-input form-input-full" style="font-size:.85rem;padding:8px 12px">
                </div>
                ${senderField}
                <button class="btn btn-primary btn-sm" style="margin-top:10px;width:100%" onclick="saveSMSSettings()">Enregistrer les préférences</button>
            </div>
            <div style="display:grid;gap:10px">
                ${Object.entries(packs).map(([key, pack]) => `
                <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:var(--bg-surface);border:1px solid var(--border);border-radius:12px">
                    <div>
                        <div style="font-weight:600;font-size:.9rem">${pack.label}</div>
                        <div style="font-size:.8rem;color:var(--text-muted)">${pack.credits} SMS</div>
                    </div>
                    <div style="display:flex;align-items:center;gap:12px">
                        <span style="font-weight:700;font-size:1rem">CHF ${pack.priceChf}</span>
                        <button class="btn btn-primary btn-sm" onclick="buySMSPack('${key}')">Acheter</button>
                    </div>
                </div>`).join('')}
            </div>`;
    } catch(e) {
        const el = document.getElementById('smsCardBody');
        if (el) el.innerHTML = `<div style="font-size:.85rem;color:var(--text-muted)">Impossible de charger les crédits SMS.</div>`;
    }
}

async function buySMSPack(packKey) {
    try {
        const btn = event.currentTarget;
        btn.disabled = true;
        btn.textContent = '…';
        const res = await apiFetch('/api/pro/sms/buy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pack: packKey })
        });
        const data = await res.json();
        if (data.success && data.url) {
            window.location.href = data.url;
        } else {
            showToast(data.error || 'Erreur paiement', 'error');
            btn.disabled = false;
            btn.textContent = 'Acheter';
        }
    } catch(e) {
        showToast('Erreur de connexion', 'error');
    }
}

async function loadStripeConnect(plan) {
    const body = document.getElementById('stripeConnectBody');
    if (!body) return;

    // Fonctionnalité réservée aux plans Pro et Premium
    if (plan === 'starter') {
        body.innerHTML = `
            <div style="text-align:center;padding:8px 0">
                <div style="font-size:2rem;margin-bottom:10px">🔒</div>
                <div style="font-weight:600;margin-bottom:6px">Fonctionnalité Pro & Premium</div>
                <p style="font-size:.85rem;color:var(--text-muted);margin-bottom:16px">
                    Acceptez des acomptes et paiements en ligne. Disponible à partir du plan <strong>Pro</strong>.
                </p>
                <button class="btn btn-primary btn-sm" onclick="manageSubscription()" style="margin:0 auto">
                    ⬆️ Passer au plan Pro
                </button>
            </div>
        `;
        return;
    }

    try {
        const res = await apiFetch(`${API}/api/pro/stripe/connect/status`);
        const data = await res.json();
        const d = data.data || {};

        if (d.connected) {
            body.innerHTML = `
                <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">
                    <div style="width:10px;height:10px;border-radius:50%;background:#22c55e;flex-shrink:0"></div>
                    <div>
                        <div style="font-weight:600;font-size:.95rem">Stripe connecté ✅</div>
                        <div style="font-size:.8rem;color:var(--text-muted)">Compte bancaire lié — vous pouvez recevoir des paiements en ligne.</div>
                    </div>
                </div>
                <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:10px;padding:12px 16px;font-size:.83rem;color:var(--text-sec);margin-bottom:16px">
                    💡 Activez le paiement en ligne ou l'acompte par prestation dans <strong>Mes Prestations → modifier</strong>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
                    <button class="btn btn-outline btn-sm" onclick="openStripeDashboard()" style="flex:1;min-width:140px">
                        📊 Gérer mes versements
                    </button>
                    <button class="btn btn-ghost btn-sm" onclick="stripeConnectOnboard()" style="flex:1;min-width:140px">
                        🔄 Re-configurer
                    </button>
                </div>
                <div style="font-size:.78rem;color:var(--text-muted)">2,5% de frais plateforme sur chaque paiement en ligne.</div>
            `;
        } else {
            body.innerHTML = `
                <p style="font-size:.9rem;color:var(--text-sec);margin-bottom:16px">
                    Connectez votre compte Stripe pour <strong>recevoir des paiements en ligne</strong> et activer les acomptes anti-no-show directement sur votre page de réservation.
                </p>
                <ul style="font-size:.85rem;color:var(--text-muted);margin:0 0 20px 0;padding-left:1.2em;line-height:1.9">
                    <li>L'argent arrive <strong>directement</strong> sur votre compte bancaire</li>
                    <li>Acompte configurable par prestation (montant fixe ou %)</li>
                    <li>Frais plateforme : 2,5% sur chaque transaction</li>
                </ul>
                <button class="btn btn-primary" onclick="stripeConnectOnboard()" style="width:100%;justify-content:center">
                    🔗 Connecter mon compte Stripe
                </button>
                ${d.accountId ? `<div style="margin-top:10px;font-size:.78rem;color:var(--text-muted);text-align:center">Compte créé, en attente de validation Stripe</div>` : ''}
            `;
        }
    } catch (e) {
        body.innerHTML = `<div style="color:var(--danger);font-size:.85rem">Erreur de chargement</div>`;
    }
}

async function openStripeDashboard() {
    try {
        const res = await apiFetch(`${API}/api/pro/stripe/connect/dashboard-link`, { method: 'POST' });
        const data = await res.json();
        if (data.success && data.data?.url) {
            window.open(data.data.url, '_blank');
        } else {
            showToast(data.error || 'Erreur Stripe', 'error');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

async function stripeConnectOnboard() {
    try {
        const res = await apiFetch(`${API}/api/pro/stripe/connect/onboard`, { method: 'POST' });
        const data = await res.json();
        if (data.success && data.data?.url) {
            window.location.href = data.data.url;
        } else {
            showToast(data.error || 'Erreur Stripe', 'error');
        }
    } catch (e) {
        showToast('Erreur de connexion', 'error');
    }
}

async function loadSettings() {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}`);
        const data = await res.json();
        const salon = data.data || {};
        currentSalon = salon;
        loadSMSStatus(); // load SMS credits alongside settings
        setTimeout(loadReferral, 0); // load referral stats

        const logoHtml = salon.logo
            ? `<div style="display:flex;align-items:center;gap:16px;margin-bottom:16px"><img src="${salon.logo}" style="width:80px;height:80px;object-fit:cover;border-radius:14px;border:2px solid var(--border)"><div><div style="font-weight:600;margin-bottom:4px">Logo actuel</div><button class="btn btn-danger btn-sm" onclick="deleteLogo()">🗑 Supprimer</button></div></div>`
            : `<div style="font-size:.85rem;color:var(--text-muted);margin-bottom:12px">Aucun logo — le nom du salon sera affiché en texte</div>`;

        const hours = salon.hours || {};
        const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
        const dayLabels = { lundi: 'Lundi', mardi: 'Mardi', mercredi: 'Mercredi', jeudi: 'Jeudi', vendredi: 'Vendredi', samedi: 'Samedi', dimanche: 'Dimanche' };

        const hoursRows = days.map(d => {
            const h = hours[d];
            const isClosed = !h || h.open === false || (!h.openTime && !h.open);
            return `
                <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border)">
                    <div style="width:100px;font-weight:600;font-size:.88rem">${dayLabels[d]}</div>
                    <label style="display:flex;align-items:center;gap:6px;font-size:.82rem;color:var(--text-sec);cursor:pointer;min-width:70px">
                        <input type="checkbox" class="hours-check" data-day="${d}" ${!isClosed ? 'checked' : ''} onchange="toggleDay('${d}', this.checked)" style="accent-color:var(--primary)">
                        ${!isClosed ? 'Ouvert' : 'Fermé'}
                    </label>
                    <input type="time" id="hours-${d}-open" value="${esc(h?.openTime || (typeof h?.open === 'string' ? h.open : '09:00'))}" class="form-input" style="width:110px;${isClosed ? 'opacity:.3;pointer-events:none' : ''}" />
                    <span style="color:var(--text-muted)">→</span>
                    <input type="time" id="hours-${d}-close" value="${esc(h?.closeTime || (typeof h?.close === 'string' ? h.close : '19:00'))}" class="form-input" style="width:110px;${isClosed ? 'opacity:.3;pointer-events:none' : ''}" />
                    <span style="color:var(--text-muted);font-size:.8rem;margin-left:8px" title="Laisser vide = pas de pause">Pause</span>
                    <input type="time" id="hours-${d}-break-start" value="${esc(h?.breakStart || '')}" class="form-input" style="width:110px;${isClosed ? 'opacity:.3;pointer-events:none' : ''}" />
                    <span style="color:var(--text-muted)">→</span>
                    <input type="time" id="hours-${d}-break-end" value="${esc(h?.breakEnd || '')}" class="form-input" style="width:110px;${isClosed ? 'opacity:.3;pointer-events:none' : ''}" />
                </div>
            `;
        }).join('');

        const container = document.getElementById('salonDetails');
        container.innerHTML = `
            <!-- LOGO -->
            <div class="card" style="margin-bottom:20px">
                <div class="card-header"><h3>🖼 Logo du salon</h3></div>
                <div class="card-body">
                    ${logoHtml}
                    <div style="display:flex;align-items:center;gap:12px">
                        <input type="file" id="logoFile" accept="image/*" class="form-input" style="flex:1">
                        <button class="btn btn-primary btn-sm" onclick="uploadLogo()">📤 Uploader</button>
                    </div>
                    <div style="font-size:.75rem;color:var(--text-muted);margin-top:8px">Formats acceptés : JPG, PNG, WebP, SVG (max 5 Mo)</div>
                </div>
            </div>

            <!-- INFORMATIONS -->
            <div class="card" style="margin-bottom:20px">
                <div class="card-header"><h3>🏪 Informations</h3></div>
                <div class="card-body">
                    <div class="form-group"><label class="form-label">Nom du salon</label><input class="form-input form-input-full" id="set-name" value="${esc(salon.name || '')}" placeholder="Mon Salon"></div>
                    <div class="form-group"><label class="form-label">Description</label><input class="form-input form-input-full" id="set-description" value="${esc(salon.description || '')}" placeholder="Salon de coiffure premium..."></div>
                    <div style="display:flex;gap:12px;flex-wrap:wrap">
                        <div class="form-group" style="flex:1;min-width:200px"><label class="form-label">Adresse</label><input class="form-input form-input-full" id="set-address" value="${esc(salon.address || '')}" placeholder="12 Rue du Style, Paris"></div>
                        <div class="form-group" style="flex:1;min-width:160px"><label class="form-label">Téléphone</label><input class="form-input form-input-full" id="set-phone" value="${esc(salon.phone || '')}" placeholder="06 12 34 56 78"></div>
                    </div>
                    <div class="form-group"><label class="form-label">Email</label><input class="form-input form-input-full" id="set-email" value="${esc(salon.email || '')}" placeholder="contact@monsalon.fr"></div>
                    <div class="form-group"><label class="form-label">Catégorie du salon</label><select class="form-input form-input-full" id="set-category"><option value="">— Sélectionner une catégorie —</option><option value="Coiffure mixte"${salon.category==='Coiffure mixte'?' selected':''}>Coiffure mixte</option><option value="Coiffure femme"${salon.category==='Coiffure femme'?' selected':''}>Coiffure femme</option><option value="Barbier / Coiffure homme"${salon.category==='Barbier / Coiffure homme'?' selected':''}>Barbier / Coiffure homme</option><option value="Onglerie & Beauté des mains"${salon.category==='Onglerie & Beauté des mains'?' selected':''}>Onglerie &amp; Beauté des mains</option><option value="Épilation"${salon.category==='Épilation'?' selected':''}>Épilation</option><option value="Soin du visage & Beauté"${salon.category==='Soin du visage & Beauté'?' selected':''}>Soin du visage &amp; Beauté</option><option value="Massage & Spa"${salon.category==='Massage & Spa'?' selected':''}>Massage &amp; Spa</option><option value="Institut de beauté"${salon.category==='Institut de beauté'?' selected':''}>Institut de beauté</option><option value="Autre"${salon.category==='Autre'?' selected':''}>Autre</option></select></div>
                    <div style="display:flex;align-items:center;gap:8px;margin-top:4px;font-size:.82rem;color:var(--text-muted)">
                        <span>🌐</span> Site web : <a href="/s/${salon.slug}" target="_blank" style="color:var(--primary);text-decoration:none;font-weight:600">/s/${salon.slug}</a>
                        <button onclick="copyShareLink()" style="background:rgba(99,102,241,.12);border:1px solid rgba(99,102,241,.2);color:var(--primary);border-radius:6px;padding:2px 8px;font-size:.76rem;cursor:pointer">📋 Copier</button>
                    </div>
                    <button class="btn btn-primary" onclick="saveInfo()" style="margin-top:16px">💾 Enregistrer les infos</button>
                </div>
            </div>

            <!-- BRANDING : thème, style, police, couleurs (lib/site-themes.js via /api/site-themes) -->
            <div class="card" style="margin-bottom:20px">
                <div class="card-header" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
                    <h3>🎨 Apparence de votre site</h3>
                    <a href="/s/${esc(salon.slug)}" target="_blank" rel="noopener" class="btn btn-sm" style="text-decoration:none">Voir mon site ↗</a>
                </div>
                <div class="card-body">
                    <div class="be-layout">
                        <div class="be-preview-wrap">
                            <div class="be-label">Aperçu</div>
                            <div id="bePreview" class="be-preview"></div>
                            <div class="be-hint">L'aperçu change tout de suite. Rien n'est publié avant « Enregistrer ».</div>
                        </div>
                        <div class="be-controls">
                            <div class="be-step"><span class="be-num">1</span> Choisissez un thème</div>
                            <div id="beThemes" class="be-themes"><div style="color:var(--text-muted);font-size:.85rem">Chargement…</div></div>

                            <div class="be-step"><span class="be-num">2</span> Style des titres</div>
                            <div id="beStyles" class="be-seg"></div>

                            <div class="be-step"><span class="be-num">3</span> Police des titres</div>
                            <div id="beFonts" class="be-fonts"></div>

                            <details class="be-details">
                                <summary>Ajuster les couleurs</summary>
                                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px">
                                    <label class="be-color"><input type="color" id="set-color1" value="${esc(salon.branding?.primaryColor || '#6366F1')}" oninput="updateColorPreview(true)"><span>Boutons<br><small id="colorLabel1">${esc(salon.branding?.primaryColor || '#6366F1')}</small></span></label>
                                    <label class="be-color"><input type="color" id="set-color2" value="${esc(salon.branding?.accentColor || '#818CF8')}" oninput="updateColorPreview(true)"><span>Accent<br><small id="colorLabel2">${esc(salon.branding?.accentColor || '#818CF8')}</small></span></label>
                                    <label class="be-color"><input type="color" id="set-color-bg" value="${esc(salon.branding?.backgroundColor || '#0a0a0f')}" oninput="updateColorPreview(true)"><span>Fond<br><small id="colorLabelBg">${esc(salon.branding?.backgroundColor || '#0a0a0f')}</small></span></label>
                                    <label class="be-color"><input type="color" id="set-color-text" value="${esc(salon.branding?.textColor || '#F5F0E8')}" oninput="updateColorPreview(true)"><span>Texte<br><small id="colorLabelText">${esc(salon.branding?.textColor || '#F5F0E8')}</small></span></label>
                                </div>
                                <div id="beContrast" class="be-hint" style="margin-top:8px"></div>
                            </details>
                        </div>
                    </div>

                    <div style="border-top:1px solid var(--border);margin:18px 0 14px;padding-top:16px">
                        <div class="form-group"><label class="form-label">Phrase de présentation</label><input class="form-input form-input-full" id="set-heroSubtitle" value="${esc(GENERIC_SUBTITLES.includes(String(salon.branding?.heroSubtitle || '').trim().toLowerCase()) ? '' : (salon.branding?.heroSubtitle || ''))}" placeholder="Ex. Barbier à Serrières depuis 2019, coupe et barbe sur rendez-vous" oninput="updateColorPreview()" maxlength="160">
                            <div class="be-hint">Affichée sous le nom du salon. Vide = la description du salon.</div></div>
                        <div class="form-group" style="margin-bottom:12px">
                            <label class="form-label">Photo principale (facultatif)</label>
                            ${salon.branding?.heroImage ? `<div style="margin-bottom:10px"><img src="${esc(salon.branding.heroImage)}" alt="Photo principale" style="width:100%;height:120px;object-fit:cover;border-radius:10px;border:1px solid var(--border)"><button class="btn btn-sm" onclick="deleteHeroImage()" style="margin-top:6px;border-color:var(--error);color:var(--error);background:transparent;width:100%">🗑 Supprimer la photo</button></div>` : ''}
                            <div style="display:flex;align-items:center;gap:10px">
                                <input type="file" id="heroImageFile" accept="image/*" class="form-input" style="flex:1">
                                <button class="btn btn-primary btn-sm" onclick="uploadHeroImage()">📤 Envoyer</button>
                            </div>
                            <div class="be-hint">Une vraie photo du salon ou de votre travail. Sans photo, la page reste sobre (pas d'image de remplacement). JPG/PNG/WebP, max 5 Mo.</div>
                        </div>
                    </div>

                    <details class="be-details">
                        <summary>Réseaux sociaux</summary>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px">
                            <div class="form-group" style="margin-bottom:0"><label class="form-label">Instagram</label><input class="form-input form-input-full" id="set-instagram" value="${esc(salon.branding?.instagram || '')}" placeholder="https://instagram.com/..."></div>
                            <div class="form-group" style="margin-bottom:0"><label class="form-label">Facebook</label><input class="form-input form-input-full" id="set-facebook" value="${esc(salon.branding?.facebook || '')}" placeholder="https://facebook.com/..."></div>
                            <div class="form-group" style="margin-bottom:0"><label class="form-label">TikTok</label><input class="form-input form-input-full" id="set-tiktok" value="${esc(salon.branding?.tiktok || '')}" placeholder="https://tiktok.com/@..."></div>
                            <div class="form-group" style="margin-bottom:0"><label class="form-label">YouTube</label><input class="form-input form-input-full" id="set-youtube" value="${esc(salon.branding?.youtube || '')}" placeholder="https://youtube.com/..."></div>
                        </div>
                        <div class="be-hint">Laissez vide pour ne pas afficher le réseau.</div>
                    </details>

                    <details class="be-details">
                        <summary>Options avancées</summary>
                        <div class="form-group" style="margin-top:12px"><label class="form-label">Titre en plus (facultatif)</label><input class="form-input form-input-full" id="set-heroTitle" value="${esc(/^bienvenue chez\b/i.test(salon.branding?.heroTitle || '') ? '' : (salon.branding?.heroTitle || ''))}" placeholder="Ex. Le barbier du quartier" maxlength="80"></div>
                        <div class="form-group"><label class="form-label">Icône (onglet du navigateur si pas de logo)</label>
                            <input class="form-input" id="set-icon" value="${esc(salon.branding?.icon || '✂️')}" style="width:80px;font-size:1.3rem;text-align:center" maxlength="4"></div>
                        <div style="font-weight:600;font-size:.88rem;margin:6px 0 8px">Chiffres clés (seulement s'ils sont vrais)</div>
                        <label style="display:flex;align-items:center;gap:8px;font-size:.85rem;color:var(--text-sec);cursor:pointer;margin-bottom:10px">
                            <input type="checkbox" id="set-heroStatsHide" ${(!salon.branding?.heroStats || salon.branding.heroStats.hide) ? 'checked' : ''}> Ne pas afficher de chiffres
                        </label>
                        ${[1, 2, 3].map(i => {
                            const st = salon.branding?.heroStats || {};
                            const ph = [['', ''], ['2500+', 'Clients satisfaits'], ['8+', "Années d'expérience"], ['15+', 'Services uniques']][i];
                            const v = st['stat' + i + 'Value'] === ph[0] ? '' : (st['stat' + i + 'Value'] || '');
                            const l = st['stat' + i + 'Label'] === ph[1] && !v ? '' : (st['stat' + i + 'Label'] || '');
                            return `<div style="display:grid;grid-template-columns:1fr 2fr;gap:10px;margin-bottom:8px">
                                <input class="form-input form-input-full" id="set-stat${i}Value" value="${esc(v)}" placeholder="Ex. ${['', '2019', '4,9/5', '3'][i]}">
                                <input class="form-input form-input-full" id="set-stat${i}Label" value="${esc(l)}" placeholder="Ex. ${['', 'Ouvert depuis', 'Note Google', 'Coiffeurs'][i]}"></div>`;
                        }).join('')}
                    </details>

                    <button class="btn btn-primary" onclick="saveBranding()" style="margin-top:14px;width:100%">Enregistrer l'apparence</button>
                </div>
            </div>

            <!-- PARRAINAGE (hidden for now) -->
            <div class="card" style="margin-bottom:20px;display:none" id="referralCard">
                <div class="card-header"><h3>🎁 Parrainage</h3></div>
                <div class="card-body" id="referralBody">
                    <div style="color:var(--text-muted);font-size:.85rem">Chargement…</div>
                </div>
            </div>

            <!-- SECTION AVANCÉE : domaine, galerie, témoignages -->
            <div class="booking-only" style="margin-bottom:8px">
                <button type="button" onclick="toggleAdvancedSections()" style="background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:10px;padding:10px 16px;width:100%;display:flex;align-items:center;justify-content:space-between;cursor:pointer;color:var(--text-sec);font-size:.88rem">
                    <span>🔧 Fonctionnalités avancées (domaine, galerie, témoignages)</span>
                    <span id="advancedSectionsArrow" style="transition:transform .2s">▼</span>
                </button>
            </div>
            <div id="advancedSectionsContent" style="display:none">


            <!-- GALERIE PHOTOS -->
            ${salon.subscription?.plan === 'starter' ? `
            <div class="card" style="margin-bottom:20px; position:relative; overflow:hidden">
                <div class="card-header"><h3>📸 Galerie Photos</h3></div>
                <div class="card-body" style="filter: blur(4px); opacity: 0.5; pointer-events: none;">
                    <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin-bottom:16px">
                        <div class="form-group" style="flex:2;margin-bottom:0"><label class="form-label">Image</label><input type="file" class="form-input form-input-full"></div>
                        <div class="form-group" style="flex:1;margin-bottom:0"><label class="form-label">Titre (optionnel)</label><input class="form-input form-input-full" placeholder="Coupe Fade..."></div>
                        <button class="btn btn-primary btn-sm" style="white-space:nowrap">📤 Ajouter</button>
                    </div>
                </div>
                <div style="position:absolute; top:0; left:0; width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; background:rgba(10,10,15,0.7); z-index:10;">
                    <span style="font-size:2rem; margin-bottom:8px">🔒</span>
                    <h4 style="margin-bottom:8px">Fonctionnalité Premium</h4>
                    <p style="font-size:.85rem; color:var(--text-sec); text-align:center; max-width:80%; margin-bottom:16px">Passez au Pack Pro pour créer votre propre galerie de réalisations.</p>
                </div>
            </div>
            ` : `
            <div class="card" style="margin-bottom:20px">
                <div class="card-header"><h3>📸 Galerie Photos</h3></div>
                <div class="card-body">
                    <p style="font-size:.85rem;color:var(--text-sec);margin-bottom:12px">Ajoutez des photos de vos réalisations. Elles seront affichées sur votre site public.</p>
                    <div style="display:grid;grid-template-columns:1fr;gap:10px;margin-bottom:16px">
                        <div class="form-group" style="margin-bottom:0">
                            <label class="form-label">Image</label>
                            <input type="file" id="galleryFile" accept="image/*" class="form-input form-input-full">
                        </div>
                        <div style="display:flex;gap:10px;align-items:flex-end">
                            <div class="form-group" style="flex:1;margin-bottom:0">
                                <label class="form-label">Titre (optionnel)</label>
                                <input class="form-input form-input-full" id="galleryTitle" placeholder="Coupe Fade...">
                            </div>
                            <button class="btn btn-primary btn-sm" onclick="uploadGalleryPhoto()" style="white-space:nowrap;flex-shrink:0">📤 Ajouter</button>
                        </div>
                    </div>
                    <div id="galleryGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px">
                        ${(salon.gallery || []).map(p => `
                            <div style="position:relative;border-radius:12px;overflow:hidden;aspect-ratio:1;background:var(--bg-surface)">
                                <img src="${p.url}" alt="${esc(p.title)}" style="width:100%;height:100%;object-fit:cover">
                                <div style="position:absolute;bottom:0;left:0;right:0;background:linear-gradient(transparent,rgba(0,0,0,.8));padding:8px">
                                    <div style="font-size:.75rem;color:#fff;font-weight:500">${p.title || ''}</div>
                                </div>
                                <button onclick="deleteGalleryPhoto('${p._id}')" style="position:absolute;top:6px;right:6px;background:rgba(239,68,68,.9);border:none;color:#fff;width:26px;height:26px;border-radius:50%;cursor:pointer;font-size:.7rem">✕</button>
                            </div>
                        `).join('') || '<div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--text-muted);font-size:.88rem">Aucune photo dans la galerie</div>'}
                    </div>
                </div>
            </div>
            `}

            <!-- TÉMOIGNAGES -->
            ${salon.subscription?.plan === 'starter' ? `
            <div class="card" style="margin-bottom:20px; position:relative; overflow:hidden">
                <div class="card-header"><h3>⭐ Témoignages / Avis</h3></div>
                <div class="card-body" style="filter: blur(4px); opacity: 0.5; pointer-events: none;">
                    <div style="background:var(--bg-surface);border-radius:12px;padding:16px;margin-bottom:10px;">
                        <div style="color:var(--primary);margin-bottom:4px">★★★★★</div>
                        <div style="font-size:.88rem;color:var(--text);margin-bottom:6px">"Super salon !"</div>
                    </div>
                </div>
                <div style="position:absolute; top:0; left:0; width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; background:rgba(10,10,15,0.7); z-index:10;">
                    <span style="font-size:2rem; margin-bottom:8px">🔒</span>
                    <h4 style="margin-bottom:8px">Fonctionnalité Premium</h4>
                    <p style="font-size:.85rem; color:var(--text-sec); text-align:center; max-width:80%; margin-bottom:16px">Passez au Pack Pro pour intégrer vos propres avis clients sur votre site vitrine.</p>
                </div>
            </div>
            ` : `
            <div class="card" style="margin-bottom:20px">
                <div class="card-header"><h3>⭐ Témoignages / Avis</h3><button class="btn btn-primary btn-sm" onclick="showAddTestimonial()">+ Ajouter un avis</button></div>
                <div class="card-body">
                    <p style="font-size:.85rem;color:var(--text-sec);margin-bottom:12px">Créez les avis qui seront affichés sur votre site. Vous contrôlez entièrement ce qui est visible.</p>
                    <div id="testimonialsList">
                        ${(salon.testimonials || []).map(t => `
                            <div style="background:var(--bg-surface);border-radius:12px;padding:16px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:flex-start">
                                <div style="flex:1">
                                    <div style="color:var(--primary);font-size:.9rem;margin-bottom:4px">${'★'.repeat(t.stars)}${'☆'.repeat(5 - t.stars)}</div>
                                    <div style="font-size:.88rem;color:var(--text);margin-bottom:6px">"${esc(t.text)}"</div>
                                    <div style="font-size:.8rem;color:var(--text-sec)"><strong>${esc(t.name)}</strong> — ${t.role}</div>
                                </div>
                                <div style="display:flex;gap:6px;margin-left:12px">
                                    <button class="btn btn-sm btn-outline" onclick="editTestimonial('${t._id}')">✏️</button>
                                    <button class="btn btn-sm btn-danger" onclick="deleteTestimonial('${t._id}')">✕</button>
                                </div>
                            </div>
                        `).join('') || '<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:.88rem">Aucun avis configuré</div>'}
                    </div>
                </div>
            </div>
            `}

            </div><!-- end advancedSectionsContent -->

            <!-- HORAIRES -->
            <div class="card booking-only" style="margin-bottom:20px">
                <div class="card-header"><h3>🕐 Horaires d'ouverture</h3></div>
                <div class="card-body">
                    ${hoursRows}
                    <button class="btn btn-primary" onclick="saveHours()" style="margin-top:16px">🕐 Enregistrer les horaires</button>
                </div>
            </div>

            <!-- CRÉNEAUX DE RÉSERVATION -->
            <div class="card booking-only" style="margin-bottom:20px">
                <div class="card-header"><h3>📅 Créneaux de réservation en ligne</h3></div>
                <div class="card-body">
                    <p style="font-size:.85rem;color:var(--text-sec);margin-bottom:12px">La durée de chaque prestation se règle dans « Prestations ». Ici, vous choisissez quels horaires sont proposés à vos clients.</p>
                    <div class="form-group">
                        <label class="form-label">Proposer un horaire toutes les</label>
                        <select class="form-input form-input-full" id="bsSlotInterval">
                            ${[5, 10, 15, 20, 30, 45, 60].map(v => `<option value="${esc(v)}" ${(salon.bookingSettings?.slotInterval || 30) === v ? 'selected' : ''}>${v} minutes</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Enchaîner les rendez-vous : refuser un trou de moins de</label>
                        <select class="form-input form-input-full" id="bsMinGap">
                            ${[0, 10, 15, 20, 30, 45, 60].map(v => `<option value="${esc(v)}" ${(salon.bookingSettings?.minGap || 0) === v ? 'selected' : ''}>${v === 0 ? 'Pas de règle' : v + ' minutes'}</option>`).join('')}
                        </select>
                        <p style="font-size:.8rem;color:var(--text-muted);margin-top:6px">Ex. 30 minutes : si une coupe finit à 9h45, le client peut réserver à 9h45 ou à partir de 10h15, mais pas à 10h (15 minutes perdues).</p>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Les clients peuvent réserver en ligne jusqu'à</label>
                        <select class="form-input form-input-full" id="bsMaxAdvance">
                            ${MAX_ADVANCE_OPTIONS.map(([v, label]) => `<option value="${esc(v)}" ${(salon.bookingSettings?.maxAdvanceDays || 0) === v ? 'selected' : ''}>${esc(label)}</option>`).join('')}
                        </select>
                        <p style="font-size:.8rem;color:var(--text-muted);margin-top:6px">Ex. 2 mois : personne ne peut prendre un rendez-vous dans 3 mois, vous gardez la main si vous prenez des vacances. Vous pouvez toujours ajouter un rendez-vous plus loin vous-même.</p>
                    </div>
                    <button class="btn btn-primary" onclick="saveBookingSettings()">Enregistrer</button>
                </div>
            </div>

            <!-- CONGÉS / VACANCES -->
            <div class="card booking-only" style="margin-bottom:20px">
                <div class="card-header"><h3>🏖 Congés & Fermetures</h3></div>
                <div class="card-body">
                    <p style="font-size:.85rem;color:var(--text-sec);margin-bottom:12px">Ajoutez les jours de fermeture exceptionnelle (vacances, jours fériés...). Ces jours seront grisés dans le calendrier de réservation.</p>
                    <div class="form-group">
                        <label class="form-label">Date de début</label>
                        <input type="date" class="form-input form-input-full" id="closedDateStart">
                    </div>
                    <div class="form-group">
                        <label class="form-label">Date de fin</label>
                        <input type="date" class="form-input form-input-full" id="closedDateEnd">
                    </div>
                    <div style="display:flex;gap:10px;align-items:flex-end;margin-bottom:16px">
                        <div class="form-group" style="flex:1;margin-bottom:0">
                            <label class="form-label">Motif (optionnel)</label>
                            <input class="form-input form-input-full" id="closedDateReason" placeholder="Vacances d'été...">
                        </div>
                        <button class="btn btn-primary btn-sm" onclick="addClosedDate()" style="white-space:nowrap;flex-shrink:0">+ Ajouter</button>
                    </div>
                    <div id="closedDatesList">${renderClosedDates(salon.closedDates || [])}</div>
                </div>
            </div>

            <!-- OUVERTURES EXCEPTIONNELLES -->
            <div class="card booking-only" style="margin-bottom:20px">
                <div class="card-header"><h3>📆 Ouvertures exceptionnelles</h3></div>
                <div class="card-body">
                    <p style="font-size:.85rem;color:var(--text-sec);margin-bottom:12px">Ouvrez un jour précis où vous êtes fermé d'habitude (ex. un lundi avant les fêtes). Seule cette date est ouverte : vos horaires de la semaine ne changent pas.</p>
                    <div class="form-group">
                        <label class="form-label">Date</label>
                        <input type="date" class="form-input form-input-full" id="openDateDate">
                    </div>
                    <div style="display:flex;gap:10px">
                        <div class="form-group" style="flex:1">
                            <label class="form-label">Ouverture</label>
                            <input type="time" class="form-input form-input-full" id="openDateOpen" value="09:00">
                        </div>
                        <div class="form-group" style="flex:1">
                            <label class="form-label">Fermeture</label>
                            <input type="time" class="form-input form-input-full" id="openDateClose" value="18:00">
                        </div>
                    </div>
                    <div style="display:flex;gap:10px">
                        <div class="form-group" style="flex:1">
                            <label class="form-label">Pause : début (optionnel)</label>
                            <input type="time" class="form-input form-input-full" id="openDateBreakStart">
                        </div>
                        <div class="form-group" style="flex:1">
                            <label class="form-label">Pause : fin</label>
                            <input type="time" class="form-input form-input-full" id="openDateBreakEnd">
                        </div>
                    </div>
                    <div style="display:flex;gap:10px;align-items:flex-end;margin-bottom:16px">
                        <div class="form-group" style="flex:1;margin-bottom:0">
                            <label class="form-label">Motif (optionnel)</label>
                            <input class="form-input form-input-full" id="openDateReason" placeholder="Avant Noël...">
                        </div>
                        <button class="btn btn-primary btn-sm" onclick="addOpenDate()" style="white-space:nowrap;flex-shrink:0">+ Ajouter</button>
                    </div>
                    <div id="openDatesList">${renderOpenDates(salon.openDates || [])}</div>
                </div>
            </div>

            <!-- PAIEMENTS EN LIGNE -->
            <div class="card booking-only" style="margin-bottom:20px" id="stripeConnectCard">
                <div class="card-header"><h3>💳 Paiements en ligne</h3></div>
                <div class="card-body" id="stripeConnectBody">
                    <div style="text-align:center;color:var(--text-muted);font-size:.85rem">Chargement…</div>
                </div>
            </div>

            <!-- SMS -->
            <div class="card" style="margin-bottom:20px" id="smsCard">
                <div class="card-header"><h3>📱 Crédits SMS</h3></div>
                <div class="card-body" id="smsCardBody">
                    <div style="text-align:center;color:var(--text-muted);font-size:.85rem">Chargement…</div>
                </div>
            </div>

            <!-- ABONNEMENT -->
            <div class="card">
                <div class="card-header"><h3>📋 Abonnement</h3></div>
                <div class="card-body">
                    <div class="info-grid">
                        <div class="info-tile"><span class="info-tile-icon">💳</span><div><div class="info-tile-label">Plan</div><div class="info-tile-value" style="text-transform:capitalize">${salon.subscription?.plan || 'standard'}</div></div></div>
                        <div class="info-tile"><span class="info-tile-icon">✅</span><div><div class="info-tile-label">Statut</div><div class="info-tile-value"><span class="badge badge-active">${salon.subscription?.status || 'active'}</span></div></div></div>
                        <div class="info-tile"><span class="info-tile-icon">💰</span><div><div class="info-tile-label">Prix</div><div class="info-tile-value">${!salon.subscription?.price ? 'Inclus Premium' : salon.subscription.price + ' CHF/mois'}</div></div></div>
                    </div>
                    ${salon.subscription?.stripeCustomerId ? `
                    <div style="margin-top: 20px;">
                        <button class="btn btn-outline" onclick="manageSubscription()" style="width:100%; justify-content:center;">
                            ⚙️ Gérer mon abonnement sur Stripe
                        </button>
                    </div>
                    ` : ''}
                </div>
            </div>
        `;

        // Set preview title via textContent (safe — avoids XSS in template literal)
        const _pt = document.getElementById('previewTitle');
        if (_pt) _pt.textContent = salon.name || 'Votre Salon';

        // Appelé APRÈS le rendu HTML — l'élément #stripeConnectBody existe maintenant
        loadStripeConnect(salon.subscription?.plan);
        initBrandingEditor(salon);

    } catch (e) { console.error(e); }
}

// ---- Save Info ----
async function saveInfo() {
    const updates = {
        name: document.getElementById('set-name').value.trim(),
        description: document.getElementById('set-description').value.trim(),
        address: document.getElementById('set-address').value.trim(),
        phone: document.getElementById('set-phone').value.trim(),
        email: document.getElementById('set-email').value.trim(),
        category: document.getElementById('set-category')?.value || '',
    };
    if (!updates.name) return showToast('Le nom du salon est obligatoire', 'error');
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updates)
        });
        const data = await res.json();
        if (data.success) {
            currentSalon = data.data;
            showToast('Informations enregistrées ✅');
            // Update sidebar name
            const name = updates.name;
            const words = name.split(' ');
            document.getElementById('sidebarSalonName').innerHTML = words[0] + (words.length > 1 ? ' <span>' + words.slice(1).join(' ') + '</span>' : '');
        } else {
            showToast('Erreur lors de la sauvegarde', 'error');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

// ---- Save Branding ----
async function saveBranding() {
    const branding = {
        icon: document.getElementById('set-icon')?.value.trim() || '✂️',
        primaryColor: document.getElementById('set-color1').value,
        accentColor: document.getElementById('set-color2').value,
        heroTitle: document.getElementById('set-heroTitle').value.trim(),
        heroSubtitle: document.getElementById('set-heroSubtitle').value.trim(),
        textColor: document.getElementById('set-color-text').value,
        backgroundColor: document.getElementById('set-color-bg')?.value || '#0a0a0f',
        instagram: document.getElementById('set-instagram').value.trim(),
        facebook: document.getElementById('set-facebook').value.trim(),
        tiktok: document.getElementById('set-tiktok').value.trim(),
        youtube: document.getElementById('set-youtube').value.trim(),
        // Chiffres clés : seulement ce que le salon a écrit (plus de valeurs d'exemple)
        heroStats: (() => {
            const v = i => document.getElementById(`set-stat${i}Value`).value.trim();
            const l = i => document.getElementById(`set-stat${i}Label`).value.trim();
            const empty = [1, 2, 3].every(i => !v(i));
            return {
                stat1Value: v(1), stat1Label: l(1), stat2Value: v(2), stat2Label: l(2), stat3Value: v(3), stat3Label: l(3),
                hide: empty || document.getElementById('set-heroStatsHide').checked,
            };
        })(),
        style: brandingState.style,
        font: brandingState.font,
        theme: brandingState.theme,
    };
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/branding`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(branding)
        });
        const data = await res.json();
        if (data.success) {
            currentSalon = data.data;
            showToast('Apparence enregistrée ✅ Elle est déjà visible sur votre site.');
        } else {
            showToast('Erreur', 'error');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

// ---- Referral / Parrainage ----
async function loadReferral() {
    const body = document.getElementById('referralBody');
    if (!body) return;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/referral`);
        const data = await res.json();
        if (!data.success) { body.innerHTML = '<p style="color:var(--error);font-size:.85rem">Erreur de chargement.</p>'; return; }
        const { code, totalReferrals, rewardedReferrals, pendingRewards } = data.data;
        const refLink = `${window.location.origin}/?ref=${code}`;

        body.innerHTML = `
            <p style="font-size:.88rem;color:var(--text-sec);margin-bottom:16px;line-height:1.5">
                Partagez votre code à d'autres pros de la beauté. <strong>Votre filleul bénéficie de 30 jours d'essai gratuit</strong> (au lieu de 14) et <strong>vous recevez 1 mois offert</strong> dès qu'il souscrit à un abonnement.
            </p>
            <!-- Code -->
            <div style="background:rgba(99,102,241,.08);border:1px solid rgba(99,102,241,.2);border-radius:12px;padding:16px 20px;margin-bottom:16px">
                <div style="font-size:.75rem;color:var(--text-muted);font-weight:600;letter-spacing:.5px;margin-bottom:4px">VOTRE CODE DE PARRAINAGE</div>
                <div style="display:flex;align-items:center;gap:10px">
                    <span style="font-size:1.6rem;font-weight:800;letter-spacing:4px;color:var(--primary);font-family:monospace">${code}</span>
                    <button class="btn btn-sm btn-outline" onclick="copyToClipboard('${code}','code')">📋 Copier</button>
                </div>
            </div>
            <!-- Link -->
            <div style="margin-bottom:16px">
                <label class="form-label">Lien de parrainage</label>
                <div style="display:flex;gap:8px;align-items:center">
                    <input class="form-input" style="flex:1;font-size:.8rem;color:var(--text-sec)" value="${esc(refLink)}" readonly id="refLinkInput">
                    <button class="btn btn-sm btn-outline" onclick="copyToClipboard('${refLink}','lien')">📋 Copier</button>
                </div>
            </div>
            <!-- Stats -->
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-top:4px">
                <div style="background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:10px;padding:12px;text-align:center">
                    <div style="font-size:1.4rem;font-weight:700;color:var(--primary)">${totalReferrals}</div>
                    <div style="font-size:.72rem;color:var(--text-muted);margin-top:2px">Filleuls</div>
                </div>
                <div style="background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:10px;padding:12px;text-align:center">
                    <div style="font-size:1.4rem;font-weight:700;color:#10b981">${rewardedReferrals}</div>
                    <div style="font-size:.72rem;color:var(--text-muted);margin-top:2px">Mois offerts</div>
                </div>
                <div style="background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:10px;padding:12px;text-align:center">
                    <div style="font-size:1.4rem;font-weight:700;color:#f59e0b">${pendingRewards}</div>
                    <div style="font-size:.72rem;color:var(--text-muted);margin-top:2px">En attente</div>
                </div>
            </div>
        `;
    } catch (e) {
        body.innerHTML = '<p style="color:var(--error);font-size:.85rem">Erreur de chargement.</p>';
    }
}

function copyToClipboard(text, label) {
    navigator.clipboard.writeText(text).then(() => showToast(`${label === 'code' ? 'Code' : 'Lien'} copié ✅`)).catch(() => {
        const el = document.createElement('textarea');
        el.value = text; document.body.appendChild(el); el.select();
        document.execCommand('copy'); document.body.removeChild(el);
        showToast(`${label === 'code' ? 'Code' : 'Lien'} copié ✅`);
    });
}

async function manageSubscription() {
    try {
        const btn = event.currentTarget;
        const originalText = btn.innerHTML;
        btn.innerHTML = '⏳ Chargement...';
        btn.disabled = true;

        const res = await apiFetch(`${API}/api/stripe/portal/session`, { method: 'POST' });
        const data = await res.json();
        
        if (data.success && data.data?.url) {
            window.location.href = data.data.url;
        } else {
            showToast(data.error || 'Erreur lors de la connexion à Stripe', 'error');
            btn.innerHTML = originalText;
            btn.disabled = false;
        }
    } catch (err) {
        showToast('Erreur de connexion', 'error');
    }
}

// ---- Apparence du site : thèmes, style, police (données : GET /api/site-themes) ----
// Phrases par défaut des modèles : le champ s'affiche vide (la page ne les montre pas).
const GENERIC_SUBTITLES = ['votre salon de coiffure premium', 'excellence, style et précision',
    'coiffure & barber — excellence et style sur mesure', 'institut beauté & spa — prenez soin de vous',
    'épilation douce et professionnelle', "manucure & nail art — l'art à portée de main",
    'massage & bien-être — votre sanctuaire de détente', 'réservez votre rendez-vous en quelques secondes'];
const SOFT_CATEGORY = /beaut|ongl|épil|epil|visage|massage|spa|institut|femme/i;
let siteThemeData = null;
let brandingState = { theme: '', style: '', font: '' };

async function initBrandingEditor(salon) {
    const b = salon.branding || {};
    brandingState = { theme: b.theme || '', style: b.style || '', font: b.font || '' };
    try {
        if (!siteThemeData) {
            const r = await apiFetch(`${API}/api/site-themes`);
            siteThemeData = (await r.json()).data;
        }
    } catch (e) { siteThemeData = null; }
    // Polices du site, pour que l'aperçu les montre vraiment
    if (!document.getElementById('beFontFaces')) {
        const st = document.createElement('style');
        st.id = 'beFontFaces';
        st.textContent = `
          @font-face{font-family:'Archivo';src:url('/fonts/archivo-latin.woff2') format('woff2');font-weight:100 900;font-stretch:62% 125%;font-display:swap}
          @font-face{font-family:'Newsreader';src:url('/fonts/newsreader-latin.woff2') format('woff2');font-weight:300 700;font-display:swap}
          @font-face{font-family:'Manrope';src:url('/fonts/manrope-latin.woff2') format('woff2');font-weight:200 800;font-display:swap}
          @font-face{font-family:'DM Serif Display';src:url('/fonts/dmserif-latin.woff2') format('woff2');font-display:swap}`;
        document.head.appendChild(st);
    }
    renderBrandingChoices();
    updateColorPreview();
}

function effectiveStyle() {
    if (brandingState.style) return brandingState.style;
    const c = `${currentSalon?.category || ''} ${currentSalon?.sector || ''}`;
    return SOFT_CATEGORY.test(c) ? 'elegant' : 'affiche';
}
function effectiveFont() {
    if (brandingState.font) return brandingState.font;
    const st = (siteThemeData?.styles || []).find(x => x.id === effectiveStyle());
    return st?.defaultFont || 'archivo';
}
function fontFamily(id) {
    const f = (siteThemeData?.fonts || []).find(x => x.id === id);
    const serif = id === 'newsreader' || id === 'dmserif';
    return `'${f ? f.family : 'Archivo'}', ${serif ? 'Georgia, serif' : 'system-ui, sans-serif'}`;
}
function headingCss(styleId, fontId) {
    const fam = fontFamily(fontId);
    if (styleId === 'affiche') return `font-family:${fam};text-transform:uppercase;font-weight:${fontId === 'dmserif' ? 400 : 800};${fontId === 'archivo' ? 'font-stretch:72%;' : ''}letter-spacing:-.01em;line-height:.95`;
    if (styleId === 'epure') return `font-family:${fam};font-weight:700;letter-spacing:-.03em;line-height:1.02`;
    return `font-family:${fam};font-weight:${fontId === 'archivo' ? 300 : 400};letter-spacing:-.015em;line-height:1.02`;
}

function renderBrandingChoices() {
    const themesEl = document.getElementById('beThemes');
    if (!themesEl) return;
    if (!siteThemeData) { themesEl.innerHTML = '<div class="be-hint">Thèmes indisponibles pour le moment. Vous pouvez quand même régler les couleurs.</div>'; return; }
    const name = esc(currentSalon?.name || 'Votre salon');
    themesEl.innerHTML = siteThemeData.themes.map(t => `
        <button type="button" class="be-theme${brandingState.theme === t.id ? ' is-on' : ''}" data-theme-id="${esc(t.id)}" onclick="pickSiteTheme('${esc(t.id)}')"
            style="background:${esc(t.backgroundColor)};color:${esc(t.textColor)}">
            <span class="be-theme-name" style="${headingCss(t.style, t.font)};font-size:1.05rem">${name}</span>
            <span class="be-theme-btn" style="background:${esc(t.primaryColor)}"></span>
            <span class="be-theme-label">${esc(t.name)}</span>
        </button>`).join('');
    const stylesEl = document.getElementById('beStyles');
    stylesEl.innerHTML = siteThemeData.styles.map(st => `
        <button type="button" class="${effectiveStyle() === st.id ? 'is-on' : ''}" onclick="pickSiteStyle('${esc(st.id)}')" title="${esc(st.description)}">
            <strong style="${headingCss(st.id, st.defaultFont)};font-size:1rem">${esc(st.label)}</strong><small>${esc(st.description)}</small>
        </button>`).join('');
    const fontsEl = document.getElementById('beFonts');
    fontsEl.innerHTML = siteThemeData.fonts.map(f => `
        <button type="button" class="${effectiveFont() === f.id ? 'is-on' : ''}" onclick="pickSiteFont('${esc(f.id)}')">
            <span style="font-family:${fontFamily(f.id)};font-size:1.35rem;line-height:1">Aa</span><small>${esc(f.label)}</small>
        </button>`).join('');
}

function pickSiteTheme(id) {
    const t = siteThemeData?.themes.find(x => x.id === id);
    if (!t) return;
    brandingState = { theme: t.id, style: t.style, font: t.font };
    document.getElementById('set-color1').value = t.primaryColor;
    document.getElementById('set-color2').value = t.accentColor;
    document.getElementById('set-color-bg').value = t.backgroundColor;
    document.getElementById('set-color-text').value = t.textColor;
    renderBrandingChoices();
    updateColorPreview();
}
function pickSiteStyle(id) { brandingState.style = id; brandingState.font = ''; brandingState.theme = ''; renderBrandingChoices(); updateColorPreview(); }
function pickSiteFont(id) { brandingState.font = id; brandingState.theme = ''; renderBrandingChoices(); updateColorPreview(); }
// Ancien nom (gardé si un autre écran l'appelle encore)
function applyColorTheme(t) {
    document.getElementById('set-color1').value = t.primary;
    document.getElementById('set-color2').value = t.accent;
    document.getElementById('set-color-text').value = t.text;
    document.getElementById('set-color-bg').value = t.bg;
    updateColorPreview(true);
}

function _lum(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 0;
    const n = parseInt(m[1], 16);
    return [n >> 16, (n >> 8) & 255, n & 255].map(c => { c /= 255; return c <= .03928 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4); })
        .reduce((s, c, i) => s + c * [.2126, .7152, .0722][i], 0);
}
function _contrast(a, b) { const x = _lum(a), y = _lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }

function updateColorPreview(manual) {
    const c1 = document.getElementById('set-color1')?.value;
    if (!c1) return;
    const c2 = document.getElementById('set-color2').value;
    const cTxt = document.getElementById('set-color-text').value;
    const cBg = document.getElementById('set-color-bg').value;
    [['colorLabel1', c1], ['colorLabel2', c2], ['colorLabelText', cTxt], ['colorLabelBg', cBg]].forEach(([id, v]) => {
        const el = document.getElementById(id); if (el) el.textContent = v;
    });
    if (manual && brandingState.theme) {
        const t = siteThemeData?.themes.find(x => x.id === brandingState.theme);
        if (!t || [t.primaryColor, t.accentColor, t.backgroundColor, t.textColor].join().toLowerCase() !== [c1, c2, cBg, cTxt].join().toLowerCase()) {
            brandingState.theme = '';
            document.querySelectorAll('.be-theme.is-on').forEach(x => x.classList.remove('is-on'));
        }
    }
    const warn = document.getElementById('beContrast');
    if (warn) warn.textContent = _contrast(cTxt, cBg) < 4.5 ? '⚠️ Le texte est difficile à lire sur ce fond. Choisissez un texte plus clair ou plus foncé.' : '';

    const pv = document.getElementById('bePreview');
    if (!pv) return;
    const s = currentSalon || {};
    const onBtn = _lum(c1) > 0.35 ? '#111' : '#fff';
    const services = (s.services || []).filter(x => x.active !== false).slice(0, 3);
    const rows = (services.length ? services : [{ name: 'Coupe', price: 35, duration: 45 }, { name: 'Barbe', price: 20, duration: 30 }])
        .map(x => `<div class="be-pv-row" style="border-color:${cTxt}22"><span>${esc(x.name)}</span><b>${esc(x.price)} CHF</b></div>`).join('');
    const sub = document.getElementById('set-heroSubtitle')?.value.trim() || s.description || '';
    const style = effectiveStyle(), font = effectiveFont();
    const radius = style === 'epure' ? '999px' : '8px';
    pv.style.background = cBg;
    pv.style.color = cTxt;
    pv.innerHTML = `
        <div class="be-pv-top" style="border-color:${cTxt}22"><span>${esc(s.name || 'Votre salon')}</span><span class="be-pv-pill" style="background:${c1};color:${onBtn};border-radius:${radius}">Réserver</span></div>
        <div class="be-pv-name" style="${headingCss(style, font)}">${esc(s.name || 'Votre salon')}</div>
        ${sub ? `<div class="be-pv-sub" style="color:${cTxt}b3">${esc(sub).slice(0, 110)}</div>` : ''}
        <div class="be-pv-open"><i></i> Ouvert aujourd'hui</div>
        <div class="be-pv-cta" style="background:${c1};color:${onBtn};border-radius:${radius}">Réserver en ligne</div>
        <div class="be-pv-h2" style="${headingCss(style, font)}">Prestations &amp; tarifs</div>
        <div style="border-top:2px solid ${cTxt}">${rows}</div>`;
}

function toggleAdvancedSettings() {
    const content = document.getElementById('advancedBrandingContent');
    const arrow = document.getElementById('advancedArrow');
    if (!content) return;
    const open = content.style.display === 'none';
    content.style.display = open ? 'block' : 'none';
    if (arrow) arrow.style.transform = open ? 'rotate(180deg)' : '';
}

function toggleAdvancedSections() {
    const content = document.getElementById('advancedSectionsContent');
    const arrow = document.getElementById('advancedSectionsArrow');
    if (!content) return;
    const open = content.style.display === 'none';
    content.style.display = open ? 'block' : 'none';
    if (arrow) arrow.style.transform = open ? 'rotate(180deg)' : '';
}

function toggleDay(day, checked) {
    const label = event.currentTarget.parentElement;
    ['open', 'close', 'break-start', 'break-end'].forEach(k => {
        const el = document.getElementById(`hours-${day}-${k}`);
        if (!el) return;
        el.style.opacity = checked ? '1' : '.3';
        el.style.pointerEvents = checked ? 'auto' : 'none';
    });
    label.querySelector('input').nextSibling.textContent = checked ? ' Ouvert' : ' Fermé';
}

async function saveHours() {
    const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
    const newHours = {};
    days.forEach(d => {
        const cb = document.querySelector(`.hours-check[data-day="${d}"]`);
        const isOpen = cb && cb.checked;
        newHours[d] = {
            open: isOpen,
            openTime: isOpen ? document.getElementById(`hours-${d}-open`).value : '09:00',
            closeTime: isOpen ? document.getElementById(`hours-${d}-close`).value : '19:00',
        };
        // Pause (midi) : gardée seulement si début et fin sont remplis et dans le bon ordre
        const bs = document.getElementById(`hours-${d}-break-start`)?.value || '';
        const be = document.getElementById(`hours-${d}-break-end`)?.value || '';
        const ok = bs && be && be > bs;
        newHours[d].breakStart = ok ? bs : null; // null = pas de pause
        newHours[d].breakEnd = ok ? be : null;
    });

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hours: newHours })
        });
        const data = await res.json();
        if (data.success) {
            currentSalon = data.data;
            showToast('Horaires enregistrés ✅');
        } else {
            showToast('Erreur', 'error');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

// Limite de réservation en ligne (bookingSettings.maxAdvanceDays, 0 = sans limite).
const MAX_ADVANCE_OPTIONS = [
    [0, 'Sans limite'], [7, '1 semaine à l\'avance'], [14, '2 semaines à l\'avance'], [21, '3 semaines à l\'avance'],
    [30, '1 mois à l\'avance'], [45, '6 semaines à l\'avance'], [60, '2 mois à l\'avance'], [90, '3 mois à l\'avance'],
    [120, '4 mois à l\'avance'], [180, '6 mois à l\'avance'], [365, '1 an à l\'avance'],
];

async function saveBookingSettings() {
    const bookingSettings = {
        slotInterval: Number(document.getElementById('bsSlotInterval').value),
        minGap: Number(document.getElementById('bsMinGap').value),
        maxAdvanceDays: Number(document.getElementById('bsMaxAdvance').value),
    };
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookingSettings })
        });
        const data = await res.json();
        if (data.success) {
            currentSalon = data.data;
            showToast('Créneaux enregistrés ✅');
        } else {
            showToast(data.error || 'Erreur', 'error');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

// ---- Closed Dates (Vacances/Congés) ----
function renderClosedDates(dates) {
    if (!dates || dates.length === 0) {
        return '<div style="font-size:.85rem;color:var(--text-muted);padding:12px;text-align:center">Aucune fermeture exceptionnelle programmée</div>';
    }
    return dates.map((d, i) => {
        const start = new Date(d.start).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
        const end = new Date(d.end).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
        const isPast = new Date(d.end) < new Date();
        return `
            <div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);${isPast ? 'opacity:.5' : ''}">
                <span style="font-size:1.2rem">🏖</span>
                <div style="flex:1">
                    <div style="font-weight:600;font-size:.88rem">${start}${d.start !== d.end ? ' → ' + end : ''}</div>
                    <div style="font-size:.8rem;color:var(--text-muted)">${esc(d.reason || 'Fermeture exceptionnelle')}</div>
                </div>
                ${isPast ? '<span class="badge" style="background:var(--bg-alt);color:var(--text-muted);font-size:.7rem">Passé</span>' : '<span class="badge badge-pending" style="font-size:.7rem">À venir</span>'}
                <button class="btn btn-danger btn-sm" onclick="removeClosedDate(${i})">🗑</button>
            </div>
        `;
    }).join('');
}

async function addClosedDate() {
    const start = document.getElementById('closedDateStart').value;
    const end = document.getElementById('closedDateEnd').value || start;
    const reason = document.getElementById('closedDateReason').value.trim();
    if (!start) { showToast('Sélectionnez au moins la date de début', 'error'); return; }

    const closedDates = [...(currentSalon.closedDates || []), { start, end, reason }];
    closedDates.sort((a, b) => a.start.localeCompare(b.start));

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/closed-dates`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(closedDates)
        });
        const data = await res.json();
        if (data.success) {
            currentSalon = data.data;
            document.getElementById('closedDatesList').innerHTML = renderClosedDates(closedDates);
            document.getElementById('closedDateStart').value = '';
            document.getElementById('closedDateEnd').value = '';
            document.getElementById('closedDateReason').value = '';
            showToast('Fermeture ajoutée ✅');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

async function removeClosedDate(idx) {
    const dates = (currentSalon.closedDates || []).filter((_, i) => i !== idx);

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/closed-dates`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dates)
        });
        const data = await res.json();
        if (data.success) {
            currentSalon = data.data;
            document.getElementById('closedDatesList').innerHTML = renderClosedDates(dates);
            showToast('Fermeture supprimée');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

// ---- Ouvertures exceptionnelles (salon.openDates) ----
function renderOpenDates(dates) {
    if (!dates || dates.length === 0) {
        return '<div style="font-size:.85rem;color:var(--text-muted);padding:12px;text-align:center">Aucune ouverture exceptionnelle programmée</div>';
    }
    const today = localYMD(new Date());
    return dates.map((d, i) => {
        const label = new Date(`${d.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
        const isPast = d.date < today;
        const pause = d.breakStart && d.breakEnd ? ` · pause ${esc(d.breakStart)}–${esc(d.breakEnd)}` : '';
        return `
            <div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);${isPast ? 'opacity:.5' : ''}">
                <span style="font-size:1.2rem">📆</span>
                <div style="flex:1">
                    <div style="font-weight:600;font-size:.88rem">${esc(label)} · ${esc(d.openTime)}–${esc(d.closeTime)}${pause}</div>
                    <div style="font-size:.8rem;color:var(--text-muted)">${esc(d.reason || 'Ouverture exceptionnelle')}</div>
                </div>
                ${isPast ? '<span class="badge" style="background:var(--bg-alt);color:var(--text-muted);font-size:.7rem">Passé</span>' : '<span class="badge badge-pending" style="font-size:.7rem">À venir</span>'}
                <button class="btn btn-danger btn-sm" onclick="removeOpenDate(${i})">🗑</button>
            </div>
        `;
    }).join('');
}

async function saveOpenDates(list, okMsg) {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/open-dates`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(list)
        });
        const data = await res.json();
        if (data.success) {
            currentSalon = data.data;
            document.getElementById('openDatesList').innerHTML = renderOpenDates(currentSalon.openDates || []);
            showToast(okMsg);
            return true;
        }
        showToast(data.error || 'Erreur', 'error');
    } catch (e) { showToast('Erreur de connexion', 'error'); }
    return false;
}

async function addOpenDate() {
    const date = document.getElementById('openDateDate').value;
    const openTime = document.getElementById('openDateOpen').value;
    const closeTime = document.getElementById('openDateClose').value;
    const breakStart = document.getElementById('openDateBreakStart').value;
    const breakEnd = document.getElementById('openDateBreakEnd').value;
    const reason = document.getElementById('openDateReason').value.trim();
    if (!date) { showToast('Choisissez la date', 'error'); return; }
    if (!openTime || !closeTime || closeTime <= openTime) { showToast('L\'heure de fermeture doit être après l\'ouverture', 'error'); return; }
    if ((breakStart || breakEnd) && !(breakStart && breakEnd && breakEnd > breakStart && breakStart >= openTime && breakEnd <= closeTime)) {
        showToast('Pause invalide : elle doit être comprise dans les horaires', 'error'); return;
    }
    const entry = { date, openTime, closeTime, reason, ...(breakStart && breakEnd ? { breakStart, breakEnd } : {}) };
    const list = [...(currentSalon.openDates || []).filter(d => d.date !== date), entry];
    const inHolidays = (currentSalon.closedDates || []).some(c => date >= c.start && date <= c.end);
    const msg = inHolidays ? 'Ouverture ajoutée, mais cette date est dans vos congés : le salon reste fermé tant que le congé existe' : 'Ouverture ajoutée ✅';
    if (await saveOpenDates(list, msg)) {
        ['openDateDate', 'openDateBreakStart', 'openDateBreakEnd', 'openDateReason'].forEach(id => { document.getElementById(id).value = ''; });
    }
}

async function removeOpenDate(idx) {
    const list = (currentSalon.openDates || []).filter((_, i) => i !== idx);
    await saveOpenDates(list, 'Ouverture supprimée');
}

// ---- Logo Upload ----
async function uploadLogo() {
    const fileInput = document.getElementById('logoFile');
    if (!fileInput.files[0]) return showToast('Sélectionnez un fichier', 'error');

    const formData = new FormData();
    formData.append('logo', fileInput.files[0]);

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/logo`, {
            method: 'POST',
            body: formData
        });
        const data = await res.json();
        if (data.success) {
            showToast('Logo uploadé ! ✅');
            loadSettings();
        } else {
            showToast(data.error || 'Erreur upload', 'error');
        }
    } catch (e) {
        showToast('Erreur de connexion', 'error');
    }
}

async function deleteLogo() {
    if (!confirm('Supprimer le logo ?')) return;
    await apiFetch(`${API}/api/pro/salon/${salonId}/logo`, { method: 'DELETE' });
    showToast('Logo supprimé');
    loadSettings();
}

// ---- Custom Domain ----
// ---- Hero Image Upload ----
async function uploadHeroImage() {
    const fileInput = document.getElementById('heroImageFile');
    if (!fileInput?.files[0]) return showToast('Sélectionnez une image', 'error');

    const formData = new FormData();
    formData.append('image', fileInput.files[0]);

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/hero-image`, {
            method: 'POST',
            body: formData
        });
        const data = await res.json();
        if (data.success) {
            showToast('Photo de fond enregistrée ✅');
            loadSettings();
        } else {
            showToast(data.error || 'Erreur upload', 'error');
        }
    } catch (e) {
        showToast('Erreur de connexion', 'error');
    }
}

async function deleteHeroImage() {
    if (!confirm('Supprimer la photo de fond du hero ?')) return;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/hero-image`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
            showToast('Photo de fond supprimée');
            loadSettings();
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

// ---- Gallery ----
async function uploadGalleryPhoto() {
    const fileInput = document.getElementById('galleryFile');
    if (!fileInput.files[0]) return showToast('Sélectionnez une image', 'error');

    const formData = new FormData();
    formData.append('image', fileInput.files[0]);
    formData.append('title', document.getElementById('galleryTitle').value || '');

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/gallery`, {
            method: 'POST',
            body: formData
        });
        const data = await res.json();
        if (data.success) {
            showToast('Photo ajoutée ! 📸');
            loadSettings();
        } else {
            showToast(data.error || 'Erreur upload', 'error');
        }
    } catch (e) {
        showToast('Erreur de connexion', 'error');
    }
}

async function deleteGalleryPhoto(photoId) {
    if (!confirm('Supprimer cette photo ?')) return;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/gallery/${photoId}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
            showToast('Photo supprimée');
            loadSettings();
        }
    } catch (e) { showToast('Erreur', 'error'); }
}

// ---- Testimonials ----
function showAddTestimonial(existing = null) {
    const isEdit = !!existing;
    const modal = document.getElementById('modal');
    modal.querySelector('.modal-header h3').textContent = isEdit ? 'Modifier l\'avis' : 'Ajouter un avis';
    modal.querySelector('.modal-body').innerHTML = `
        <div class="form-group">
            <label class="form-label">Nom du client</label>
            <input class="form-input form-input-full" id="tName" value="${esc(existing?.name || '')}" placeholder="Jean D.">
        </div>
        <div class="form-group">
            <label class="form-label">Avis / Témoignage</label>
            <textarea class="form-input form-input-full" id="tText" rows="3" placeholder="Un service exceptionnel...">${esc(existing?.text || '')}</textarea>
        </div>
        <div style="display:flex;gap:12px">
            <div class="form-group" style="flex:1">
                <label class="form-label">Étoiles</label>
                <select class="form-input form-input-full" id="tStars">
                    ${[5, 4, 3, 2, 1].map(n => `<option value="${esc(n)}" ${(existing?.stars || 5) === n ? 'selected' : ''}>${'★'.repeat(n)}${'☆'.repeat(5 - n)}</option>`).join('')}
                </select>
            </div>
            <div class="form-group" style="flex:1">
                <label class="form-label">Rôle / Description</label>
                <input class="form-input form-input-full" id="tRole" value="${esc(existing?.role || '')}" placeholder="Client régulier">
            </div>
        </div>
        <button class="btn btn-primary" style="width:100%;margin-top:12px" onclick="submitTestimonial('${existing?._id || ''}')">${isEdit ? '💾 Modifier' : '➕ Ajouter'}</button>
    `;
    modal.classList.add('active');
}

async function submitTestimonial(id) {
    const body = {
        name: document.getElementById('tName').value.trim(),
        text: document.getElementById('tText').value.trim(),
        stars: parseInt(document.getElementById('tStars').value),
        role: document.getElementById('tRole').value.trim() || 'Client',
    };
    if (!body.name || !body.text) return showToast('Remplissez le nom et l\'avis', 'error');

    try {
        const url = id ? `${API}/api/pro/salon/${salonId}/testimonials/${id}` : `${API}/api/pro/salon/${salonId}/testimonials`;
        const method = id ? 'PUT' : 'POST';
        const res = await apiFetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const data = await res.json();
        if (data.success) {
            closeModal();
            showToast(id ? 'Avis modifié ✅' : 'Avis ajouté ✅');
            loadSettings();
        } else {
            showToast(data.error || 'Erreur', 'error');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

function editTestimonial(id) {
    const t = (currentSalon.testimonials || []).find(t => t._id === id);
    if (t) showAddTestimonial(t);
}

async function deleteTestimonial(id) {
    if (!confirm('Supprimer cet avis ?')) return;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/testimonials/${id}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
            showToast('Avis supprimé');
            loadSettings();
        }
    } catch (e) { showToast('Erreur', 'error'); }
}

// ---- Utils ----
function openModal(title, bodyHtml, footerHtml) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modalFooter').innerHTML = footerHtml !== undefined
        ? footerHtml
        : `<button class="btn btn-ghost" onclick="closeModal()">Annuler</button>`;
    document.getElementById('modal').classList.add('active');
}

function closeModal() {
    document.getElementById('modal').classList.remove('active');
}

// Local calendar date (YYYY-MM-DD). toISOString() gives the UTC date, i.e.
// the previous day in Switzerland between midnight and 1-2 am.
function localYMD(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function todayStr() {
    return localYMD();
}

function statusLabel(status) {
    const map = { confirmed: 'Confirmé', pending: 'En attente', cancelled: 'Annulé', completed: 'Terminé', no_show: 'Absent' };
    return map[status] || status || 'Confirmé';
}

function showToast(msg, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}

// Enter key on login
document.getElementById('loginPassword').addEventListener('keydown', e => {
    if (e.key === 'Enter') doLogin();
});
document.getElementById('loginEmail').addEventListener('keydown', e => {
    if (e.key === 'Enter') doLogin();
});

// Magic Login & Persistent Session
document.addEventListener('DOMContentLoaded', () => {
    const magic = localStorage.getItem('magic_login');
    const sessionStr = localStorage.getItem('proSession');
    
    if (magic) {
        localStorage.removeItem('magic_login');
        try {
            const data = JSON.parse(magic);
            token = data.token;
            currentUser = data.user;
            salonId = data.user.salonId;
            currentSalon = data.salon;
            
            // Overwrite normal session with magic user
            localStorage.setItem('proSession', JSON.stringify({ token, user: currentUser, salonId, salon: currentSalon }));
            
            document.getElementById('loginScreen').style.display = 'none';
            document.getElementById('appScreen').style.display = 'flex';
            initApp();
        } catch (e) {
            console.error('Magic login failed', e);
        }
    } else if (sessionStr) {
        try {
            const data = JSON.parse(sessionStr);
            // Reject session si token expiré
            if (isTokenExpired(data.token)) {
                localStorage.removeItem('proSession');
                return; // reste sur l'écran de login
            }
            token = data.token;
            currentUser = data.user;
            salonId = data.user.salonId;
            currentSalon = data.salon;

            document.getElementById('loginScreen').style.display = 'none';
            document.getElementById('appScreen').style.display = 'flex';
            initApp();

            // Handle URL redirects
            const urlP = new URLSearchParams(window.location.search);
            if (urlP.get('sms_success') === '1') {
                window.history.replaceState({}, '', '/pro');
                setTimeout(() => { showPage('settings'); showToast('✅ Crédits SMS ajoutés !'); }, 500);
            } else if (urlP.get('sms_cancel') === '1') {
                window.history.replaceState({}, '', '/pro');
            } else if (urlP.get('stripe_connect') === 'success') {
                window.history.replaceState({}, '', '/pro');
                setTimeout(() => { showPage('settings'); showToast('✅ Stripe connecté ! Votre compte bancaire est lié.'); }, 500);
            } else if (urlP.get('stripe_connect') === 'refresh') {
                window.history.replaceState({}, '', '/pro');
                setTimeout(() => { showPage('settings'); showToast('Connexion Stripe à finaliser — relancez le processus.', 'error'); }, 500);
            }
        } catch (e) {
            console.error('Session restore failed', e);
            localStorage.removeItem('proSession');
        }
    }
});

// ============================================================
//  FORGOT / RESET PASSWORD
// ============================================================
function openForgotModal() {
    const m = document.getElementById('forgotModal');
    m.style.display = 'flex';
    document.getElementById('forgotEmail').value = '';
    setForgotMsg('', '');
    document.getElementById('forgotSubmitBtn').textContent = 'Envoyer le lien';
    document.getElementById('forgotSubmitBtn').disabled = false;
}
function closeForgotModal() {
    document.getElementById('forgotModal').style.display = 'none';
}

async function submitForgotPassword() {
    const email = (document.getElementById('forgotEmail').value || '').trim();
    const btn = document.getElementById('forgotSubmitBtn');
    if (!email) { setForgotMsg('Veuillez entrer votre email.', 'error'); return; }
    btn.textContent = 'Envoi…'; btn.disabled = true;
    try {
        await fetch('/api/pro/forgot-password', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
        });
        setForgotMsg('✅ Si un compte existe pour cet email, un lien vous a été envoyé. Vérifiez vos spams.', 'success');
        btn.textContent = 'Email envoyé';
    } catch {
        setForgotMsg('Erreur de connexion. Réessayez.', 'error');
        btn.textContent = 'Envoyer le lien'; btn.disabled = false;
    }
}

function setForgotMsg(msg, type) {
    const el = document.getElementById('forgotMsg');
    if (!msg) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.style.background = type === 'success' ? 'rgba(34,197,94,.1)' : 'rgba(239,68,68,.1)';
    el.style.border = type === 'success' ? '1px solid rgba(34,197,94,.3)' : '1px solid rgba(239,68,68,.3)';
    el.style.color = type === 'success' ? '#22c55e' : '#ef4444';
    el.textContent = msg;
}

async function submitResetPassword() {
    const password = document.getElementById('resetPassword').value || '';
    const confirm = document.getElementById('resetPasswordConfirm').value || '';
    const btn = document.getElementById('resetSubmitBtn');
    const urlToken = new URLSearchParams(window.location.search).get('reset_token');
    const msgEl = document.getElementById('resetMsg');

    if (password.length < 6) { setResetMsg('Minimum 6 caractères.', 'error'); return; }
    if (password !== confirm) { setResetMsg('Les mots de passe ne correspondent pas.', 'error'); return; }
    btn.textContent = 'Enregistrement…'; btn.disabled = true;
    try {
        const res = await fetch('/api/pro/reset-password', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: urlToken, password })
        });
        const data = await res.json();
        if (data.success) {
            setResetMsg('✅ Mot de passe modifié ! Redirection…', 'success');
            setTimeout(() => { window.history.replaceState({}, '', '/pro'); location.reload(); }, 2000);
        } else {
            setResetMsg(data.error || 'Lien invalide ou expiré.', 'error');
            btn.textContent = 'Enregistrer'; btn.disabled = false;
        }
    } catch {
        setResetMsg('Erreur de connexion. Réessayez.', 'error');
        btn.textContent = 'Enregistrer'; btn.disabled = false;
    }
}

function setResetMsg(msg, type) {
    const el = document.getElementById('resetMsg');
    el.style.display = 'block';
    el.style.background = type === 'success' ? 'rgba(34,197,94,.1)' : 'rgba(239,68,68,.1)';
    el.style.border = type === 'success' ? '1px solid rgba(34,197,94,.3)' : '1px solid rgba(239,68,68,.3)';
    el.style.color = type === 'success' ? '#22c55e' : '#ef4444';
    el.textContent = msg;
}

// ============================================================
//  PREMIUM — Multi-établissements
// ============================================================

async function loadMySalons() {
    const container = document.getElementById('branchesList');
    if (!container) return;

    // Vérification plan
    if (currentSalon?.subscription?.plan !== 'premium') {
        container.innerHTML = `
            <div class="card" style="text-align:center;padding:32px">
                <div style="font-size:2.5rem;margin-bottom:12px">🔒</div>
                <h3 style="margin-bottom:8px">Fonctionnalité Premium</h3>
                <p style="color:var(--text-muted);font-size:.9rem;margin-bottom:20px">
                    Gérez plusieurs établissements depuis un seul compte.<br>Disponible avec le plan Premium.
                </p>
                <a href="/saas/#pricing" target="_blank" class="btn btn-primary">Passer au Premium →</a>
            </div>`;
        return;
    }

    container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">⏳</div><div class="empty-state-text">Chargement...</div></div>';
    try {
        const res = await apiFetch(`${API}/api/pro/my-salons`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error);
        renderBranchesList(data.data);
    } catch (e) {
        container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">${e.message}</div></div>`;
    }
}

function renderBranchesList(salons) {
    const container = document.getElementById('branchesList');
    if (!container) return;

    container.innerHTML = `
        <div style="font-size:.83rem;color:var(--text-muted);margin-bottom:16px">
            ${salons.length} établissement${salons.length > 1 ? 's' : ''} — max 5 sur le plan Premium.
        </div>
        ${salons.map(s => `
            <div class="card" style="margin-bottom:12px">
                <div class="card-body" style="display:flex;align-items:center;gap:14px">
                    <div style="width:46px;height:46px;border-radius:12px;background:var(--bg-alt);display:flex;align-items:center;justify-content:center;font-size:1.3rem;flex-shrink:0;overflow:hidden">
                        ${s.logo ? `<img src="${s.logo}" style="width:100%;height:100%;object-fit:cover;border-radius:12px">` : '🏪'}
                    </div>
                    <div style="flex:1;min-width:0">
                        <div style="font-weight:600;font-size:.95rem">${esc(s.name)}</div>
                        <div style="font-size:.78rem;color:var(--text-muted)">/s/${s.slug}</div>
                    </div>
                    ${s.isPrimary ? '<span class="badge badge-success" style="flex-shrink:0;font-size:.72rem">Principal</span>' : ''}
                    ${String(s._id) === String(salonId)
                        ? '<span class="badge badge-pending" style="flex-shrink:0;font-size:.72rem">Actif</span>'
                        : `<button class="btn btn-outline btn-sm" style="flex-shrink:0" onclick="switchToSalon('${s._id}')">Basculer →</button>`
                    }
                </div>
            </div>
        `).join('')}
        <button class="btn btn-primary" style="width:100%;margin-top:8px" onclick="showCreateBranch()">
            + Ajouter un établissement
        </button>`;
}

async function switchToSalon(targetSalonId) {
    try {
        const res = await apiFetch(`${API}/api/pro/switch-salon`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ salonId: targetSalonId }),
        });
        const data = await res.json();
        if (!data.success) { showToast(data.error || 'Erreur', 'error'); return; }

        // Mise à jour session
        token = data.token;
        salonId = data.user.salonId;
        currentUser = data.user;
        currentSalon = data.salon;
        localStorage.setItem('proSession', JSON.stringify({ token, user: currentUser, salon: currentSalon }));

        // Mise à jour interface
        const name = currentSalon.name || 'Mon Salon';
        const words = name.split(' ');
        document.getElementById('sidebarSalonName').innerHTML = words[0] + (words.length > 1 ? ' <span>' + words.slice(1).join(' ') + '</span>' : '');
        showToast(`Basculé vers ${esc(currentSalon.name)} ✅`);
        showPage('dashboard');
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

function showCreateBranch() {
    openModal('Nouvel établissement', `
        <div class="form-group">
            <label class="form-label">Nom de l'établissement *</label>
            <input class="form-input form-input-full" id="branchName" placeholder="Ex: Salon de la Victoire - Lyon">
        </div>
        <div class="form-group">
            <label class="form-label">Adresse</label>
            <input class="form-input form-input-full" id="branchAddress" placeholder="12 Rue du Style, Lyon">
        </div>
        <div class="form-group">
            <label class="form-label">Téléphone</label>
            <input class="form-input form-input-full" id="branchPhone" placeholder="06 12 34 56 78" type="tel">
        </div>
    `, `<button class="btn btn-primary" onclick="createBranch()">Créer l'établissement</button>`);
}

async function createBranch() {
    const name = document.getElementById('branchName')?.value.trim();
    if (!name) { showToast('Nom requis', 'error'); return; }

    try {
        const res = await apiFetch(`${API}/api/pro/my-salons`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name,
                address: document.getElementById('branchAddress')?.value.trim() || '',
                phone: document.getElementById('branchPhone')?.value.trim() || '',
            }),
        });
        const data = await res.json();
        if (!data.success) { showToast(data.error || 'Erreur', 'error'); return; }
        closeModal();
        showToast(`Établissement "${esc(data.data.name)}" créé ✅`);
        loadMySalons();
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

// ============================================================
//  PREMIUM — Intégrations (iCal + Webhooks)
// ============================================================

async function loadIntegrations() {
    const container = document.getElementById('integrationsList');
    if (!container) return;

    if (currentSalon?.subscription?.plan !== 'premium') {
        container.innerHTML = `
            <div class="card" style="text-align:center;padding:32px">
                <div style="font-size:2.5rem;margin-bottom:12px">🔒</div>
                <h3 style="margin-bottom:8px">Fonctionnalité Premium</h3>
                <p style="color:var(--text-muted);font-size:.9rem;margin-bottom:20px">
                    Export calendrier iCal et webhooks sur événements.<br>Disponible avec le plan Premium.
                </p>
                <a href="/saas/#pricing" target="_blank" class="btn btn-primary">Passer au Premium →</a>
            </div>`;
        return;
    }

    container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">⏳</div><div class="empty-state-text">Chargement...</div></div>';

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/webhooks`);
        const data = await res.json();
        const webhooks = data.success ? data.data : [];
        renderIntegrations(webhooks);
    } catch (e) {
        renderIntegrations([]);
    }
}

function renderIntegrations(webhooks) {
    const container = document.getElementById('integrationsList');
    if (!container) return;

    container.innerHTML = `
        <!-- iCal Export -->
        <div class="card" style="margin-bottom:16px">
            <div class="card-header">
                <h3>📅 Export Calendrier (iCal)</h3>
            </div>
            <div class="card-body">
                <p style="font-size:.85rem;color:var(--text-muted);margin-bottom:16px">
                    Exportez tous vos rendez-vous au format iCal (.ics) compatible avec Google Calendar, Apple Calendar, Outlook.
                </p>
                <button class="btn btn-primary btn-sm" onclick="downloadIcal()">
                    ⬇️ Télécharger le fichier .ics
                </button>
                <div style="font-size:.75rem;color:var(--text-muted);margin-top:10px">
                    ⚠️ Ce lien nécessite d'être connecté. Pour un abonnement calendrier en temps réel, configurez un webhook.
                </div>
            </div>
        </div>

        <!-- Webhooks -->
        <div class="card">
            <div class="card-header">
                <h3>🔗 Webhooks</h3>
                <button class="btn btn-primary btn-sm" onclick="showAddWebhook()">+ Ajouter</button>
            </div>
            <div class="card-body">
                <p style="font-size:.83rem;color:var(--text-muted);margin-bottom:14px">
                    Recevez une requête HTTP POST vers votre URL à chaque événement. Maximum 5 webhooks.
                </p>
                <div style="font-size:.78rem;color:var(--text-muted);margin-bottom:14px;padding:10px 12px;background:var(--bg-alt);border-radius:8px;line-height:1.8">
                    <strong>Événements disponibles :</strong><br>
                    <code>booking.created</code> — Nouveau rendez-vous<br>
                    <code>booking.cancelled</code> — Annulation de RDV
                </div>
                <div id="webhooksList">
                    ${webhooks.length === 0
                        ? '<div style="color:var(--text-muted);font-size:.85rem;text-align:center;padding:16px">Aucun webhook configuré</div>'
                        : webhooks.map(w => `
                            <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border)">
                                <div style="flex:1;min-width:0">
                                    <div style="font-size:.85rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${w.url}</div>
                                    <div style="font-size:.75rem;color:var(--text-muted)">${(w.events||[]).join(', ')}</div>
                                </div>
                                <span class="badge ${w.active ? 'badge-success' : ''}" style="flex-shrink:0;font-size:.7rem">${w.active ? 'Actif' : 'Inactif'}</span>
                                <button class="btn btn-danger btn-sm" onclick="deleteWebhook('${w._id}')">🗑</button>
                            </div>
                        `).join('')
                    }
                </div>
            </div>
        </div>

        <!-- Marque blanche -->
        <div class="card" style="margin-top:16px">
            <div class="card-header"><h3>🏷 Marque blanche</h3></div>
            <div class="card-body">
                <p style="font-size:.85rem;color:var(--text-muted);margin-bottom:16px">
                    Masquez le badge "Propulsé par Kreno" sur votre site public.
                </p>
                <label style="display:flex;align-items:center;gap:10px;cursor:pointer;margin-bottom:14px">
                    <input type="checkbox" id="wlEnabled" ${currentSalon?.whiteLabel?.enabled ? 'checked' : ''} style="accent-color:var(--primary);width:16px;height:16px">
                    <span style="font-size:.9rem">Masquer le badge Kreno sur mon site</span>
                </label>
                <button class="btn btn-primary btn-sm" onclick="saveWhiteLabel()">Enregistrer</button>
            </div>
        </div>`;
}

function showAddWebhook() {
    openModal('Nouveau webhook', `
        <div class="form-group">
            <label class="form-label">URL de destination (HTTPS) *</label>
            <input class="form-input form-input-full" id="whUrl" placeholder="https://monapp.com/webhook" type="url">
        </div>
        <div class="form-group">
            <label class="form-label">Événements</label>
            <div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">
                <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
                    <input type="checkbox" id="evBookingCreated" checked style="accent-color:var(--primary)">
                    <span style="font-size:.88rem"><code>booking.created</code> — Nouveau RDV</span>
                </label>
                <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
                    <input type="checkbox" id="evBookingCancelled" style="accent-color:var(--primary)">
                    <span style="font-size:.88rem"><code>booking.cancelled</code> — Annulation</span>
                </label>
            </div>
        </div>
    `, `<button class="btn btn-primary" onclick="addWebhook()">Ajouter le webhook</button>`);
}

async function addWebhook() {
    const url = document.getElementById('whUrl')?.value.trim();
    if (!url || !url.startsWith('https://')) { showToast('URL HTTPS valide requise', 'error'); return; }

    const events = [];
    if (document.getElementById('evBookingCreated')?.checked) events.push('booking.created');
    if (document.getElementById('evBookingCancelled')?.checked) events.push('booking.cancelled');
    if (events.length === 0) { showToast('Sélectionnez au moins un événement', 'error'); return; }

    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/webhooks`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, events }),
        });
        const data = await res.json();
        if (!data.success) { showToast(data.error || 'Erreur', 'error'); return; }
        closeModal();
        showToast('Webhook ajouté ✅');
        loadIntegrations();
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

async function deleteWebhook(webhookId) {
    if (!confirm('Supprimer ce webhook ?')) return;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/webhooks/${webhookId}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) { showToast('Webhook supprimé'); loadIntegrations(); }
        else showToast(data.error || 'Erreur', 'error');
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

async function saveWhiteLabel() {
    const enabled = document.getElementById('wlEnabled')?.checked || false;
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/white-label`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled }),
        });
        const data = await res.json();
        if (data.success) {
            currentSalon = { ...currentSalon, whiteLabel: data.data.whiteLabel };
            showToast(enabled ? 'Badge Kreno masqué ✅' : 'Badge Kreno rétabli');
        } else {
            showToast(data.error || 'Erreur', 'error');
        }
    } catch (e) { showToast('Erreur de connexion', 'error'); }
}

async function downloadIcal() {
    try {
        const res = await apiFetch(`${API}/api/pro/salon/${salonId}/bookings/ical`);
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            showToast(err.error || 'Erreur export iCal', 'error');
            return;
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `rendez-vous-${salonId}.ics`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    } catch (e) { showToast('Erreur de téléchargement', 'error'); }
}

// Show reset modal if ?reset_token= in URL
(function checkResetToken() {
    const token = new URLSearchParams(window.location.search).get('reset_token');
    if (token) {
        window.addEventListener('DOMContentLoaded', () => {
            const m = document.getElementById('resetModal');
            if (m) m.style.display = 'flex';
        });
    }
})();
