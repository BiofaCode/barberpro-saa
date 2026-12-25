/* ============================================
   Kreno - SaaS Platform Server v2.0
   JSON DB (dev) → MongoDB (prod)
   ============================================ */

require('dotenv').config();
// All salons are in Switzerland: run on Swiss time (Render runs in UTC), so
// getHours() and 'YYYY-MM-DDTHH:MM' booking times are Swiss local time.
process.env.TZ = process.env.TZ || 'Europe/Zurich';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const { sendBookingConfirmation, sendOTPEmail, sendPasswordResetEmail, sendWelcomeEmail, sendLoyaltyWelcomeEmail, sendReminderEmail, sendCancellationConfirmation, sendCancellationAlertToOwner, sendRescheduleEmail, sendAdminNewSubscriptionEmail, sendReviewRequestEmail, sendEmployeeBookingNotification, sendReferralRewardEmail, sendPaymentFailedEmail, sendLoyaltyCardEmail, sendEmail } = require('./email');
const cloudinary = require('cloudinary').v2;
const webpush = require('web-push');
const { sendSMSConfirmation, sendSMSReminder, sendSMSCancellation, sendSMSReschedule, sendSMSOwnerNotification, sendSMSLoyaltyCard, SMS_PACKS, smsSenderName, isProtectedSenderName, senderNameFor } = require('./sms');
const { sendToSalon: sendFcmToSalon, init: initFcm } = require('./push');
initFcm(); // eager init so the log appears at startup
const { getCORSHeaders, SECURITY_HEADERS, getClientIP } = require('./lib/security');
const appleWallet = require('./lib/wallet/apple');
const googleWallet = require('./lib/wallet/google');
const { stampStripPng, iconPng, trimLogo } = require('./lib/wallet/image');
const qrcode = require('qrcode-generator');
const { PLANS: PLAN_PRICES, PLAN_CHF, monthlyPrice, planOf, planForAmount, statusFromStripe, hasBooking, mayUseLoyalty } = require('./lib/plans');
const loyaltyBrand = require('./lib/loyalty-brand');
const { cardTheme, normHex, CARD_STYLES } = require('./lib/wallet/theme');
const loyaltyPoints = require('./lib/loyalty-points');
const { intlPhone } = require('./lib/phone');
const { sameEmail } = require('./lib/email-match');
const { cardHistory, monthSummary, lastVisitAt } = require('./lib/loyalty-activity');
const { salonSeoHead } = require('./lib/salon-seo');
const siteThemes = require('./lib/site-themes');
const emailSettingsLib = require('./lib/email-settings');

// Configure Web Push (VAPID)
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(
        `mailto:${process.env.VAPID_EMAIL || 'info@osmodigital.ch'}`,
        process.env.VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY
    );
    console.log('🔔 Web Push (VAPID) configuré');
} else {
    console.warn('⚠️ VAPID keys manquantes — push notifications désactivées');
}

// Configure Cloudinary
if (process.env.CLOUDINARY_URL) {
    console.log('☁️ Cloudinary configuré via CLOUDINARY_URL');
} else if (process.env.CLOUDINARY_CLOUD_NAME) {
    cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET
    });
    console.log(`☁️ Cloudinary configuré pour le cloud: ${process.env.CLOUDINARY_CLOUD_NAME}`);
} else {
    console.log('⚠️ Cloudinary non configuré (les images seront stockées localement et perdues au redémarrage)');
}

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'kreno_dev_secret';
if (process.env.NODE_ENV === 'production' && JWT_SECRET === 'kreno_dev_secret') {
    console.error('🚨 CRITICAL: JWT_SECRET is using the default dev value in production! Set JWT_SECRET env variable.');
    process.exit(1);
}
const UPLOAD_DIR = path.join(__dirname, process.env.UPLOAD_DIR || 'uploads');

// ---- Performance Monitoring ----
const serverMetrics = {
    startTime: Date.now(),
    requestCount: 0,
    requestsByStatus: {},
    totalDuration: 0,
    avgDuration: 0
};

function logRequest(method, path, status, duration) {
    if (process.env.NODE_ENV === 'production') {
        console.log(`[${new Date().toISOString()}] ${method} ${path} - ${status} (${duration}ms)`);
    }
    // Track metrics
    serverMetrics.requestCount++;
    serverMetrics.requestsByStatus[status] = (serverMetrics.requestsByStatus[status] || 0) + 1;
    serverMetrics.totalDuration += duration;
    serverMetrics.avgDuration = Math.round(serverMetrics.totalDuration / serverMetrics.requestCount);
}

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---- Helpers ----
function slugify(text) {
    return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'salon';
}

async function makeUniqueSlug(name) {
    const base = slugify(name);
    let slug = base;
    let i = 2;
    while (await db.findSalonBySlug(slug)) {
        slug = `${base}-${i}`;
        i++;
    }
    return slug;
}

function escHtml(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function json(res, status, data, origin = '*') {
    const headers = {
        'Content-Type': 'application/json',
        ...getCORSHeaders(origin),
        ...SECURITY_HEADERS
    };
    res.writeHead(status, headers);
    res.end(JSON.stringify(data));

    // Track request timing for all successful JSON responses
    if (res.req && res.req.startTime) {
        const duration = Date.now() - res.req.startTime;
        logRequest(res.req.method, res.req.url, status, duration);
    }
}

// Track request timing (for non-JSON responses and logging)
function trackRequestTiming(req, status, duration) {
    logRequest(req.method, req.url, status, duration);
}

const MAX_BODY_SIZE = 512 * 1024; // 512 KB
function parseBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        let size = 0;
        req.on('data', c => {
            size += c.length;
            if (size > MAX_BODY_SIZE) {
                req.destroy();
                return reject(new Error('Request body too large'));
            }
            body += c;
        });
        req.on('end', () => {
            try { resolve(neutralizeMarkup(JSON.parse(body))); }
            catch { resolve({}); }
        });
        req.on('error', () => resolve({}));
    });
}

// Defense in depth against stored XSS: every text that reaches the server
// (client name, booking notes, salon name, review…) is later rendered by the
// pro portal, the admin console, e-mails and receipts. No field needs real
// HTML, so `<` and `>` are replaced by look-alike angle quotes at the door.
// Secrets are left untouched (a password may legitimately contain `<`).
const RAW_KEYS = /pass(word)?|token|secret|signature|^code$/i;
function neutralizeMarkup(value, key = '') {
    if (typeof value === 'string') {
        return RAW_KEYS.test(key) ? value : value.replace(/</g, '‹').replace(/>/g, '›');
    }
    if (Array.isArray(value)) return value.map(v => neutralizeMarkup(v, key));
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = neutralizeMarkup(v, k);
        return out;
    }
    return value;
}

const MAX_UPLOAD_SIZE = 10 * 1024 * 1024; // 10 MB
function parseMultipart(req) {
    return new Promise((resolve, reject) => {
        const contentType = req.headers['content-type'] || '';
        const boundaryMatch = contentType.match(/boundary=(.+)/);
        if (!boundaryMatch) return resolve({ fields: {}, fileBuffer: null, fileExt: null });

        const boundary = boundaryMatch[1];
        const chunks = [];
        let size = 0;
        req.on('data', c => {
            size += c.length;
            // Images only: refuse anything above 10 MB instead of buffering it all.
            if (size > MAX_UPLOAD_SIZE) {
                req.destroy();
                return reject(new Error('Request body too large'));
            }
            chunks.push(c);
        });
        req.on('end', () => {
            try {
                const buffer = Buffer.concat(chunks);
                const parts = buffer.toString('binary').split('--' + boundary).slice(1, -1);
                const fields = {};
                let fileBuffer = null;
                let fileExt = null;

                for (const part of parts) {
                    const headerEnd = part.indexOf('\r\n\r\n');
                    if (headerEnd === -1) continue;
                    const headers = part.substring(0, headerEnd);
                    const body = part.substring(headerEnd + 4).replace(/\r\n$/, '');

                    const nameMatch = headers.match(/name="([^"]+)"/);
                    const filenameMatch = headers.match(/filename="([^"]+)"/);

                    if (filenameMatch && nameMatch) {
                        fileExt = (path.extname(filenameMatch[1]) || '.jpg').toLowerCase();
                        fileBuffer = Buffer.from(body, 'binary');
                    } else if (nameMatch) {
                        fields[nameMatch[1]] = body.trim();
                    }
                }
                resolve({ fields, fileBuffer, fileExt });
            } catch (e) {
                console.error('Multipart parse error:', e.message);
                resolve({ fields: {}, fileBuffer: null, fileExt: null });
            }
        });
        req.on('error', () => resolve({ fields: {}, fileBuffer: null, fileExt: null }));
    });
}

// Upload buffer to Cloudinary (or fallback to local if not configured)
async function uploadImageBuffer(buffer, ext, folder = 'barbershop') {
    const allowedExts = ['.jpg', '.jpeg', '.png', '.webp'];
    if (!allowedExts.includes((ext || '').toLowerCase())) {
        throw new Error('Type de fichier non autorisé. Formats acceptés : JPG, PNG, WebP.');
    }
    return new Promise((resolve, reject) => {
        if (!process.env.CLOUDINARY_URL && !process.env.CLOUDINARY_CLOUD_NAME) {
            // Local fallback
            const fileName = `${folder}_${crypto.randomBytes(8).toString('hex')}${ext}`;
            const dest = path.join(UPLOAD_DIR, fileName);
            fs.writeFileSync(dest, buffer);
            return resolve(`/uploads/${fileName}`);
        }

        // Cloudinary upload
        try {
            const uploadStream = cloudinary.uploader.upload_stream(
                { folder: `kreno/${folder}` },
                (error, result) => {
                    if (error) {
                        console.error('Cloudinary upload error:', error);
                        return reject(error);
                    }
                    resolve(result.secure_url);
                }
            );
            uploadStream.end(buffer);
        } catch (err) {
            console.error('Cloudinary stream error:', err);
            reject(err);
        }
    });
}

function createToken(payload, expiresInDays = 30) {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({
        ...payload,
        iat: Date.now(),
        exp: Date.now() + expiresInDays * 24 * 60 * 60 * 1000,
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${sig}`;
}

// Check that the authenticated user owns (or has access to) the given salon
function verifySalonAccess(req, salonId) {
    const user = verifyToken(req);
    if (!user) return null;
    // Superadmin has access to all salons
    if (user.role === 'superadmin') return user;
    // Owners and employees must belong to the same salon
    if (String(user.salonId) === String(salonId)) return user;
    return null;
}

// A document fetched by an id taken from the URL (employee, client, booking,
// block…) must belong to the salon of the URL, otherwise a user of salon A
// could act on salon B's data by passing his own salonId + a foreign id.
function inSalon(doc, salonId, field = 'salon') {
    return !!doc && String(doc[field]) === String(salonId);
}

// Text from a request body: a JSON object such as {"$ne": ""} must never
// reach a Mongo filter or be stored where a string is expected.
function str(v, max = 500) {
    if (typeof v === 'string') return v.slice(0, max);
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return '';
}
// Name shown under a public review: "Sophie Dubois" -> "Sophie D."
// (a client's full name is personal data; the salon page is public).
function publicReviewName(name) {
    const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '';
    const first = words[0].charAt(0).toUpperCase() + words[0].slice(1);
    if (words.length === 1) return first;
    const initial = words[words.length - 1].charAt(0).toUpperCase();
    return initial ? `${first} ${initial}.` : first;
}
// Own-property lookup: "__proto__" / "constructor" are not plans or packs.
function pick(table, key) {
    return typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}
const HEX_COLOR = /^#[0-9a-fA-F]{3,8}$/;
const COLOR_KEYS = ['primaryColor', 'accentColor', 'textColor', 'backgroundColor'];
// Colours are written into style attributes by the portals: hex only.
function cleanBrandingColors(branding, previous = {}) {
    const out = { ...branding };
    for (const k of COLOR_KEYS) {
        // The app lets the user type a colour by hand: accept "ff66c4" as "#ff66c4".
        if (typeof out[k] === 'string' && /^[0-9a-fA-F]{6}$/.test(out[k].trim())) out[k] = '#' + out[k].trim();
        if (k in out && !(typeof out[k] === 'string' && HEX_COLOR.test(out[k]))) {
            if (previous[k] !== undefined) out[k] = previous[k]; else delete out[k];
        }
    }
    return out;
}
const isPlainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const YMD = /^\d{4}-\d{2}-\d{2}$/;
// Closed dates: [{ start, end, reason }]. A malformed value would break every
// public booking (the booking route iterates it).
function cleanClosedDates(list) {
    if (!Array.isArray(list) || list.length > 366) return null;
    const out = [];
    for (const cd of list) {
        if (!isPlainObject(cd) || !YMD.test(cd.start || '')) return null;
        const end = YMD.test(cd.end || '') ? cd.end : cd.start;
        if (end < cd.start) return null;
        out.push({ start: cd.start, end, reason: str(cd.reason, 200) });
    }
    return out;
}
const withoutPassword = doc => { const { password, ...rest } = doc || {}; return rest; };
// Client-supplied text fields of a booking, coerced to bounded strings.
const BOOKING_TEXT_FIELDS = { clientName: 120, clientEmail: 200, clientPhone: 40, notes: 1000, employeeId: 64, employeeName: 120, serviceName: 200 };
function cleanBookingText(body) {
    for (const [k, max] of Object.entries(BOOKING_TEXT_FIELDS)) {
        if (k in body) body[k] = k === 'serviceName' ? str(body[k], max) : str(body[k], max).trim();
    }
    // « Lea@Mail.ch » et « lea@mail.ch » sont la même personne (fiche client, « Mes rendez-vous »).
    if (body.clientEmail) body.clientEmail = body.clientEmail.toLowerCase();
    return body;
}

// Salon as sent to the pro portal / app: internal admin notes stay internal.
const isBasicPlan = salon => ['starter', 'fidelite'].includes(planOf(salon));

function proSalon(salon) {
    if (!salon) return salon;
    const { adminNotes, ...rest } = salon;
    return rest;
}

// Constant-time string comparison (secrets, signatures).
function safeEqual(a, b) {
    const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function verifyToken(req) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.split(' ')[1];
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return null;
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
        // Verify signature
        const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${parts[0]}.${parts[1]}`).digest('base64url');
        if (!safeEqual(sig, parts[2])) return null;
        // Reject tokens without expiry or past their expiry
        if (!payload.exp || Date.now() > payload.exp) return null;
        return payload;
    } catch { return null; }
}

// ---- Rate Limiter (in-memory) ----
const rateLimitMap = new Map();
function rateLimit(ip, key, maxRequests, windowMs) {
    const now = Date.now();
    const mapKey = `${ip}:${key}`;
    const entry = rateLimitMap.get(mapKey) || { count: 0, resetAt: now + windowMs };
    if (now > entry.resetAt) { entry.count = 0; entry.resetAt = now + windowMs; }
    entry.count++;
    rateLimitMap.set(mapKey, entry);
    return entry.count > maxRequests;
}
// Clean up old rate limit entries every 10 minutes
setInterval(() => {
    const now = Date.now();
    for (const [k, v] of rateLimitMap) { if (now > v.resetAt) rateLimitMap.delete(k); }
}, 10 * 60 * 1000);

// ---- Password Reset Tokens (in-memory, 1h TTL) ----
const resetTokens = new Map(); // token → { ownerId, email, expiry }
setInterval(() => {
    const now = Date.now();
    for (const [k, v] of resetTokens) { if (now > v.expiry) resetTokens.delete(k); }
}, 30 * 60 * 1000);

// ---- Pending payment cleanup: cancel stale bookings after 30 min ----
async function cancelStalePendingPayments() {
    try {
        const cutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
        const stale = await db.findBookings({ status: 'pending', paymentStatus: 'pending_payment' });
        let count = 0;
        for (const b of stale) {
            if (b.createdAt && b.createdAt < cutoff) {
                await db.updateBooking(b._id, { status: 'cancelled', paymentStatus: 'failed' });
                count++;
            }
        }
        if (count > 0) console.log(`🗑 ${count} RDV en attente de paiement annulés (timeout 30 min)`);
    } catch (e) { console.error('Pending cleanup error:', e.message); }
}
setInterval(cancelStalePendingPayments, 10 * 60 * 1000); // every 10 min
setTimeout(cancelStalePendingPayments, 60000); // once at startup after 1 min

// Senders answer { success: false } or { error } instead of throwing.
const sendFailed = r => !!r && (r.success === false || !!r.error);

// ---- Reminder Cron: run every hour ----
async function sendPendingReminders() {
    // Only send reminders between 08:00 and 20:00 to avoid waking clients at night
    const currentHour = new Date().getHours();
    if (currentHour < 8 || currentHour >= 20) return;

    try {
        const now = new Date();
        const tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate() + 1);
        const todayStr = localDateStr(now);
        const due = (await db.findBookings({ date: localDateStr(tomorrow), status: 'confirmed', reminderSent: { $ne: true } }))
            .map(b => ({ booking: b, sameDay: false }));
        // Catch-up: if the server was down/asleep the evening before (Render free
        // plan), remind today's bookings that were made before today and are
        // still >= 2 h away. Bookings made today already got their confirmation.
        const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
        const inTwoHours = now.getHours() * 60 + now.getMinutes() + 120;
        for (const b of await db.findBookings({ date: todayStr, status: 'confirmed', reminderSent: { $ne: true } })) {
            if (b.time && timeToMinutes(b.time) >= inTwoHours && b.createdAt && new Date(b.createdAt) < startOfToday) {
                due.push({ booking: b, sameDay: true });
            }
        }
        let failed = 0;
        for (const { booking, sameDay } of due) {
            const salon = await db.findSalonById(booking.salon);
            if (!salon) continue;
            const attempts = [];
            // Email reminder
            if (booking.clientEmail) attempts.push(sendReminderEmail(booking, salon, { sameDay }));
            // SMS reminder (if phone + credits + toggle on)
            if (smsSettingsOf(salon).clientReminder && booking.clientPhone) {
                attempts.push(sendPaidSMS(salon, () => sendSMSReminder(booking, salon, { sameDay })));
            }
            // Reminded as soon as one message left. Everything failed → not marked: the
            // next hourly run tries again (until 2 h before the appointment).
            const results = await Promise.all(attempts.map(a => Promise.resolve(a).catch(() => ({ success: false }))));
            if (results.length > 0 && results.every(sendFailed)) { failed++; continue; }
            await db.updateBooking(booking._id, { reminderSent: true });
        }
        if (due.length > failed) console.log(`⏰ Rappels envoyés: ${due.length - failed} RDV`);
        if (failed > 0) console.error(`⚠️ Rappels non envoyés, nouvel essai dans une heure: ${failed} RDV`);
    } catch(e) { console.error('Reminder cron error:', e.message); }
}
setInterval(sendPendingReminders, 60 * 60 * 1000);
// Run once at startup after a short delay
setTimeout(sendPendingReminders, 30000);

// ---- Review request cron: send ~2h after appointment ends ----
async function sendPendingReviewRequests() {
    const currentHour = new Date().getHours();
    if (currentHour < 10 || currentHour >= 21) return; // only during reasonable hours
    try {
        const now = new Date();
        const todayStr = localDateStr(now);
        const yesterdayStr = localDateStr(new Date(now - 86400000));
        // Check today + yesterday to catch late evening appointments
        const bookings = await db.findBookings({
            date: { $in: [todayStr, yesterdayStr] },
            // autoCompletePastBookings turns them 'completed' 2 min after the
            // end, long before this +2 h check: both must be accepted.
            status: { $in: ['confirmed', 'completed'] },
            reviewed: { $ne: true },
            reviewEmailSent: { $ne: true },
        });
        const baseUrl = `${process.env.BASE_URL || 'https://kreno.ch'}`;
        let sent = 0;
        for (const booking of bookings) {
            if (!booking.clientEmail || !booking.time) continue;
            // Parse appointment datetime
            const [hh, mm] = (booking.time || '00:00').split(':').map(Number);
            const apptStart = new Date(`${booking.date}T${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}:00`);
            const apptEnd = new Date(apptStart.getTime() + (booking.duration || 30) * 60000);
            const twoHoursAfter = new Date(apptEnd.getTime() + 2 * 3600000);
            if (now < twoHoursAfter) continue; // appointment not done + 2h yet
            const salon = await db.findSalonById(booking.salon);
            if (!salon) continue;
            // Lien d'avis Google renseigné par le salon → le bouton y mène directement.
            const googleUrl = emailSettingsLib.emailSettingsOf(salon).googleReviewUrl;
            const reviewUrl = googleUrl || (booking.cancelToken
                ? `${baseUrl}/review/${booking._id}?t=${booking.cancelToken}`
                : `${baseUrl}/review/${booking._id}`);
            if (sendFailed(await sendReviewRequestEmail(booking, salon, reviewUrl, { google: !!googleUrl }))) continue;
            await db.updateBooking(booking._id, { reviewEmailSent: true });
            sent++;
        }
        if (sent > 0) console.log(`⭐ Emails demande d'avis envoyés: ${sent}`);
    } catch (e) { console.error('Review request cron error:', e.message); }
}
setInterval(sendPendingReviewRequests, 60 * 60 * 1000); // every hour
setTimeout(sendPendingReviewRequests, 90000); // startup check after 1.5 min

// ---- Auto-complete past bookings: confirmed/in_progress → completed ----
async function autoCompletePastBookings() {
    try {
        const now = new Date();
        const todayStr = localDateStr(now);
        const yesterdayStr = localDateStr(new Date(now - 86400000));
        const bookings = await db.findBookings({
            date: { $in: [todayStr, yesterdayStr] },
            status: { $in: ['confirmed', 'in_progress'] },
        });
        let count = 0;
        for (const b of bookings) {
            if (!b.time) continue;
            const [hh, mm] = b.time.split(':').map(Number);
            const apptEnd = new Date(`${b.date}T${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}:00`);
            apptEnd.setMinutes(apptEnd.getMinutes() + (b.duration || 30) + 2); // +2 min buffer
            if (now > apptEnd) {
                await db.updateBooking(b._id, { status: 'completed' });
                walletRefresh(b.client);
                count++;
            }
        }
        if (count > 0) console.log(`✅ RDV auto-complétés: ${count}`);
    } catch (e) { console.error('Auto-complete cron error:', e.message); }
}
setInterval(autoCompletePastBookings, 5 * 60 * 1000); // every 5 min
setTimeout(autoCompletePastBookings, 60000); // startup check after 1 min

// ---- Daily 8am push reminder (FCM mobile) ----
const dailyPushSentFor = new Set(); // 'YYYY-MM-DD' guard against double-firing
async function sendDailyPushReminder() {
    if (new Date().getHours() !== 8) return;
    const today = localDateStr();
    if (dailyPushSentFor.has(today)) return;
    dailyPushSentFor.add(today);
    // Keep set bounded
    if (dailyPushSentFor.size > 30) {
        const oldest = [...dailyPushSentFor].sort()[0];
        dailyPushSentFor.delete(oldest);
    }
    try {
        const todayBookings = await db.findBookings({ date: today, status: { $ne: 'cancelled' } });
        const bySalon = todayBookings.reduce((acc, b) => {
            acc[b.salon] = (acc[b.salon] || 0) + 1;
            return acc;
        }, {});
        let salonsNotified = 0;
        for (const [salonId, count] of Object.entries(bySalon)) {
            const body = count === 1 ? '1 rendez-vous aujourd\'hui' : `${count} rendez-vous aujourd'hui`;
            sendFcmToSalon(salonId, {
                title: 'Bonjour ☀️',
                body,
                data: { type: 'daily_reminder', count: String(count) },
            }).catch(err => console.error('FCM daily reminder error:', err.message));
            salonsNotified++;
        }
        if (salonsNotified > 0) console.log(`☀️ Rappel quotidien push envoyé à ${salonsNotified} salons`);
    } catch (e) { console.error('Daily push reminder error:', e.message); }
}
setInterval(sendDailyPushReminder, 15 * 60 * 1000); // check every 15 min
setTimeout(sendDailyPushReminder, 120000); // first check 2 min after startup

// ---- Booking conflict helpers ----
function timeToMinutes(t) {
    if (!t || typeof t !== 'string') return 0;
    const [h, m] = t.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
}

// Local (Swiss) calendar date, YYYY-MM-DD. toISOString() gives the UTC date,
// which is still "yesterday" between 00:00 and 01:00/02:00 in Switzerland.
function localDateStr(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// "2026-11-12" -> "jeu. 12 nov." for push notifications shown on the owner's phone.
function pushDate(ymd) {
    const d = new Date(`${ymd}T12:00:00`);
    return isNaN(d) ? ymd : d.toLocaleDateString('fr-CH', { weekday: 'short', day: 'numeric', month: 'short' });
}

// ---- Online booking grid (website/js/slots.js) ----
// slotInterval: how often a start time is offered; minGap: smallest hole allowed
// between two bookings (0 = no rule). Defaults keep the historical 30-min grid.
const SLOT_INTERVALS = [5, 10, 15, 20, 30, 45, 60];
const MIN_GAPS = [0, 10, 15, 20, 30, 45, 60];
// maxAdvanceDays: how far ahead clients can book online (0 = no limit, the
// historical behaviour). The salon itself can still book any date in the app.
const MAX_ADVANCE_DAYS = [0, 7, 14, 21, 30, 45, 60, 90, 120, 180, 365];
const BOOKING_DEFAULTS = { slotInterval: 30, minGap: 0, maxAdvanceDays: 0 };
function bookingSettingsOf(salon) {
    return { ...BOOKING_DEFAULTS, ...((salon && salon.bookingSettings) || {}) };
}
// Last date clients can book online (YYYY-MM-DD), or null when there is no limit.
function lastBookableDate(salon, now = new Date()) {
    const n = Number(bookingSettingsOf(salon).maxAdvanceDays) || 0;
    if (n <= 0) return null;
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
    return localDateStr(d);
}
function frLongDate(ymd) {
    const d = new Date(`${ymd}T12:00:00`);
    return isNaN(d) ? ymd : d.toLocaleDateString('fr-CH', { day: 'numeric', month: 'long', year: 'numeric' });
}

// ---- SMS (paid with the salon's prepaid credits) ----
// Defaults: only the D-1 reminder is on. Confirmation, reschedule and
// cancellation go by email (free); SMS for those are opt-in.
const SMS_DEFAULTS = { clientConfirmation: false, clientReminder: true, ownerNotification: false, ownerPhone: '', senderName: '' };
function smsSettingsOf(salon) {
    return { ...SMS_DEFAULTS, ...(salon?.smsSettings || {}) };
}
// Every SMS goes through here, the owner alert included: one credit is
// reserved atomically BEFORE sending and refunded if the send fails, so an
// SMS is never sent without a credit paid for it. Fire-and-forget.
// Resolves to the sender's answer; never rejects (most callers don't wait for it).
function sendPaidSMS(salon, send) {
    return (async () => {
        if (!(await db.consumeSmsCredit(salon._id))) return { success: false, reason: 'no_credit' };
        let r;
        try { r = await send(); } catch (e) { r = { success: false, error: e.message }; }
        if (!r || !r.success || r.test) await db.refundSmsCredit(salon._id);
        return r;
    })().catch(e => { console.error('SMS error:', e.message); return { success: false, error: e.message }; });
}

// ---- Opening hours (mirror of website/js/app.js isDayClosed/getOpenHours) ----
// Bookable staff as shown on the public page: owners first (hours fall back
// to the salon's), then active employees.
async function bookableStaff(salon) {
    const [allEmployees, owners] = await Promise.all([
        db.findEmployees({ salon: String(salon._id) }),
        db.findOwners({ salon: String(salon._id) })
    ]);
    return [
        ...owners.filter(o => o.active !== false).map(o => ({
            _id: o._id, name: o.name, specialties: o.specialties || [],
            // {} (never edited) = no own hours: the page would show every day closed
            hours: hasHours(o.hours) ? o.hours : (salon.hours || null), isOwner: true
        })),
        ...allEmployees.filter(e => e.active !== false)
            .map(e => ({ _id: e._id, name: e.name, specialties: e.specialties, hours: e.hours }))
    ];
}
const WEEKDAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const hasHours = h => !!h && typeof h === 'object' && Object.keys(h).length > 0;
// Day entry → { open, close } or null when closed. Both stored formats:
// { open: bool, openTime, closeTime } (pro portal / app) and { open: 'HH:MM', close }.
function dayWindow(h) {
    if (!h) return null;
    if (typeof h.open === 'boolean') return h.open ? { open: h.openTime || '09:00', close: h.closeTime || '19:00' } : null;
    return h.open ? { open: h.open, close: h.close || '19:00' } : null;
}
// Optional break inside a day (lunch): { breakStart: 'HH:MM', breakEnd: 'HH:MM' } on the day entry.
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
function dayBreak(h) {
    if (!h || !HHMM.test(h.breakStart || '') || !HHMM.test(h.breakEnd || '')) return null;
    return timeToMinutes(h.breakEnd) > timeToMinutes(h.breakStart) ? { start: h.breakStart, end: h.breakEnd } : null;
}
// ---- Exceptional openings (salon.openDates) ----
// One date open with its own hours although that weekday is normally closed
// (or open with other hours), without touching the weekly schedule. Stored in
// the same shape as a day of `hours`: { date, open: true, openTime, closeTime,
// breakStart?, breakEnd?, reason }. It applies to the whole salon (every staff
// member). A closed date (closedDates) on the same day still wins.
function cleanOpenDates(list) {
    if (!Array.isArray(list) || list.length > 366) return null;
    const byDate = new Map();
    for (const od of list) {
        if (!isPlainObject(od) || !YMD.test(od.date || '')) return null;
        if (!HHMM.test(od.openTime || '') || !HHMM.test(od.closeTime || '')) return null;
        const o = timeToMinutes(od.openTime), c = timeToMinutes(od.closeTime);
        if (c <= o) return null;
        const e = { date: od.date, open: true, openTime: od.openTime, closeTime: od.closeTime, reason: str(od.reason, 200) };
        const b = dayBreak(od);
        if (b && timeToMinutes(b.start) >= o && timeToMinutes(b.end) <= c) { e.breakStart = b.start; e.breakEnd = b.end; }
        byDate.set(od.date, e); // one opening per date: the last one sent wins
    }
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}
const isClosedDate = (salon, date) => (salon.closedDates || []).some(cd => cd && date >= cd.start && date <= cd.end);
const openDateOf = (salon, date) => (salon.openDates || []).find(od => od && od.date === date) || null;
// Day entry that applies on a date: the exceptional opening, else the weekly
// hours of the staff member / salon. `configured` false = no hours at all.
function dayHoursOn(salon, staff, date) {
    const od = openDateOf(salon, date);
    if (od) return { configured: true, day: od };
    const hours = hoursFor(salon, staff);
    if (!hours) return { configured: false, day: null };
    return { configured: true, day: hours[WEEKDAYS_FR[new Date(`${date}T12:00:00`).getDay()]] };
}
// Saving hours: a day sent WITHOUT break keys keeps its current break (apps
// installed before the break existed would otherwise wipe it on every save).
// breakStart: null (or '') removes it; an invalid break is dropped.
function mergeBreaks(incoming, current) {
    const out = {};
    for (const [day, h] of Object.entries(incoming)) {
        if (!isPlainObject(h)) { out[day] = h; continue; }
        const d = { ...h };
        if (!('breakStart' in d) && !('breakEnd' in d) && current && current[day] && dayBreak(current[day])) {
            d.breakStart = current[day].breakStart;
            d.breakEnd = current[day].breakEnd;
        }
        if (!dayBreak(d)) { delete d.breakStart; delete d.breakEnd; }
        out[day] = d;
    }
    return out;
}
// Hours that apply to a staff member: their own, else the salon's (null = none configured).
function hoursFor(salon, staff) {
    return staff && hasHours(staff.hours) ? staff.hours : (hasHours(salon.hours) ? salon.hours : null);
}
// Public booking: 'closed' (day without hours), 'hours' (outside the window), 'break' (during the break) or null.
// The staff member's own hours win, else the salon's. No hours configured at
// all → nothing enforced (the page then offers 09:00-19:00 anyway).
function openingHoursError(salon, staff, date, time, duration) {
    const { configured, day } = dayHoursOn(salon, staff, date);
    if (!configured) return null;
    const w = dayWindow(day);
    if (!w) return 'closed';
    const start = timeToMinutes(time);
    if (start < timeToMinutes(w.open) || start + duration > timeToMinutes(w.close)) return 'hours';
    const b = dayBreak(day);
    if (b && start < timeToMinutes(b.end) && start + duration > timeToMinutes(b.start)) return 'break';
    return null;
}
// Checks shared by the public booking routes, run once the service duration is
// known: past time today, unknown staff member, weekday closed, outside hours.
async function publicSlotError(salon, body, duration) {
    const last = lastBookableDate(salon);
    if (last && body.date > last) return `Les réservations en ligne sont ouvertes jusqu'au ${frLongDate(last)}`;
    const now = new Date();
    if (body.date === localDateStr(now) && timeToMinutes(body.time) < now.getHours() * 60 + now.getMinutes()) {
        return 'Impossible de réserver dans le passé';
    }
    const staffList = await bookableStaff(salon);
    let staff = null;
    if (body.employeeId) {
        staff = staffList.find(s => String(s._id) === String(body.employeeId));
        if (!staff) return 'Prestataire introuvable';
    }
    const err = openingHoursError(salon, staff, body.date, body.time, duration);
    if (err === 'closed') return 'Le salon est fermé ce jour-là';
    if (err === 'break') return 'Cet horaire tombe pendant la pause';
    if (err === 'hours') return 'Cet horaire est en dehors des heures d\'ouverture';
    return null;
}

// ---- Free start times of a day: ONE calculation for the public site and the app ----
// Same rules as hasConflict + openingHoursError (bookings, blocks, break, hours,
// closed days), then website/js/slots.js for the grid (salon's interval + minGap).
// `slots`: the times to offer. `others`: remaining free times every 15 min that
// break the "no small hole" rule — the app shows them apart, for exceptions.
const { computeSlots } = require('./website/js/slots.js');
async function daySlots(salon, opts) {
    const { date } = opts;
    if (!YMD.test(date || '') || !openWindowOn(salon, opts.staff, date)) return { closed: true, slots: [], others: [] };
    const [bookings, blocks] = await Promise.all([
        db.findBookings({ salon: salon._id, date, status: { $in: BUSY_STATUSES } }),
        db.findBlocks({ salonId: salon._id, date }),
    ]);
    return daySlotsFrom(salon, { ...opts, bookings, blocks });
}
// Opening window of a date ({ open, close }), or null when the salon is closed.
function openWindowOn(salon, staff, date) {
    if (isClosedDate(salon, date)) return null;
    const { configured, day } = dayHoursOn(salon, staff, date);
    return configured ? dayWindow(day) : { open: '09:00', close: '19:00' };
}
// The calculation itself, on that day's bookings and blocks already loaded.
function daySlotsFrom(salon, { date, duration, employeeId = null, staff = null, excludeId = null, nowMin, bookings, blocks }) {
    const win = openWindowOn(salon, staff, date);
    if (!win) return { closed: true, slots: [], others: [] };

    const sameStaff = other => !employeeId || !other || String(other) === String(employeeId);
    const busy = [
        ...bookings.filter(b => String(b._id) !== String(excludeId) && sameStaff(b.employeeId))
            .map(b => ({ start: b.time, duration: b.duration || 30 })),
        ...blocks.filter(bl => sameStaff(bl.employeeId))
            .map(bl => ({ start: bl.startTime, duration: timeToMinutes(bl.endTime) - timeToMinutes(bl.startTime) })),
    ];
    const brk = dayBreak(dayHoursOn(salon, staff, date).day);
    if (brk) busy.push({ start: brk.start, duration: timeToMinutes(brk.end) - timeToMinutes(brk.start) });

    if (nowMin === undefined) {
        const now = new Date();
        nowMin = date === localDateStr(now) ? now.getHours() * 60 + now.getMinutes() : null;
    }
    if (date < localDateStr()) return { closed: false, slots: [], others: [] };
    const bs = bookingSettingsOf(salon);
    const base = { open: win.open, close: win.close, duration: Math.max(5, Number(duration) || 30), busy, nowMin };
    const slots = computeSlots({ ...base, interval: bs.slotInterval, minGap: bs.minGap });
    const all = computeSlots({ ...base, interval: Math.min(15, bs.slotInterval), minGap: 0 });
    return { closed: false, slots, others: all.filter(t => !slots.includes(t)) };
}
// Days of a month (YYYY-MM) that are open but have no start time left to offer
// online. Two queries for the whole month, then the same calculation per day.
async function fullDaysOf(salon, { month, duration, employeeId = null, staff = null }) {
    const [y, m] = month.split('-').map(Number);
    const today = localDateStr();
    const last = lastBookableDate(salon);
    const days = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
        .filter(d => d >= today && (!last || d <= last));
    if (!days.length) return [];
    const range = { $gte: days[0], $lte: days[days.length - 1] };
    const [bookings, blocks] = await Promise.all([
        db.findBookings({ salon: salon._id, date: range, status: { $in: BUSY_STATUSES } }),
        db.findBlocks({ salonId: salon._id, date: range }),
    ]);
    return days.filter(date => {
        const r = daySlotsFrom(salon, {
            date, duration, employeeId, staff,
            bookings: bookings.filter(b => b.date === date),
            blocks: blocks.filter(b => b.date === date),
        });
        return !r.closed && r.slots.length === 0;
    });
}

// Statuses that occupy their time slot. « En cours » counts: the chair is taken.
const BUSY_STATUSES = ['confirmed', 'pending', 'in_progress'];

// "Is this slot free?" and the write that follows must not interleave with another
// booking of the same salon: without this, requests arriving together all see the
// slot free and all get it. In memory: enough while the site runs on one instance.
const salonLocks = new Map();
function withSalonLock(salonId, fn) {
    const key = String(salonId);
    const run = (salonLocks.get(key) || Promise.resolve()).then(fn);
    const tail = run.catch(() => {});
    salonLocks.set(key, tail);
    tail.then(() => { if (salonLocks.get(key) === tail) salonLocks.delete(key); });
    return run;
}

async function hasConflict(salonId, employeeId, date, time, duration, excludeId = null) {
    if (!date || !time) return false;
    const existing = await db.findBookings({ salon: salonId, date, status: { $in: BUSY_STATUSES } });
    const start = timeToMinutes(time);
    const end = start + (duration || 30);
    for (const b of existing) {
        if (excludeId && String(b._id) === String(excludeId)) continue;
        // Skip if both have different specific employees assigned
        if (employeeId && b.employeeId && String(employeeId) !== String(b.employeeId)) continue;
        const bStart = timeToMinutes(b.time);
        const bEnd = bStart + (b.duration || 30);
        if (start < bEnd && end > bStart) return true;
    }
    // Also check blocks
    const blocks = await db.findBlocks({ salonId, date });
    for (const bl of blocks) {
        if (employeeId && bl.employeeId && String(employeeId) !== String(bl.employeeId)) continue;
        const bStart = timeToMinutes(bl.startTime);
        const bEnd = timeToMinutes(bl.endTime);
        if (start < bEnd && end > bStart) return true;
    }
    return false;
}

// ---- Routing ----
const routes = [];
function route(method, pattern, handler) {
    const regex = new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$');
    const paramCount = (pattern.match(/:\w+/g) || []).length;
    routes.push({ method, regex, handler, paramCount });
}

// ==========================
//  SUPER ADMIN API
// ==========================

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
    console.error('🚨 CRITICAL: ADMIN_PASSWORD environment variable is not set! Server cannot start safely.');
    process.exit(1);
}

route('POST', '/api/admin/login', async (req, res) => {
    const ip = getClientIP(req);
    if (rateLimit(ip, 'admin_login', 10, 15 * 60 * 1000)) { // 10 attempts per 15 min per IP
        return json(res, 429, { success: false, error: 'Trop de tentatives de connexion. Réessayez dans 15 minutes.' });
    }
    const body = await parseBody(req);
    if (!body.password || !safeEqual(body.password, ADMIN_PASSWORD)) {
        return json(res, 401, { success: false, error: 'Mot de passe incorrect' });
    }
    const token = createToken({ role: 'superadmin' });
    json(res, 200, { success: true, token });
});

// "Ajouter au calendrier" (website/js/app.js): a real .ics file served over HTTP
// (data: URLs are blocked in the embed iframe and by iOS Safari).
// Built only from the stored booking + salon, and only with the booking's secret
// token (same as the cancel link): a URL can't make kreno.ch serve arbitrary text.
route('GET', '/api/bookings/:bookingId/ics', async (req, res, params) => {
    const token = new URL(req.url, 'http://localhost').searchParams.get('token') || '';
    let booking = null;
    try { booking = await db.findBookingById(params.bookingId); } catch (e) { booking = null; }
    // safeEqual compares byte lengths first: timingSafeEqual throws on a
    // same-length string with multi-byte characters.
    const ok = booking && booking.cancelToken && safeEqual(token, booking.cancelToken);
    if (!ok) return json(res, 404, { success: false, error: 'Rendez-vous introuvable' });
    const salon = await db.findSalonById(booking.salon);
    // Server runs in Europe/Zurich (TZ set at boot): local date + time = salon time.
    const start = new Date(`${booking.date}T${booking.time}:00`);
    if (isNaN(start)) return json(res, 404, { success: false, error: 'Rendez-vous introuvable' });
    const end = new Date(start.getTime() + (Number(booking.duration) || 30) * 60000);
    const clean = v => String(v || '').slice(0, 300)
        .replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1');
    const utc = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const salonName = salon?.name || 'Rendez-vous';
    const ics = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kreno//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:${booking._id}@kreno.ch`,
        `DTSTAMP:${utc(new Date())}`,
        `DTSTART:${utc(start)}`, `DTEND:${utc(end)}`,
        `SUMMARY:${clean(`${booking.serviceName || 'Rendez-vous'} - ${salonName}`)}`,
        booking.employeeName ? `DESCRIPTION:${clean(`Avec ${booking.employeeName}`)}` : '',
        `LOCATION:${clean([salonName, salon?.address].filter(Boolean).join(', '))}`,
        'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', 'DESCRIPTION:Rappel', 'END:VALARM',
        'END:VEVENT', 'END:VCALENDAR',
    ].filter(Boolean).join('\r\n');
    res.writeHead(200, {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'attachment; filename="rendez-vous.ics"',
        'Cache-Control': 'no-store',
    });
    res.end(ics);
});

route('GET', '/api/health', async (req, res) => {
    json(res, 200, { status: 'ok', ts: Date.now() });
});

route('GET', '/api/metrics', async (req, res) => {
    // Admin only: memory and traffic figures help an attacker plan a DoS.
    const user = verifyToken(req);
    if (!user || user.role !== 'superadmin') return json(res, 401, { success: false, error: 'Accès non autorisé' });
    json(res, 200, {
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        timestamp: new Date().toISOString(),
        environment: process.env.NODE_ENV || 'development',
        requests: {
            total: serverMetrics.requestCount,
            byStatus: serverMetrics.requestsByStatus,
            avgDuration: serverMetrics.avgDuration
        }
    });
});

// POST /api/contact — Contact form from landing page
route('POST', '/api/contact', async (req, res) => {
    // Anti-spam: the form sends a real e-mail each time.
    if (rateLimit(getClientIP(req), 'contact', 5, 60 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Trop de messages. Réessayez plus tard.' });
    }
    const body = await parseBody(req);
    const { name, email, salon, message } = body;
    if (!name || !email || !message) return json(res, 400, { success: false, error: 'Champs requis manquants' });

    // Send email notification
    try {
        await sendEmail({
            to: process.env.CONTACT_EMAIL || process.env.RESEND_FROM_EMAIL || 'info@kreno.ch',
            subject: `[Kreno Contact] ${name} — ${salon || 'Sans salon'}`,
            html: `<p><strong>Nom:</strong> ${escHtml(name)}</p><p><strong>Email:</strong> ${escHtml(email)}</p><p><strong>Salon:</strong> ${escHtml(salon || '—')}</p><p><strong>Message:</strong></p><p>${escHtml(message).replace(/\n/g, '<br>')}</p>`,
        });
    } catch (e) {
        console.error('Contact email error:', e);
    }
    json(res, 200, { success: true });
});

// robots.txt and sitemap.xml always name the public domain (not the Host
// header: the same server also answers on barberpro-saa.onrender.com).
// These two routes are not under /api/: the static file handler calls them
// (see "robots.txt / sitemap.xml" in createServer), otherwise stale files in website/ were served.
const SITE_URL = (process.env.BASE_URL || 'https://kreno.ch').replace(/\/+$/, '');
route('GET', '/robots.txt', async (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    res.end([
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /pro/',
        'Disallow: /admin/',
        'Disallow: /uploads/',
        '',
        `Sitemap: ${SITE_URL}/sitemap.xml`,
        '',
    ].join('\n'));
});

// Dynamic sitemap.xml — generated from active salons in DB
route('GET', '/sitemap.xml', async (req, res) => {
    try {
        const baseUrl = SITE_URL;
        const salons = await db.findSalons({ active: true });

        const staticUrls = [
            `<url><loc>${baseUrl}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>`,
            `<url><loc>${baseUrl}/faq</loc><changefreq>monthly</changefreq><priority>0.5</priority></url>`,
        ];

        const salonUrls = salons.filter(s => s.slug && !s.demoSeed && !s.hideFromSearch && hasBooking(s)).map(s =>
            `<url><loc>${baseUrl}/s/${encodeURIComponent(s.slug)}</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`
        );

        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...staticUrls, ...salonUrls].join('\n')}
</urlset>`;

        res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
        res.end(xml);
    } catch (err) {
        res.writeHead(500); res.end('Error generating sitemap');
    }
});

route('GET', '/api/admin/stats', async (req, res) => {
    const totalSalons = await db.countSalons();
    const totalOwners = await db.countOwners();
    const totalEmployees = await db.countEmployees();
    const totalBookings = await db.countAllBookings();
    const totalClients = await db.countAllClients();
    const salons = await db.findSalons();
    const revenueEstimate = salons.reduce((sum, s) => sum + monthlyPrice(s), 0);
    json(res, 200, { success: true, data: { totalSalons, totalOwners, totalEmployees, totalBookings, totalClients, revenueEstimate: revenueEstimate.toFixed(2) } });
});

route('GET', '/api/admin/salons', async (req, res) => {
    const salons = await db.findSalons();
    const result = [];
    for (const salon of salons) {
        const owner = await db.findOwnerBySalon(salon._id);
        const empCount = await db.countEmployees({ salon: salon._id });
        const bookCount = await db.countBookings({ salon: salon._id });
        const clientCount = await db.countClients({ salon: salon._id });
        result.push({
            ...salon,
            subscription: { ...(salon.subscription || {}), price: monthlyPrice(salon) },
            owner: owner ? db.ownerToJSON(owner) : null,
            stats: { employees: empCount, bookings: bookCount, clients: clientCount }
        });
    }
    json(res, 200, { success: true, data: result });
});

route('POST', '/api/admin/salons', async (req, res) => {
    const body = await parseBody(req);
    if (!body.name || !String(body.name).trim()) {
        return json(res, 400, { success: false, error: 'Nom du salon requis' });
    }
    // Two owners with the same e-mail would make one of them unable to log in.
    const ownerEmail = String(body.ownerEmail || '').trim();
    if (ownerEmail && await db.findOwnerByEmail(ownerEmail)) {
        return json(res, 409, { success: false, error: 'Un compte existe déjà avec cet e-mail' });
    }
    const slug = await makeUniqueSlug(body.name || 'salon');

    const tpl = pick(SECTOR_TEMPLATES, body.sector) || SECTOR_TEMPLATES.autre;
    const sectorServices = tpl.services.map(s => ({
        _id: crypto.randomBytes(12).toString('hex'), ...s, description: '', active: true,
    }));

    const salon = await db.createSalon({
        slug,
        name: body.name,
        description: body.description || '',
        address: body.address || '',
        phone: body.phone || '',
        email: body.email || '',
        logo: '',
        sector: body.sector || 'autre',
        branding: {
            primaryColor:    tpl.primaryColor,
            accentColor:     tpl.accentColor,
            backgroundColor: tpl.backgroundColor,
            textColor:       tpl.textColor,
            heroTitle:       `Bienvenue chez ${body.name}`,
            heroSubtitle:    tpl.heroSubtitle,
        },
        services: sectorServices,
        hours: {
            lundi: { open: '09:00', close: '19:00' },
            mardi: { open: '09:00', close: '19:00' },
            mercredi: { open: '09:00', close: '19:00' },
            jeudi: { open: '09:00', close: '19:00' },
            vendredi: { open: '09:00', close: '19:00' },
            samedi: { open: '09:00', close: '18:00' },
        },
        subscription: {
            plan: body.subscription?.plan || 'pro',
            status: 'active',
            price: PLAN_CHF[body.subscription?.plan || 'pro'] || PLAN_CHF.pro,
        },
        ...(body.subscription?.plan === 'fidelite' ? { loyalty: LOYALTY_START } : {}),
        smsReminders: { enabled: false, status: 'En développement' },
        rating: 0,
        reviewCount: 0,
        active: true,
    });

    const owner = await db.createOwner({
        salon: salon._id,
        name: body.ownerName || 'Propriétaire',
        email: body.ownerEmail || '',
        password: body.ownerPassword || require('crypto').randomBytes(12).toString('hex'),
        phone: body.ownerPhone || '',
        role: 'owner',
    });

    console.log(`\n🏪 Nouveau salon créé: ${salon.name} (${salon.slug})`);
    console.log(`   👤 Propriétaire: ${owner.name} (${owner.email})`);
    console.log(`   🌐 Site: http://localhost:${PORT}/s/${salon.slug}`);
    await db.addSalonLog(salon._id, 'salon_created', { name: salon.name, slug: salon.slug, plan: body.plan || 'pro', ownerEmail: body.ownerEmail });

    json(res, 201, { success: true, data: { salon, owner: db.ownerToJSON(owner) } });
});

route('DELETE', '/api/admin/salons/:id', async (req, res, params) => {
    // L'abonnement d'abord : un salon effacé dont Stripe continue à débiter la carte serait introuvable ensuite.
    const salon = await db.findSalonById(params.id);
    const subscriptionId = salon?.subscription?.stripeSubscriptionId;
    if (subscriptionId && salon.subscription.status !== 'cancelled') {
        try {
            if (!stripe) throw new Error('Stripe non configuré');
            await stripe.subscriptions.cancel(subscriptionId);
        } catch (err) {
            if (err.code !== 'resource_missing') {
                console.error('Stripe cancel error:', err.message);
                return json(res, 502, { success: false, error: "L'abonnement Stripe n'a pas pu être arrêté, le salon n'a donc pas été supprimé. Réessayez ou arrêtez l'abonnement dans Stripe." });
            }
        }
    }
    await db.deleteSalon(params.id);
    json(res, 200, { success: true, message: 'Salon supprimé' });
});

route('PUT', '/api/admin/salons/:id', async (req, res, params) => {
    const body = await parseBody(req);
    const salon = await db.findSalonById(params.id);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const updates = {};
    if (body.name) updates.name = body.name;
    if (body.slug) {
        // Validate and deduplicate slug
        const cleanSlug = body.slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/(^-|-$)/g, '');
        if (cleanSlug && cleanSlug !== salon.slug) {
            const existing = await db.findSalonBySlug(cleanSlug);
            if (existing) return json(res, 409, { success: false, error: 'Ce slug est déjà utilisé par un autre salon' });
            updates.slug = cleanSlug;
        }
    }
    if (body.address !== undefined) updates.address = body.address;
    if (body.phone !== undefined) updates.phone = body.phone;
    if (body.email !== undefined) updates.email = body.email;
    if (body.description !== undefined) updates.description = body.description;
    if (Object.keys(updates).length > 0) {
        await db.updateSalon(params.id, updates);
    }
    json(res, 200, { success: true, message: 'Salon mis à jour' });
});

// Account deletion request (App Store guideline 5.1.1(v)): started from the
// app, recorded on the account and processed by the Kreno team within 30 days
// (an owner's deletion also removes the salon, its data and its subscription,
// so it is not done instantly on one tap).
route('POST', '/api/pro/account/delete-request', async (req, res) => {
    const user = verifyToken(req);
    if (!user || !user.salonId) return json(res, 401, { success: false, error: 'Non autorisé' });
    // An admin viewing a salon must never request deletion on the owner's behalf.
    if (user.impersonatedBy) return json(res, 403, { success: false, error: 'Action impossible en mode admin' });
    const isOwner = user.role === 'owner';
    const account = isOwner ? await db.findOwnerById(user.ownerId) : await db.findEmployeeById(user.employeeId);
    if (!account) return json(res, 404, { success: false, error: 'Compte introuvable' });
    const requestedAt = new Date().toISOString();
    if (isOwner) await db.updateOwner(account._id, { deletionRequestedAt: requestedAt });
    else await db.updateEmployee(account._id, { deletionRequestedAt: requestedAt });
    const salon = await db.findSalonById(user.salonId);
    await db.addSalonLog(user.salonId, 'account_deletion_requested', { role: user.role, email: account.email });
    const who = `${escHtml(account.name || '')} &lt;${escHtml(account.email || '')}&gt;`;
    const adminTo = process.env.ADMIN_EMAIL || process.env.CONTACT_EMAIL;
    if (adminTo) {
        sendEmail({
            to: adminTo,
            subject: `[Kreno] Demande de suppression de compte — ${salon?.name || user.salonId}`,
            html: `<p>${who} (${isOwner ? 'propriétaire' : 'employé'}) demande la suppression de son compte.</p><p>Salon : ${escHtml(salon?.name || '')} (${escHtml(String(user.salonId))})</p><p>À traiter sous 30 jours.${isOwner ? ' Propriétaire : supprimer le salon, ses données et résilier l\'abonnement Stripe.' : ''}</p>`,
        }).catch(e => console.error('Deletion request email error:', e.message));
    }
    if (account.email) {
        sendEmail({
            to: account.email,
            subject: 'Kreno — demande de suppression de compte reçue',
            html: `<p>Bonjour ${escHtml(account.name || '')},</p><p>Nous avons bien reçu votre demande de suppression de compte Kreno. Elle sera traitée dans un délai de 30 jours et vous recevrez une confirmation.</p><p>Si vous n'êtes pas à l'origine de cette demande, répondez simplement à cet e-mail.</p>`,
        }).catch(e => console.error('Deletion confirmation email error:', e.message));
    }
    json(res, 200, { success: true, data: { requestedAt } });
});

// Admin: (re)create the demo salon used by App Review (demo@kreno.ch).
// Same as `node scripts/seed-demo.js`, for when there is no shell (Render free).
// Only touches the 'kreno-demo' salon, which it deletes and recreates.
route('POST', '/api/admin/demo-seed', async (req, res) => {
    const { seedDemo } = require('./scripts/seed-demo');
    const result = await seedDemo();
    json(res, 200, { success: true, data: result });
});

// Admin: offer SMS credits (e.g. migration from another tool). Counted as
// purchased, so they survive the monthly plan reset.
route('POST', '/api/admin/salons/:id/sms-credits', async (req, res, params) => {
    const body = await parseBody(req);
    const credits = Number(body.credits);
    if (!Number.isInteger(credits) || credits < 1 || credits > 5000) {
        return json(res, 400, { success: false, error: 'Nombre de crédits invalide (1 à 5000)' });
    }
    const salon = await db.findSalonById(params.id);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const smsCredits = (salon.smsCredits || 0) + credits;
    await db.updateSalon(params.id, { smsCredits, smsPurchased: (salon.smsPurchased || 0) + credits });
    await db.addSalonLog(params.id, 'sms_credits_offered', { credits, reason: String(body.reason || '').slice(0, 200) });
    json(res, 200, { success: true, data: { smsCredits } });
});

// Ce qui change sur un salon quand il passe à une autre formule.
async function planChange(salon, plan) {
    const subscription = { ...(salon.subscription || {}), plan };
    // Nouvelle formule = tarif actuel ; même formule = le salon garde son prix.
    if (plan !== planOf(salon)) subscription.price = PLAN_CHF[plan];
    // Retour à une formule sans fidélité : la carte s'arrête (les tampons restent enregistrés).
    const losesLoyalty = PLAN_PRICES[planOf(salon)].loyalty && !PLAN_PRICES[plan].loyalty && salon.loyalty?.enabled;
    const getsBooking = !hasBooking(salon) && PLAN_PRICES[plan].booking;
    let loyalty = getsBooking ? await loyaltyWithBooking(salon) : salon.loyalty;
    if (losesLoyalty) {
        loyalty = { ...loyalty, enabled: false, kept: false };
        loyalty.pointsRates = loyaltyPoints.nextRates(loyaltySettingsOf({ loyalty }), localDateStr());
    }
    return { updates: { subscription, ...(getsBooking || losesLoyalty ? { loyalty } : {}) }, getsBooking };
}

route('PUT', '/api/admin/salons/:id/plan', async (req, res, params) => {
    const body = await parseBody(req);
    const salon = await db.findSalonById(params.id);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    if (!pick(PLAN_PRICES, body.plan)) {
        return json(res, 400, { success: false, error: 'Plan invalide' });
    }

    const oldPlan = salon.subscription?.plan || 'starter';
    const { updates, getsBooking } = await planChange(salon, body.plan);
    await db.updateSalon(params.id, updates);
    await db.addSalonLog(params.id, 'plan_change', { from: oldPlan, to: body.plan });
    // Kreno ne change jamais seul le montant débité : l'admin doit le savoir.
    const stripeUnchanged = body.plan !== planOf(salon) && !!salon.subscription?.stripeSubscriptionId;
    json(res, 200, { success: true, message: 'Plan mis à jour', data: updates.subscription, stripeUnchanged });
    // Le QR code à scanner disparaît des cartes Wallet quand l'agenda prend le relais.
    if (getsBooking) walletRefreshSalon(params.id);
});

// Admin: get salon change logs
route('GET', '/api/admin/salons/:id/logs', async (req, res, params) => {
    const logs = await db.getSalonLogs(params.id, 100);
    json(res, 200, { success: true, data: logs });
});

// Admin: save/update internal notes for a salon
route('PUT', '/api/admin/salons/:id/notes', async (req, res, params) => {
    const body = await parseBody(req);
    await db.updateSalon(params.id, { adminNotes: body.notes || '' });
    json(res, 200, { success: true, message: 'Notes enregistrées' });
});

// Admin: export salons as CSV
route('GET', '/api/admin/salons/export-csv', async (req, res) => {
    const salons = await db.findSalons({});
    const rows = [['Nom', 'Email', 'Slug', 'Plan', 'Statut', 'Date création', 'MRR estimé (CHF)']];
    for (const s of salons) {
        const plan = s.subscription?.plan || 'starter';
        const status = s.subscription?.status || 'unknown';
        const mrr = (status === 'active' || status === 'trial') ? monthlyPrice(s) : 0;
        const ownerEmail = s.owner?.email || '';
        const created = s.createdAt ? new Date(s.createdAt).toLocaleDateString('fr-FR') : '';
        rows.push([
            `"${(s.name || '').replace(/"/g, '""')}"`,
            `"${ownerEmail.replace(/"/g, '""')}"`,
            s.slug || '',
            plan,
            status,
            created,
            mrr,
        ]);
    }
    const csv = rows.map(r => r.join(',')).join('\n');
    res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="salons-${new Date().toISOString().split('T')[0]}.csv"`,
        ...getCORSHeaders(req.headers.origin),
    });
    res.end('\uFEFF' + csv); // BOM for Excel UTF-8
});

route('PUT', '/api/admin/salons/:salonId/owners/:ownerId/password', async (req, res, params) => {
    const body = await parseBody(req);
    if (!body.password) return json(res, 400, { success: false, error: 'nouveau mot de passe requis' });

    await db.updateOwner(params.ownerId, { password: body.password });
    json(res, 200, { success: true, message: 'Mot de passe modifié' });
});

route('GET', '/api/admin/salons/:id/magic-link', async (req, res, params) => {
    const salon = await db.findSalonById(params.id);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const owner = await db.findOwnerBySalon(params.id);
    if (!owner) return json(res, 404, { success: false, error: 'Aucun propriétaire trouvé' });

    // Marked as an admin session: no push registration, no account deletion.
    const token = createToken({ ownerId: owner._id, salonId: owner.salon, role: 'owner', impersonatedBy: 'superadmin' }, 7);
    json(res, 200, {
        success: true,
        data: {
            token,
            user: { id: owner._id, salonId: owner.salon, name: owner.name, email: owner.email, role: 'owner', impersonated: true },
            salon
        }
    });
});


// ==========================
//  BARBER (OWNER) API
// ==========================

route('POST', '/api/pro/login', async (req, res) => {
    const ip = getClientIP(req);
    if (rateLimit(ip, 'pro_login', 10, 15 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Trop de tentatives. Réessayez dans 15 minutes.' });
    }

    const body = await parseBody(req);
    console.log(`\n🔑 Login attempt for email: "${body.email}"`);

    if (!body.email || !body.password || typeof body.email !== 'string' || typeof body.password !== 'string') {
        console.log(`❌ Login failed: Missing email or password`);
        return json(res, 400, { success: false, error: 'Email et mot de passe requis' });
    }

    // Check Owner First
    const owner = await db.findOwnerByEmail(body.email);
    if (owner) {
        console.log(`👤 Found owner with email: ${owner.email}`);
        const match = await db.comparePassword(owner, body.password);
        if (match) {
            console.log(`✅ Password match for owner`);
            const salon = await db.findSalonById(owner.salon);
            const token = createToken({ ownerId: owner._id, salonId: owner.salon, role: 'owner' });
            return json(res, 200, {
                success: true,
                token,
                user: { id: owner._id, salonId: owner.salon, name: owner.name, email: owner.email, role: 'owner' },
                salon: proSalon(salon) || null,
                subscription: salon?.subscription || null
            });
        } else {
            console.log(`❌ Password mismatch for owner`);
        }
    } else {
        console.log(`❓ No owner found for email: ${body.email}`);
    }

    // Check Employee Second
    const employee = await db.findEmployeeByEmail(body.email);
    if (employee) {
        console.log(`✂️ Found employee with email: ${employee.email}`);
        if (!employee.active) {
            console.log(`❌ Login failed: Employee inactive`);
            return json(res, 403, { success: false, error: 'Accès désactivé pour cet employé' });
        }
        const match = await db.compareEmployeePassword(employee, body.password);
        if (match) {
            console.log(`✅ Password match for employee`);
            const salon = await db.findSalonById(employee.salon);
            // Verify if salon active
            if (!salon || !salon.active) {
                console.log(`❌ Login failed: Salon inactive`);
                return json(res, 403, { success: false, error: 'Le salon associé est inactif' });
            }
            const token = createToken({ employeeId: employee._id, salonId: employee.salon, role: 'employee' });
            return json(res, 200, {
                success: true,
                token,
                user: { id: employee._id, salonId: employee.salon, name: employee.name, email: employee.email, role: 'employee' },
                salon: proSalon(salon) || null
            });
        } else {
            console.log(`❌ Password mismatch for employee`);
        }
    } else {
        console.log(`❓ No employee found for email: ${body.email}`);
    }

    // If neither matched
    console.log(`❌ Login failed: No matching credentials found`);
    json(res, 401, { success: false, error: 'Email ou mot de passe incorrect' });
});

// Forgot password — always returns 200 to avoid email enumeration
route('POST', '/api/pro/forgot-password', async (req, res) => {
    const ip = getClientIP(req);
    if (rateLimit(ip, 'forgot', 5, 15 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Trop de tentatives. Réessayez dans 15 minutes.' });
    }

    const body = await parseBody(req);
    const email = str(body.email, 200).trim().toLowerCase();
    if (!email || !email.includes('@')) return json(res, 200, { success: true }); // silent fail

    const owner = await db.findOwnerByEmail(email);
    if (owner) {
        const token = crypto.randomBytes(32).toString('hex');
        resetTokens.set(token, { ownerId: owner._id, email, expiry: Date.now() + 60 * 60 * 1000 });
        const baseUrl = SITE_URL;
        const resetUrl = `${baseUrl}/pro?reset_token=${token}`;
        sendPasswordResetEmail(email, owner.name, resetUrl); // non-blocking
        console.log(`🔑 Password reset token generated for ${email}`);
    }

    json(res, 200, { success: true }); // always success to avoid email enumeration
});

// Reset password — validates token and sets new password
route('POST', '/api/pro/reset-password', async (req, res) => {
    const body = await parseBody(req);
    const { token, password } = body;

    if (typeof token !== 'string' || typeof password !== 'string' || password.length < 6) {
        return json(res, 400, { success: false, error: 'Token et mot de passe (min. 6 caractères) requis.' });
    }

    const entry = resetTokens.get(token);
    if (!entry || Date.now() > entry.expiry) {
        return json(res, 400, { success: false, error: 'Lien expiré ou invalide. Veuillez refaire une demande.' });
    }

    await db.updateOwner(entry.ownerId, { password });
    resetTokens.delete(token); // single-use
    console.log(`✅ Password reset for owner ${entry.email}`);
    json(res, 200, { success: true });
});

route('GET', '/api/pro/salon/:salonId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    // Never send password hashes (an employee of the salon can call this).
    const employees = (await db.findEmployees({ salon: params.salonId })).map(withoutPassword);
    const owner = await db.findOwnerBySalon(params.salonId);
    json(res, 200, { success: true, data: { ...proSalon(salon), employees, owner: owner ? db.ownerToJSON(owner) : null } });
});

// Bootstrap: salon + employees + services + stats + today's bookings in one round-trip.
// Used by the mobile app on dashboard/settings load to avoid 5 sequential cold-start hits.
route('GET', '/api/pro/salon/:salonId/bootstrap', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const isEmployee = user.role === 'employee';
    const today = localDateStr();

    const queryToday = { salon: params.salonId, date: today };
    const queryAll = { salon: params.salonId };
    if (isEmployee) {
        queryToday.employeeId = user.employeeId;
        queryAll.employeeId = user.employeeId;
    }

    const [rawSalon, rawEmployees, todayBookings, allBookings, totalClientsCount, pushTokenDocs] = await Promise.all([
        db.findSalonById(params.salonId),
        db.findEmployees({ salon: params.salonId }),
        db.findBookings(queryToday),
        db.findBookings(queryAll),
        isEmployee ? Promise.resolve(0) : db.countClients({ salon: params.salonId }),
        db.findPushTokensBySalon(params.salonId),
    ]);
    if (pushTokenDocs.length === 0) {
        console.log(`⚠️  Bootstrap [${params.salonId}]: aucun push token enregistré pour ce salon`);
    } else {
        console.log(`✅ Bootstrap [${params.salonId}]: ${pushTokenDocs.length} push token(s) actif(s)`);
    }

    if (!rawSalon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const salon = proSalon(rawSalon);
    const employees = rawEmployees.map(withoutPassword);

    const totalClients = isEmployee
        ? new Set(allBookings.map(b => b.client)).size
        : totalClientsCount;
    // Les RDV annulés ne rapportent rien : ils ne comptent pas dans le CA.
    const paid = b => (earnsRevenue(b) ? (b.price || 0) : 0);
    const totalRevenue = allBookings.reduce((s, b) => s + paid(b), 0);
    const todayRevenue = todayBookings.reduce((s, b) => s + paid(b), 0);

    json(res, 200, {
        success: true,
        data: {
            salon: { ...salon, employees },
            employees,
            services: salon.services || [],
            stats: {
                todayBookings: todayBookings.length,
                todayRevenue,
                totalBookings: allBookings.length,
                totalClients,
                totalRevenue,
            },
            todayBookings,
        },
    });
});

// Push tokens — mobile app registers its FCM token on login, deletes on logout.
route('POST', '/api/pro/push-token', async (req, res) => {
    const user = verifyToken(req);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const body = await parseBody(req);
    const token = (body.token || '').trim();
    const platform = (body.platform || '').trim();
    if (!token) return json(res, 400, { success: false, error: 'Token requis' });
    // Admin viewing a salon: don't send the owner's notifications to the admin's phone.
    if (user.impersonatedBy) return json(res, 200, { success: true, skipped: true });
    const userId = user.ownerId || user.employeeId;
    if (!userId) return json(res, 400, { success: false, error: 'User invalide' });
    await db.savePushToken(userId, token, platform);
    console.log(`📲 Push token enregistré — user ${userId} [${platform}] token …${token.slice(-8)}`);
    json(res, 200, { success: true });
});

// Diagnostic endpoint — receives APNs/FCM token status from the Flutter app
// so we can debug push registration failures without Xcode/Mac access.
route('POST', '/api/pro/push-debug', async (req, res) => {
    const user = verifyToken(req);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const body = await parseBody(req);
    const apns = body.apnsToken ? `${String(body.apnsToken).slice(0, 16)}…` : 'NULL';
    const fcm = body.fcmToken ? `${String(body.fcmToken).slice(-8)}` : 'NULL';
    const err = body.error || '';
    const attempt = body.attempt || '?';
    console.log(`🩺 Push debug [attempt ${attempt}] APNs=${apns} | FCM=${fcm} | err=${err}`);
    json(res, 200, { success: true });
});

route('DELETE', '/api/pro/push-token', async (req, res) => {
    const user = verifyToken(req);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const body = await parseBody(req);
    const token = (body.token || '').trim();
    if (!token) return json(res, 400, { success: false, error: 'Token requis' });
    await db.removePushToken(token);
    json(res, 200, { success: true });
});

route('PUT', '/api/pro/salon/:salonId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const body = await parseBody(req);
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const updates = {};
    if (body.name) updates.name = body.name;
    if (body.address) updates.address = body.address;
    if (body.phone) updates.phone = body.phone;
    if (body.email) updates.email = body.email;
    if (body.description) updates.description = body.description;
    if (isPlainObject(body.branding)) updates.branding = cleanBrandingColors({ ...salon.branding, ...body.branding }, salon.branding || {});
    if (body.hours) {
        if (!isPlainObject(body.hours)) return json(res, 400, { success: false, error: 'Horaires invalides' });
        updates.hours = mergeBreaks(body.hours, salon.hours);
    }
    if (body.closedDates !== undefined) {
        const closedDates = cleanClosedDates(body.closedDates);
        if (!closedDates) return json(res, 400, { success: false, error: 'Dates de fermeture invalides' });
        updates.closedDates = closedDates;
    }
    if (body.openDates !== undefined) {
        const openDates = cleanOpenDates(body.openDates);
        if (!openDates) return json(res, 400, { success: false, error: 'Ouvertures exceptionnelles invalides' });
        updates.openDates = openDates;
    }
    if (body.category !== undefined) updates.category = body.category;
    if (body.bookingSettings && typeof body.bookingSettings === 'object') {
        const cur = bookingSettingsOf(salon);
        const bs = body.bookingSettings;
        if ('slotInterval' in bs) {
            if (!SLOT_INTERVALS.includes(Number(bs.slotInterval))) return json(res, 400, { success: false, error: 'Intervalle invalide' });
            cur.slotInterval = Number(bs.slotInterval);
        }
        if ('minGap' in bs) {
            if (!MIN_GAPS.includes(Number(bs.minGap))) return json(res, 400, { success: false, error: 'Trou minimum invalide' });
            cur.minGap = Number(bs.minGap);
        }
        if ('maxAdvanceDays' in bs) {
            if (!MAX_ADVANCE_DAYS.includes(Number(bs.maxAdvanceDays))) return json(res, 400, { success: false, error: 'Limite de réservation invalide' });
            cur.maxAdvanceDays = Number(bs.maxAdvanceDays);
        }
        updates.bookingSettings = cur;
    }

    const updated = await db.updateSalon(params.salonId, updates);
    json(res, 200, { success: true, data: proSalon(updated) });
    // Nom ou couleurs changés : les cartes Wallet déjà ajoutées suivent.
    const look = x => JSON.stringify([x?.name, cardTheme(x)]);
    if (updated && look(updated) !== look(salon)) walletRefreshSalon(params.salonId);
});

// Closed dates (web portal "Fermetures exceptionnelles"): body = the full list.
route('PUT', '/api/pro/salon/:salonId/closed-dates', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const body = await parseBody(req);
    const closedDates = cleanClosedDates(Array.isArray(body) ? body : body.closedDates);
    if (!closedDates) return json(res, 400, { success: false, error: 'Dates de fermeture invalides' });
    const updated = await db.updateSalon(params.salonId, { closedDates });
    json(res, 200, { success: true, data: proSalon(updated) });
});

// Exceptional openings (portal "Ouvertures exceptionnelles" / app): body = the full list.
route('PUT', '/api/pro/salon/:salonId/open-dates', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const body = await parseBody(req);
    const openDates = cleanOpenDates(Array.isArray(body) ? body : body.openDates);
    if (!openDates) return json(res, 400, { success: false, error: 'Ouvertures exceptionnelles invalides (date, heure d\'ouverture et de fermeture)' });
    const updated = await db.updateSalon(params.salonId, { openDates });
    json(res, 200, { success: true, data: proSalon(updated) });
});

// Upload logo
route('POST', '/api/pro/salon/:salonId/logo', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const contentType = req.headers['content-type'] || '';
    if (!contentType.includes('multipart/form-data')) {
        return json(res, 400, { success: false, error: 'Content-Type doit être multipart/form-data' });
    }

    const { fileBuffer, fileExt } = await parseMultipart(req);
    if (!fileBuffer) return json(res, 400, { success: false, error: 'Image requise' });

    try {
        const logoUrl = await uploadImageBuffer(fileBuffer, fileExt, 'logos');

        // Delete old local logo if exists (we don't delete from Cloudinary to keep it simple, or we could)
        if (salon.logo && salon.logo.startsWith('/uploads/')) {
            const oldPath = path.join(__dirname, salon.logo);
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        }

        await db.updateSalon(params.salonId, { logo: logoUrl });
        walletRefreshSalon(params.salonId);
        return json(res, 200, { success: true, data: { logo: logoUrl } });
    } catch (err) {
        return json(res, 500, { success: false, error: 'Erreur pendant upload' });
    }
});

route('DELETE', '/api/pro/salon/:salonId/logo', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    if (salon.logo && salon.logo.startsWith('/uploads/')) {
        const oldPath = path.join(__dirname, salon.logo);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    }
    await db.updateSalon(params.salonId, { logo: '' });
    json(res, 200, { success: true, message: 'Logo supprimé' });
});

// Upload hero background image
route('POST', '/api/pro/salon/:salonId/hero-image', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const contentType = req.headers['content-type'] || '';
    if (!contentType.includes('multipart/form-data')) {
        return json(res, 400, { success: false, error: 'Content-Type doit être multipart/form-data' });
    }

    const { fileBuffer, fileExt } = await parseMultipart(req);
    if (!fileBuffer) return json(res, 400, { success: false, error: 'Image requise' });

    try {
        const heroImageUrl = await uploadImageBuffer(fileBuffer, fileExt, 'hero-images');
        const oldHeroImage = salon.branding?.heroImage;
        if (oldHeroImage && oldHeroImage.startsWith('/uploads/')) {
            const oldPath = path.join(__dirname, oldHeroImage);
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        }
        await db.updateSalon(params.salonId, { 'branding.heroImage': heroImageUrl });
        return json(res, 200, { success: true, data: { heroImage: heroImageUrl } });
    } catch (err) {
        return json(res, 500, { success: false, error: 'Erreur pendant upload' });
    }
});

route('DELETE', '/api/pro/salon/:salonId/hero-image', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const oldHeroImage = salon.branding?.heroImage;
    if (oldHeroImage && oldHeroImage.startsWith('/uploads/')) {
        const oldPath = path.join(__dirname, oldHeroImage);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    }
    await db.updateSalon(params.salonId, { 'branding.heroImage': '' });
    json(res, 200, { success: true, message: 'Photo de fond supprimée' });
});

// Stats
route('GET', '/api/pro/salon/:salonId/stats', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const isEmployee = user?.role === 'employee';

    const today = localDateStr();
    const queryToday = { salon: params.salonId, date: today };
    const queryAll = { salon: params.salonId };

    if (isEmployee) {
        queryToday.employeeId = user.employeeId;
        queryAll.employeeId = user.employeeId;
    }

    const todayBookings = await db.findBookings(queryToday);
    const allBookings = await db.findBookings(queryAll);

    // Pour un employé, on filtre ses propres clients (uniques)
    let totalClientsCount = 0;
    if (isEmployee) {
        const uniqueClients = new Set(allBookings.map(b => b.client));
        totalClientsCount = uniqueClients.size;
    } else {
        totalClientsCount = await db.countClients({ salon: params.salonId });
    }

    // Les RDV annulés ne rapportent rien : ils ne comptent pas dans le CA.
    const paid = b => (earnsRevenue(b) ? (b.price || 0) : 0);
    const totalRevenue = allBookings.reduce((s, b) => s + paid(b), 0);
    const todayRevenue = todayBookings.reduce((s, b) => s + paid(b), 0);

    json(res, 200, { success: true, data: { todayBookings: todayBookings.length, todayRevenue, totalBookings: allBookings.length, totalClients: totalClientsCount, totalRevenue } });
});

// Analytics (last 6 months)
route('GET', '/api/pro/salon/:salonId/analytics', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });

    const query = { salon: params.salonId };
    if (user.role === 'employee') query.employeeId = user.employeeId;

    const allBookings = await db.findBookings(query);

    const now = new Date();
    const months = [];
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const year = String(d.getFullYear());
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const label = d.toLocaleDateString('fr-FR', { month: 'short' });
        const monthBookings = allBookings.filter(b => {
            if (!b.date) return false;
            const [y, mo] = b.date.split('-');
            return y === year && mo === month;
        });
        const revenue = monthBookings.reduce((s, b) => s + (earnsRevenue(b) ? (b.price || 0) : 0), 0);
        const completed = monthBookings.filter(b => b.status === 'completed' || b.status === 'confirmed').length;
        months.push({ label, bookings: monthBookings.length, completed, revenue });
    }

    // Top services
    const svcMap = {};
    allBookings.forEach(b => {
        if (!b.serviceName || !earnsRevenue(b)) return;
        if (!svcMap[b.serviceName]) svcMap[b.serviceName] = { name: b.serviceName, icon: b.serviceIcon || '✂️', count: 0, revenue: 0 };
        svcMap[b.serviceName].count++;
        svcMap[b.serviceName].revenue += b.price || 0;
    });
    const topServices = Object.values(svcMap).sort((a, b) => b.count - a.count).slice(0, 5);

    json(res, 200, { success: true, data: { months, topServices } });
});

// Un RDV annulé ou où le client n'est pas venu (« Absent ») ne rapporte rien.
function earnsRevenue(b) {
    return !!b && b.status !== 'cancelled' && b.status !== 'no_show';
}

// ---- Chiffre d'affaires par période (jour / semaine / mois / année) ----
// Demandé par Da Cutzz (déc. 2026) : voir le CA de n'importe quelle date,
// passée (réalisé) ou future (prévu, d'après les RDV déjà réservés).
// Les RDV annulés ne comptent jamais.
const REVENUE_PERIODS = ['day', 'week', 'month', 'year'];
const MONTH_LABELS_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const DAY_LABELS_FR = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];

function ymdToDate(ymd) {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
}

// Start/end (inclusive, 'YYYY-MM-DD') of the period containing `ymd`,
// plus the same window for the previous period (for comparison).
function revenueRange(period, ymd) {
    const d = ymdToDate(ymd);
    let start, end, prevStart, prevEnd;
    if (period === 'day') {
        start = end = new Date(d);
        prevStart = prevEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
    } else if (period === 'week') {
        const offset = (d.getDay() + 6) % 7; // lundi = 0
        start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - offset, 12);
        end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 12);
        prevStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 7, 12);
        prevEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1, 12);
    } else if (period === 'month') {
        start = new Date(d.getFullYear(), d.getMonth(), 1, 12);
        end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12);
        prevStart = new Date(d.getFullYear(), d.getMonth() - 1, 1, 12);
        prevEnd = new Date(d.getFullYear(), d.getMonth(), 0, 12);
    } else {
        start = new Date(d.getFullYear(), 0, 1, 12);
        end = new Date(d.getFullYear(), 11, 31, 12);
        prevStart = new Date(d.getFullYear() - 1, 0, 1, 12);
        prevEnd = new Date(d.getFullYear() - 1, 11, 31, 12);
    }
    return {
        start: localDateStr(start), end: localDateStr(end),
        prevStart: localDateStr(prevStart), prevEnd: localDateStr(prevEnd),
    };
}

// Buckets shown as bars: hours for a day, days for a week/month, months for a year.
function revenueBuckets(period, start, end) {
    if (period === 'day') return [];
    if (period === 'year') {
        const y = start.slice(0, 4);
        return MONTH_LABELS_FR.map((label, i) => ({ key: `${y}-${String(i + 1).padStart(2, '0')}`, label }));
    }
    const out = [];
    const s = ymdToDate(start), e = ymdToDate(end);
    for (let d = s; d <= e; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12)) {
        const key = localDateStr(d);
        out.push({ key, label: period === 'week' ? `${DAY_LABELS_FR[(d.getDay() + 6) % 7]} ${d.getDate()}` : String(d.getDate()) });
    }
    return out;
}

function revenueReport(bookings, period, ymd, today = localDateStr()) {
    const { start, end, prevStart, prevEnd } = revenueRange(period, ymd);
    const active = (bookings || []).filter(b => b && b.date && earnsRevenue(b));
    const inRange = active.filter(b => b.date >= start && b.date <= end);
    const prev = active.filter(b => b.date >= prevStart && b.date <= prevEnd);
    const price = b => Number(b.price) || 0;
    const sum = list => Math.round(list.reduce((s, b) => s + price(b), 0) * 100) / 100;

    // Réalisé = RDV passés ou déjà terminés ; prévu = RDV à venir.
    const isDone = b => b.date < today || b.status === 'completed';
    const realized = inRange.filter(isDone);
    const expected = inRange.filter(b => !isDone(b));

    const buckets = revenueBuckets(period, start, end).map(bk => {
        const list = inRange.filter(b => (period === 'year' ? b.date.slice(0, 7) : b.date) === bk.key);
        return { ...bk, revenue: sum(list), bookings: list.length };
    });

    const byEmp = {};
    inRange.forEach(b => {
        const k = b.employeeId || '_none';
        if (!byEmp[k]) byEmp[k] = { employeeId: b.employeeId || null, name: b.employeeName || 'Sans employé', revenue: 0, bookings: 0 };
        byEmp[k].revenue += price(b);
        byEmp[k].bookings++;
    });
    const bySvc = {};
    inRange.forEach(b => {
        const k = b.serviceName || 'Autre';
        if (!bySvc[k]) bySvc[k] = { name: k, revenue: 0, bookings: 0 };
        bySvc[k].revenue += price(b);
        bySvc[k].bookings++;
    });
    const round = x => Math.round(x * 100) / 100;

    const revenue = sum(inRange);
    return {
        period, date: ymd, start, end,
        revenue,
        realizedRevenue: sum(realized),
        expectedRevenue: sum(expected),
        bookings: inRange.length,
        averageTicket: inRange.length ? round(revenue / inRange.length) : 0,
        previousRevenue: sum(prev),
        buckets,
        byEmployee: Object.values(byEmp).map(x => ({ ...x, revenue: round(x.revenue) })).sort((a, b) => b.revenue - a.revenue),
        byService: Object.values(bySvc).map(x => ({ ...x, revenue: round(x.revenue) })).sort((a, b) => b.revenue - a.revenue),
    };
}

route('GET', '/api/pro/salon/:salonId/revenue', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const url = new URL(req.url, 'http://localhost');
    const period = url.searchParams.get('period') || 'day';
    const date = url.searchParams.get('date') || localDateStr();
    if (!REVENUE_PERIODS.includes(period)) return json(res, 400, { success: false, error: 'Période invalide' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(ymdToDate(date))) return json(res, 400, { success: false, error: 'Date invalide' });

    const { end, prevStart } = revenueRange(period, date);
    const query = { salon: params.salonId, date: { $gte: prevStart, $lte: end } };
    // Un employé ne voit que son propre CA.
    if (user.role === 'employee') query.employeeId = user.employeeId;
    const bookings = await db.findBookings(query);
    json(res, 200, { success: true, data: revenueReport(bookings, period, date) });
});

// Services
route('GET', '/api/pro/salon/:salonId/services', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    json(res, 200, { success: true, data: salon.services || [] });
});

route('POST', '/api/pro/salon/:salonId/services', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const body = await parseBody(req);
    const svc = {
        _id: crypto.randomBytes(12).toString('hex'),
        name: body.name,
        icon: body.icon || '✂️',
        price: body.price || 0,
        duration: body.duration || 30,
        description: body.description || '',
        active: true,
        assignedEmployees: body.assignedEmployees || []
    };
    const services = [...(salon.services || []), svc];
    await db.updateSalon(params.salonId, { services });
    json(res, 201, { success: true, data: svc });
});

route('PUT', '/api/pro/salon/:salonId/services/:svcId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    const body = await parseBody(req);
    const services = (salon.services || []).map(s => s._id === params.svcId ? { ...s, ...(isPlainObject(body) ? body : {}), _id: s._id } : s);
    await db.updateSalon(params.salonId, { services });
    json(res, 200, { success: true, data: services.find(s => s._id === params.svcId) });
});

route('DELETE', '/api/pro/salon/:salonId/services/:svcId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    const services = (salon.services || []).filter(s => s._id !== params.svcId);
    await db.updateSalon(params.salonId, { services });
    json(res, 200, { success: true, message: 'Service supprimé' });
});

// Branding & Hours
// Public: styles, polices et thèmes du site des salons (portail pro + app).
route('GET', '/api/site-themes', async (req, res) => {
    json(res, 200, { success: true, data: { styles: siteThemes.STYLES, fonts: siteThemes.FONTS, themes: siteThemes.THEMES } });
});

route('PUT', '/api/pro/salon/:salonId/branding', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const body = await parseBody(req);

    const branding = {
        // Garde ce qui n'est pas dans ce formulaire (ex. heroImage, envoyée à part :
        // avant, enregistrer les couleurs effaçait la photo du site).
        ...(isPlainObject(salon.branding) ? salon.branding : {}),
        icon: body.icon !== undefined ? body.icon : (salon.branding?.icon || '✂️'),
        primaryColor: body.primaryColor || salon.branding?.primaryColor || '#6366F1',
        accentColor: body.accentColor || salon.branding?.accentColor || '#818CF8',
        // Un champ vidé reste vide (la page affiche alors la description du salon).
        heroTitle: typeof body.heroTitle === 'string' ? str(body.heroTitle, 120) : (salon.branding?.heroTitle || ''),
        heroSubtitle: typeof body.heroSubtitle === 'string' ? str(body.heroSubtitle, 200) : (salon.branding?.heroSubtitle || ''),
        textColor: body.textColor || salon.branding?.textColor || '#F5F0E8',
        instagram: body.instagram !== undefined ? body.instagram : (salon.branding?.instagram || ''),
        facebook: body.facebook !== undefined ? body.facebook : (salon.branding?.facebook || ''),
        tiktok: body.tiktok !== undefined ? body.tiktok : (salon.branding?.tiktok || ''),
        youtube: body.youtube !== undefined ? body.youtube : (salon.branding?.youtube || ''),
        heroStats: body.heroStats !== undefined ? body.heroStats : (salon.branding?.heroStats || null),
        backgroundColor: body.backgroundColor || salon.branding?.backgroundColor || '#0a0a0f',
        // Style de page, police des titres et thème choisi (lib/site-themes.js).
        // Absents (ancienne app) = inchangés ; '' = automatique.
        style: siteThemes.cleanChoice(body.style, siteThemes.STYLE_IDS, salon.branding?.style),
        font: siteThemes.cleanChoice(body.font, siteThemes.FONT_IDS, salon.branding?.font),
        theme: siteThemes.cleanChoice(body.theme, siteThemes.THEME_IDS, salon.branding?.theme),
    };

    const updated = await db.updateSalon(params.salonId, { branding: cleanBrandingColors(branding, salon.branding || {}) });
    json(res, 200, { success: true, data: proSalon(updated) });
});

// ---- Gallery ----
route('POST', '/api/pro/salon/:salonId/gallery', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    if (isBasicPlan(salon)) return json(res, 403, { success: false, error: 'Fonctionnalité disponible sur les plans Pro et Premium uniquement' });

    // Parse multipart for image upload
    const { fields, fileBuffer, fileExt } = await parseMultipart(req);
    if (!fileBuffer) return json(res, 400, { success: false, error: 'Image requise' });

    try {
        const photoUrl = await uploadImageBuffer(fileBuffer, fileExt, 'gallery');

        const gallery = salon.gallery || [];
        const photo = {
            _id: crypto.randomBytes(12).toString('hex'),
            url: photoUrl,
            title: fields.title || '',
            createdAt: new Date().toISOString(),
        };
        gallery.push(photo);
        await db.updateSalon(params.salonId, { gallery });
        json(res, 201, { success: true, data: photo });
    } catch (err) {
        return json(res, 500, { success: false, error: 'Erreur upload' });
    }
});

route('DELETE', '/api/pro/salon/:salonId/gallery/:photoId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    if (isBasicPlan(salon)) return json(res, 403, { success: false, error: 'Fonctionnalité disponible sur les plans Pro et Premium uniquement' });

    const gallery = (salon.gallery || []).filter(p => p._id !== params.photoId);
    await db.updateSalon(params.salonId, { gallery });
    json(res, 200, { success: true, message: 'Photo supprimée' });
});

// Retro-compatibility (old logo upload fallback just in case)
route('POST', '/api/pro/salon/:salonId/logo_old', async (req, res, params) => {
    json(res, 410, { success: false, error: 'Gone' });
});

route('DELETE', '/api/pro/salon/:salonId/logo_old', async (req, res, params) => {
    json(res, 410, { success: false, error: 'Gone' });
});

// ---- Testimonials ----
// ---- Reviews (client-submitted, with moderation) ----
route('GET', '/api/pro/salon/:salonId/reviews', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const all = await db.findBookings({ salon: params.salonId, reviewed: true });
    const reviews = all.map(b => ({
        _id: b._id, clientName: b.clientName, serviceName: b.serviceName,
        date: b.date, reviewRating: b.reviewRating, reviewComment: b.reviewComment,
        reviewDate: b.reviewDate, reviewApproved: b.reviewApproved ?? null,
    })).sort((a, b) => (b.reviewDate || '').localeCompare(a.reviewDate || ''));
    json(res, 200, { success: true, data: reviews });
});

route('PUT', '/api/pro/salon/:salonId/reviews/:bookingId/moderate', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const body = await parseBody(req);
    const approved = body.approved === true || body.approved === 'true';
    const reviewed = await db.findBookingById(params.bookingId);
    if (!inSalon(reviewed, params.salonId)) return json(res, 404, { success: false, error: 'Avis introuvable' });
    await db.updateBooking(params.bookingId, { reviewApproved: approved });
    // Recalculate salon rating from approved reviews only
    const all = await db.findBookings({ salon: params.salonId, reviewed: true });
    const approvedRatings = all.filter(b => b.reviewApproved === true).map(b => b.reviewRating).filter(Boolean);
    if (approvedRatings.length) {
        const avg = parseFloat((approvedRatings.reduce((a, b) => a + b, 0) / approvedRatings.length).toFixed(1));
        await db.updateSalon(params.salonId, { rating: avg, reviewCount: approvedRatings.length });
    } else {
        await db.updateSalon(params.salonId, { rating: 0, reviewCount: 0 });
    }
    json(res, 200, { success: true });
});

route('GET', '/api/pro/salon/:salonId/testimonials', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    json(res, 200, { success: true, data: salon.testimonials || [] });
});

route('POST', '/api/pro/salon/:salonId/testimonials', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    if (isBasicPlan(salon)) return json(res, 403, { success: false, error: 'Fonctionnalité disponible sur les plans Pro et Premium uniquement' });
    const body = await parseBody(req);

    const testimonials = salon.testimonials || [];
    const testimonial = {
        _id: crypto.randomBytes(12).toString('hex'),
        name: body.name || 'Client',
        text: body.text || '',
        stars: Math.min(5, Math.max(1, parseInt(body.stars) || 5)),
        role: body.role || 'Client',
    };
    testimonials.push(testimonial);
    await db.updateSalon(params.salonId, { testimonials });
    json(res, 201, { success: true, data: testimonial });
});

route('PUT', '/api/pro/salon/:salonId/testimonials/:tid', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    if (isBasicPlan(salon)) return json(res, 403, { success: false, error: 'Fonctionnalité disponible sur les plans Pro et Premium uniquement' });
    const body = await parseBody(req);

    const testimonials = (salon.testimonials || []).map(t =>
        t._id === params.tid ? { ...t, ...(isPlainObject(body) ? body : {}), _id: t._id, stars: Math.min(5, Math.max(1, parseInt(body.stars) || t.stars)) } : t
    );
    await db.updateSalon(params.salonId, { testimonials });
    json(res, 200, { success: true, data: testimonials.find(t => t._id === params.tid) });
});

route('DELETE', '/api/pro/salon/:salonId/testimonials/:tid', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    if (isBasicPlan(salon)) return json(res, 403, { success: false, error: 'Fonctionnalité disponible sur les plans Pro et Premium uniquement' });

    const testimonials = (salon.testimonials || []).filter(t => t._id !== params.tid);
    await db.updateSalon(params.salonId, { testimonials });
    json(res, 200, { success: true, message: 'Avis supprimé' });
});

// Employees and Team Management
route('GET', '/api/pro/salon/:salonId/employees', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const employees = await db.findEmployees({ salon: params.salonId });
    const owners = await db.findOwners({ salon: params.salonId });

    const team = [
        ...owners.map(o => ({ ...db.ownerToJSON(o), role: 'owner' })),
        ...employees.map(e => ({ ...db.employeeToJSON(e), role: 'employee' }))
    ];
    json(res, 200, { success: true, data: team });
});

route('POST', '/api/pro/salon/:salonId/employees', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const body = await parseBody(req);
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon introuvable' });

    for (const k of ['name', 'email', 'phone']) if (k in body) body[k] = str(body[k], 200).trim();
    if (body.password !== undefined && body.password !== null && typeof body.password !== 'string') {
        return json(res, 400, { success: false, error: 'Mot de passe invalide' });
    }
    if (!Array.isArray(body.specialties)) delete body.specialties;
    else body.specialties = body.specialties.filter(x => typeof x === 'string').slice(0, 30);
    // One e-mail = one account: a duplicate would hijack or block the login of
    // someone else (login looks the e-mail up across all salons).
    if (body.email && (await db.findOwnerByEmail(body.email) || await db.findEmployeeByEmail(body.email))) {
        return json(res, 409, { success: false, error: 'Un compte existe déjà avec cet e-mail' });
    }

    const plan = salon.subscription?.plan || 'pro';
    const empCount = await db.countEmployees({ salon: params.salonId });

    if (body.role !== 'owner') {
        if (plan === 'starter' && empCount >= 1) {
            return json(res, 403, { success: false, error: 'Limite atteinte : le pack Starter inclut vous + 1 employé. Passez au pack Pro pour en ajouter.' });
        }
        if (plan === 'pro' && empCount >= 5) {
            return json(res, 403, { success: false, error: 'Limite atteinte : le pack Pro inclut vous + 5 employés. Passez au pack Premium pour en ajouter.' });
        }
    }

    if (body.role === 'owner') {
        const owner = await db.createOwner({
            salon: params.salonId,
            name: body.name,
            email: body.email || '',
            password: body.password || require('crypto').randomBytes(12).toString('hex'),
            phone: body.phone || '',
            role: 'owner'
        });
        return json(res, 201, { success: true, data: { ...db.ownerToJSON(owner), role: 'owner' } });
    } else {
        const emp = await db.createEmployee({
            salon: params.salonId,
            name: body.name,
            email: body.email || '',
            password: body.password || null,
            phone: body.phone || '',
            specialties: body.specialties || []
        });
        return json(res, 201, { success: true, data: { ...db.employeeToJSON(emp), role: 'employee' } });
    }
});

// A staff id in the URL must belong to the salon in the URL: otherwise an owner
// of salon A could delete members of, or reset the password of, salon B
// (owner ids are public on the booking page).
async function staffOfSalon(salonId, empId, role) {
    const m = role === 'owner' ? await db.findOwnerById(empId) : await db.findEmployeeById(empId);
    return inSalon(m, salonId) ? m : null;
}

route('DELETE', '/api/pro/salon/:salonId/employees/:empId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const url = new URL(req.url, `http://localhost`);
    const role = url.searchParams.get('role');
    if (!(await staffOfSalon(params.salonId, params.empId, role))) {
        return json(res, 404, { success: false, error: 'Membre introuvable' });
    }

    if (role === 'owner') {
        const owners = await db.findOwners({ salon: params.salonId });
        if (owners.length <= 1) {
            return json(res, 400, { success: false, error: 'Impossible de supprimer le seul propriétaire' });
        }
        await db.deleteOwner(params.empId);
    } else {
        await db.deleteEmployee(params.empId);
    }
    json(res, 200, { success: true, message: 'Membre supprimé' });
});

route('PUT', '/api/pro/salon/:salonId/employees/:empId/password', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    if (user.role === 'employee' && user.employeeId !== params.empId) {
        return json(res, 403, { success: false, error: 'Non autorisé' });
    }
    const url = new URL(req.url, `http://localhost`);
    const role = url.searchParams.get('role');
    if (!(await staffOfSalon(params.salonId, params.empId, role))) {
        return json(res, 404, { success: false, error: 'Membre introuvable' });
    }
    const body = await parseBody(req);
    if (typeof body.password !== 'string' || body.password.length < 6) {
        return json(res, 400, { success: false, error: 'Mot de passe trop court (min 6 caractères)' });
    }
    if (role === 'owner') {
        await db.updateOwner(params.empId, { password: body.password });
    } else {
        await db.updateEmployee(params.empId, { password: body.password });
    }
    json(res, 200, { success: true, message: 'Mot de passe mis à jour' });
});

route('PUT', '/api/pro/salon/:salonId/employees/:empId/hours', async (req, res, params) => {
    const body = await parseBody(req);
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    
    // Authorization
    const user = verifySalonAccess(req, params.salonId);
    if (!user || (user.role !== 'owner' && user.employeeId !== params.empId)) {
        return json(res, 403, { success: false, error: 'Non autorisé' });
    }

    if (!isPlainObject(body.hours)) return json(res, 400, { success: false, error: 'Heures requises' });

    // The owner is bookable staff too (🕐 on his card in "Mon équipe"): his
    // hours live in `owners`, updateEmployee silently changed nothing.
    // Either way the id must belong to the salon in the URL (staffOfSalon).
    const owner = user.role === 'owner' ? await staffOfSalon(params.salonId, params.empId, 'owner') : null;
    if (owner) {
        await db.updateOwner(params.empId, { hours: body.hours });
    } else if (await staffOfSalon(params.salonId, params.empId, 'employee')) {
        await db.updateEmployee(params.empId, { hours: body.hours });
    } else {
        return json(res, 404, { success: false, error: 'Membre introuvable' });
    }
    json(res, 200, { success: true, message: 'Horaires mis à jour' });
});

// Bookings
route('GET', '/api/pro/salon/:salonId/bookings', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const url = new URL(req.url, `http://localhost`);
    const dateFilter = url.searchParams.get('date');
    const fromFilter = url.searchParams.get('from');
    const toFilter = url.searchParams.get('to');
    const statusFilter = url.searchParams.get('status');
    const searchFilter = url.searchParams.get('search');
    const query = { salon: params.salonId };
    if (dateFilter) query.date = dateFilter;
    if (statusFilter) query.status = statusFilter;
    if (user?.role === 'employee') {
        query.employeeId = user.employeeId;
    }
    let bookings = await db.findBookings(query);
    if (fromFilter) bookings = bookings.filter(b => b.date >= fromFilter);
    if (toFilter) bookings = bookings.filter(b => b.date <= toFilter);
    if (searchFilter) {
        const s = searchFilter.toLowerCase();
        bookings = bookings.filter(b =>
            (b.clientName || '').toLowerCase().includes(s) ||
            (b.serviceName || '').toLowerCase().includes(s) ||
            (b.clientPhone || '').includes(s)
        );
    }
    json(res, 200, { success: true, data: bookings });
});

route('GET', '/api/pro/salon/:salonId/bookings/:bookingId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const booking = await db.findBookingById(params.bookingId);
    if (!booking || String(booking.salon) !== String(params.salonId)) {
        return json(res, 404, { success: false, error: 'Rendez-vous introuvable' });
    }
    if (user.role === 'employee' && String(booking.employeeId) !== String(user.employeeId)) {
        return json(res, 403, { success: false, error: 'Non autorisé' });
    }
    json(res, 200, { success: true, data: booking });
});

route('PUT', '/api/pro/salon/:salonId/bookings/:bookingId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const body = await parseBody(req);
    const VALID_STATUSES = ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'];
    if (body.status && !VALID_STATUSES.includes(body.status)) {
        return json(res, 400, { success: false, error: 'Statut invalide' });
    }

    const existing = await db.findBookingById(params.bookingId);
    if (!existing || String(existing.salon) !== String(params.salonId)) {
        return json(res, 404, { success: false, error: 'Rendez-vous introuvable' });
    }
    // Same rule as reading: an employee only handles his own appointments.
    if (user.role === 'employee' && String(existing.employeeId) !== String(user.employeeId)) {
        return json(res, 403, { success: false, error: 'Non autorisé' });
    }

    const updates = {};
    if (body.status) updates.status = body.status;
    if (body.notes !== undefined) updates.notes = body.notes;
    // « En retard » : le client est venu mais en retard (sert aux clients à risque).
    if (body.late !== undefined) updates.late = body.late === true;
    if (body.date) updates.date = body.date;
    if (body.time) updates.time = body.time;

    // Reschedule: when the date or time changes, make sure the new slot is free.
    // Without this, two bookings could land on the same employee/time slot.
    const isReschedule = (body.date && body.date !== existing.date) ||
                         (body.time && body.time !== existing.time);
    const willBeActive = !['cancelled', 'no_show'].includes(updates.status || existing.status);
    const newDate = body.date || existing.date;
    const newTime = body.time || existing.time;
    // Restored (e.g. cancelled → confirmed): someone may have taken the slot since.
    // Past days are only corrections, there is no slot left to protect.
    const isRestored = updates.status && BUSY_STATUSES.includes(updates.status) &&
                       !BUSY_STATUSES.includes(existing.status) && newDate >= localDateStr();
    const needsFreeSlot = (isReschedule && willBeActive) || isRestored;
    if (isReschedule && willBeActive) {
        // Moved after its reminder went out → remind again for the new slot.
        // Imported bookings keep their flag (the old system sends their reminders).
        if (existing.reminderSent && existing.source !== 'import') updates.reminderSent = false;
    }

    // Qui a annulé : seules les annulations du client comptent pour « client à risque ».
    if (updates.status === 'cancelled' && existing.status !== 'cancelled') updates.cancelledBy = 'salon';

    const booking = await withSalonLock(params.salonId, async () => {
        if (needsFreeSlot && await hasConflict(
            params.salonId, existing.employeeId, newDate, newTime,
            existing.duration || 30, params.bookingId,
        )) return 'conflict';
        return db.updateBooking(params.bookingId, updates);
    });
    if (booking === 'conflict') {
        return json(res, 409, { success: false, error: 'Ce créneau est déjà occupé.' });
    }
    if (!booking) return json(res, 404, { success: false });
    json(res, 200, { success: true, data: booking });
    // La carte de fidélité dans le Wallet suit le statut (visite faite, absent, annulé)
    // et la date (un RDV déplacé dans le passé compte comme une visite).
    if ((updates.status && updates.status !== existing.status) || (updates.date && updates.date !== existing.date)) {
        walletRefresh(booking.client || existing.client);
    }

    // ---- Non-blocking client notifications ----
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return;
    const smsOn = smsSettingsOf(salon).clientConfirmation;

    // Reschedule → notify the client of the new slot (booking holds the new date/time)
    if (isReschedule && willBeActive) {
        if (booking.clientEmail) sendRescheduleEmail(booking, salon);
        if (smsOn && booking.clientPhone) sendPaidSMS(salon, () => sendSMSReschedule(booking, salon));
    }

    // Salon-initiated cancellation → notify the client
    const justCancelled = updates.status === 'cancelled' && existing.status !== 'cancelled';
    if (justCancelled) {
        if (booking.clientEmail) sendCancellationConfirmation(booking, salon);
        if (smsOn && booking.clientPhone) sendPaidSMS(salon, () => sendSMSCancellation(booking, salon));
    }
});

// Manual booking creation (from pro panel)
route('POST', '/api/pro/salon/:salonId/bookings', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const body = cleanBookingText(await parseBody(req));
    if (!body.clientName) return json(res, 400, { success: false, error: 'Nom du client requis' });
    if (!hasBooking(await db.findSalonById(params.salonId))) {
        return json(res, 403, { success: false, error: 'Les rendez-vous ne sont pas inclus dans le pack Fidélité. Passez au pack Starter ou Pro.' });
    }

    // Determine employee defaults if not provided in the payload and an employee creates it
    let employeeId = body.employeeId || null;
    let employeeName = body.employeeName || null;
    if (user?.role === 'employee') {
        employeeId = user.employeeId;
        const emp = await db.findEmployeeById(user.employeeId);
        if (emp) employeeName = emp.name;
    }

    const booking = await withSalonLock(params.salonId, async () => {
        if (body.date && body.time && await hasConflict(params.salonId, employeeId, body.date, body.time, body.duration || 30)) return null;
        const client = await db.findOrCreateClient(params.salonId, {
            name: body.clientName, email: body.clientEmail || '', phone: body.clientPhone || '',
        });
        return db.createBooking({
            salon: params.salonId, client: client._id,
            clientName: body.clientName, clientEmail: body.clientEmail || '', clientPhone: body.clientPhone || '',
            serviceName: body.serviceName || '', serviceIcon: body.serviceIcon || '✂️',
            price: body.price || 0, duration: body.duration || 30,
            date: body.date, time: body.time, notes: body.notes || '',
            employeeId, employeeName,
            status: 'confirmed', source: body.source || 'manual',
            cancelToken: crypto.randomBytes(16).toString('hex'),
        });
    });
    if (!booking) return json(res, 409, { success: false, error: 'Ce créneau est déjà occupé.' });

    console.log(`  📅 RDV manuel: ${body.clientName} - ${body.serviceName} @ ${body.date} ${body.time}`);
    json(res, 201, { success: true, data: booking });
    // Visite saisie après coup (date passée) : elle compte tout de suite sur la carte Wallet.
    if (body.date < localDateStr()) walletRefresh(booking.client);

    // Non-blocking: email + SMS
    const salon = await db.findSalonById(params.salonId);
    const baseUrl = SITE_URL;
    const cancelUrl = booking.cancelToken ? `${baseUrl}/cancel/${booking.cancelToken}` : null;
    const receiptUrl = booking.cancelToken ? `${baseUrl}/receipt/${booking._id}?token=${booking.cancelToken}` : null;
    if (salon && booking.clientEmail) loyaltyForEmail(salon, booking.client).then(l => sendBookingConfirmation(booking, salon, cancelUrl, receiptUrl, l));
    if (salon && booking.employeeId) {
        // Notify the assigned employee by email (non-blocking)
        (async () => {
            const emp = await db.findEmployeeById(booking.employeeId) || await db.findOwnerById(booking.employeeId);
            // Never e-mail a member of another salon (the id comes from the request).
            if (emp?.email && inSalon(emp, salon._id)) sendEmployeeBookingNotification(booking, salon, emp.email);
        })();
    }
    if (salon && smsSettingsOf(salon).clientConfirmation && booking.clientPhone) {
        sendPaidSMS(salon, () => sendSMSConfirmation(booking, salon));
    }
    if (salon && smsSettingsOf(salon).ownerNotification && salon.smsSettings?.ownerPhone) {
        sendPaidSMS(salon, () => sendSMSOwnerNotification(booking, salon, salon.smsSettings.ownerPhone));
    }
});

// Blocks (indisponibilités pro)
route('GET', '/api/pro/salon/:salonId/blocks', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const url = new URL(req.url, 'http://localhost');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    let blocks = await db.findBlocks({ salonId: params.salonId });
    if (from) blocks = blocks.filter(b => b.date >= from);
    if (to) blocks = blocks.filter(b => b.date <= to);
    json(res, 200, { success: true, data: blocks });
});

route('POST', '/api/pro/salon/:salonId/blocks', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const body = await parseBody(req);
    if (!body.date || !body.startTime || !body.endTime) return json(res, 400, { success: false, error: 'date, startTime et endTime requis' });
    if (body.startTime >= body.endTime) return json(res, 400, { success: false, error: 'L\'heure de fin doit être après l\'heure de début' });

    // Employees can only block their own schedule (forced to self)
    let employeeId = body.employeeId || null;
    let employeeName = body.employeeName || null;
    if (user.role === 'employee') {
        const emp = await db.findEmployeeById(user.employeeId);
        employeeId = user.employeeId;
        employeeName = emp?.name || null;
    }

    const block = await db.createBlock({
        salonId: params.salonId,
        date: body.date,
        startTime: body.startTime,
        endTime: body.endTime,
        reason: body.reason || '',
        employeeId,
        employeeName,
        allDay: body.allDay || false,
    });
    json(res, 201, { success: true, data: block });
});

route('DELETE', '/api/pro/salon/:salonId/blocks/:blockId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const [target] = await db.findBlocks({ _id: params.blockId });
    if (!inSalon(target, params.salonId, 'salonId')) {
        return json(res, 404, { success: false, error: 'Bloquage introuvable' });
    }
    // Employees can only delete their own blocks
    if (user.role === 'employee' && String(target.employeeId) !== String(user.employeeId)) {
        return json(res, 403, { success: false, error: 'Vous ne pouvez supprimer que vos propres bloquages' });
    }
    await db.deleteBlock(params.blockId);
    json(res, 200, { success: true });
});

// ---- Catégories de clients (demandé par Da Cutzz, déc. 2026) ----
// Calculées à partir des RDV, à chaque chargement de la liste :
//   new       : premier RDV il y a moins de 30 jours (au plus 1 visite)
//   loyal     : au moins 5 visites sur les 12 derniers mois
//   inactive  : déjà venu, aucun RDV à venir, dernière visite il y a 30 jours ou plus
//               (inactiveDays permet de filtrer 30 / 60 / 90 jours)
//   at_risk   : sur 12 mois, au moins 2 annulations par le client, ou 1 absence,
//               ou 2 retards
const SEGMENT_RULES = { newDays: 30, loyalVisits: 5, inactiveDays: 30, riskCancellations: 2, riskNoShows: 1, riskLates: 2 };

function daysBetween(fromYmd, toYmd) {
    return Math.round((ymdToDate(toYmd) - ymdToDate(fromYmd)) / 86400000);
}

function clientInsights(bookings, today = localDateStr()) {
    const yearAgo = localDateStr(new Date(ymdToDate(today).getFullYear() - 1, ymdToDate(today).getMonth(), ymdToDate(today).getDate(), 12));
    const visits = [], upcoming = [];
    let firstBooking = null, cancellations = 0, noShows = 0, lates = 0, spent = 0;
    for (const b of bookings || []) {
        if (!b || !b.date) continue;
        const recent = b.date >= yearAgo;
        if (b.status === 'cancelled') {
            if (b.cancelledBy === 'client' && recent) cancellations++;
            continue;
        }
        if (!firstBooking || b.date < firstBooking) firstBooking = b.date;
        if (b.status === 'no_show') { if (recent) noShows++; continue; }
        if (b.late && recent) lates++;
        if (b.date < today || b.status === 'completed') { visits.push(b.date); spent += Number(b.price) || 0; }
        else upcoming.push(b.date);
    }
    visits.sort();
    upcoming.sort();
    const lastVisit = visits.length ? visits[visits.length - 1] : null;
    const nextBooking = upcoming.length ? upcoming[0] : null;
    const visitsLastYear = visits.filter(d => d >= yearAgo).length;
    const inactiveDays = lastVisit && !nextBooking ? daysBetween(lastVisit, today) : 0;

    const segments = [];
    const riskReasons = [];
    if (firstBooking && daysBetween(firstBooking, today) < SEGMENT_RULES.newDays && visits.length <= 1) segments.push('new');
    if (visitsLastYear >= SEGMENT_RULES.loyalVisits) segments.push('loyal');
    if (inactiveDays >= SEGMENT_RULES.inactiveDays) segments.push('inactive');
    if (cancellations >= SEGMENT_RULES.riskCancellations) riskReasons.push(`${cancellations} annulations`);
    if (noShows >= SEGMENT_RULES.riskNoShows) riskReasons.push(`${noShows} absence${noShows > 1 ? 's' : ''}`);
    if (lates >= SEGMENT_RULES.riskLates) riskReasons.push(`${lates} retards`);
    if (riskReasons.length) segments.push('at_risk');

    return {
        visits: visits.length, visitsLastYear, lastVisit, nextBooking, firstBooking,
        inactiveDays, cancellations, noShows, lates,
        spent: Math.round(spent * 100) / 100,
        segments, riskReasons,
    };
}

function groupBookingsByClient(bookings) {
    const map = new Map();
    for (const b of bookings || []) {
        if (!b || !b.client) continue;
        const k = String(b.client);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(b);
    }
    return map;
}

// ---- Carte de fidélité numérique (demandée par Da Cutzz, déc. 2026) ----
// Désactivée par défaut : sans salon.loyalty.enabled, rien ne change.
//   salon.loyalty  = { enabled, stampsRequired, reward, countPastVisits, startDate }
//   client.loyaltyEvents = [{ type: 'redeem'|'adjust', stamps, at, by, note }]
//   client.loyaltyVersion = compteur pour éviter deux récompenses offertes en double
// Un tampon = une visite faite (pas annulée, pas « Absent »), depuis startDate.
// Système de points : une visite faite donne le prix du RDV × points par franc (voir lib/loyalty-points.js).
// cardColor : fond choisi pour la carte (app fidélité) ; vide = couleurs du site du salon.
const LOYALTY_DEFAULTS = { enabled: false, stampsRequired: 10, reward: '', countPastVisits: true, startDate: null, cardStyle: 'site', cardColor: '', mode: 'stamps', pointsPerChf: 1, rewards: [], pointsRates: [], welcome: false, welcomePoints: 10 };
// Formule « Fidélité » : la carte marche dès l'inscription, le salon change la récompense quand il veut.
// setup : l'app Fidelmo propose le démarrage guidé, jusqu'au premier enregistrement des réglages
// (loyaltySettingsOf ne reprend pas ce champ, donc tout PUT le retire).
const LOYALTY_START = { ...LOYALTY_DEFAULTS, enabled: true, reward: 'Une prestation offerte', setup: true };

// Carte dessinée sur le site de la marque fidélité avant l'inscription : { mode, reward, color }.
// Tout ce qui est absent ou invalide garde le réglage de départ, l'inscription n'est jamais bloquée.
const LOYALTY_DRAFT_POINTS = 200; // le nombre de points montré par l'essai du site (fidelite/maker.js)
function loyaltyFromDraft(draft) {
    const d = isPlainObject(draft) ? draft : {};
    const next = { ...LOYALTY_START, reward: str(d.reward, 80).trim() || LOYALTY_START.reward };
    // Carte déjà choisie sur le site : pas de démarrage guidé, il la remplacerait.
    if (loyaltyPoints.MODES.includes(d.mode) && str(d.reward, 80).trim()) next.setup = false;
    const color = normHex(d.color);
    if (color) Object.assign(next, { cardStyle: 'color', cardColor: color });
    if (d.mode === 'points') {
        next.mode = 'points';
        next.rewards = loyaltyPoints.cleanRewards([{ name: next.reward, points: LOYALTY_DRAFT_POINTS }]);
        next.pointsRates = loyaltyPoints.nextRates(next, localDateStr());
    }
    return next;
}

function loyaltySettingsOf(salon) {
    const l = (salon && isPlainObject(salon.loyalty)) ? salon.loyalty : {};
    const n = parseInt(l.stampsRequired, 10);
    return {
        enabled: l.enabled === true,
        stampsRequired: n >= 2 && n <= 50 ? n : LOYALTY_DEFAULTS.stampsRequired,
        reward: typeof l.reward === 'string' ? l.reward : '',
        countPastVisits: l.countPastVisits !== false,
        cardStyle: CARD_STYLES.includes(l.cardStyle) ? l.cardStyle : LOYALTY_DEFAULTS.cardStyle,
        cardColor: normHex(l.cardColor),
        mode: loyaltyPoints.MODES.includes(l.mode) ? l.mode : LOYALTY_DEFAULTS.mode,
        pointsPerChf: loyaltyPoints.pointsPerChfOf(l.pointsPerChf) || LOYALTY_DEFAULTS.pointsPerChf,
        rewards: loyaltyPoints.cleanRewards(l.rewards) || [],
        pointsRates: loyaltyPoints.cleanRates(l.pointsRates),
        // Cadeau à l'inscription : un tampon, ou welcomePoints points.
        welcome: l.welcome === true,
        welcomePoints: loyaltyPoints.intIn(l.welcomePoints, 1, 1000) || LOYALTY_DEFAULTS.welcomePoints,
        startDate: typeof l.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(l.startDate) ? l.startDate : null,
    };
}

function loyaltyVisitCount(bookings, startDate, today, pointsRates = []) {
    let n = 0;
    for (const b of bookings || []) {
        if (!b || !b.date || b.status === 'cancelled' || b.status === 'no_show') continue;
        if (startDate && b.date < startDate) continue;
        if (loyaltyPoints.rateOn(pointsRates, b.date) > 0) continue; // cette visite a déjà donné des points
        if (b.date < today || b.status === 'completed') n++;
    }
    return n;
}

function loyaltyCard(bookings, client, settings, today = localDateStr()) {
    if (settings.mode === 'points') return loyaltyPoints.pointsCard(client, settings, bookings, today);
    const N = settings.stampsRequired;
    const visits = loyaltyVisitCount(bookings, settings.startDate, today, settings.pointsRates);
    let adjusted = 0, redeemed = 0, rewardsRedeemed = 0, lastRedeemedAt = null;
    for (const e of (client && Array.isArray(client.loyaltyEvents)) ? client.loyaltyEvents : []) {
        const s = Number(e && e.stamps) || 0;
        if (e.type === 'adjust') adjusted += s;
        else if (e.type === 'redeem') { redeemed += s; rewardsRedeemed++; lastRedeemedAt = e.at || lastRedeemedAt; }
    }
    const balance = Math.max(0, visits + adjusted - redeemed);
    const rewardsAvailable = Math.floor(balance / N);
    return {
        mode: 'stamps', enabled: settings.enabled,
        stampsRequired: N,
        reward: settings.reward,
        stamps: rewardsAvailable ? N : balance,
        remaining: rewardsAvailable ? 0 : N - balance,
        balance, rewardsAvailable, rewardsRedeemed, lastRedeemedAt, visits,
        version: Number(client && client.loyaltyVersion) || 0,
    };
}

// Lien personnel vers la carte (sans stockage : signé avec JWT_SECRET).
function loyaltySig(clientId) {
    return crypto.createHmac('sha256', JWT_SECRET).update(`loyalty:${clientId}`).digest('hex').slice(0, 32);
}
function loyaltyUrl(clientId) {
    return `${SITE_URL}/fidelite/${encodeURIComponent(String(clientId))}/${loyaltySig(clientId)}`;
}

// Page d'inscription du salon (QR code au comptoir).
const loyaltyJoinUrl = salon => (salon.slug ? `${SITE_URL}/carte/${encodeURIComponent(salon.slug)}` : null);
// QR code sur la carte du client, pour les commerces sans réservation (ailleurs, les tampons et les
// points viennent des rendez-vous) : scanné avec le téléphone du salon, il ouvre sa fiche.
const cardIsScanned = salon => !hasBooking(salon);
const loyaltyScanUrl = (salon, clientId) => (!cardIsScanned(salon) ? null : `${SITE_URL}/pro?carte=${encodeURIComponent(String(clientId))}`);

function sendQrSvg(res, text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
    res.end(qr.createSvgTag({ cellSize: 8, margin: 32, scalable: true }));
}

// Pour l'email de confirmation : null si la carte n'est pas activée (ou en cas d'erreur).
// `email` : adresse saisie en ligne par le visiteur. La fiche peut avoir été retrouvée par son
// numéro : la carte ne part que si c'est aussi l'adresse de la fiche, sinon n'importe qui
// recevrait la carte d'un autre en tapant son numéro.
async function loyaltyForEmail(salon, clientId, email = null) {
    try {
        const settings = loyaltySettingsOf(salon);
        if (!settings.enabled || !clientId) return null;
        const [client, bookings] = await Promise.all([
            db.findClientById(clientId),
            db.findBookings({ salon: salon._id, client: clientId }),
        ]);
        if (!client) return null;
        if (email !== null && String(client.email || '').trim().toLowerCase() !== email.trim().toLowerCase()) return null;
        return { ...loyaltyCard(bookings, client, settings), url: loyaltyUrl(clientId), wallet: walletLinks(clientId) };
    } catch (e) {
        console.error('  ⚠️ Carte de fidélité (email):', e.message);
        return null;
    }
}

// ---- E-mails aux clients : expéditeur et lien d'avis Google (réglage par salon) ----
// salon.emailSettings = { senderName, replyTo, googleReviewUrl } — voir lib/email-settings.js.
function emailSettingsView(salon) {
    const settings = emailSettingsLib.emailSettingsOf(salon);
    const snd = emailSettingsLib.salonSender(salon);
    return {
        ...settings,
        salonEmail: salon.email || '',
        // Ce que le client verra (null = expéditeur Kreno par défaut).
        preview: snd ? { from: snd.from, replyTo: snd.replyTo, ownAddress: snd.ownAddress } : null,
    };
}

route('GET', '/api/pro/salon/:salonId/email-settings', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    json(res, 200, { success: true, data: emailSettingsView(salon) });
});

route('PUT', '/api/pro/salon/:salonId/email-settings', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    const body = await parseBody(req);
    const next = emailSettingsLib.emailSettingsOf(salon);
    if (body.senderName !== undefined) {
        const name = emailSettingsLib.cleanSenderName(body.senderName);
        if (String(body.senderName || '').trim() && !name) return json(res, 400, { success: false, error: 'Nom d\'expéditeur invalide.' });
        next.senderName = name;
    }
    if (body.replyTo !== undefined) {
        const r = String(body.replyTo || '').trim();
        if (r && !emailSettingsLib.MAIL_RE.test(r)) return json(res, 400, { success: false, error: 'Adresse de réponse invalide.' });
        next.replyTo = r;
    }
    if (body.googleReviewUrl !== undefined) {
        const g = emailSettingsLib.normalizeGoogleReviewUrl(body.googleReviewUrl);
        if (g === null) return json(res, 400, { success: false, error: 'Le lien d\'avis doit être un lien Google (g.page/…/review, search.google.com/local/writereview?placeid=…) ou un Place ID.' });
        next.googleReviewUrl = g;
    }
    const updated = await db.updateSalon(params.salonId, { emailSettings: next });
    await db.addSalonLog(params.salonId, 'email_settings_changed', { senderName: next.senderName, replyTo: next.replyTo, googleReviewUrl: next.googleReviewUrl }).catch(() => {});
    json(res, 200, { success: true, data: emailSettingsView({ ...salon, ...(updated || {}), emailSettings: next }) });
});

// Envoi de test de l'e-mail « après la prestation » à l'adresse du propriétaire.
route('POST', '/api/pro/salon/:salonId/email-settings/test', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    if (rateLimit(`${user.ownerId || user.id || ''}:${params.salonId}`, 'email-test', 5, 60 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Trop d\'envois de test, réessayez dans une heure.' });
    }
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    const owner = user.ownerId ? await db.findOwnerById(user.ownerId) : null;
    const to = String(owner?.email || salon.email || '').trim();
    if (!emailSettingsLib.MAIL_RE.test(to)) return json(res, 400, { success: false, error: 'Aucune adresse e-mail de propriétaire pour l\'envoi de test.' });
    const googleUrl = emailSettingsLib.emailSettingsOf(salon).googleReviewUrl;
    const reviewUrl = googleUrl || `${SITE_URL}/review/test`;
    const result = await sendReviewRequestEmail(
        { clientName: owner?.name || 'Test', clientEmail: to, serviceName: 'Exemple de prestation (test)', date: localDateStr() },
        salon, reviewUrl, { google: !!googleUrl },
    );
    if (!result || result.error) return json(res, 502, { success: false, error: `Envoi refusé : ${(result && result.error) || 'erreur inconnue'}` });
    json(res, 200, { success: true, data: { to, from: result.from, replyTo: result.replyTo, reviewUrl, google: !!googleUrl } });
});

// Un commerce qui n'avait que la fidélité prend l'agenda : ses clients et leurs cartes restent, et seules
// les visites à partir d'aujourd'hui s'ajoutent (l'historique importé d'un autre agenda a déjà été tamponné).
// Un salon qui avait déjà des rendez-vous garde son réglage, sinon il perdrait des tampons.
async function loyaltyWithBooking(salon) {
    const current = loyaltySettingsOf(salon), today = localDateStr();
    if (await db.countBookings({ salon: salon._id })) {
        return { ...salon.loyalty, pointsRates: loyaltyPoints.nextRates(current, today) };
    }
    return { ...salon.loyalty, countPastVisits: false, startDate: today, pointsRates: loyaltyPoints.nextRates({ ...current, pointsRates: [] }, today) };
}

const loyaltySettingsView = salon => ({
    ...loyaltySettingsOf(salon),
    allowed: mayUseLoyalty(salon), // false : carte réservée à Pro et Premium
    booking: hasBooking(salon),
    pointsAllowed: true, // lu par l'app fidélité
    setup: salon.loyalty?.setup === true, // idem : commerce neuf, démarrage guidé à faire
    joinUrl: loyaltyJoinUrl(salon),
    theme: cardTheme(salon),
    salon: { name: salon.name || '', logo: salon.logo || '' },
});

route('GET', '/api/pro/salon/:salonId/loyalty-settings', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    json(res, 200, { success: true, data: loyaltySettingsView(salon) });
});

route('PUT', '/api/pro/salon/:salonId/loyalty-settings', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role === 'employee') return json(res, 403, { success: false, error: 'Accès refusé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    const body = await parseBody(req);
    const current = loyaltySettingsOf(salon);
    const next = { ...current };
    if (body.enabled === true && !mayUseLoyalty(salon)) {
        return json(res, 403, { success: false, error: 'La carte de fidélité est incluse dès le plan Pro. Changez de plan pour l\'activer.' });
    }
    if (typeof body.enabled === 'boolean') next.enabled = body.enabled;
    if (!PLAN_PRICES[planOf(salon)].loyalty && mayUseLoyalty(salon)) next.kept = true;
    if (body.stampsRequired !== undefined) {
        const n = parseInt(body.stampsRequired, 10);
        if (!(n >= 2 && n <= 50)) return json(res, 400, { success: false, error: 'Le nombre de tampons doit être entre 2 et 50.' });
        next.stampsRequired = n;
    }
    if (body.reward !== undefined) next.reward = str(body.reward, 120);
    if (CARD_STYLES.includes(body.cardStyle)) {
        next.cardStyle = body.cardStyle;
        if (body.cardStyle === 'site') next.cardColor = ''; // retour aux couleurs du site
    }
    if (body.cardColor !== undefined) {
        const c = normHex(body.cardColor);
        if (body.cardColor && !c) return json(res, 400, { success: false, error: 'Couleur invalide.' });
        next.cardColor = c;
        if (c) next.cardStyle = 'color';
    }
    if (typeof body.countPastVisits === 'boolean') next.countPastVisits = body.countPastVisits;
    if (typeof body.welcome === 'boolean') next.welcome = body.welcome;
    if (body.welcomePoints !== undefined) {
        const n = loyaltyPoints.intIn(body.welcomePoints, 1, 1000);
        if (!n) return json(res, 400, { success: false, error: 'Le cadeau de bienvenue doit être entre 1 et 1000 points.' });
        next.welcomePoints = n;
    }
    if (body.mode !== undefined) {
        if (!loyaltyPoints.MODES.includes(body.mode)) return json(res, 400, { success: false, error: 'Système de fidélité invalide.' });
        next.mode = body.mode;
    }
    if (body.pointsPerChf !== undefined) {
        const n = loyaltyPoints.pointsPerChfOf(body.pointsPerChf);
        if (!n) return json(res, 400, { success: false, error: 'Le nombre de points par franc doit être entre 1 et 100.' });
        next.pointsPerChf = n;
    }
    if (body.rewards !== undefined) {
        const rewards = loyaltyPoints.cleanRewards(body.rewards);
        if (!rewards) return json(res, 400, { success: false, error: 'Chaque récompense a besoin d\'un nom et d\'un nombre de points (12 récompenses au maximum).' });
        next.rewards = rewards;
    }
    if (next.enabled && next.mode === 'points' && !next.rewards.length) {
        return json(res, 400, { success: false, error: 'Gardez au moins une récompense.' });
    }
    if (next.enabled && next.mode === 'stamps' && !next.reward.trim()) {
        return json(res, 400, { success: false, error: 'Indiquez la récompense (ex. « 10e coupe offerte »).' });
    }
    // Visites passées : soit tout l'historique, soit à partir du jour de l'activation.
    if (next.countPastVisits) next.startDate = null;
    else if (!current.startDate || current.countPastVisits) next.startDate = localDateStr();
    next.pointsRates = loyaltyPoints.nextRates(next, localDateStr());
    await db.updateSalon(params.salonId, { loyalty: next });
    json(res, 200, { success: true, data: loyaltySettingsView({ ...salon, loyalty: next }) });
    // Nombre de tampons, récompense ou point de départ changés : les cartes Wallet suivent.
    if (['enabled', 'stampsRequired', 'reward', 'startDate', 'cardStyle', 'cardColor', 'mode', 'pointsPerChf', 'rewards'].some(k => JSON.stringify(next[k]) !== JSON.stringify(current[k]))) walletRefreshSalon(params.salonId);
});

async function loyaltyClientContext(req, params) {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return { error: [403, 'Accès refusé'] };
    const [salon, client] = await Promise.all([db.findSalonById(params.salonId), db.findClientById(params.clientId)]);
    if (!salon || !inSalon(client, params.salonId)) return { error: [404, 'Client introuvable'] };
    const settings = loyaltySettingsOf(salon);
    if (!settings.enabled) return { error: [400, 'La carte de fidélité n\'est pas activée pour ce salon.'] };
    const bookings = await db.findBookings({ salon: params.salonId, client: params.clientId });
    return { user, salon, client, settings, bookings, card: loyaltyCard(bookings, client, settings) };
}

// Le barbier offre la récompense : une nouvelle carte commence.
route('POST', '/api/pro/salon/:salonId/clients/:clientId/loyalty/redeem', async (req, res, params) => {
    const ctx = await loyaltyClientContext(req, params);
    if (ctx.error) return json(res, ctx.error[0], { success: false, error: ctx.error[1] });
    const who = { at: new Date().toISOString(), by: ctx.user.role, byId: String(ctx.user.employeeId || ctx.user.ownerId || '') };
    let event;
    if (ctx.card.mode === 'points') {
        const { rewardId } = await parseBody(req);
        const reward = ctx.card.rewards.find(r => r.id === rewardId);
        if (!reward) return json(res, 400, { success: false, error: 'Choisissez la récompense à offrir.' });
        if (reward.points > ctx.card.points) return json(res, 409, { success: false, error: 'Le client n\'a pas assez de points.' });
        event = { type: 'spend', points: reward.points, reward: reward.name, ...who };
    } else {
        if (ctx.card.rewardsAvailable < 1) return json(res, 409, { success: false, error: 'La carte n\'est pas encore pleine.' });
        event = { type: 'redeem', stamps: ctx.card.stampsRequired, ...who };
    }
    const ok = await db.addClientLoyaltyEvent(params.clientId, event, ctx.card.version);
    if (!ok) return json(res, 409, { success: false, error: 'La carte vient d\'être modifiée, rechargez la fiche.' });
    walletRefresh(params.clientId);
    const client = { ...ctx.client, loyaltyEvents: [...(ctx.client.loyaltyEvents || []), event], loyaltyVersion: ctx.card.version + 1 };
    const bookings = await db.findBookings({ salon: params.salonId, client: params.clientId });
    json(res, 200, { success: true, data: loyaltyCard(bookings, client, ctx.settings) });
});

// Correction à la main (+1 / -1 tampon), par ex. visite oubliée ou erreur.
route('POST', '/api/pro/salon/:salonId/clients/:clientId/loyalty/adjust', async (req, res, params) => {
    const ctx = await loyaltyClientContext(req, params);
    if (ctx.error) return json(res, ctx.error[0], { success: false, error: ctx.error[1] });
    const body = await parseBody(req);
    if (ctx.card.mode === 'points') {
        const points = loyaltyPoints.intIn(body.points, -loyaltyPoints.MAX_POINTS, loyaltyPoints.MAX_POINTS);
        if (!points) return json(res, 400, { success: false, error: 'Nombre de points invalide.' });
        if (ctx.card.points + points < 0) return json(res, 400, { success: false, error: 'Le client n\'a pas assez de points.' });
        const event = { type: 'points', points, at: new Date().toISOString(), by: ctx.user.role, byId: String(ctx.user.employeeId || ctx.user.ownerId || ''), note: str(body.note, 200) };
        const ok = await db.addClientLoyaltyEvent(params.clientId, event, ctx.card.version);
        if (!ok) return json(res, 409, { success: false, error: 'La carte vient d\'être modifiée, rechargez la fiche.' });
        walletRefresh(params.clientId);
        const client = { ...ctx.client, loyaltyEvents: [...(ctx.client.loyaltyEvents || []), event], loyaltyVersion: ctx.card.version + 1 };
        return json(res, 200, { success: true, data: loyaltyCard(ctx.bookings, client, ctx.settings) });
    }
    const delta = parseInt(body.delta, 10);
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > ctx.card.stampsRequired) {
        return json(res, 400, { success: false, error: 'Nombre de tampons invalide.' });
    }
    if (ctx.card.balance + delta < 0) return json(res, 400, { success: false, error: 'La carte n\'a pas assez de tampons.' });
    const event = { type: 'adjust', stamps: delta, at: new Date().toISOString(), by: ctx.user.role, byId: String(ctx.user.employeeId || ctx.user.ownerId || ''), note: str(body.note, 200) };
    const ok = await db.addClientLoyaltyEvent(params.clientId, event, ctx.card.version);
    if (!ok) return json(res, 409, { success: false, error: 'La carte vient d\'être modifiée, rechargez la fiche.' });
    walletRefresh(params.clientId);
    const client = { ...ctx.client, loyaltyEvents: [...(ctx.client.loyaltyEvents || []), event], loyaltyVersion: ctx.card.version + 1 };
    const bookings = await db.findBookings({ salon: params.salonId, client: params.clientId });
    json(res, 200, { success: true, data: loyaltyCard(bookings, client, ctx.settings) });
});

// Carte scannée au comptoir : un tampon, en un seul appel.
//   result 'stamped' : tampon ajouté
//   result 'full'    : carte déjà pleine, rien n'est ajouté (récompense à offrir)
//   result 'recent'  : tampon déjà ajouté il y a moins de 10 min (double scan, réseau coupé),
//                      ou rendez-vous aujourd'hui, qui compte tout seul (reason 'booking')
// force = true ajoute quand même le tampon dans les deux derniers cas.
// Système de points :
//   sans amount : result 'amount', la carte est lue et l'app demande le montant payé
//   avec amount : result 'earned' (points ajoutés) ou 'recent' (même montant il y a moins de 10 min)
const SCAN_REPEAT_MS = 10 * 60 * 1000;
route('POST', '/api/pro/salon/:salonId/clients/:clientId/loyalty/scan', async (req, res, params) => {
    const ctx = await loyaltyClientContext(req, params);
    if (ctx.error) return json(res, ctx.error[0], { success: false, error: ctx.error[1] });
    const { force, amount } = await parseBody(req);
    const reply = (result, card, extra = {}) => json(res, 200, { success: true, data: {
        result, card, theme: cardTheme(ctx.salon), client: { id: String(ctx.client._id), name: ctx.client.name || '' }, ...extra,
    } });
    // Seul le dernier mouvement compte : un tampon annulé ou une récompense offerte débloque le scan.
    const last = (ctx.client.loyaltyEvents || []).at(-1);
    const age = last ? Date.now() - Date.parse(last.at) : NaN;
    const who = { at: new Date().toISOString(), by: ctx.user.role, byId: String(ctx.user.employeeId || ctx.user.ownerId || '') };
    // Le rendez-vous du jour compte tout seul : ne pas ajouter la même visite une deuxième fois.
    const today = localDateStr();
    const bookedToday = hasBooking(ctx.salon) && ctx.bookings.some(b => b.date === today && !['cancelled', 'no_show'].includes(b.status));

    if (ctx.card.mode === 'points') {
        if (amount === undefined) return reply('amount', ctx.card);
        const paid = loyaltyPoints.cleanAmount(amount);
        const points = paid ? loyaltyPoints.pointsFor(paid, ctx.settings.pointsPerChf) : 0;
        if (!points) return json(res, 400, { success: false, error: 'Montant invalide ou trop petit pour gagner un point.' });
        if (force !== true && bookedToday) return reply('recent', ctx.card, { minutesAgo: 0, points, reason: 'booking' });
        if (force !== true && last && last.type === 'points' && last.amount === paid && age < SCAN_REPEAT_MS) {
            return reply('recent', ctx.card, { minutesAgo: Math.max(0, Math.floor(age / 60000)), points: last.points });
        }
        const event = { type: 'points', points, amount: paid, ...who, note: 'scan' };
        const ok = await db.addClientLoyaltyEvent(params.clientId, event, ctx.card.version);
        if (!ok) return json(res, 409, { success: false, error: 'La carte vient d\'être modifiée, réessayez.' });
        walletRefresh(params.clientId);
        const client = { ...ctx.client, loyaltyEvents: [...(ctx.client.loyaltyEvents || []), event], loyaltyVersion: ctx.card.version + 1 };
        return reply('earned', loyaltyCard(ctx.bookings, client, ctx.settings), { points });
    }

    if (force !== true) {
        if (bookedToday) return reply('recent', ctx.card, { minutesAgo: 0, reason: 'booking' });
        if (last && last.type === 'adjust' && last.by !== 'welcome' && last.stamps > 0 && age < SCAN_REPEAT_MS) {
            return reply('recent', ctx.card, { minutesAgo: Math.max(0, Math.floor(age / 60000)) });
        }
        if (ctx.card.rewardsAvailable > 0) return reply('full', ctx.card);
    }
    const event = { type: 'adjust', stamps: 1, ...who, note: 'scan' };
    const ok = await db.addClientLoyaltyEvent(params.clientId, event, ctx.card.version);
    if (!ok) return json(res, 409, { success: false, error: 'La carte vient d\'être modifiée, scannez-la à nouveau.' });
    walletRefresh(params.clientId);
    const client = { ...ctx.client, loyaltyEvents: [...(ctx.client.loyaltyEvents || []), event], loyaltyVersion: ctx.card.version + 1 };
    const bookings = await db.findBookings({ salon: params.salonId, client: params.clientId });
    reply('stamped', loyaltyCard(bookings, client, ctx.settings));
});

// ---- Accord du client pour recevoir les offres ----
// client.offers = { ok, at } : coché à l'inscription ou sur sa carte, jamais par le commerce, qui peut
// seulement le retirer (client qui le demande de vive voix).
const OFFERS_STOP = 'Pour ne plus recevoir ces messages, décochez la case en bas de votre carte.';

route('POST', '/api/pro/salon/:salonId/clients/:clientId/loyalty/stop-offers', async (req, res, params) => {
    const ctx = await loyaltyClientContext(req, params);
    if (ctx.error) return json(res, ctx.error[0], { success: false, error: ctx.error[1] });
    await db.updateClient(params.clientId, { offers: { ok: false, at: new Date().toISOString() } });
    json(res, 200, { success: true, data: { ok: false } });
});

// ---- Envoyer sa carte au client ----
// WhatsApp : lien wa.me avec le message déjà écrit, envoyé depuis le WhatsApp du salon
// (un envoi 100 % automatique demanderait l'API WhatsApp Business, payante).
function loyaltyShareText(salon, client) {
    const firstName = String(client.name || '').trim().split(/\s+/)[0];
    return `Bonjour${firstName ? ` ${firstName}` : ''} ! Voici votre carte de fidélité ${salon.name || ''} 🎁\nOuvrez le lien et ajoutez-la à votre téléphone : ${loyaltyUrl(client._id)}`;
}
// Chiffres au format international sans « + » (0… = numéro suisse), ou null.
function loyaltyWhatsappUrl(client, text) {
    const n = intlPhone(client.phone);
    if (!n) return null;
    return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
}

route('POST', '/api/pro/salon/:salonId/clients/:clientId/loyalty/send', async (req, res, params) => {
    const ctx = await loyaltyClientContext(req, params);
    if (ctx.error) return json(res, ctx.error[0], { success: false, error: ctx.error[1] });
    const body = await parseBody(req), { channel } = body;
    const { salon, client } = ctx;
    // text : message du commerce (« vous nous manquez »), seulement si le client a coché la case.
    const message = str(body.text, 500).trim();
    if (body.text !== undefined) {
        if (!message) return json(res, 400, { success: false, error: 'Écrivez un message.' });
        if (channel === 'sms') return json(res, 400, { success: false, error: 'Moyen d\'envoi invalide.' });
        if (client.offers?.ok !== true) return json(res, 403, { success: false, error: 'Ce client n\'a pas accepté de recevoir vos offres.' });
    }
    const done = async data => {
        const sentAt = new Date().toISOString();
        await db.updateClient(params.clientId, { [message ? 'loyaltyNudgedAt' : 'loyaltySentAt']: sentAt });
        json(res, 200, { success: true, data: { ...data, sentAt } });
    };

    if (channel === 'whatsapp') {
        const url = loyaltyWhatsappUrl(client, message ? `${message}\n\nVotre carte : ${loyaltyUrl(client._id)}\n${OFFERS_STOP}` : loyaltyShareText(salon, client));
        if (!url) return json(res, 400, { success: false, error: 'Ce client n\'a pas de numéro de téléphone valable.' });
        return done({ url });
    }
    if (channel !== 'email' && channel !== 'sms') return json(res, 400, { success: false, error: 'Moyen d\'envoi invalide.' });
    if (channel === 'email' && !emailSettingsLib.MAIL_RE.test(String(client.email || ''))) return json(res, 400, { success: false, error: 'Ce client n\'a pas d\'adresse e-mail.' });
    if (channel === 'sms' && !client.phone) return json(res, 400, { success: false, error: 'Ce client n\'a pas de numéro de téléphone.' });
    if (rateLimit(String(params.clientId), 'loyalty-send', 5, 60 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Carte déjà envoyée plusieurs fois à ce client, réessayez dans une heure.' });
    }

    if (channel === 'email') {
        const r = await sendLoyaltyCardEmail(client, salon, { ...ctx.card, url: loyaltyUrl(client._id), wallet: walletLinks(client._id) }, ...(message ? [{ text: message, stop: OFFERS_STOP }] : []));
        if (!r || r.error) return json(res, 502, { success: false, error: 'L\'e-mail n\'a pas pu être envoyé.' });
        return done({});
    }
    // SMS : un crédit réservé avant l'envoi, rendu si l'envoi échoue.
    if (!(await db.consumeSmsCredit(params.salonId))) return json(res, 402, { success: false, error: 'Plus de crédit SMS. Rechargez dans « Crédits SMS », ou envoyez par WhatsApp ou e-mail.' });
    let r;
    try { r = await sendSMSLoyaltyCard(client, salon, loyaltyUrl(client._id)); } catch (e) { r = { success: false, error: e.message }; }
    if (!r || !r.success || r.test) await db.refundSmsCredit(params.salonId);
    if (!r || !r.success) return json(res, 502, { success: false, error: 'Le SMS n\'a pas pu être envoyé.' });
    return done({});
});

// App fidélité : derniers mouvements d'une carte, et chiffres du mois du commerce.
// Les rendez-vous de l'agenda n'y sont pas : « booking » permet à l'app de le dire.
route('GET', '/api/pro/salon/:salonId/clients/:clientId/loyalty/history', async (req, res, params) => {
    const ctx = await loyaltyClientContext(req, params);
    if (ctx.error) return json(res, ctx.error[0], { success: false, error: ctx.error[1] });
    const filter = { salon: params.salonId };
    const team = (await Promise.all([db.findOwners(filter), db.findEmployees(filter)])).flat();
    const staff = Object.fromEntries(team.map(m => [String(m._id), m.name || '']));
    json(res, 200, { success: true, data: { events: cardHistory(ctx.client, staff), booking: hasBooking(ctx.salon) } });
});

route('GET', '/api/pro/salon/:salonId/loyalty/month', async (req, res, params) => {
    if (!verifySalonAccess(req, params.salonId)) return json(res, 403, { success: false, error: 'Accès refusé' });
    const month = localDateStr().slice(0, 7);
    const inMonth = at => { const d = new Date(at); return !isNaN(d) && localDateStr(d).startsWith(month); };
    json(res, 200, { success: true, data: monthSummary(await db.findClients({ salon: params.salonId }), inMonth) });
});

// ---- Inscription du client à la carte (QR code au comptoir) ----
async function joinableSalon(slug) {
    const salon = await db.findSalonBySlug(slug);
    return salon && salon.active && loyaltySettingsOf(salon).enabled ? salon : null;
}

route('GET', '/api/salon/:slug/loyalty', async (req, res, params) => {
    const salon = await joinableSalon(params.slug);
    if (!salon) return json(res, 404, { success: false, error: 'Carte introuvable' });
    const s = loyaltySettingsOf(salon);
    json(res, 200, { success: true, data: { salon: { name: salon.name || '', logo: salon.logo || '' }, theme: cardTheme(salon), stampsRequired: s.stampsRequired, reward: s.reward, welcome: s.welcome ? (s.mode === 'points' ? `${loyaltyPoints.pts(s.welcomePoints)} offerts à l'inscription` : 'Premier tampon offert à l\'inscription') : '', ...(s.mode === 'points' ? { points: { earn: loyaltyPoints.earnText(s.pointsPerChf), rewards: s.rewards } } : {}) } });
});

route('GET', '/api/salon/:slug/loyalty/qr.svg', async (req, res, params) => {
    const salon = await joinableSalon(params.slug);
    if (!salon) return json(res, 404, { success: false });
    sendQrSvg(res, loyaltyJoinUrl(salon));
});

route('POST', '/api/salon/:slug/loyalty/join', async (req, res, params) => {
    // Limite large : tous les clients peuvent être sur le même wifi du salon.
    if (rateLimit(getClientIP(req), 'loyalty-join', 30, 60 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Trop d\'inscriptions, réessayez dans une heure.' });
    }
    const salon = await joinableSalon(params.slug);
    if (!salon) return json(res, 404, { success: false, error: 'Carte introuvable' });
    const body = await parseBody(req);
    const name = str(body.name, 80).trim(), email = str(body.email, 120).trim().toLowerCase(), phone = str(body.phone, 30).trim();
    const number = intlPhone(phone);
    if (!name) return json(res, 400, { success: false, error: 'Indiquez votre prénom et votre nom.' });
    if (!number) return json(res, 400, { success: false, error: 'Indiquez un numéro de téléphone valable.' });
    if (email && !emailSettingsLib.MAIL_RE.test(email)) return json(res, 400, { success: false, error: 'Adresse e-mail invalide.' });

    const existing = (await db.findClients({ salon: salon._id })).find(c => intlPhone(c.phone) === number || (email && String(c.email || '').toLowerCase() === email));
    if (existing) {
        // Jamais le lien d'une carte existante à l'écran : n'importe qui pourrait saisir ce numéro.
        // Il part seulement à l'adresse déjà enregistrée.
        const canMail = emailSettingsLib.MAIL_RE.test(String(existing.email || ''));
        if (canMail && !rateLimit(String(existing._id), 'loyalty-send', 5, 60 * 60 * 1000)) {
            const card = loyaltyCard(await db.findBookings({ salon: salon._id, client: existing._id }), existing, loyaltySettingsOf(salon));
            await sendLoyaltyCardEmail(existing, salon, { ...card, url: loyaltyUrl(existing._id), wallet: walletLinks(existing._id) });
        }
        return json(res, 200, { success: true, data: { existing: true, emailed: canMail } });
    }
    const settings = loyaltySettingsOf(salon), at = new Date().toISOString();
    const gift = settings.mode === 'points' ? { type: 'points', points: settings.welcomePoints } : { type: 'adjust', stamps: 1 };
    const client = await db.createClient(salon._id, {
        name, email, phone,
        ...(body.offers === true ? { offers: { ok: true, at } } : {}),
        ...(settings.welcome ? { loyaltyEvents: [{ ...gift, at, by: 'welcome' }] } : {}),
    });
    json(res, 201, { success: true, data: { url: loyaltyUrl(client._id) } });
    if (email) {
        const card = loyaltyCard([], client, settings);
        sendLoyaltyCardEmail(client, salon, { ...card, url: loyaltyUrl(client._id), wallet: walletLinks(client._id) }).catch(() => {});
    }
});

route('GET', '/api/loyalty/:clientId/:sig/qr.svg', async (req, res, params) => {
    if (!safeEqual(params.sig, loyaltySig(params.clientId))) return json(res, 404, { success: false });
    sendQrSvg(res, `${SITE_URL}/pro?carte=${encodeURIComponent(params.clientId)}`);
});

// Carte vue par le client (lien personnel signé, sans connexion).
route('GET', '/api/loyalty/:clientId/:sig', async (req, res, params) => {
    if (!safeEqual(params.sig, loyaltySig(params.clientId))) return json(res, 404, { success: false, error: 'Carte introuvable' });
    const client = await db.findClientById(params.clientId);
    if (!client) return json(res, 404, { success: false, error: 'Carte introuvable' });
    const salon = await db.findSalonById(client.salon);
    const settings = loyaltySettingsOf(salon);
    if (!salon || !settings.enabled) return json(res, 404, { success: false, error: 'Carte introuvable' });
    const bookings = await db.findBookings({ salon: salon._id, client: client._id });
    const { version, visits, lastRedeemedAt, ...card } = loyaltyCard(bookings, client, settings);
    json(res, 200, {
        success: true,
        data: {
            salon: { name: salon.name || '', slug: salon.slug || '', logo: salon.logo || '' },
            theme: cardTheme(salon), booking: hasBooking(salon), scan: cardIsScanned(salon),
            firstName: String(client.name || '').trim().split(/\s+/)[0] || '',
            card,
            offers: client.offers?.ok === true,
            wallet: walletLinks(client._id),
        },
    });
});

// Le client accepte ou refuse les offres du commerce depuis sa carte.
route('POST', '/api/loyalty/:clientId/:sig/offers', async (req, res, params) => {
    if (!safeEqual(params.sig, loyaltySig(params.clientId))) return json(res, 404, { success: false, error: 'Carte introuvable' });
    if (rateLimit(params.clientId, 'loyalty-offers', 30, 60 * 60 * 1000)) return json(res, 429, { success: false, error: 'Trop d\'essais, réessayez dans une heure.' });
    const { ok } = await parseBody(req);
    if (typeof ok !== 'boolean') return json(res, 400, { success: false, error: 'Choix invalide.' });
    if (!(await db.findClientById(params.clientId))) return json(res, 404, { success: false, error: 'Carte introuvable' });
    await db.updateClient(params.clientId, { offers: { ok, at: new Date().toISOString() } });
    json(res, 200, { success: true, data: { ok } });
});

// ---- Carte de fidélité dans Apple Wallet / Google Wallet ----
// Inactif tant que les clés ne sont pas dans Render (voir docs/WALLET.md).
function walletLinks(clientId) {
    const sig = loyaltySig(clientId);
    const id = encodeURIComponent(String(clientId));
    return {
        apple: appleWallet.appleConfig().enabled ? `${SITE_URL}/api/wallet/apple-pass/${id}/${sig}` : null,
        google: googleWallet.googleConfig().enabled ? `${SITE_URL}/api/wallet/google/${id}/${sig}` : null,
    };
}
const applePassAuth = serial => crypto.createHmac('sha256', JWT_SECRET).update(`applepass:${serial}`).digest('hex').slice(0, 40);

// Carte d'un client à partir de son id (null si introuvable ou carte désactivée).
async function loyaltyContextById(clientId) {
    const client = await db.findClientById(clientId);
    if (!client) return null;
    const salon = await db.findSalonById(client.salon);
    const settings = loyaltySettingsOf(salon);
    if (!salon || !settings.enabled) return null;
    const bookings = await db.findBookings({ salon: salon._id, client: client._id });
    const card = loyaltyCard(bookings, client, settings);
    const firstName = String(client.name || '').trim().split(/\s+/)[0] || '';
    return { client, salon, settings, card, firstName };
}

// Logo du salon prêt pour la carte (marges retirées), gardé 1 h en mémoire. null si absent
// ou illisible : la carte utilise alors l'icône par défaut.
const logoCache = new Map();
const LOGO_MAX_BYTES = 5 * 1024 * 1024;
async function fetchLogo(logo) {
    if (/^\/uploads\/[\w.-]+$/.test(logo)) return fs.promises.readFile(path.join(UPLOAD_DIR, path.basename(logo)));
    // Adresse saisie par le salon : jamais vers le réseau interne (mêmes règles que les webhooks).
    if (!(await isPublicWebhookUrl(logo))) return null;
    return new Promise((resolve, reject) => {
        const req = require('https').get(logo, { lookup: webhookLookup, agent: false }, r => {
            if (r.statusCode !== 200) { r.destroy(); return finish(new Error(`HTTP ${r.statusCode}`)); }
            const chunks = []; let size = 0;
            r.on('data', c => { size += c.length; if (size > LOGO_MAX_BYTES) req.destroy(new Error('logo trop lourd')); else chunks.push(c); });
            r.on('end', () => finish(null, Buffer.concat(chunks)));
            r.on('error', finish);
        });
        const timer = setTimeout(() => req.destroy(new Error('délai dépassé')), 5000);
        function finish(err, buf) { clearTimeout(timer); err ? reject(err) : resolve(buf); }
        req.on('error', finish);
    });
}
function salonLogo(salon) {
    const logo = typeof salon?.logo === 'string' ? salon.logo : '';
    if (!logo) return Promise.resolve(null);
    const hit = logoCache.get(logo);
    if (hit && hit.exp > Date.now()) return hit.promise;
    if (logoCache.size > 200) logoCache.clear();
    const entry = { exp: Date.now() + 60 * 60 * 1000 };
    entry.promise = fetchLogo(logo).then(b => (b ? trimLogo(b) : null)).catch(e => {
        console.error('  ⚠️ Logo du salon (Wallet):', e.message);
        return null;
    }).then(png => { if (!png) entry.exp = Date.now() + 5 * 60 * 1000; return png; });
    logoCache.set(logo, entry);
    return entry.promise;
}

function walletImageUrls(ctx) {
    const sig = loyaltySig(ctx.client._id);
    const id = encodeURIComponent(String(ctx.client._id));
    // Change avec les couleurs ou le logo : Google recharge alors les images.
    const v = crypto.createHash('sha1').update(JSON.stringify([cardTheme(ctx.salon), ctx.salon.logo || ''])).digest('hex').slice(0, 8);
    return {
        scanUrl: loyaltyScanUrl(ctx.salon, ctx.client._id),
        stripUrl: `${SITE_URL}/api/wallet/strip/${id}/${sig}?v=${ctx.card.mode === 'points' ? `p${ctx.card.points}` : ctx.card.stamps}-${ctx.card.stampsRequired}-${v}`,
        logoUrl: `${SITE_URL}/api/wallet/icon/${encodeURIComponent(String(ctx.salon._id))}?v=${v}`,
        cardUrl: loyaltyUrl(ctx.client._id),
    };
}

// À appeler quand la carte d'un client change (visite faite, récompense, correction).
// Ne bloque jamais : les erreurs sont seulement journalisées.
async function walletRefresh(clientId) {
    try {
        const apple = appleWallet.appleConfig(), google = googleWallet.googleConfig();
        if (!clientId || (!apple.enabled && !google.enabled)) return;
        const ctx = await loyaltyContextById(clientId);
        if (!ctx) return;
        await db.updateClient(ctx.client._id, { walletUpdatedAt: Math.floor(Date.now() / 1000) });
        if (apple.enabled) {
            const regs = await db.findWalletRegistrations({ passTypeId: apple.passTypeId, serial: String(ctx.client._id) });
            const invalid = await appleWallet.pushUpdates([...new Set(regs.map(r => r.pushToken))], apple);
            await db.deleteWalletRegistrationsByToken(invalid);
        }
        if (google.enabled) await googleWallet.updateObject({ ...ctx, ...walletImageUrls(ctx) }, google);
    } catch (e) {
        console.error('  ⚠️ Wallet (mise à jour):', e.message);
    }
}

// Réglages de la carte changés : met à jour toutes les cartes Wallet déjà ajoutées du salon.
async function walletRefreshSalon(salonId) {
    try {
        const apple = appleWallet.appleConfig(), google = googleWallet.googleConfig();
        if (!apple.enabled && !google.enabled) return;
        const clients = await db.findClients({ salon: salonId });
        for (const c of clients) {
            if (c.walletAdded || c.walletUpdatedAt) await walletRefresh(c._id); // seulement les clients qui ont une carte Wallet
        }
    } catch (e) {
        console.error('  ⚠️ Wallet (mise à jour salon):', e.message);
    }
}

function walletSigOk(params) {
    return safeEqual(params.sig, loyaltySig(params.clientId));
}

async function sendApplePass(res, ctx) {
    const cfg = appleWallet.appleConfig();
    const serial = String(ctx.client._id);
    const pkpass = await appleWallet.buildPass({
        cfg, salon: ctx.salon, firstName: ctx.firstName, card: ctx.card, serial,
        authToken: applePassAuth(serial), webServiceURL: `${SITE_URL}/api/wallet/apple`,
        cardUrl: loyaltyUrl(serial), scanUrl: loyaltyScanUrl(ctx.salon, serial), bookUrl: ctx.salon.slug && hasBooking(ctx.salon) ? `${SITE_URL}/s/${ctx.salon.slug}` : '',
        logo: await salonLogo(ctx.salon),
    });
    const lastMod = new Date((ctx.client.walletUpdatedAt || Math.floor(Date.now() / 1000)) * 1000).toUTCString();
    res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': 'attachment; filename="carte-fidelite.pkpass"',
        'Last-Modified': lastMod,
        'Cache-Control': 'no-store',
    });
    res.end(pkpass);
}

// Télécharger la carte Apple Wallet (lien personnel signé).
route('GET', '/api/wallet/apple-pass/:clientId/:sig', async (req, res, params) => {
    if (!appleWallet.appleConfig().enabled || !walletSigOk(params)) return json(res, 404, { success: false });
    const ctx = await loyaltyContextById(params.clientId);
    if (!ctx) return json(res, 404, { success: false });
    if (!ctx.client.walletAdded) db.updateClient(ctx.client._id, { walletAdded: true }).catch(() => {});
    try { await sendApplePass(res, ctx); } catch (e) {
        console.error('  ❌ Apple Wallet (création):', e.message);
        json(res, 500, { success: false, error: 'Carte Wallet indisponible' });
    }
});

// Ajouter à Google Wallet : redirection vers Google avec la carte signée.
route('GET', '/api/wallet/google/:clientId/:sig', async (req, res, params) => {
    const cfg = googleWallet.googleConfig();
    if (!cfg.enabled || !walletSigOk(params)) return json(res, 404, { success: false });
    const ctx = await loyaltyContextById(params.clientId);
    if (!ctx) return json(res, 404, { success: false });
    if (!ctx.client.walletAdded) db.updateClient(ctx.client._id, { walletAdded: true }).catch(() => {});
    const url = googleWallet.saveUrl({ ...ctx, ...walletImageUrls(ctx), origins: [SITE_URL] }, cfg);
    res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' });
    res.end();
});

// Images utilisées par Google Wallet (bande de tampons, logo par défaut).
route('GET', '/api/wallet/strip/:clientId/:sig', async (req, res, params) => {
    if (!walletSigOk(params)) return json(res, 404, { success: false });
    const ctx = await loyaltyContextById(params.clientId);
    if (!ctx) return json(res, 404, { success: false });
    // Format conseillé par Google pour l'image de la carte : 1032 × 336.
    const png = await stampStripPng({ stamps: ctx.card.stamps, stampsRequired: ctx.card.stampsRequired, progress: ctx.card.progress, theme: cardTheme(ctx.salon), width: 344, height: 112, scale: 3 });
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' });
    res.end(png);
});
route('GET', '/api/wallet/icon/:salonId', async (req, res, params) => {
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    // Google découpe le logo en rond : on garde une marge.
    const png = await iconPng({ theme: cardTheme(salon), logo: await salonLogo(salon), size: 660, safe: 0.7 });
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' });
    res.end(png);
});

// ---- Service web Apple Wallet (appelé par les iPhone qui ont ajouté la carte) ----
function applePassAuthOk(req, serial) {
    const h = String(req.headers.authorization || '');
    return h.startsWith('ApplePass ') && safeEqual(h.slice(10), applePassAuth(serial));
}
const appleTypeOk = ptid => { const cfg = appleWallet.appleConfig(); return cfg.enabled && ptid === cfg.passTypeId; };

route('POST', '/api/wallet/apple/v1/devices/:deviceId/registrations/:passTypeId/:serial', async (req, res, params) => {
    if (!appleTypeOk(params.passTypeId)) return json(res, 404, {});
    if (!applePassAuthOk(req, params.serial)) { res.writeHead(401); return res.end(); }
    const body = await parseBody(req);
    const pushToken = str(body.pushToken, 200);
    if (!pushToken || !/^[\w-]{1,100}$/.test(params.deviceId)) { res.writeHead(400); return res.end(); }
    const created = await db.upsertWalletRegistration({ deviceLibraryId: params.deviceId, passTypeId: params.passTypeId, serial: params.serial, pushToken });
    res.writeHead(created ? 201 : 200); res.end();
});

route('DELETE', '/api/wallet/apple/v1/devices/:deviceId/registrations/:passTypeId/:serial', async (req, res, params) => {
    if (!appleTypeOk(params.passTypeId)) return json(res, 404, {});
    if (!applePassAuthOk(req, params.serial)) { res.writeHead(401); return res.end(); }
    await db.deleteWalletRegistration({ deviceLibraryId: params.deviceId, passTypeId: params.passTypeId, serial: params.serial });
    res.writeHead(200); res.end();
});

route('GET', '/api/wallet/apple/v1/devices/:deviceId/registrations/:passTypeId', async (req, res, params) => {
    if (!appleTypeOk(params.passTypeId)) return json(res, 404, {});
    const since = parseInt(new URL(req.url, 'http://localhost').searchParams.get('passesUpdatedSince') || '0', 10) || 0;
    const regs = await db.findWalletRegistrations({ deviceLibraryId: params.deviceId, passTypeId: params.passTypeId });
    const serials = [];
    let last = since;
    for (const r of regs) {
        const c = await db.findClientById(r.serial);
        const t = Number(c && c.walletUpdatedAt) || 0;
        if (c && t > since) { serials.push(r.serial); last = Math.max(last, t); }
    }
    if (!serials.length) { res.writeHead(204); return res.end(); }
    json(res, 200, { serialNumbers: serials, lastUpdated: String(last) });
});

route('GET', '/api/wallet/apple/v1/passes/:passTypeId/:serial', async (req, res, params) => {
    if (!appleTypeOk(params.passTypeId)) return json(res, 404, {});
    if (!applePassAuthOk(req, params.serial)) { res.writeHead(401); return res.end(); }
    const ctx = await loyaltyContextById(params.serial);
    if (!ctx) return json(res, 404, {});
    try { await sendApplePass(res, ctx); } catch (e) {
        console.error('  ❌ Apple Wallet (mise à jour):', e.message);
        json(res, 500, {});
    }
});

route('POST', '/api/wallet/apple/v1/log', async (req, res) => {
    const body = await parseBody(req);
    const logs = Array.isArray(body.logs) ? body.logs.slice(0, 10) : [];
    for (const l of logs) console.log('  📱 Apple Wallet log:', String(l).slice(0, 300));
    res.writeHead(200); res.end();
});

// Clients
route('GET', '/api/pro/salon/:salonId/clients', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const [clients, bookings] = await Promise.all([
        db.findClients({ salon: params.salonId }),
        db.findBookings({ salon: params.salonId }),
    ]);
    const byClient = groupBookingsByClient(bookings);
    const today = localDateStr();
    const salonForLoyalty = await db.findSalonById(params.salonId);
    const loyalty = loyaltySettingsOf(salonForLoyalty);
    const theme = cardTheme(salonForLoyalty);
    const data = clients.map(c => {
        const cb = byClient.get(String(c._id));
        const row = { ...c, insights: clientInsights(cb, today) };
        if (loyalty.enabled) row.loyalty = { ...loyaltyCard(cb, c, loyalty, today), url: loyaltyUrl(c._id), theme, sentAt: c.loyaltySentAt || null, lastVisit: lastVisitAt(c, row.insights.lastVisit), nudgedAt: c.loyaltyNudgedAt || null };
        delete row.loyaltyEvents;
        return row;
    });
    // Alphabetical (accents/case ignored) so a long imported list is easy to browse.
    data.sort((x, y) => (x.name || '').localeCompare(y.name || '', 'fr', { sensitivity: 'base' }));
    json(res, 200, { success: true, data });
});

// Client search autocomplete (must be before /:clientId route)
route('GET', '/api/pro/salon/:salonId/clients/search', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false });
    const url = new URL(req.url, 'http://localhost');
    const q = (url.searchParams.get('q') || '').toLowerCase().trim();
    if (q.length < 2) return json(res, 200, { success: true, data: [] });
    const clients = await db.findClients({ salon: params.salonId });
    const filtered = clients.filter(c =>
        (c.name || '').toLowerCase().includes(q) ||
        (c.phone || '').includes(q) ||
        (c.email || '').toLowerCase().includes(q)
    ).slice(0, 8);
    json(res, 200, { success: true, data: filtered });
});

// Single client + booking history
route('GET', '/api/pro/salon/:salonId/clients/:clientId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const client = await db.findClientById(params.clientId);
    if (!client || String(client.salon) !== String(params.salonId)) return json(res, 404, { success: false });
    const bookings = await db.findBookings({ salon: params.salonId, client: params.clientId });
    const salon = await db.findSalonById(params.salonId);
    const loyalty = loyaltySettingsOf(salon);
    const data = { ...client, insights: clientInsights(bookings), recentBookings: bookings.slice(0, 15) };
    if (loyalty.enabled) data.loyalty = { ...loyaltyCard(bookings, client, loyalty), url: loyaltyUrl(client._id), theme: cardTheme(salon), sentAt: client.loyaltySentAt || null, whatsapp: loyaltyWhatsappUrl(salon, client) };
    delete data.loyaltyEvents;
    json(res, 200, { success: true, data });
});

// Update client notes
route('PUT', '/api/pro/salon/:salonId/clients/:clientId/notes', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 403, { success: false, error: 'Accès refusé' });
    const body = await parseBody(req);
    if (!inSalon(await db.findClientById(params.clientId), params.salonId)) {
        return json(res, 404, { success: false, error: 'Client introuvable' });
    }
    await db.updateClient(params.clientId, { notes: str(body.notes, 5000) });
    json(res, 200, { success: true });
});

// SMS Status
route('GET', '/api/pro/salon/:salonId/sms-status', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    json(res, 200, {
        success: true,
        data: {
            credits: salon.smsCredits || 0,
            packs: SMS_PACKS,
            configured: !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
            settings: smsSettingsOf(salon),
            // Name shown to clients instead of a phone number (TWILIO_ALPHA_SENDER).
            sender: {
                enabled: process.env.TWILIO_ALPHA_SENDER === 'true',
                name: senderNameFor(salon),
                default: senderNameFor(salon, { custom: false }),
            },
        }
    });
});

route('PUT', '/api/pro/salon/:salonId/sms-settings', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false });
    const body = await parseBody(req);
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false });
    // Only the fields sent are changed: the mobile app sends the toggles only
    // and must not wipe the sender name set on the web portal.
    const smsSettings = smsSettingsOf(salon);
    if ('clientConfirmation' in body) smsSettings.clientConfirmation = body.clientConfirmation === true;
    if ('clientReminder' in body) smsSettings.clientReminder = body.clientReminder !== false;
    if ('ownerNotification' in body) smsSettings.ownerNotification = !!body.ownerNotification;
    if ('ownerPhone' in body) smsSettings.ownerPhone = String(body.ownerPhone || '').trim();
    const previousSender = smsSettings.senderName || '';
    if ('senderName' in body) {
        const raw = String(body.senderName || '').trim();
        const name = smsSenderName(raw);
        if (raw && !name) return json(res, 400, { success: false, error: "Le nom d'expéditeur doit contenir au moins une lettre (11 caractères max, sans accents)." });
        if (name && isProtectedSenderName(name)) return json(res, 400, { success: false, error: "Ce nom d'expéditeur n'est pas autorisé (nom de banque, d'opérateur ou de marque protégée)." });
        smsSettings.senderName = name;
    }
    // Employees may flip the client SMS toggles (mobile app), not the owner's
    // settings: sender name, alert phone, owner alert.
    if (user.role === 'employee') {
        const before = smsSettingsOf(salon);
        if (['senderName', 'ownerPhone', 'ownerNotification'].some(k => smsSettings[k] !== before[k])) {
            return json(res, 403, { success: false, error: 'Réservé au propriétaire du salon' });
        }
    }
    await db.updateSalon(params.salonId, { smsSettings });
    if (smsSettings.senderName !== previousSender) {
        await db.addSalonLog(params.salonId, 'sms_sender_changed', { from: previousSender, to: smsSettings.senderName, role: user.role });
    }
    json(res, 200, { success: true, data: smsSettings });
});

// Buy SMS credits via Stripe checkout
route('POST', '/api/pro/sms/buy', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role === 'employee') return json(res, 403, { success: false });

    const body = await parseBody(req);
    const pack = pick(SMS_PACKS, body.pack);
    if (!pack) return json(res, 400, { success: false, error: 'Pack invalide (starter | pro | max)' });

    // Packs are only sold once real SMS can go out (paid Twilio account):
    // set SMS_SALES_ENABLED=true on Render to open sales.
    if (process.env.SMS_SALES_ENABLED !== 'true') {
        return json(res, 503, { success: false, error: 'Les SMS seront bientôt disponibles. Aucun paiement n\'a été effectué.' });
    }

    const salon = await db.findSalonById(user.salonId);
    if (!salon) return json(res, 404, { success: false });

    const baseUrl = SITE_URL;

    const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        mode: 'payment',
        line_items: [{
            price_data: {
                currency: 'chf',
                unit_amount: pack.priceChf * 100,
                product_data: {
                    name: `Kreno — ${pack.label} (${pack.credits} SMS)`,
                    description: `${pack.credits} crédits SMS pour ${salon.name}`,
                },
            },
            quantity: 1,
        }],
        metadata: {
            type: 'sms_credits',
            salonId: String(user.salonId),
            credits: String(pack.credits),
            packName: pack.label,
        },
        success_url: `${baseUrl}/pro?sms_success=1`,
        cancel_url: `${baseUrl}/pro?sms_cancel=1`,
    });

    console.log(`[SMS Credits] Session créée: ${session.id} — ${pack.label} pour salon ${user.salonId}`);
    json(res, 200, { success: true, url: session.url });
});

// ==========================
//  STRIPE CHECKOUT API
// ==========================

const stripe = process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;

route('POST', '/api/stripe/create-checkout', async (req, res) => {
    if (!stripe) return json(res, 500, { success: false, error: 'Stripe non configuré' });
    const body = await parseBody(req);
    const plan = body.plan || 'pro';
    const planInfo = pick(PLAN_PRICES, plan);
    if (!planInfo) return json(res, 400, { success: false, error: 'Plan invalide' });

    const baseUrl = SITE_URL;

    try {
        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            mode: 'subscription',
            line_items: [{
                price_data: {
                    currency: 'chf',
                    product_data: { name: planInfo.name, description: `Kreno ${planInfo.name} — ${planInfo.employees === 999 ? 'employés illimités' : `vous + ${planInfo.employees} employé${planInfo.employees > 1 ? 's' : ''}`}` },
                    unit_amount: planInfo.amount,
                    recurring: { interval: 'month' }
                },
                quantity: 1
            }],
            metadata: { plan, salonName: body.salonName || '', ownerEmail: body.email || '' },
            customer_email: body.email || undefined,
            success_url: `${baseUrl}/saas/index.html?checkout=success&plan=${plan}`,
            cancel_url: `${baseUrl}/saas/index.html?checkout=cancel`
        });

        json(res, 200, { success: true, data: { url: session.url, sessionId: session.id } });
    } catch (err) {
        console.error('Stripe error:', err.message);
        json(res, 500, { success: false, error: err.message });
    }
});

route('GET', '/api/stripe/public-key', async (req, res) => {
    json(res, 200, { success: true, data: { publicKey: process.env.STRIPE_PUBLIC_KEY || '' } });
});

// Stripe Customer Portal Session
route('POST', '/api/stripe/portal/session', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Unauthorized' });

    const salon = await db.findSalonById(user.salonId);
    if (!salon || !salon.subscription?.stripeCustomerId) {
        return json(res, 400, { success: false, error: 'Ce salon n\'a pas de client Stripe actif' });
    }

    if (!stripe) {
        return json(res, 500, { success: false, error: 'Stripe API not configured' });
    }

    try {
        const baseUrl = SITE_URL;
        const session = await stripe.billingPortal.sessions.create({
            customer: salon.subscription.stripeCustomerId,
            return_url: `${baseUrl}/pro`,
        });
        return json(res, 200, { success: true, data: { url: session.url } });
    } catch (err) {
        console.error('Stripe Portal error:', err.message);
        return json(res, 500, { success: false, error: err.message });
    }
});

// ---- Referral code generator ----
const genId = () => require('crypto').randomBytes(12).toString('hex');

async function generateUniqueReferralCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/I/1 for clarity
    for (let attempt = 0; attempt < 10; attempt++) {
        let code = '';
        const bytes = require('crypto').randomBytes(6);
        for (let i = 0; i < 6; i++) code += chars[bytes[i] % chars.length];
        const existing = await db.findSalons({ 'referral.code': code });
        if (!existing || existing.length === 0) return code;
    }
    // Fallback: timestamp-based
    return Date.now().toString(36).toUpperCase().slice(-6);
}

// ---- Sector templates ----

// Each template defines a complete visual theme for the client-facing booking site.
// Dark themes: coiffure, massage — Light themes: beaute, ongles, epilation, autre
const SECTOR_TEMPLATES = {
    coiffure: {
        // Dark urban — barber/coiffure vibe
        primaryColor: '#4F46E5',   // Indigo vif
        accentColor:  '#818CF8',   // Indigo clair
        backgroundColor: '#09090e',// Noir quasi-total
        textColor:    '#F3F4F6',   // Blanc doux
        icon: '✂️',
        heroSubtitle: 'Coiffure & Barber — Excellence et style sur mesure',
        services: [
            { name: 'Coupe homme',    icon: '✂️',  price: 25, duration: 30 },
            { name: 'Coupe femme',    icon: '💇‍♀️', price: 45, duration: 45 },
            { name: 'Barbe',          icon: '🪒',  price: 20, duration: 20 },
            { name: 'Coloration',     icon: '🎨',  price: 80, duration: 90 },
            { name: 'Brushing',       icon: '💨',  price: 30, duration: 30 },
        ],
    },
    beaute: {
        // Light elegant — institut beauté / spa
        primaryColor: '#BE185D',   // Rose profond
        accentColor:  '#EC4899',   // Rose vif
        backgroundColor: '#FFFBFE',// Blanc crème pur
        textColor:    '#1C0D19',   // Presque noir, nuance rose
        icon: '✨',
        heroSubtitle: 'Institut beauté & Spa — Prenez soin de vous',
        services: [
            { name: 'Soin visage',       icon: '✨', price: 65, duration: 60 },
            { name: 'Gommage corps',     icon: '🌸', price: 55, duration: 45 },
            { name: 'Massage relaxant',  icon: '💆‍♀️', price: 70, duration: 60 },
            { name: 'Maquillage',        icon: '💄', price: 50, duration: 45 },
            { name: 'Épilation sourcils',icon: '👁️', price: 15, duration: 15 },
        ],
    },
    epilation: {
        // Light soft lavender — épilation
        primaryColor: '#7C3AED',   // Violet
        accentColor:  '#A78BFA',   // Lavande
        backgroundColor: '#FAF7FF',// Blanc lavande très doux
        textColor:    '#1e0a2e',   // Presque noir, nuance violette
        icon: '🌿',
        heroSubtitle: 'Épilation douce et professionnelle',
        services: [
            { name: 'Jambes complètes', icon: '🦵', price: 40, duration: 45 },
            { name: 'Maillot intégral', icon: '🌿', price: 30, duration: 25 },
            { name: 'Aisselles',        icon: '✨', price: 15, duration: 15 },
            { name: 'Sourcils',         icon: '👁️', price: 12, duration: 15 },
            { name: 'Lèvre supérieure', icon: '💋', price: 10, duration: 10 },
        ],
    },
    ongles: {
        // Light rose blush — nail art / manucure
        primaryColor: '#E11D6B',   // Rose vif / fuchsia
        accentColor:  '#FB7185',   // Rose clair
        backgroundColor: '#FFF0F5',// Blanc rosé nacré
        textColor:    '#1a0510',   // Presque noir, nuance rose
        icon: '💅',
        heroSubtitle: 'Manucure & Nail Art — L\'art à portée de main',
        services: [
            { name: 'Manucure classique', icon: '💅', price: 35, duration: 45 },
            { name: 'Pédicure',           icon: '🦶', price: 40, duration: 45 },
            { name: 'Pose gel',           icon: '✨', price: 55, duration: 60 },
            { name: 'Nail art',           icon: '🎨', price: 70, duration: 75 },
            { name: 'Dépose gel',         icon: '🌟', price: 20, duration: 20 },
        ],
    },
    massage: {
        // Dark forest / zen — massage & bien-être
        primaryColor: '#059669',   // Emeraude
        accentColor:  '#34D399',   // Vert menthe
        backgroundColor: '#080f0b',// Vert nuit très sombre
        textColor:    '#ECFDF5',   // Blanc verdâtre doux
        icon: '💆',
        heroSubtitle: 'Massage & Bien-être — Votre sanctuaire de détente',
        services: [
            { name: 'Massage relaxant', icon: '💆', price: 75, duration: 60 },
            { name: 'Massage sportif',  icon: '💪', price: 85, duration: 60 },
            { name: 'Shiatsu',          icon: '☯️', price: 80, duration: 60 },
            { name: 'Réflexologie',     icon: '🦶', price: 65, duration: 45 },
            { name: 'Hot stones',       icon: '🪨', price: 90, duration: 75 },
        ],
    },
    autre: {
        // Light neutral — universel
        primaryColor: '#6366F1',   // Indigo Kreno
        accentColor:  '#818CF8',   // Indigo clair
        backgroundColor: '#F8FAFC',// Blanc gris très doux
        textColor:    '#1e293b',   // Slate foncé
        icon: '🏪',
        heroSubtitle: 'Réservez votre rendez-vous en quelques secondes',
        services: [
            { name: 'Consultation', icon: '📋', price: 50, duration: 30 },
            { name: 'Séance',       icon: '⏱️', price: 80, duration: 60 },
        ],
    },
};

// Page de paiement Stripe d'un salon inscrit mais pas encore actif.
async function createSignupCheckout(salon, owner) {
    const plan = planOf(salon);
    const planInfo = PLAN_PRICES[plan];
    const fromLoyaltySite = salon.subscription.brand === 'loyalty';
    const refCode = salon.referral?.referredBy || '';
    const referrer = refCode ? (await db.findSalons({ 'referral.code': refCode }))[0] : null;
    const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        mode: 'subscription',
        line_items: [{
            price_data: {
                currency: 'chf',
                product_data: {
                    name: planInfo.name,
                    description: fromLoyaltySite ? `${loyaltyBrand.NAME}, carte de fidélité` : `Kreno ${planInfo.name} — ${planInfo.employees === 999 ? 'employés illimités' : `vous + ${planInfo.employees} employé${planInfo.employees > 1 ? 's' : ''}`}`
                },
                unit_amount: planInfo.amount,
                recurring: { interval: 'month' }
            },
            quantity: 1
        }],
        metadata: {
            plan,
            salonId: salon._id,
            salonName: salon.name,
            ownerEmail: owner.email,
            ownerName: owner.name || '',
            referralCode: referrer ? refCode : '',
            referrerSalonId: referrer ? String(referrer._id) : '',
            ...(fromLoyaltySite ? { brand: 'loyalty' } : {}),
        },
        customer_email: owner.email,
        // Parrainé : 30 jours d'essai au lieu de 14.
        subscription_data: { trial_period_days: referrer ? 30 : 14 },
        success_url: fromLoyaltySite ? `${loyaltyBrand.SITE}/merci` : `${SITE_URL}/saas/success.html?plan=${plan}&salon=${encodeURIComponent(salon.name)}${referrer ? '&ref=1' : ''}`,
        cancel_url: fromLoyaltySite ? `${loyaltyBrand.SITE}/#tarif` : `${SITE_URL}/saas/index.html?checkout=cancel`
    });
    await db.updateSalon(salon._id, { 'subscription.checkoutSessionId': session.id });
    return session;
}

// Reprend une inscription restée sur « paiement en attente ».
async function resumeSignup(res, salon, owner, plan) {
    try {
        const previousId = salon.subscription.checkoutSessionId;
        if (previousId) {
            const previous = await stripe.checkout.sessions.retrieve(previousId);
            if (previous.status === 'complete') {
                // Déjà payé, mais la confirmation de Stripe n'est pas arrivée : on active sans repayer.
                await activateSubscription(previous);
                return json(res, 200, { success: true, data: { active: true, url: '/pro' } });
            }
            // Une seule page de paiement ouverte à la fois, sinon deux abonnements seraient possibles.
            if (previous.status === 'open') await stripe.checkout.sessions.expire(previousId);
        }
        if (plan !== planOf(salon) && salon.subscription.brand !== 'loyalty') {
            const { updates } = await planChange(salon, plan);
            if (plan === 'fidelite' && !salon.loyalty) updates.loyalty = loyaltyFromDraft(null);
            await db.updateSalon(salon._id, updates);
            salon = { ...salon, ...updates };
        }
        const session = await createSignupCheckout(salon, owner);
        json(res, 200, { success: true, data: { url: session.url, sessionId: session.id, salonSlug: salon.slug } });
    } catch (err) {
        console.error('Resume signup error:', err.message);
        json(res, 502, { success: false, error: 'La page de paiement ne répond pas. Réessayez dans un instant.' });
    }
}

// Depuis l'Espace Pro : terminer l'inscription (la formule peut encore changer).
route('POST', '/api/stripe/resume-checkout', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role !== 'owner' || user.impersonatedBy) return json(res, 401, { success: false, error: 'Non autorisé' });
    if (!stripe) return json(res, 500, { success: false, error: 'Stripe non configuré' });
    const body = await parseBody(req);
    const [salon, owner] = await Promise.all([db.findSalonById(user.salonId), db.findOwnerById(user.ownerId)]);
    if (!salon || !owner) return json(res, 404, { success: false, error: 'Salon introuvable' });
    if (salon.subscription?.status !== 'pending_payment') return json(res, 409, { success: false, error: 'Votre abonnement est déjà actif. Reconnectez-vous.' });
    const plan = body.plan || planOf(salon);
    if (!pick(PLAN_PRICES, plan)) return json(res, 400, { success: false, error: 'Plan invalide.' });
    return resumeSignup(res, salon, owner, plan);
});

// Paiement Stripe terminé : le salon devient actif, en essai.
async function activateSubscription(session) {
    const salonId = session.metadata?.salonId;
    const salon = salonId ? await db.findSalonById(salonId) : null;
    if (!salon) return;
    // Stripe peut renvoyer le même événement : ne pas remettre un salon payant en essai.
    if (salon.subscription?.stripeSubscriptionId === session.subscription) return;
    const plan = session.metadata?.plan || 'pro';
    const ownerEmail = session.metadata?.ownerEmail;
    const salonName = session.metadata?.salonName;
    const refCode = session.metadata?.referralCode || '';

    // Determine trial length (30j if referred, 14j otherwise)
    const trialDays = session.metadata?.referrerSalonId ? 30 : 14;
    const trialEnd = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString();
    const SMS_CREDITS_BY_PLAN = { fidelite: 0, starter: 0, pro: 200, premium: 400 };
    const initialSms = SMS_CREDITS_BY_PLAN[plan] || 0;
    await db.updateSalon(salonId, {
        active: true,
        'subscription.status': 'trial',
        'subscription.trialEnd': trialEnd,
        'subscription.stripeCustomerId': session.customer,
        'subscription.stripeSubscriptionId': session.subscription,
        ...(initialSms > 0 ? { smsCredits: initialSms } : {}),
    });
    console.log(`✅ Salon ${salonId} activé (plan: ${plan}, trial ${trialDays}j jusqu'au ${trialEnd}${initialSms > 0 ? `, ${initialSms} SMS crédités` : ''})`);
    await db.addSalonLog(salonId, 'subscription_activated', { plan, trialEnd, stripeCustomerId: session.customer, referredBy: refCode || null });

    // Send welcome email (non-blocking)
    const baseUrl = SITE_URL;
    if (ownerEmail) {
        const ownerNameMeta = session.metadata?.ownerName || '';
        if (session.metadata?.brand === 'loyalty') {
            sendLoyaltyWelcomeEmail(ownerEmail, ownerNameMeta || salonName, salonName || 'votre commerce', trialDays);
        } else {
            sendWelcomeEmail(ownerEmail, ownerNameMeta || salonName, salonName || 'Votre salon', plan, baseUrl, trialDays);
        }
    }
    // Notify admin of new paying subscription
    if (process.env.ADMIN_EMAIL) {
        sendAdminNewSubscriptionEmail(process.env.ADMIN_EMAIL, {
            salonName: salonName || 'Inconnu',
            ownerEmail: ownerEmail || 'N/A',
            plan,
            salonId,
            baseUrl,
        });
    }
}

// Register + Checkout in one step
route('POST', '/api/stripe/register-and-checkout', async (req, res) => {
    const ip = getClientIP(req);
    if (rateLimit(ip, 'register', 5, 10 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Trop de tentatives. Veuillez réessayer dans 10 minutes.' });
    }

    const body = await parseBody(req);
    const { salonName, ownerName, email, password, phone, plan, sector, referralCode } = body;
    const fromLoyaltySite = body.brand === 'loyalty';   // inscription depuis le site de la marque fidélité

    // Validation
    if (!salonName || !ownerName || !email || !password) {
        return json(res, 400, { success: false, error: 'Tous les champs obligatoires doivent être remplis.' });
    }
    if ([salonName, ownerName, email, password].some(v => typeof v !== 'string') ||
        (phone != null && typeof phone !== 'string') || (referralCode != null && typeof referralCode !== 'string') ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        return json(res, 400, { success: false, error: 'Champs invalides.' });
    }
    if (password.length < 6) {
        return json(res, 400, { success: false, error: 'Le mot de passe doit contenir au moins 6 caractères.' });
    }

    const planInfo = pick(PLAN_PRICES, plan || 'pro');
    if (!planInfo || (fromLoyaltySite && plan !== 'fidelite')) return json(res, 400, { success: false, error: 'Plan invalide.' });
    if (fromLoyaltySite && !loyaltyBrand.isLive()) {
        return json(res, 403, { success: false, error: "L'inscription n'est pas encore ouverte." });
    }

    // Check if email already exists
    const existingOwner = await db.findOwnerByEmail(email);
    if (existingOwner) {
        // Inscription commencée puis abandonnée sur la page de paiement : on la reprend.
        const pending = await db.findSalonById(existingOwner.salon);
        if (stripe && pending?.subscription?.status === 'pending_payment') {
            if (!(await db.comparePassword(existingOwner, password))) {
                return json(res, 400, { success: false, error: 'Une inscription est déjà commencée avec cet e-mail. Entrez le même mot de passe, ou connectez-vous sur l\'Espace Pro pour la terminer.' });
            }
            return resumeSignup(res, pending, existingOwner, plan || 'pro');
        }
        return json(res, 400, { success: false, error: 'Un compte avec cet email existe déjà. Connectez-vous sur l\'Espace Pro.' });
    }

    // Validate referral code if provided
    let referrerSalon = null;
    const refCode = referralCode ? referralCode.trim().toUpperCase() : '';
    if (refCode) {
        const salons = await db.findSalons({ 'referral.code': refCode });
        if (salons.length > 0) {
            referrerSalon = salons[0];
        }
        // If code not found, we ignore it silently (don't block registration)
    }

    // Generate unique referral code for the new salon (6 chars, uppercase alphanumeric)
    const newReferralCode = await generateUniqueReferralCode();

    // Generate slug from salon name (clean, with collision detection)
    const slug = await makeUniqueSlug(salonName);

    // Apply sector template (full theme)
    const tpl = pick(SECTOR_TEMPLATES, sector) || SECTOR_TEMPLATES.autre;
    const sectorServices = tpl.services.map(s => ({ _id: genId(), ...s, description: '', active: true }));

    try {
        // Create salon with full theme + referral info
        const salon = await db.createSalon({
            slug,
            name: salonName,
            sector: sector || 'autre',
            description: '',
            address: '',
            phone: phone || '',
            email: email,
            plan: plan || 'pro',
            logo: '',
            branding: {
                primaryColor: tpl.primaryColor,
                accentColor: tpl.accentColor,
                backgroundColor: tpl.backgroundColor,
                textColor: tpl.textColor,
                icon: tpl.icon || '✂️',
                heroTitle: `Bienvenue chez ${salonName}`,
                heroSubtitle: tpl.heroSubtitle,
            },
            referral: {
                code: newReferralCode,
                referredBy: referrerSalon ? refCode : '',
                rewardGranted: false,
            },
            services: sectorServices,
            hours: {
                lundi: { open: '09:00', close: '19:00' },
                mardi: { open: '09:00', close: '19:00' },
                mercredi: { open: '09:00', close: '19:00' },
                jeudi: { open: '09:00', close: '19:00' },
                vendredi: { open: '09:00', close: '19:00' },
                samedi: { open: '09:00', close: '18:00' },
            },
            subscription: { plan: plan || 'pro', status: 'pending_payment', price: PLAN_CHF[plan || 'pro'], ...(fromLoyaltySite ? { brand: 'loyalty' } : {}) },
            ...(plan === 'fidelite' ? { loyalty: loyaltyFromDraft(fromLoyaltySite ? body.card : null) } : {}),
            smsReminders: { enabled: false, status: 'En développement' },
            rating: 0,
            reviewCount: 0,
            active: false,
        });

        // Create owner
        const owner = await db.createOwner({
            salon: salon._id,
            name: ownerName,
            email: email.toLowerCase(),
            password: password,
            phone: phone || '',
            role: 'owner',
        });

        // Welcome email will be sent after Stripe payment confirmation (via webhook)

        const refLog = referrerSalon ? ` (parrainé par ${referrerSalon.name})` : '';
        console.log(`✅ Nouveau salon créé: ${salonName} (${plan}) par ${ownerName}${refLog}`);

        const token = createToken({ ownerId: owner._id, salonId: salon._id, role: 'owner' });
        const sessionData = {
            token,
            user: { id: owner._id, salonId: salon._id, name: owner.name, email: owner.email, role: 'owner' },
            salon: salon
        };

        // Create Stripe Checkout Session
        if (stripe) {
            const session = await createSignupCheckout(salon, owner);
            console.log(`[API Stripe] Session créée: ${session.id}, URL: ${session.url}`);
            return json(res, 200, { success: true, data: { url: session.url, sessionId: session.id, salonSlug: slug, sessionData } });
        } else {
            // Stripe not configured, just return success
            console.warn('[API Stripe] Stripe non configuré, retour URL vide');
            return json(res, 200, { success: true, data: { salonSlug: slug, message: 'Salon créé (Stripe non configuré)', sessionData } });
        }
    } catch (err) {
        console.error('Register error:', err.message);
        json(res, 500, { success: false, error: 'Erreur lors de la création du salon.' });
    }
});

// Un mois offert au parrain, une seule fois par filleul. Sans crédit possible (parrain sans
// abonnement Stripe, ou Stripe en panne), rien n'est noté : nouvel essai au paiement suivant.
async function rewardReferrer(filleul) {
    const code = filleul.referral?.referredBy;
    if (!code || filleul.referral.rewardGranted) return;
    const [parrain] = await db.findSalons({ 'referral.code': code });
    const customer = parrain?.subscription?.stripeCustomerId;
    if (!customer || parrain.subscription.status === 'cancelled') return;
    try {
        await stripe.customers.createBalanceTransaction(customer, {
            amount: -Math.round(monthlyPrice(parrain) * 100), // negative = credit
            currency: 'chf',
            description: `Parrainage Kreno — ${filleul.name} a rejoint la plateforme`,
        }, { idempotencyKey: `referral-${filleul._id}` });
    } catch (err) {
        console.error('Erreur crédit Stripe parrain:', err.message);
        return;
    }
    await db.updateSalon(filleul._id, { 'referral.rewardGranted': true });
    await db.addSalonLog(parrain._id, 'referral_reward_granted', { filleulSalonId: String(filleul._id), filleulName: filleul.name });
    const [owner] = await db.findOwners({ salon: parrain._id });
    if (owner?.email) sendReferralRewardEmail(owner.email, owner.name, filleul.name);
}

// Changement fait chez Stripe (fin d'essai, résiliation prévue, autre formule).
async function syncSubscription(sub, previous = {}) {
    const [salon] = await db.findSalons({ 'subscription.stripeSubscriptionId': sub.id });
    if (!salon || salon.subscription.status === 'cancelled') return;
    // Champ par champ : une facture reçue au même moment peut aussi écrire le statut.
    const updates = {};
    const amount = sub.items?.data?.[0]?.price?.unit_amount;
    // Seulement si le tarif vient de changer : un prix négocié garde sa formule.
    if (previous.items && Number.isInteger(amount) && amount !== Math.round(monthlyPrice(salon) * 100)) {
        const plan = planForAmount(amount) || planOf(salon);
        const { loyalty } = (await planChange(salon, plan)).updates;
        Object.assign(updates, { 'subscription.plan': plan, 'subscription.price': amount / 100 }, loyalty && { loyalty });
        await db.addSalonLog(salon._id, 'plan_change', { from: planOf(salon), to: plan, by: 'stripe' });
    }
    const status = statusFromStripe(sub.status);
    if (status) updates['subscription.status'] = status;
    if (sub.trial_end) updates['subscription.trialEnd'] = new Date(sub.trial_end * 1000).toISOString();
    const end = sub.cancel_at || (sub.cancel_at_period_end && (sub.current_period_end || sub.items?.data?.[0]?.current_period_end));
    updates['subscription.cancelAt'] = end ? new Date(end * 1000).toISOString() : null;
    await db.updateSalon(salon._id, updates);
}

// Stripe Webhook - activate subscription after payment
route('POST', '/api/stripe/webhook', async (req, res) => {
    // Get raw body as Buffer for Stripe signature verification
    const rawBody = await new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });

    let event;
    const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!endpointSecret || !stripe) {
        console.error('⚠️ STRIPE_WEBHOOK_SECRET manquant — webhook rejeté');
        return json(res, 400, { error: 'Webhook non configuré' });
    }
    try {
        const sig = req.headers['stripe-signature'];
        event = stripe.webhooks.constructEvent(rawBody, sig, endpointSecret);
    } catch (err) {
        console.error('⚠️ Webhook signature verification failed:', err.message);
        return json(res, 400, { error: 'Webhook signature invalide' });
    }

    console.log(`📩 Stripe Webhook: ${event.type}`);

    if (event.type === 'checkout.session.completed') {
        const session = event.data.object;
        const salonId = session.metadata?.salonId;

        // ---- Booking payment ----
        if (session.metadata?.type === 'booking' && session.metadata?.bookingId) {
            const bookingId = session.metadata.bookingId;
            const amountPaid = parseFloat(session.metadata.amountPaid || '0');
            const paymentMode = session.metadata.paymentMode;
            const paymentStatus = 'fully_paid';
            await db.updateBooking(bookingId, {
                status: 'confirmed',
                paymentStatus,
                amountPaid,
                stripeSessionId: session.id,
            });
            console.log(`✅ Booking ${bookingId} confirmé via paiement (${paymentStatus}, ${amountPaid} CHF)`);

            // Envoie l'email de confirmation
            const booking = await db.findBookingById ? db.findBookingById(bookingId) : null;
            const salon2 = salonId ? await db.findSalonById(salonId) : null;
            if (booking && salon2 && booking.clientEmail) {
                const baseUrl2 = SITE_URL;
                const cancelUrl2 = booking.cancelToken ? `${baseUrl2}/cancel/${booking.cancelToken}` : null;
                const receiptUrl2 = booking.cancelToken ? `${baseUrl2}/receipt/${booking._id}?token=${booking.cancelToken}` : null;
                loyaltyForEmail(salon2, booking.client, booking.clientEmail).then(l => sendBookingConfirmation(booking, salon2, cancelUrl2, receiptUrl2, l));
            }
            json(res, 200, { received: true });
            return;
        }

        // ---- SMS Credits purchase ----
        if (session.metadata?.type === 'sms_credits' && salonId) {
            const credits = parseInt(session.metadata.credits || '0', 10);
            const salon = await db.findSalonById(salonId);
            if (salon && credits > 0) {
                const current = salon.smsCredits || 0;
                // smsPurchased: credits paid for (or offered), kept across the monthly plan reset.
                await db.updateSalon(salonId, { smsCredits: current + credits, smsPurchased: (salon.smsPurchased || 0) + credits });
                console.log(`✅ +${credits} crédits SMS ajoutés au salon ${salonId} (total: ${current + credits})`);
            }
            json(res, 200, { received: true });
            return;
        }

        // ---- Subscription checkout ----
        await activateSubscription(session);
    } else if (event.type === 'invoice.payment_succeeded') {
        const invoice = event.data.object;

        const [salon] = await db.findSalons({ 'subscription.stripeCustomerId': invoice.customer });

        // Une facture réglée, même par un crédit de parrainage : l'abonnement est en ordre.
        if (salon && invoice.total > 0 && ['trial', 'past_due'].includes(salon.subscription?.status)) {
            await db.updateSalon(salon._id, { 'subscription.status': 'active' });
        }

        // ---- Recharge SMS mensuelle (renouvellement) ----
        if (salon && invoice.billing_reason === 'subscription_cycle' && invoice.total > 0) {
            const plan = salon.subscription?.plan || 'pro';
            const SMS_MONTHLY = { fidelite: 0, starter: 0, pro: 200, premium: 400 };
            const monthlyCredits = SMS_MONTHLY[plan] || 0;
            if (monthlyCredits > 0) {
                // Unused plan credits don't roll over, but purchased/offered ones do
                // (plan credits are considered spent first).
                const purchasedLeft = Math.min(salon.smsCredits || 0, salon.smsPurchased || 0);
                await db.updateSalon(salon._id, { smsCredits: monthlyCredits + purchasedLeft, smsPurchased: purchasedLeft });
                console.log(`📱 Recharge SMS mensuelle: salon ${salon._id} → ${monthlyCredits} + ${purchasedLeft} achetés (plan ${plan})`);
            }
        }

        // ---- Parrainage: récompense parrain au 1er vrai paiement du filleul ----
        // Après un essai, ce premier paiement est un « subscription_cycle » (la facture de création est à 0).
        if (salon && ['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason) && invoice.amount_paid > 0) {
            await rewardReferrer(salon);
        }
    } else if (event.type === 'invoice.payment_failed') {
        const invoice = event.data.object;
        const stripeCustomerId = invoice.customer;
        const salons = await db.findSalons({ 'subscription.stripeCustomerId': stripeCustomerId });
        if (salons.length > 0) {
            const salon = salons[0];
            await db.updateSalon(salon._id, { 'subscription.status': 'past_due' });
            console.log(`⚠️ Paiement échoué pour salon ${salon._id} (${salon.name})`);
            await db.addSalonLog(salon._id, 'payment_failed', { invoiceId: invoice.id, attemptCount: invoice.attempt_count });
            // Notify owner
            const owners = await db.findOwners({ salon: salon._id });
            if (owners.length > 0 && owners[0].email) {
                const baseUrl = SITE_URL;
                sendPaymentFailedEmail(owners[0].email, owners[0].name, salon.name, baseUrl + '/pro');
            }
        }
    } else if (event.type === 'customer.subscription.updated') {
        await syncSubscription(event.data.object, event.data.previous_attributes);
    } else if (event.type === 'customer.subscription.deleted') {
        const subscription = event.data.object;
        // Find salon by Stripe subscription ID and deactivate
        const salons = await db.findSalons({ 'subscription.stripeSubscriptionId': subscription.id });
        if (salons.length > 0) {
            await db.updateSalon(salons[0]._id, {
                active: false,
                'subscription.status': 'cancelled',
            });
            console.log(`⛔ Salon ${salons[0]._id} désactivé (abonnement annulé)`);
        }
    }

    // ---- Booking payment confirmed ----
    if (event.type === 'checkout.session.completed') {
        // (handled above, but also catch booking type here in case of duplicate handling)
    } else if (event.type === 'account.updated') {
        const account = event.data.object;
        const salons = await db.findSalons({ 'stripeConnect.accountId': account.id });
        if (salons.length > 0) {
            const upd = {
                'stripeConnect.chargesEnabled': account.charges_enabled,
                'stripeConnect.payoutsEnabled': account.payouts_enabled,
            };
            if (account.charges_enabled && account.payouts_enabled) upd['stripeConnect.status'] = 'connected';
            await db.updateSalon(salons[0]._id, upd);
            console.log(`🔗 Stripe Connect ${account.id} updated (charges: ${account.charges_enabled})`);
        }
    }

    json(res, 200, { received: true });
});

// ==========================
//  STRIPE CONNECT (paiements par salon)
// ==========================

// 1. Onboarding — crée un compte Connect Express et renvoie le lien
route('POST', '/api/pro/stripe/connect/onboard', async (req, res) => {
    if (!stripe) return json(res, 500, { success: false, error: 'Stripe non configuré' });
    const user = verifyToken(req);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(user.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    if (isBasicPlan(salon)) return json(res, 403, { success: false, error: 'Fonctionnalité disponible sur les plans Pro et Premium uniquement' });

    try {
        let accountId = salon.stripeConnect?.accountId;
        if (!accountId) {
            const account = await stripe.accounts.create({
                type: 'express',
                country: 'CH',
                default_currency: 'chf',
                email: salon.email || undefined,
                metadata: { salonId: salon._id, salonName: salon.name }
            });
            accountId = account.id;
            await db.updateSalon(salon._id, {
                'stripeConnect.accountId': accountId,
                'stripeConnect.status': 'pending'
            });
        }
        const baseUrl = SITE_URL;
        const link = await stripe.accountLinks.create({
            account: accountId,
            refresh_url: `${baseUrl}/pro?stripe_connect=refresh`,
            return_url: `${baseUrl}/pro?stripe_connect=success`,
            type: 'account_onboarding',
        });
        json(res, 200, { success: true, data: { url: link.url } });
    } catch (err) {
        console.error('Stripe Connect onboard error:', err.message);
        json(res, 500, { success: false, error: err.message });
    }
});

// 2. Status — vérifie si le compte Connect est actif
route('GET', '/api/pro/stripe/connect/status', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(user.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const accountId = salon.stripeConnect?.accountId;
    if (!accountId || !stripe) return json(res, 200, { success: true, data: { connected: false } });

    try {
        const account = await stripe.accounts.retrieve(accountId);
        const connected = account.charges_enabled && account.payouts_enabled;
        if (connected && salon.stripeConnect?.status !== 'connected') {
            await db.updateSalon(salon._id, {
                'stripeConnect.status': 'connected',
                'stripeConnect.chargesEnabled': true,
                'stripeConnect.payoutsEnabled': true,
            });
        }
        json(res, 200, { success: true, data: {
            connected,
            chargesEnabled: account.charges_enabled,
            payoutsEnabled: account.payouts_enabled,
            accountId,
        }});
    } catch (err) {
        json(res, 200, { success: true, data: { connected: false } });
    }
});

// 3. Dashboard Express — génère un lien de connexion vers le dashboard Stripe
route('POST', '/api/pro/stripe/connect/dashboard-link', async (req, res) => {
    if (!stripe) return json(res, 500, { success: false, error: 'Stripe non configuré' });
    const user = verifyToken(req);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(user.salonId);
    if (!salon?.stripeConnect?.accountId) return json(res, 400, { success: false, error: 'Compte Stripe non connecté' });
    try {
        const loginLink = await stripe.accounts.createLoginLink(salon.stripeConnect.accountId);
        json(res, 200, { success: true, data: { url: loginLink.url } });
    } catch (err) {
        json(res, 500, { success: false, error: err.message });
    }
});

// ==========================
//  PREMIUM FEATURES
// ==========================

// ---- Webhook URL guard (SSRF) ----
// Salon webhooks POST to a URL typed by the owner: it must never reach the
// server itself, the private network or the cloud metadata endpoint.
const net = require('net');
const dns = require('dns');
function isPrivateIp(ip) {
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number);
        return a === 0 || a === 10 || a === 127 || a >= 224 ||
            (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
            (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
    }
    if (net.isIPv6(ip)) {
        const v = ip.toLowerCase();
        const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
        if (mapped) return isPrivateIp(mapped[1]);
        return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('::ffff:') || v.startsWith('64:ff9b:');
    }
    return true; // not an IP: treat as unsafe
}
async function isPublicWebhookUrl(raw) {
    let u;
    try { u = new URL(String(raw)); } catch { return false; }
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    if (u.port && u.port !== '443') return false;
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!host || /^localhost$/i.test(host) || /\.(localhost|local|internal)$/i.test(host)) return false;
    if (net.isIP(host)) return !isPrivateIp(host);
    try {
        const addrs = await dns.promises.lookup(host, { all: true });
        return addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address));
    } catch { return false; }
}

// DNS rebinding: the name is resolved AGAIN when the socket connects, so the
// check above alone could be bypassed (public IP at check time, 127.0.0.1 at
// connect time). This lookup is used for the actual connection and refuses any
// private address, so the IP we connect to is the IP we validated.
function webhookLookup(hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    const opts = typeof options === 'number' ? { family: options } : { ...(options || {}) };
    dns.lookup(hostname, { ...opts, all: true }, (err, addrs) => {
        if (err) return callback(err);
        if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) {
            const e = new Error(`Adresse interne refusée pour ${hostname}`);
            e.code = 'EWEBHOOKPRIVATE';
            return callback(e);
        }
        if (opts.all) return callback(null, addrs);
        callback(null, addrs[0].address, addrs[0].family);
    });
}

// POST over https with the pinned lookup; redirects are not followed.
// Absolute deadline (not just inactivity: a slow-drip server cannot hold the
// socket open) and the response body is never read (only the status code).
function postWebhook(url, body, headers, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
        let done = false;
        const finish = (err, status) => {
            if (done) return;
            done = true;
            clearTimeout(deadline);
            err ? reject(err) : resolve(status);
        };
        const req = require('https').request(url, {
            method: 'POST',
            headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
            lookup: webhookLookup,
            agent: false, // no pooled socket: every send goes through webhookLookup
        }, (res) => {
            const status = res.statusCode;
            res.destroy(); // body discarded: 0 byte read
            finish(null, status);
        });
        const deadline = setTimeout(() => {
            const e = new Error('timeout');
            req.destroy(e);
            finish(e);
        }, timeoutMs);
        req.on('error', finish);
        req.on('close', () => clearTimeout(deadline));
        req.end(body);
    });
}

// ---- Webhook trigger (interne) ----
async function triggerWebhooks(salon, event, payload) {
    const webhooks = (salon.webhooks || []).filter(w => w.active && (w.events || []).includes(event));
    if (!webhooks.length) return;
    const body = JSON.stringify({ event, salon: salon.slug, timestamp: new Date().toISOString(), data: payload });
    for (const wh of webhooks) {
        try {
            // Re-checked at send time (DNS may now point to an internal address).
            if (!(await isPublicWebhookUrl(wh.url))) {
                console.warn(`⚠️ Webhook refusé (adresse interne) [${event}]: ${wh.url}`);
                continue;
            }
            await postWebhook(wh.url, body, { 'Content-Type': 'application/json', 'X-Kreno-Event': event });
        } catch (e) {
            console.warn(`⚠️ Webhook failed [${event}]: ${wh.url} — ${e.message}`);
        }
    }
}

// ---- Multi-établissements ----

// GET /api/pro/my-salons
route('GET', '/api/pro/my-salons', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const owner = await db.findOwnerById(user.ownerId);
    if (!owner) return json(res, 404, { success: false, error: 'Propriétaire introuvable' });

    const primarySalon = await db.findSalonById(owner.salon);
    const extras = await Promise.all((owner.extraSalons || []).map(id => db.findSalonById(id)));
    const allSalons = [primarySalon, ...extras].filter(Boolean).map(s => ({
        _id: s._id, name: s.name, slug: s.slug, logo: s.logo || '',
        subscription: s.subscription, active: s.active,
        isPrimary: String(s._id) === String(owner.salon),
    }));

    json(res, 200, { success: true, data: allSalons });
});

// POST /api/pro/my-salons — créer un nouvel établissement (Premium uniquement)
route('POST', '/api/pro/my-salons', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const owner = await db.findOwnerById(user.ownerId);
    if (!owner) return json(res, 404, { success: false, error: 'Propriétaire introuvable' });

    const primarySalon = await db.findSalonById(owner.salon);
    if (!primarySalon) return json(res, 404, { success: false, error: 'Salon principal introuvable' });
    if (primarySalon.subscription?.plan !== 'premium') {
        return json(res, 403, { success: false, error: 'Fonctionnalité réservée au plan Premium' });
    }
    const extraSalons = owner.extraSalons || [];
    if (extraSalons.length >= 4) {
        return json(res, 400, { success: false, error: 'Maximum 5 établissements atteint' });
    }

    const body = await parseBody(req);
    if (!body.name) return json(res, 400, { success: false, error: 'Nom du salon requis' });

    const slug = await makeUniqueSlug(body.name);
    const newSalon = await db.createSalon({
        slug, name: body.name,
        description: body.description || '', address: body.address || '',
        phone: body.phone || '', email: body.email || '',
        logo: '', services: [], gallery: [],
        hours: {
            lundi: { open: '09:00', close: '19:00' }, mardi: { open: '09:00', close: '19:00' },
            mercredi: { open: '09:00', close: '19:00' }, jeudi: { open: '09:00', close: '19:00' },
            vendredi: { open: '09:00', close: '19:00' }, samedi: { open: '09:00', close: '18:00' },
        },
        subscription: { plan: 'premium', status: primarySalon.subscription?.status || 'active', price: 0 },
        active: true,
    });

    await db.updateOwner(owner._id, { extraSalons: [...extraSalons, newSalon._id] });
    console.log(`🏪 Nouvel établissement créé: ${newSalon.name} (${newSalon.slug}) par ${owner.email}`);
    json(res, 201, { success: true, data: newSalon });
});

// POST /api/pro/switch-salon — switcher de salon, retourne un nouveau JWT
route('POST', '/api/pro/switch-salon', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const body = await parseBody(req);
    if (!body.salonId) return json(res, 400, { success: false, error: 'salonId requis' });

    const owner = await db.findOwnerById(user.ownerId);
    if (!owner) return json(res, 404, { success: false, error: 'Propriétaire introuvable' });

    const allIds = [String(owner.salon), ...(owner.extraSalons || []).map(String)];
    if (!allIds.includes(String(body.salonId))) {
        return json(res, 403, { success: false, error: 'Accès non autorisé à ce salon' });
    }

    const salon = await db.findSalonById(body.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const newToken = createToken({ ownerId: owner._id, salonId: body.salonId, role: 'owner' });
    json(res, 200, {
        success: true, token: newToken,
        user: { id: owner._id, salonId: body.salonId, name: owner.name, email: owner.email, role: 'owner' },
        salon: proSalon(salon),
    });
});

// ---- Marque blanche ----

// PUT /api/pro/salon/:salonId/white-label (Premium uniquement)
route('PUT', '/api/pro/salon/:salonId/white-label', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    if (salon.subscription?.plan !== 'premium') {
        return json(res, 403, { success: false, error: 'Fonctionnalité réservée au plan Premium' });
    }
    const body = await parseBody(req);
    const updated = await db.updateSalon(params.salonId, {
        'whiteLabel.enabled': !!body.enabled,
        'whiteLabel.customDomain': str(body.customDomain, 253).trim(),
    });
    json(res, 200, { success: true, data: proSalon(updated) });
});

// ---- Intégrations avancées : iCal export ----

// GET /api/pro/salon/:salonId/bookings/ical (Premium)
route('GET', '/api/pro/salon/:salonId/bookings/ical', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    if (salon.subscription?.plan !== 'premium') {
        return json(res, 403, { success: false, error: 'Fonctionnalité réservée au plan Premium' });
    }

    const bookings = await db.findBookings({ salon: salon._id, status: { $in: ['confirmed', 'completed'] } });
    const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

    const lines = [
        'BEGIN:VCALENDAR', 'VERSION:2.0',
        'PRODID:-//Kreno//Kreno//FR',
        `X-WR-CALNAME:${salon.name} - Rendez-vous`,
        'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    ];

    for (const b of bookings) {
        if (!b.date || !b.time) continue;
        const [yr, mo, dy] = b.date.split('-');
        const [hr, mn] = b.time.split(':');
        const startDt = `${yr}${mo}${dy}T${hr}${mn}00`;
        const endDate = new Date(+yr, +mo - 1, +dy, +hr, +mn + (b.duration || 30));
        const endDt = `${String(endDate.getFullYear())}${String(endDate.getMonth()+1).padStart(2,'0')}${String(endDate.getDate()).padStart(2,'0')}T${String(endDate.getHours()).padStart(2,'0')}${String(endDate.getMinutes()).padStart(2,'0')}00`;
        lines.push(
            'BEGIN:VEVENT',
            `UID:booking-${b._id}@kreno`,
            `DTSTAMP:${now}`,
            `DTSTART:${startDt}`,
            `DTEND:${endDt}`,
            `SUMMARY:${(b.serviceName || 'RDV').replace(/[,;\\]/g, '')} - ${(b.clientName || '').replace(/[,;\\]/g, '')}`,
            `DESCRIPTION:${(b.serviceName || '')} | ${b.price ? b.price + ' CHF' : ''}${b.notes ? ' | ' + b.notes : ''}`,
            'STATUS:CONFIRMED',
            'END:VEVENT',
        );
    }
    lines.push('END:VCALENDAR');

    res.writeHead(200, {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${salon.slug}-rdv.ics"`,
        'Access-Control-Allow-Origin': '*',
    });
    res.end(lines.join('\r\n'));
});

// ---- Parrainage ----

// Public: validate a referral code (used in signup form)
route('GET', '/api/referral/validate', async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const code = (url.searchParams.get('code') || '').trim().toUpperCase();
    if (!code) return json(res, 400, { success: false, error: 'Code manquant.' });
    const salons = await db.findSalons({ 'referral.code': code });
    if (!salons || salons.length === 0) {
        return json(res, 404, { success: false, error: 'Code de parrainage invalide.' });
    }
    return json(res, 200, { success: true, data: { parrainName: salons[0].name } });
});

// Protected: get own referral info + stats
route('GET', '/api/pro/salon/:salonId/referral', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    // Auto-generate referral code if the salon doesn't have one yet
    let code = salon.referral?.code;
    if (!code) {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let candidate = '';
        for (let i = 0; i < 6; i++) candidate += chars[Math.floor(Math.random() * chars.length)];
        // Ensure uniqueness
        const existing = await db.findSalons({ 'referral.code': candidate });
        if (existing.length > 0) candidate += Math.floor(Math.random() * 9 + 1);
        code = candidate;
        await db.updateSalon(salon._id, { 'referral.code': code });
    }

    // Count how many salons used this code
    const filleuls = await db.findSalons({ 'referral.referredBy': code });
    const rewardedCount = filleuls.filter(f => f.referral?.rewardGranted).length;

    return json(res, 200, {
        success: true,
        data: {
            code: code,
            referredBy: salon.referral?.referredBy || '',
            totalReferrals: filleuls.length,
            rewardedReferrals: rewardedCount,
            pendingRewards: filleuls.length - rewardedCount,
        }
    });
});

// ---- Webhooks ----

// GET /api/pro/salon/:salonId/webhooks
route('GET', '/api/pro/salon/:salonId/webhooks', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    if (salon.subscription?.plan !== 'premium') {
        return json(res, 403, { success: false, error: 'Fonctionnalité réservée au plan Premium' });
    }
    json(res, 200, { success: true, data: salon.webhooks || [] });
});

// POST /api/pro/salon/:salonId/webhooks
route('POST', '/api/pro/salon/:salonId/webhooks', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    if (salon.subscription?.plan !== 'premium') {
        return json(res, 403, { success: false, error: 'Fonctionnalité réservée au plan Premium' });
    }
    const body = await parseBody(req);
    if (typeof body.url !== 'string' || !body.url.startsWith('https://') || body.url.length > 2000) {
        return json(res, 400, { success: false, error: 'URL HTTPS valide requise' });
    }
    if (!(await isPublicWebhookUrl(body.url))) {
        return json(res, 400, { success: false, error: 'URL non autorisée' });
    }
    const webhooks = salon.webhooks || [];
    if (webhooks.length >= 5) return json(res, 400, { success: false, error: 'Maximum 5 webhooks atteint' });

    const newHook = {
        _id: crypto.randomBytes(8).toString('hex'),
        url: body.url,
        events: Array.isArray(body.events) ? body.events.filter(e => typeof e === 'string').slice(0, 20).map(e => e.slice(0, 64)) : ['booking.created'],
        active: true,
        createdAt: new Date().toISOString(),
    };
    webhooks.push(newHook);
    await db.updateSalon(params.salonId, { webhooks });
    json(res, 201, { success: true, data: newHook });
});

// DELETE /api/pro/salon/:salonId/webhooks/:webhookId
route('DELETE', '/api/pro/salon/:salonId/webhooks/:webhookId', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user || user.role !== 'owner') return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const webhooks = (salon.webhooks || []).filter(w => w._id !== params.webhookId);
    await db.updateSalon(params.salonId, { webhooks });
    json(res, 200, { success: true });
});

// ==========================
//  PUBLIC SALON API
// ==========================

// Public: search/discovery — GET /api/salons/public?q=&city=&category=
route('GET', '/api/salons/public', async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const city = (url.searchParams.get('city') || '').trim().toLowerCase();
    const category = (url.searchParams.get('category') || '').trim();

    let salons = (await db.findSalons({ active: true })).filter(hasBooking);

    if (q) salons = salons.filter(s =>
        (s.name || '').toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q)
    );
    if (city) salons = salons.filter(s => (s.address || '').toLowerCase().includes(city));
    if (category) salons = salons.filter(s => s.category === category);

    const result = salons.slice(0, 50).map(s => ({
        _id: s._id,
        name: s.name,
        slug: s.slug,
        address: s.address || '',
        logo: s.logo || '',
        category: s.category || '',
        rating: s.rating || null,
        reviewCount: s.reviewCount || 0,
        description: s.description || '',
        services: (s.services || []).filter(sv => sv.active).slice(0, 3).map(sv => ({ name: sv.name, price: sv.price })),
        plan: s.subscription?.plan || 'pro',
    }));

    json(res, 200, { success: true, data: result, total: result.length });
});

route('GET', '/api/salon/:slug', async (req, res, params) => {
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon || !salon.active) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    // Unified staff list: owners first (they are bookable staff too), then employees
    const staff = await bookableStaff(salon);
    // Fetch approved client reviews (most recent 10)
    const allBookings = await db.findBookings({ salon: salon._id, reviewed: true });
    const approvedReviews = allBookings
        .filter(b => b.reviewApproved === true && b.reviewRating && b.reviewComment)
        .map(b => ({ rating: b.reviewRating, comment: b.reviewComment, clientName: publicReviewName(b.clientName), date: b.reviewDate, service: b.serviceName }))
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
        .slice(0, 10);
    json(res, 200, {
        success: true,
        data: {
            name: salon.name, slug: salon.slug, description: salon.description,
            category: salon.category || '', sector: salon.sector || '',
            address: salon.address, phone: salon.phone, email: salon.email,
            logo: salon.logo || '',
            branding: salon.branding,
            services: (salon.services || []).filter(s => s.active),
            hours: salon.hours,
            // Without the reasons (« Médecin »…): private notes of the salon, never shown on the page.
            closedDates: (salon.closedDates || []).filter(Boolean).map(({ reason, ...cd }) => cd),
            // Only upcoming openings: the page needs nothing else.
            openDates: (salon.openDates || []).filter(od => od && od.date >= localDateStr()).map(({ reason, ...od }) => od),
            bookingSettings: bookingSettingsOf(salon),
            lastBookableDate: lastBookableDate(salon),
            testimonials: salon.testimonials || [],
            employees: staff,
            rating: salon.rating, reviewCount: salon.reviewCount,
            approvedReviews,
            subscription: { plan: salon.subscription?.plan || 'pro' },
            whiteLabel: salon.whiteLabel || {},
            gallery: (salon.gallery || []).filter(Boolean),
        }
    });
});

// Public: available time slots for a given date (used by booking page to grey out taken slots)
route('GET', '/api/salon/:slug/available-slots', async (req, res, params) => {
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon) return json(res, 404, { success: false });
    if (!hasBooking(salon)) return json(res, 403, { success: false, error: 'Ce salon ne prend pas de réservation en ligne.' });
    const url = new URL(req.url, 'http://localhost');
    const date = url.searchParams.get('date');
    const employeeId = url.searchParams.get('employeeId') || null;
    if (!date) return json(res, 400, { success: false, error: 'date requis' });
    // Beyond the salon's booking limit: nothing to offer (the server refuses the booking too).
    const last = lastBookableDate(salon);
    if (last && date > last) {
        return json(res, 200, { success: true, data: { takenSlots: [], blockedSlots: [], slots: [], closed: true, tooFar: true, lastBookableDate: last } });
    }

    // Same filter as hasConflict (what the server will accept when booking):
    // no staff chosen → every booking counts; else that person's + unassigned ones.
    const sameStaff = other => !employeeId || !other || String(other) === employeeId;
    const bookings = await db.findBookings({ salon: salon._id, date, status: { $in: BUSY_STATUSES } });
    const taken = bookings
        .filter(b => sameStaff(b.employeeId))
        .map(b => ({ start: b.time, duration: b.duration || 30 }));

    const blocks = await db.findBlocks({ salonId: salon._id, date });
    const blocked = blocks
        .filter(bl => sameStaff(bl.employeeId))
        .map(bl => ({ start: bl.startTime, duration: timeToMinutes(bl.endTime) - timeToMinutes(bl.startTime) })); // no reason: this answer is public

    // Daily break (lunch) of the chosen staff member, else of the salon.
    let staff = null;
    if (employeeId) staff = (await bookableStaff(salon)).find(s => String(s._id) === employeeId) || null;
    const brk = /^\d{4}-\d{2}-\d{2}$/.test(date) ? dayBreak(dayHoursOn(salon, staff, date).day) : null;
    if (brk) blocked.push({ start: brk.start, duration: timeToMinutes(brk.end) - timeToMinutes(brk.start), reason: 'Pause' });

    const data = { takenSlots: taken, blockedSlots: blocked };
    // With the service, the server also gives the ready-made list of start
    // times (the page shows exactly these; same calculation as the app).
    const serviceName = url.searchParams.get('service');
    const service = serviceName ? (salon.services || []).find(s => s.name === serviceName && s.active !== false) : null;
    const duration = service ? (service.duration ?? 30) : Number(url.searchParams.get('duration')) || null;
    if (duration) {
        const r = await daySlots(salon, { date, duration, employeeId, staff });
        data.slots = r.slots;
        data.closed = r.closed;
    }
    json(res, 200, { success: true, data });
});

// Public: fully booked days of a month, greyed out in the booking calendar.
route('GET', '/api/salon/:slug/full-days', async (req, res, params) => {
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon) return json(res, 404, { success: false });
    if (!hasBooking(salon)) return json(res, 403, { success: false, error: 'Ce salon ne prend pas de réservation en ligne.' });
    const url = new URL(req.url, 'http://localhost');
    const month = url.searchParams.get('month') || '';
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return json(res, 400, { success: false, error: 'month requis (AAAA-MM)' });
    const service = (salon.services || []).find(s => s.name === url.searchParams.get('service') && s.active !== false);
    if (!service) return json(res, 400, { success: false, error: 'Prestation introuvable' });
    const employeeId = url.searchParams.get('employeeId') || null;
    const staff = employeeId ? (await bookableStaff(salon)).find(s => String(s._id) === employeeId) || null : null;
    const fullDays = await fullDaysOf(salon, { month, duration: service.duration ?? 30, employeeId, staff });
    json(res, 200, { success: true, data: { fullDays } });
});

// App (manual booking / reschedule): free start times for a day, same calculation as the site.
route('GET', '/api/pro/salon/:salonId/free-slots', async (req, res, params) => {
    const user = verifySalonAccess(req, params.salonId);
    if (!user) return json(res, 401, { success: false, error: 'Non autorisé' });
    const salon = await db.findSalonById(params.salonId);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const url = new URL(req.url, 'http://localhost');
    const date = url.searchParams.get('date');
    if (!YMD.test(date || '')) return json(res, 400, { success: false, error: 'date requise (AAAA-MM-JJ)' });
    let employeeId = url.searchParams.get('employeeId') || null;
    if (user.role === 'employee' && !employeeId) employeeId = user.employeeId;
    const staff = employeeId ? (await bookableStaff(salon)).find(s => String(s._id) === String(employeeId)) || null : null;
    const r = await daySlots(salon, {
        date, employeeId, staff,
        duration: Number(url.searchParams.get('duration')) || 30,
        excludeId: url.searchParams.get('excludeBookingId') || null,
    });
    json(res, 200, { success: true, data: r });
});

route('POST', '/api/salon/:slug/book', async (req, res, params) => {
    const ip = getClientIP(req);
    if (rateLimit(ip, 'book', 10, 60 * 60 * 1000)) { // 10 bookings/hour per IP
        return json(res, 429, { success: false, error: 'Trop de requêtes, veuillez réessayer plus tard.' });
    }
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon || !salon.active) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    if (!hasBooking(salon)) return json(res, 403, { success: false, error: 'Ce salon ne prend pas de réservation en ligne.' });
    const body = cleanBookingText(await parseBody(req));

    if (!body.clientName || !String(body.clientName).trim()) {
        return json(res, 400, { success: false, error: 'Nom requis' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '') || !/^\d{2}:\d{2}$/.test(body.time || '')) {
        return json(res, 400, { success: false, error: 'Date ou heure invalide' });
    }
    if (body.date < localDateStr()) {
        return json(res, 400, { success: false, error: 'Impossible de réserver dans le passé' });
    }
    if (isClosedDate(salon, body.date)) {
        return json(res, 400, { success: false, error: 'Le salon est fermé ce jour-là' });
    }

    // Look up price and duration server-side — never trust client-supplied values
    const service = (salon.services || []).find(s => s.name === body.serviceName && s.active !== false);
    if (!service) return json(res, 400, { success: false, error: 'Prestation introuvable' });
    const price = service.price ?? 0;
    const duration = service.duration ?? 30;
    const serviceIcon = service.icon || '✂️';

    const slotError = await publicSlotError(salon, body, duration);
    if (slotError) return json(res, 400, { success: false, error: slotError });

    // Conflict check with the server-side duration: a client-supplied short
    // duration would otherwise let a long service overlap the next booking.
    const requestId = str(body.requestId, 64);
    let alreadySaved = null;
    const booking = await withSalonLock(salon._id, async () => {
        if (await hasConflict(salon._id, body.employeeId || null, body.date, body.time, duration)) {
            // The page retries when the answer got lost (network cut): if this very
            // request was saved the first time, confirm it instead of "slot taken".
            if (requestId) {
                [alreadySaved = null] = await db.findBookings({
                    salon: salon._id, requestId, date: body.date, time: body.time,
                    serviceName: body.serviceName, clientName: body.clientName,
                    employeeId: body.employeeId || null, status: { $in: BUSY_STATUSES },
                });
            }
            return null;
        }

        const client = await db.findOrCreateClient(salon._id, {
            name: body.clientName, email: body.clientEmail, phone: body.clientPhone,
        });

        return db.createBooking({
            salon: salon._id, client: client._id,
            clientName: body.clientName, clientEmail: body.clientEmail, clientPhone: body.clientPhone,
            serviceName: body.serviceName, serviceIcon,
            price, duration,
            date: body.date, time: body.time, notes: body.notes || '',
            employeeId: body.employeeId || null, employeeName: body.employeeName || null,
            status: 'confirmed', source: 'website',
            ...(requestId ? { requestId } : {}),
            cancelToken: crypto.randomBytes(16).toString('hex'),
        });
    });
    if (alreadySaved) return json(res, 200, { success: true, data: alreadySaved });
    if (!booking) {
        return json(res, 409, { success: false, error: 'Ce créneau n\'est plus disponible. Veuillez choisir un autre horaire.' });
    }

    console.log(`  📅 Nouveau RDV: ${body.clientName} - ${body.serviceName} @ ${salon.name} (${body.date} ${body.time})`);
    json(res, 201, { success: true, data: booking });

    // Non-blocking: webhooks
    triggerWebhooks(salon, 'booking.created', {
        bookingId: String(booking._id), clientName: body.clientName,
        service: body.serviceName, date: body.date, time: body.time, price,
    });

    // Non-blocking: email + push + SMS
    const baseUrlBook = SITE_URL;
    const cancelUrlBook = booking.cancelToken ? `${baseUrlBook}/cancel/${booking.cancelToken}` : null;
    const receiptUrlBook = booking.cancelToken ? `${baseUrlBook}/receipt/${booking._id}?token=${booking.cancelToken}` : null;
    if (booking.clientEmail) loyaltyForEmail(salon, booking.client, booking.clientEmail).then(l => sendBookingConfirmation(booking, salon, cancelUrlBook, receiptUrlBook, l));

    // Notify assigned employee by email (non-blocking)
    if (booking.employeeId) {
        (async () => {
            const emp = await db.findEmployeeById(booking.employeeId) || await db.findOwnerById(booking.employeeId);
            // Never e-mail a member of another salon (the id comes from the request).
            if (emp?.email && inSalon(emp, salon._id)) sendEmployeeBookingNotification(booking, salon, emp.email);
        })();
    }

    // Push notification to owner — Web Push (browser, pro portal)
    sendPushToSalon(salon._id, {
        title: `📅 Nouveau RDV — ${salon.name}`,
        body: `${body.clientName} · ${body.serviceName} · ${body.date} à ${body.time}`,
        url: '/pro', tag: 'new-booking'
    });
    // Push notification to owner — FCM (mobile app)
    sendFcmToSalon(salon._id, {
        title: '📅 Nouvelle réservation',
        body: `${body.clientName} · ${body.serviceName} · ${pushDate(body.date)} à ${body.time}`,
        data: { type: 'booking', bookingId: String(booking._id) },
    }).catch(err => console.error('FCM push error:', err.message));

    // SMS to client (if toggle on + phone + credits)
    if (smsSettingsOf(salon).clientConfirmation && booking.clientPhone) {
        sendPaidSMS(salon, () => sendSMSConfirmation(booking, salon));
    }
    // SMS notification to owner (if toggle on + ownerPhone configured) — paid with a credit too
    if (smsSettingsOf(salon).ownerNotification && salon.smsSettings?.ownerPhone) {
        sendPaidSMS(salon, () => sendSMSOwnerNotification(booking, salon, salon.smsSettings.ownerPhone));
    }
});

// Paiement en ligne avant réservation — crée booking pending + session Stripe
route('POST', '/api/salon/:slug/payment/checkout', async (req, res, params) => {
    if (!stripe) return json(res, 500, { success: false, error: 'Stripe non configuré' });
    if (rateLimit(getClientIP(req), 'book', 10, 60 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Trop de requêtes, veuillez réessayer plus tard.' });
    }
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon || !salon.active) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    if (!hasBooking(salon)) return json(res, 403, { success: false, error: 'Ce salon ne prend pas de réservation en ligne.' });

    const connectId = salon.stripeConnect?.accountId;
    if (!connectId || salon.stripeConnect?.status !== 'connected') {
        return json(res, 400, { success: false, error: 'Paiement en ligne non activé pour ce salon' });
    }

    const body = cleanBookingText(await parseBody(req));
    const service = (salon.services || []).find(s => s.name === body.serviceName && s.active !== false);
    if (!service) return json(res, 404, { success: false, error: 'Service non trouvé' });

    const paymentMode = service.paymentMode || 'none';
    if (paymentMode === 'none') return json(res, 400, { success: false, error: 'Pas de paiement en ligne pour ce service' });

    if (!body.clientName || !String(body.clientName).trim()) {
        return json(res, 400, { success: false, error: 'Nom requis' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '') || !/^\d{2}:\d{2}$/.test(body.time || '')) {
        return json(res, 400, { success: false, error: 'Date ou heure invalide' });
    }
    if (body.date < localDateStr()) {
        return json(res, 400, { success: false, error: 'Impossible de réserver dans le passé' });
    }
    if (isClosedDate(salon, body.date)) {
        return json(res, 400, { success: false, error: 'Le salon est fermé ce jour-là' });
    }
    const duration = service.duration || 30;
    const slotError = await publicSlotError(salon, body, duration);
    if (slotError) return json(res, 400, { success: false, error: slotError });

    const amountCents = Math.round(service.price * 100);
    const amountCHF = service.price;

    // Frais plateforme Kreno (2.5% du prix total du service)
    const platformFeeCents = Math.round(service.price * 100 * 2.5 / 100);

    // Crée le booking en statut pending_payment
    const booking = await withSalonLock(salon._id, async () => {
        if (await hasConflict(salon._id, body.employeeId || null, body.date, body.time, duration)) return null;
        const client = await db.findOrCreateClient(salon._id, {
            name: body.clientName, email: body.clientEmail, phone: body.clientPhone, price: 0
        });
        return db.createBooking({
            salon: salon._id, client: client._id,
            clientName: body.clientName, clientEmail: body.clientEmail, clientPhone: body.clientPhone,
            serviceName: body.serviceName, serviceIcon: body.serviceIcon || '✂️',
            price: service.price, duration,
            date: body.date, time: body.time, notes: body.notes || '',
            employeeId: body.employeeId || null, employeeName: body.employeeName || null,
            status: 'pending', source: 'website',
            paymentStatus: 'pending_payment',
            amountPaid: 0,
            cancelToken: crypto.randomBytes(16).toString('hex'),
        });
    });
    if (!booking) {
        return json(res, 409, { success: false, error: 'Ce créneau n\'est plus disponible. Veuillez choisir un autre horaire.' });
    }

    const baseUrl = SITE_URL;
    const label = service.name;
    const desc = `Réservation du ${body.date} à ${body.time} chez ${salon.name}`;

    try {
        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            mode: 'payment',
            line_items: [{ price_data: { currency: 'chf', product_data: { name: label, description: desc }, unit_amount: amountCents }, quantity: 1 }],
            payment_intent_data: {
                application_fee_amount: platformFeeCents,
                transfer_data: { destination: connectId },
            },
            metadata: { type: 'booking', bookingId: booking._id, salonId: salon._id, paymentMode, amountPaid: String(amountCHF) },
            customer_email: body.clientEmail || undefined,
            success_url: `${baseUrl}/s/${salon.slug}?booking_success=true&booking_id=${booking._id}`,
            cancel_url: `${baseUrl}/s/${salon.slug}?booking_cancel=true&booking_id=${booking._id}`,
        });
        console.log(`  💳 Paiement créé: ${body.clientName} - ${service.name} @ ${salon.name} (${amountCHF} CHF)`);
        json(res, 200, { success: true, data: { checkoutUrl: session.url, bookingId: booking._id, token: booking.cancelToken } });
    } catch (err) {
        // Annule le booking pending si Stripe échoue
        await db.updateBooking(booking._id, { status: 'cancelled', paymentStatus: 'failed' }).catch(() => {});
        console.error('Stripe checkout error:', err.message);
        json(res, 500, { success: false, error: err.message });
    }
});

// OTP Store (in memory) - `${email}:${salonId}` -> { code, expires }
const otpStore = new Map();
const OTP_STORE_MAX = 50000;
// Purge expired OTPs periodically so the map can't grow unbounded (H5).
setInterval(() => {
    const now = Date.now();
    for (const [k, v] of otpStore) { if (now > v.expires) otpStore.delete(k); }
}, 10 * 60 * 1000);
// Hard cap against a flood: drop expired, then the oldest entries if still full.
function otpStoreGuard() {
    if (otpStore.size < OTP_STORE_MAX) return;
    const now = Date.now();
    for (const [k, v] of otpStore) { if (now > v.expires) otpStore.delete(k); }
    while (otpStore.size >= OTP_STORE_MAX) {
        const oldest = otpStore.keys().next().value;
        if (oldest === undefined) break;
        otpStore.delete(oldest);
    }
}

// Client: generate OTP for my bookings
route('POST', '/api/salon/:slug/my-bookings/otp', async (req, res, params) => {
    const ip = getClientIP(req);
    if (rateLimit(ip, 'otp', 5, 15 * 60 * 1000)) { // 5 OTP requests per 15 min per IP
        return json(res, 429, { success: false, error: 'Trop de requêtes, veuillez réessayer dans quelques minutes.' });
    }
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const body = await parseBody(req);
    const email = str(body.email, 200).trim().toLowerCase();
    if (!email) return json(res, 400, { success: false, error: 'Email requis' });

    // Generate 6 digit code — keyed by email+salonId to prevent cross-salon reuse
    const code = crypto.randomInt(100000, 1000000).toString();
    const expires = Date.now() + 10 * 60 * 1000; // 10 minutes valid
    otpStoreGuard();
    otpStore.set(`${email}:${salon._id}`, { code, expires });

    // Send via email if SMTP is configured. 
    const emailResult = await sendOTPEmail(email, code, salon.name).catch(e => ({ success: false, error: e.message }));

    if (emailResult && !emailResult.success) {
        return json(res, 500, { success: false, error: "Erreur lors de l'envoi de l'email : " + emailResult.error });
    }

    // For now, we return it in the response so the user can test (in dev mode)
    json(res, 200, {
        success: true,
        message: 'Code envoyé',
        _devCode: process.env.NODE_ENV === 'production' ? null : code
    });
});

// Client: verify OTP and lookup my bookings
route('POST', '/api/salon/:slug/my-bookings', async (req, res, params) => {
    const ip = getClientIP(req);
    if (rateLimit(ip, 'otp_verify', 10, 15 * 60 * 1000)) {
        return json(res, 429, { success: false, error: 'Trop de tentatives. Réessayez dans 15 minutes.' });
    }
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const body = await parseBody(req);
    const email = str(body.email, 200).trim().toLowerCase();
    const code = String(body.code || '').trim();
    if (!email || !code) return json(res, 400, { success: false, error: 'Email et code requis' });

    // Verify OTP
    const otpKey = `${email}:${salon._id}`;
    const stored = otpStore.get(otpKey);
    if (!stored || stored.expires < Date.now()) {
        return json(res, 401, { success: false, error: 'Code invalide ou expiré' });
    }
    if (stored.code !== code) {
        // 5 wrong guesses burn the code: a 6-digit code can't be brute-forced
        // by rotating IP addresses.
        stored.attempts = (stored.attempts || 0) + 1;
        if (stored.attempts >= 5) otpStore.delete(otpKey);
        return json(res, 401, { success: false, error: 'Code invalide ou expiré' });
    }

    // Clear OTP after successful use
    otpStore.delete(otpKey);

    const bookings = await db.findBookings({ salon: salon._id, clientEmail: sameEmail(email) });
    bookings.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));

    // Only what the « Mes rendez-vous » list shows (no internal notes, Stripe ids…).
    const data = bookings.map(({ _id, status, date, time, duration, serviceName, serviceIcon, employeeName, price }) =>
        ({ _id, status, date, time, duration, serviceName, serviceIcon, employeeName, price }));
    // The OTP is single-use: this short-lived pass lets the client cancel and
    // refresh the list without asking for a new code.
    json(res, 200, { success: true, data, clientToken: createClientBookingsToken(email, salon._id) });
});

// « Mes rendez-vous » pass: email + salon, signed, valid 1 hour. Two parts
// (not a JWT) so it can never be mistaken for a pro/admin token by verifyToken.
const CLIENT_BOOKINGS_TTL = 60 * 60 * 1000;
function clientBookingsSig(payload) {
    return crypto.createHmac('sha256', JWT_SECRET).update('client-bookings:' + payload).digest('base64url');
}
function createClientBookingsToken(email, salonId) {
    const payload = Buffer.from(JSON.stringify({ email, salonId: String(salonId), exp: Date.now() + CLIENT_BOOKINGS_TTL })).toString('base64url');
    return `${payload}.${clientBookingsSig(payload)}`;
}
function verifyClientBookingsToken(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 2 || !safeEqual(clientBookingsSig(parts[0]), parts[1])) return null;
    try {
        const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
        if (!data.exp || Date.now() > data.exp || !data.email || !data.salonId) return null;
        return data;
    } catch { return null; }
}
function clientBookingsAuth(req) {
    const h = req.headers['x-client-token'] || '';
    return verifyClientBookingsToken(h);
}

// Client: refresh « Mes rendez-vous » with the pass (after a cancellation).
route('GET', '/api/salon/:slug/my-bookings', async (req, res, params) => {
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    const pass = clientBookingsAuth(req);
    if (!pass || pass.salonId !== String(salon._id)) {
        return json(res, 401, { success: false, error: 'Session expirée, veuillez redemander un code.' });
    }
    const bookings = await db.findBookings({ salon: salon._id, clientEmail: sameEmail(pass.email) });
    bookings.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    const data = bookings.map(({ _id, status, date, time, duration, serviceName, serviceIcon, employeeName, price }) =>
        ({ _id, status, date, time, duration, serviceName, serviceIcon, employeeName, price }));
    json(res, 200, { success: true, data });
});

// Client: cancel a booking (requires cancelToken to prevent IDOR)
route('PUT', '/api/salon/:slug/bookings/:bookingId/cancel', async (req, res, params) => {
    const salon = await db.findSalonBySlug(params.slug);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });

    const booking = await db.findBookingById(params.bookingId);
    if (!booking || booking.salon.toString() !== salon._id.toString()) {
        return json(res, 404, { success: false, error: 'RDV non trouvé' });
    }

    // Who may cancel (IDOR): the holder of the booking's cancelToken (email
    // link), or a client signed in to « Mes rendez-vous » with the email code
    // for this salon, for one of their own bookings.
    const url = new URL(req.url, 'http://localhost');
    const body = await parseBody(req);
    const providedToken = url.searchParams.get('token') || body.token;
    const byToken = !!providedToken && !!booking.cancelToken && safeEqual(providedToken, booking.cancelToken);
    const pass = clientBookingsAuth(req);
    const byPass = !!pass && pass.salonId === String(salon._id)
        && String(booking.clientEmail || '').trim().toLowerCase() === pass.email;
    if (!byToken && !byPass) {
        return json(res, 403, { success: false, error: pass
            ? 'Ce rendez-vous ne correspond pas à votre adresse email.'
            : 'Votre session a expiré. Redemandez un code pour annuler.' });
    }

    if (booking.status === 'cancelled') {
        return json(res, 400, { success: false, error: 'Ce rendez-vous est déjà annulé.' });
    }
    if (booking.status === 'completed' || booking.status === 'no_show') {
        return json(res, 400, { success: false, error: 'Ce rendez-vous est déjà passé.' });
    }
    // Server runs in Europe/Zurich (TZ set at boot): local date + time = salon time.
    if (new Date(`${booking.date}T${booking.time || '00:00'}:00`) < new Date()) {
        return json(res, 400, { success: false, error: 'Ce rendez-vous est déjà passé. Contactez le salon.' });
    }

    await db.updateBooking(params.bookingId, { status: 'cancelled', cancelledBy: 'client', cancelledAt: new Date().toISOString() });
    console.log(`  ❌ RDV annulé par client: ${booking.clientName} - ${booking.serviceName} @ ${booking.date}`);
    json(res, 200, { success: true });

    // Confirmation to the client, like the cancel link in the email.
    if (booking.clientEmail) sendCancellationConfirmation(booking, salon);

    // ---- Non-blocking: alert the salon that a client cancelled ----
    // Web Push (pro portal)
    sendPushToSalon(salon._id, {
        title: `❌ Annulation — ${salon.name}`,
        body: `${booking.clientName} · ${booking.serviceName} · ${booking.date} à ${booking.time}`,
        url: '/pro', tag: 'cancellation',
    });
    // FCM (mobile app) — deep-links to the booking detail
    sendFcmToSalon(salon._id, {
        title: '❌ Rendez-vous annulé',
        body: `${booking.clientName} · ${booking.serviceName} · ${pushDate(booking.date)} à ${booking.time}`,
        data: { type: 'cancellation', bookingId: String(booking._id) },
    }).catch(err => console.error('FCM cancellation error:', err.message));
    // Email to the owner
    const owner = await db.findOwnerBySalon(salon._id);
    if (owner?.email) sendCancellationAlertToOwner(booking, salon, owner.email);
});

// ---- Push Notifications ----

// Helper: send push to all subscriptions of a salon's owner
async function sendPushToSalon(salonId, payload) {
    if (!process.env.VAPID_PUBLIC_KEY) return;
    try {
        const owner = await db.findOwnerBySalon(salonId);
        if (!owner?.pushSubscriptions?.length) return;
        const message = JSON.stringify(payload);
        for (const sub of owner.pushSubscriptions) {
            webpush.sendNotification(sub, message).catch(err => {
                // 410 = subscription expired/invalid
                if (err.statusCode === 410) {
                    db.updateOwner(owner._id, {
                        pushSubscriptions: owner.pushSubscriptions.filter(s => s.endpoint !== sub.endpoint)
                    }).catch(() => {});
                }
            });
        }
    } catch (e) { console.error('Push error:', e.message); }
}

// Save push subscription for the logged-in owner
route('POST', '/api/pro/push/subscribe', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role === 'employee') return json(res, 403, { success: false });
    const body = await parseBody(req);
    if (!body.endpoint) return json(res, 400, { success: false, error: 'Subscription invalide' });

    const owner = await db.findOwnerBySalon(user.salonId);
    if (!owner) return json(res, 404, { success: false });

    const existing = owner.pushSubscriptions || [];
    // Avoid duplicates
    const filtered = existing.filter(s => s.endpoint !== body.endpoint);
    await db.updateOwner(owner._id, { pushSubscriptions: [...filtered, body] });
    console.log(`🔔 Push subscription saved for salon ${user.salonId}`);
    json(res, 200, { success: true });
});

// Remove push subscription (logout / disable)
route('POST', '/api/pro/push/unsubscribe', async (req, res) => {
    const user = verifyToken(req);
    if (!user || user.role === 'employee') return json(res, 403, { success: false });
    const body = await parseBody(req);

    const owner = await db.findOwnerBySalon(user.salonId);
    if (!owner) return json(res, 200, { success: true });

    const filtered = (owner.pushSubscriptions || []).filter(s => s.endpoint !== body.endpoint);
    await db.updateOwner(owner._id, { pushSubscriptions: filtered });
    json(res, 200, { success: true });
});

// Serve VAPID public key to browser
route('GET', '/api/pro/push/vapid-key', async (req, res) => {
    json(res, 200, { key: process.env.VAPID_PUBLIC_KEY || '' });
});

// Cancel booking via token (GET: fetch booking info)
route('GET', '/api/cancel-token/:token', async (req, res, params) => {
    const results = await db.findBookings({ cancelToken: params.token });
    const booking = results && results[0];
    if (!booking) return json(res, 404, { success: false, error: 'Lien invalide ou expiré' });
    const salon = await db.findSalonById(booking.salon);
    if (!salon) return json(res, 404, { success: false, error: 'Salon non trouvé' });
    // Public link: only what the cancel page shows, never the salon's
    // internal data (Stripe ids, admin notes, owner phone, webhooks…).
    const { _id, status, date, time, duration, clientName, serviceName, serviceIcon, employeeName, price } = booking;
    json(res, 200, { success: true, data: {
        booking: { _id, status, date, time, duration, clientName, serviceName, serviceIcon, employeeName, price },
        salon: { name: salon.name, slug: salon.slug, address: salon.address || '', phone: salon.phone || '', logo: salon.logo || '', branding: salon.branding || {} },
    } });
});

// Cancel booking via token (POST: confirm cancellation)
route('POST', '/api/cancel-token/:token', async (req, res, params) => {
    const results = await db.findBookings({ cancelToken: params.token });
    const booking = results && results[0];
    if (!booking) return json(res, 404, { success: false, error: 'Lien invalide ou expiré' });

    // Check if already cancelled
    if (booking.status === 'cancelled') {
        return json(res, 400, { success: false, error: 'Ce rendez-vous est déjà annulé' });
    }

    // Check if date is in the past
    const bookingDate = new Date(booking.date + 'T' + (booking.time || '00:00') + ':00');
    if (bookingDate < new Date()) {
        return json(res, 400, { success: false, error: 'Ce rendez-vous est déjà passé' });
    }

    await db.updateBooking(booking._id, { status: 'cancelled', cancelledBy: 'client', cancelledAt: new Date().toISOString() });
    console.log(`  ❌ RDV annulé via lien email: ${booking.clientName} - ${booking.serviceName} @ ${booking.date}`);

    const salon = await db.findSalonById(booking.salon);

    // Send cancellation emails (non-blocking)
    if (booking.clientEmail) sendCancellationConfirmation(booking, salon || { name: 'Kreno' });
    const owner = await db.findOwnerBySalon(booking.salon);
    if (owner && owner.email) sendCancellationAlertToOwner(booking, salon || { name: 'Kreno' }, owner.email);

    // FCM push to mobile app
    sendFcmToSalon(booking.salon, {
        title: '❌ Annulation',
        body: `${booking.clientName} a annulé son RDV du ${pushDate(booking.date)} à ${booking.time}`,
        data: { type: 'cancellation', bookingId: String(booking._id) },
    }).catch(err => console.error('FCM push error:', err.message));

    json(res, 200, { success: true });
});

// ==========================
//  CLIENT REVIEWS (public)
// ==========================

route('GET', '/api/review/:bookingId', async (req, res, params) => {
    const booking = await db.findBookingById(params.bookingId);
    if (!booking) return json(res, 404, { success: false, error: 'Introuvable' });
    const salon = await db.findSalonById(booking.salon);
    // No client name: anyone holding a booking id can call this.
    json(res, 200, { success: true, data: {
        serviceName: booking.serviceName,
        date: booking.date, salonName: salon?.name || 'Salon', reviewed: booking.reviewed || false
    }});
});

route('POST', '/api/review/:bookingId', async (req, res, params) => {
    const ip = getClientIP(req);
    if (rateLimit(ip, 'review', 10, 60 * 60 * 1000)) { // 10 review submissions/hour per IP
        return json(res, 429, { success: false, error: 'Trop de requêtes, veuillez réessayer plus tard.' });
    }
    const body = await parseBody(req);
    const booking = await db.findBookingById(params.bookingId);
    if (!booking) return json(res, 404, { success: false, error: 'Introuvable' });
    // Ownership proof: the review link carries the booking's cancelToken.
    // Only enforce when the booking has one (legacy bookings without a token still work).
    if (booking.cancelToken && !safeEqual(body.token, booking.cancelToken)) {
        return json(res, 403, { success: false, error: 'Lien invalide' });
    }
    if (booking.reviewed) return json(res, 409, { success: false, error: 'Avis déjà soumis' });
    const rating = Math.min(5, Math.max(1, parseInt(body.rating) || 5));
    const comment = (body.comment || '').trim().slice(0, 500);
    // reviewApproved: null = pending moderation, true = approved, false = rejected
    await db.updateBooking(booking._id, { reviewed: true, reviewRating: rating, reviewComment: comment, reviewDate: new Date().toISOString(), reviewApproved: null });
    json(res, 200, { success: true });

    // Notify the salon (mobile) that a new review awaits moderation.
    const stars = '★'.repeat(rating);
    sendFcmToSalon(booking.salon, {
        title: '⭐ Nouvel avis client',
        body: `${booking.clientName} a laissé ${stars} (${rating}/5) — à valider`,
        data: { type: 'review', bookingId: String(booking._id) },
    }).catch(err => console.error('FCM review error:', err.message));
});

// ==========================
//  HTTP SERVER
// ==========================

// Safety net: one unexpected error in a request must not take the whole
// server (every salon) down. It is logged; the request fails on its own.
process.on('unhandledRejection', err => console.error('⚠️ Unhandled rejection:', err));

// The only files served as pages: these four folders and the service worker.
const PUBLIC_DIRS = ['admin', 'pro', 'website', 'saas'].map(d => path.join(__dirname, d) + path.sep);
function isPublicFile(filePath) {
    const resolved = path.resolve(filePath);
    if (resolved.includes('\0')) return false;
    return resolved === path.join(__dirname, 'sw.js') || PUBLIC_DIRS.some(d => resolved.startsWith(d));
}

const server = http.createServer(async (req, res) => {
    let url, pathname;
    try {
        url = new URL(req.url, `http://localhost:${PORT}`);
        pathname = decodeURIComponent(url.pathname);
    } catch {
        // Malformed address ("/%zz", "//"): answer instead of leaving the socket open.
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Bad request');
    }
    // Sur le domaine de la marque fidélité, l'accueil est son site et non celui de Kreno.
    const onBrandHost = loyaltyBrand.isBrandHost(req.headers.host);
    if (onBrandHost) pathname = loyaltyBrand.brandPath(pathname);
    const startTime = Date.now();

    // Store start time on request for timing
    req.startTime = startTime;

    // CORS
    if (req.method === 'OPTIONS') {
        const origin = req.headers.origin || '';
        const corsHeaders = getCORSHeaders(origin);
        res.writeHead(204, {
            ...corsHeaders,
            ...SECURITY_HEADERS,
        });
        const duration = Date.now() - startTime;
        trackRequestTiming(req, 204, duration);
        return res.end();
    }

    // API
    if (pathname.startsWith('/api/')) {
        // Alias /api/barber/ → /api/pro/ for Flutter mobile app compatibility
        if (pathname.startsWith('/api/barber/')) {
            pathname = pathname.replace('/api/barber/', '/api/pro/');
        }

        // Employee tokens are revoked as soon as the employee is deleted or
        // deactivated (the signature alone kept them valid for 30 days).
        const bearer = verifyToken(req);
        if (bearer && bearer.role === 'employee') {
            let valid = true; // a database hiccup must not log every employee out
            try { valid = await db.employeeSessionValid(bearer.employeeId, bearer.salonId); }
            catch (e) { console.error('Employee session check error:', e.message); }
            // Treated as no token at all: protected routes answer 401 (the app
            // goes back to the login screen), public routes keep working.
            if (!valid) delete req.headers.authorization;
        }

        // Protect Admin routes
        if (pathname.startsWith('/api/admin') && pathname !== '/api/admin/login') {
            const tokenPayload = verifyToken(req);
            if (!tokenPayload || tokenPayload.role !== 'superadmin') {
                return json(res, 401, { success: false, error: 'Accès non autorisé' });
            }
        }

        // Protect all /api/pro/salon/* routes — requires valid JWT
        // Public pro routes (login, register, forgot/reset password, vapid-key) are excluded
        const proPublicRoutes = ['/api/pro/login', '/api/pro/register', '/api/pro/forgot-password', '/api/pro/reset-password', '/api/pro/push/vapid-key'];
        if (pathname.startsWith('/api/pro/') && !proPublicRoutes.some(r => pathname.startsWith(r))) {
            const tokenPayload = verifyToken(req);
            if (!tokenPayload) {
                return json(res, 401, { success: false, error: 'Authentification requise' });
            }
        }

        // Most specific route wins (fewest params), so a literal segment such as
        // /bookings/ical is not swallowed by /bookings/:bookingId declared earlier.
        let match = null;
        for (const r of routes) {
            if (r.method === req.method && r.regex.test(pathname) && (!match || r.paramCount < match.paramCount)) match = r;
        }
        if (match) {
            const params = pathname.match(match.regex)?.groups || {};
            try { await match.handler(req, res, params); }
            catch (err) {
                if (err.message === 'Request body too large') {
                    const duration = Date.now() - startTime;
                    trackRequestTiming(req, 413, duration);
                    return json(res, 413, { success: false, error: 'Corps de requête trop volumineux' });
                }
                console.error('API Error:', err);
                const duration = Date.now() - startTime;
                trackRequestTiming(req, 500, duration);
                json(res, 500, { success: false, error: 'Erreur serveur' });
            }
        } else {
            const duration = Date.now() - startTime;
            trackRequestTiming(req, 404, duration);
            json(res, 404, { success: false, error: 'Endpoint non trouvé' });
        }
        return;
    }

    // Uploaded files
    if (pathname.startsWith('/uploads/')) {
        const filePath = path.join(__dirname, pathname);
        const resolved = path.resolve(filePath);
        if (!resolved.startsWith(path.resolve(UPLOAD_DIR) + path.sep) && resolved !== path.resolve(UPLOAD_DIR)) {
            res.writeHead(403); res.end('Forbidden'); return;
        }
        if (fs.existsSync(resolved)) {
            const ext = path.extname(resolved).toLowerCase();
            const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
            if (!mimeMap[ext]) { res.writeHead(403); res.end('Forbidden'); return; }
            res.writeHead(200, { 'Content-Type': mimeMap[ext], 'Cache-Control': 'public, max-age=86400' });
            fs.createReadStream(resolved).pipe(res);
        } else {
            res.writeHead(404);
            res.end('Not found');
        }
        return;
    }

    // robots.txt / sitemap.xml: generated (routes declared above), not files.
    if (req.method === 'GET' && (pathname === '/robots.txt' || pathname === '/sitemap.xml')) {
        const r = routes.find(x => x.method === 'GET' && x.regex.test(pathname));
        return r.handler(req, res, {});
    }

    // Static files
    const mimeTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2' };
    let filePath;
    let salonSlug = null;
    // Embed mode (/s/:slug?embed=1, opened by /embed.js on a client's own
    // website): the booking page may be framed by any site. Every other page
    // keeps X-Frame-Options: DENY.
    const pageHeaders = (url.searchParams.get('embed') === '1' && pathname.startsWith('/s/'))
        ? (({ 'X-Frame-Options': _xfo, ...rest }) => ({
            ...rest,
            'Content-Security-Policy': rest['Content-Security-Policy'] + '; frame-ancestors *',
        }))(SECURITY_HEADERS)
        : SECURITY_HEADERS;

    if (pathname.startsWith('/admin')) {
        const adminPath = pathname === '/admin' || pathname === '/admin/' ? '/admin/index.html' : pathname;
        filePath = path.join(__dirname, adminPath);
        if (!path.resolve(filePath).startsWith(path.resolve(__dirname, 'admin'))) {
            res.writeHead(403); res.end('Forbidden'); return;
        }
    }
    else if (pathname.startsWith('/pro')) {
        const proPath = pathname === '/pro' || pathname === '/pro/' ? '/pro/index.html' : pathname;
        filePath = path.join(__dirname, proPath);
        if (!path.resolve(filePath).startsWith(path.resolve(__dirname, 'pro'))) {
            res.writeHead(403); res.end('Forbidden'); return;
        }
    }
    else if (pathname.startsWith('/review/')) {
        // The id is written into an inline <script>: only accept a real id
        // (hex), otherwise a crafted link would inject script (reflected XSS).
        const rawId = pathname.split('/review/')[1]?.split('?')[0] || '';
        const bookingId = /^[0-9a-fA-F]{24}$/.test(rawId) ? rawId : '';
        const rawTok = (url.searchParams.get('t') || '').match(/^[0-9a-f]{32}$/)?.[0] || '';
        const token = rawTok;
        const reviewBooking = await db.findBookingById(bookingId).catch(() => null);
        const reviewSalon = reviewBooking ? await db.findSalonById(reviewBooking.salon).catch(() => null) : null;
        const rawColor = reviewSalon?.branding?.primaryColor || '';
        const primaryColor = /^#[0-9a-fA-F]{3,8}$/.test(rawColor) ? rawColor : '#6366F1';
        const reviewHtml = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Votre avis</title><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:system-ui,sans-serif;background:#0a0a14;color:#f0f0f0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}.card{background:#13131f;border:1px solid rgba(255,255,255,.08);border-radius:20px;padding:32px;max-width:420px;width:100%;text-align:center}.logo{font-size:40px;margin-bottom:16px}.title{font-size:22px;font-weight:700;margin-bottom:8px}.sub{color:#9ca3af;font-size:.9rem;margin-bottom:28px;line-height:1.5}.stars{display:flex;justify-content:center;gap:12px;margin-bottom:24px;font-size:36px;cursor:pointer}.star{opacity:.3;transition:all .15s;user-select:none}.star.active{opacity:1;color:${primaryColor}}.textarea{width:100%;background:#1e1e2e;border:1px solid rgba(255,255,255,.1);border-radius:12px;color:#f0f0f0;font-family:inherit;font-size:.9rem;padding:12px;resize:none;margin-bottom:16px}.btn{width:100%;background:${primaryColor};color:#fff;border:none;border-radius:12px;padding:14px;font-size:1rem;font-weight:600;cursor:pointer}.success{color:#22c55e;font-size:1.2rem;font-weight:700;margin-top:16px}</style></head><body><div class="card"><div class="logo">⭐</div><div id="content"><div class="title">Votre avis compte !</div><div class="sub" id="subText">Chargement...</div><div class="stars" id="stars">${[1,2,3,4,5].map(i=>`<span class="star" data-v="${i}" onclick="setRating(${i})">★</span>`).join('')}</div><textarea class="textarea" id="comment" rows="3" placeholder="Partagez votre expérience (optionnel)..."></textarea><button class="btn" onclick="submitReview()">Envoyer mon avis</button></div></div><script>let rating=5;const id="${bookingId}";const tok="${token}";fetch('/api/review/'+id).then(r=>r.json()).then(d=>{if(d.success&&!d.data.reviewed){document.getElementById('subText').textContent=d.data.salonName+' · '+d.data.serviceName+' du '+d.data.date}else if(d.data?.reviewed){document.getElementById('content').innerHTML='<div class="success">✅ Merci pour votre avis !</div><p style="color:#9ca3af;margin-top:12px;font-size:.9rem">Votre retour a bien été enregistré.</p>'}else{document.getElementById('subText').textContent='Lien invalide ou expiré.'}});setRating(5);function setRating(v){rating=v;document.querySelectorAll('.star').forEach(s=>{s.classList.toggle('active',parseInt(s.dataset.v)<=v)})}async function submitReview(){const comment=document.getElementById('comment').value;const r=await fetch('/api/review/'+id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rating,comment,token:tok})});const d=await r.json();if(d.success){document.getElementById('content').innerHTML='<div class="success">✅ Merci pour votre avis !</div><p style="color:#9ca3af;margin-top:12px;font-size:.9rem">Votre retour a bien été enregistré.</p>'}else{alert(d.error||'Erreur')}}</script></body></html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
        res.end(reviewHtml);
        return;
    }
    else if (pathname.startsWith('/receipt/')) {
        const bookingId = pathname.split('/receipt/')[1]?.split('?')[0] || '';
        const url = new URL(req.url, 'http://localhost');
        const token = url.searchParams.get('token') || '';

        const booking = await db.findBookingById(bookingId).catch(() => null);
        const isValidToken = !!(booking && booking.cancelToken && safeEqual(token, booking.cancelToken));
        // Also allow the salon's own staff via JWT (never another salon's).
        const proUser = verifyToken(req);
        const isProAccess = !!(booking && proUser && (proUser.role === 'owner' || proUser.role === 'employee' || proUser.role === 'superadmin') &&
            (proUser.role === 'superadmin' || String(proUser.salonId) === String(booking.salon)));

        if (!booking || (!isValidToken && !isProAccess)) {
            res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
            return res.end('<!DOCTYPE html><html><body style="font-family:system-ui;text-align:center;padding:60px;color:#6b7280"><h2>Reçu introuvable</h2><p>Ce lien est invalide ou a expiré.</p></body></html>');
        }
        const salon = await db.findSalonById(booking.salon).catch(() => null);
        const salonName = escHtml(salon?.name || 'Kreno');
        const rawReceiptColor = salon?.branding?.primaryColor || '';
        const primaryColor = /^#[0-9a-fA-F]{3,8}$/.test(rawReceiptColor) ? rawReceiptColor : '#6366F1';

        const payStatusLabel = {
            'fully_paid': '✅ Payé en ligne',
            'deposit_paid': '💳 Acompte payé',
            'pending_payment': '⏳ Paiement en attente',
            'failed': '❌ Paiement échoué',
        }[booking.paymentStatus] || '💶 À régler sur place';

        const receiptNum = `REC-${bookingId.slice(-8).toUpperCase()}`;
        const dateISO = booking.date || '';
        const dateFR = dateISO ? new Date(dateISO + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) : '—';

        const receiptHtml = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reçu ${receiptNum}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',system-ui,sans-serif;background:#f4f4f5;color:#18181b;padding:24px}
.receipt{max-width:520px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.1)}
.header{background:${primaryColor};padding:28px 28px 20px;color:#fff}
.header h1{font-size:20px;font-weight:700;margin-bottom:4px}
.header .sub{font-size:13px;opacity:.85}
.body{padding:24px 28px}
.receipt-num{font-size:12px;color:#71717a;margin-bottom:20px;letter-spacing:.5px}
table{width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px}
td{padding:10px 0;color:#3f3f46}
td:first-child{color:#71717a;width:140px}
tr+tr td{border-top:1px solid #f0f0f0}
.total td{border-top:2px solid #e4e4e7!important;font-weight:700;font-size:16px;padding-top:14px}
.total td:last-child{color:${primaryColor}}
.badge{display:inline-block;background:#f0fdf4;color:#16a34a;border:1px solid #bbf7d0;border-radius:6px;padding:4px 10px;font-size:12px;font-weight:600;margin-bottom:20px}
.badge.pending{background:#fefce8;color:#a16207;border-color:#fde047}
.salon-info{background:#fafafa;border-radius:10px;padding:14px 16px;font-size:13px;color:#6b7280;margin-bottom:20px;line-height:1.8}
.salon-info strong{color:#18181b;display:block;margin-bottom:4px}
.actions{display:flex;gap:10px}
.btn{flex:1;padding:12px;border-radius:10px;border:none;font-size:.9rem;font-weight:600;cursor:pointer;text-align:center}
.btn-print{background:${primaryColor};color:#fff}
.btn-close{background:#f4f4f5;color:#3f3f46}
@media print{body{background:#fff;padding:0}.actions{display:none!important}.receipt{box-shadow:none;border-radius:0}}
</style></head><body>
<div class="receipt">
  <div class="header">
    <h1>🧾 Reçu de réservation</h1>
    <div class="sub">${salonName}</div>
  </div>
  <div class="body">
    <div class="receipt-num">N° ${receiptNum} · ${new Date().toLocaleDateString('fr-FR')}</div>
    <div class="badge${booking.paymentStatus === 'pending_payment' ? ' pending' : ''}">${payStatusLabel}</div>
    <table>
      <tr><td>Client</td><td><strong>${escHtml(booking.clientName)}</strong></td></tr>
      <tr><td>Service</td><td>${escHtml(booking.serviceIcon || '✂️')} ${escHtml(booking.serviceName || '—')}</td></tr>
      <tr><td>Date</td><td>${dateFR}</td></tr>
      <tr><td>Heure</td><td>${escHtml(booking.time || '—')}</td></tr>
      <tr><td>Durée</td><td>${Number(booking.duration) || 30} min</td></tr>
      ${booking.employeeName ? `<tr><td>Avec</td><td>${escHtml(booking.employeeName)}</td></tr>` : ''}
      ${booking.amountPaid ? `<tr><td>Acompte versé</td><td>${Number(booking.amountPaid) || 0} CHF</td></tr>` : ''}
      <tr class="total"><td>Total</td><td>${Number(booking.price) || 0} CHF</td></tr>
    </table>
    ${salon?.address || salon?.phone ? `<div class="salon-info"><strong>${salonName}</strong>${salon.address ? `📍 ${escHtml(salon.address)}<br>` : ''}${salon.phone ? `📞 ${escHtml(salon.phone)}` : ''}</div>` : ''}
    <div class="actions">
      <button class="btn btn-print" onclick="window.print()">🖨️ Imprimer</button>
      <button class="btn btn-close" onclick="window.close()">Fermer</button>
    </div>
  </div>
</div>
</body></html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
        return res.end(receiptHtml);
    }
    // ---- Site de la marque fidélité (lib/loyalty-brand.js) ----
    else if (pathname === loyaltyBrand.BASE || pathname.startsWith(`${loyaltyBrand.BASE}/`)) {
        const page = loyaltyBrand.loyaltySite(pathname, onBrandHost);
        if (!page) { res.writeHead(404, SECURITY_HEADERS); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': page.type, ...SECURITY_HEADERS });
        return res.end(page.body);
    }
    else if (pathname.startsWith('/fidelite/')) {
        const parts = pathname.split('/').filter(Boolean);
        const c = /^[0-9a-zA-Z_-]{1,64}$/.test(parts[1] || '') ? parts[1] : '';
        const s = /^[0-9a-f]{32}$/.test(parts[2] || '') ? parts[2] : '';
        fs.readFile(path.join(__dirname, 'website', 'fidelite.html'), (err, content) => {
            if (err) { res.writeHead(404); return res.end('Not found'); }
            const html = content.toString().replace('</head>', `<script>window.LOYALTY_CARD=${JSON.stringify({ c, s })};</script>\n</head>`);
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
            res.end(html);
        });
        return;
    }
    else if (/^\/carte\/[a-z0-9-]+\/?$/.test(pathname)) {
        filePath = path.join(__dirname, 'website', 'carte.html');
    }
    else if (/^\/carte\/[a-z0-9-]+\/affiche\/?$/.test(pathname)) {
        filePath = path.join(__dirname, 'website', 'affiche.html');
    }
    else if (pathname.startsWith('/cancel/')) {
        const filePath = path.join(__dirname, 'website', 'cancel.html');
        const rawToken = pathname.split('/cancel/')[1]?.split('?')[0] || '';
        const cancelToken = /^[0-9a-f]{32}$/.test(rawToken) ? rawToken : '';
        fs.readFile(filePath, (err, content) => {
            if (err) { res.writeHead(404); return res.end('Not found'); }
            let html = content.toString();
            html = html.replace('</head>', `<script>window.CANCEL_TOKEN="${cancelToken}";</script>\n</head>`);
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
            res.end(html);
        });
        return;
    }
    else if (pathname.startsWith('/s/')) {
        const parts = pathname.split('/').filter(Boolean);
        if (parts.length >= 2) {
            salonSlug = /^[a-z0-9-]+$/.test(parts[1]) ? parts[1] : '';
            const rest = parts.slice(2);
            if (rest.length > 0) {
                filePath = path.join(__dirname, 'website', rest.join('/'));
            } else {
                filePath = path.join(__dirname, 'website', 'index.html');
            }
        } else {
            filePath = path.join(__dirname, 'website', 'index.html');
        }
    }
    // ---- Routes pour le SaaS Landing Page ----
    else if (pathname === '/sw.js') {
        filePath = path.join(__dirname, 'sw.js');
    }
    else if (pathname === '/' && req.method === 'GET') {
        filePath = path.join(__dirname, 'saas/index.html');
    }
    else if (pathname === '/privacy' || pathname === '/privacy.html') {
        filePath = path.join(__dirname, 'saas/privacy.html');
    }
    else if (pathname === '/terms' || pathname === '/cgu') {
        // Public URL given to the App Store / Play Store listings
        filePath = path.join(__dirname, 'saas/cgu.html');
    }
    else if (pathname === '/support' || pathname === '/support.html' || pathname === '/faq') {   // /faq is in the sitemap
        filePath = path.join(__dirname, 'saas/faq.html');
    }
    else if (pathname.startsWith('/saas/')) {
        const cleanUrl = pathname.split('?')[0];
        filePath = path.join(__dirname, cleanUrl);
        if (!path.resolve(filePath).startsWith(path.resolve(__dirname, 'saas'))) {
            res.writeHead(403); res.end('Forbidden'); return;
        }
    }
    // Redirect old testing root to the saas page just in case
    else if (pathname === '/website/index.html') {
        res.writeHead(302, { Location: '/' });
        return res.end();
    }
    else {
        filePath = path.join(__dirname, 'website', pathname === '/' ? 'index.html' : pathname);
    }

    // Only pages and assets of the public folders are served.
    if (!isPublicFile(filePath)) {
        res.writeHead(403); res.end('Forbidden'); return;
    }

    const ext = path.extname(filePath);
    const contentType = mimeTypes[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, content) => {
        if (err) {
            fs.readFile(path.join(__dirname, 'saas/404.html'), (err404, page404) => {
                res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(page404 || '<h1>404 - Page non trouvée</h1>');
            });
            return;
        } else {
            if (salonSlug && ext === '.html') {
                let html = content.toString();
                html = html.replace(/href="((?:css|fonts)\/[^"]+)"/g, `href="/s/${salonSlug}/$1"`);
                html = html.replace(/src="(js\/[^"]+)"/g, `src="/s/${salonSlug}/$1"`);

                // Async: fetch salon for server-side SEO injection
                db.findSalonBySlug(salonSlug).then(salon => {
                    // Formule sans réservation : la page du salon est l'inscription à la carte.
                    if (salon && !hasBooking(salon)) {
                        res.writeHead(302, { Location: `/carte/${salonSlug}` });
                        return res.end();
                    }
                    if (salon) {
                        const seoHead = salonSeoHead(salon, { slug: salonSlug, baseUrl: SITE_URL });
                        const img = /^https:\/\/[^\s"'<>]+$/i.test(salon.logo || '') ? salon.logo : '';

                        // Remove generic placeholder tags
                        html = html.replace(/<title>[^<]*<\/title>/i, '');
                        html = html.replace(/<meta name="description"[^>]*>/i, '');
                        html = html.replace(/<meta name="keywords"[^>]*>/i, '');
                        // Replace favicon with salon logo if available, otherwise ✂️
                        if (img) {
                            html = html.replace(/<link rel="icon"[^>]*>/i, `<link rel="icon" href="${img.replace(/&/g, '&amp;')}" type="image/png">`);
                        } else {
                            html = html.replace("font-size='90'>💈</text>", "font-size='90'>✂️</text>");
                        }
                        // Inject SEO tags
                        // Après <meta charset> (qui doit rester dans les premiers octets)
                        html = html.includes('<meta charset="UTF-8">')
                            ? html.replace('<meta charset="UTF-8">', `<meta charset="UTF-8">\n  ${seoHead}`)
                            : html.replace('<head>', `<head>\n  ${seoHead}`);
                    }
                    html = html.replace('</head>', `<script>window.SALON_SLUG="${salonSlug}";</script>\n</head>`);
                    res.writeHead(200, { 'Content-Type': contentType, ...pageHeaders });
                    res.end(html);
                }).catch(() => {
                    html = html.replace('</head>', `<script>window.SALON_SLUG="${salonSlug}";</script>\n</head>`);
                    res.writeHead(200, { 'Content-Type': contentType, ...pageHeaders });
                    res.end(html);
                });
            } else {
                const extraHeaders = ext === '.html' ? SECURITY_HEADERS : {};
                res.writeHead(200, { 'Content-Type': contentType, ...extraHeaders });
                const isPortal = onBrandHost && filePath === path.join(__dirname, 'pro/index.html');
                res.end(isPortal ? loyaltyBrand.brandPortal(content.toString()) : content);
            }
        }
    });
});

// ==========================
//  START
// ==========================

async function start() {
    try {
        await db.connectDB();
        await db.seedIfEmpty();
    } catch (err) {
        console.error('❌ Failed to connect to MongoDB:', err.message);
        process.exit(1);
    }

    server.listen(PORT, () => {
        console.log('');
        console.log('  👨‍💼 Kreno SaaS Platform v2.0');
        console.log('  ════════════════════════════════════');
        console.log('  📦 Mode: MongoDB Atlas (persistent)');
        console.log('  ════════════════════════════════════');
        console.log(`  🔧 Super Admin:   http://localhost:${PORT}/admin`);
        console.log(`  💇 Espace Pro:    http://localhost:${PORT}/pro`);
        console.log(`  🌐 Salon Demo:    http://localhost:${PORT}/s/elite-barber-paris`);
        console.log(`  📡 API:           http://localhost:${PORT}/api`);
        console.log('  ════════════════════════════════════');
        console.log('  ✅ Prêt ! Ouvre une des URLs ci-dessus');
        console.log('');
    });
}

// Export for testing
if (process.env.NODE_ENV === 'test') {
    module.exports = { server, db, createToken, verifyToken, _test: { publicReviewName, loyaltyFromDraft, loyaltyCard, loyaltySettingsOf, loyaltySig, applePassAuth, walletRefresh, revenueReport, revenueRange, clientInsights, webhookLookup, postWebhook, isPublicWebhookUrl, sendPendingReminders, sendPendingReviewRequests, autoCompletePastBookings, localDateStr, openingHoursError, mergeBreaks, daySlots, cleanOpenDates, lastBookableDate } };
} else {
    start();
}
