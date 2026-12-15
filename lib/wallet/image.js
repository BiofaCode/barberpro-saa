// Petites images PNG générées sans dépendance (Wallet : icône, bande de tampons).
const zlib = require('zlib');

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function hexToRgb(hex, fallback = [36, 72, 224]) {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return fallback;
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
}

class Canvas {
    constructor(w, h, rgb = [0, 0, 0], alpha = 255) {
        this.w = w; this.h = h;
        this.px = Buffer.alloc(w * h * 4);
        for (let i = 0; i < w * h; i++) this.px.set([rgb[0], rgb[1], rgb[2], alpha], i * 4);
    }
    blend(x, y, rgb, a) {
        if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
        const i = (y * this.w + x) * 4, p = this.px;
        const da = p[i + 3] / 255, oa = a + da * (1 - a);
        for (let k = 0; k < 3; k++) p[i + k] = Math.round((rgb[k] * a + p[i + k] * da * (1 - a)) / (oa || 1));
        p[i + 3] = Math.round(oa * 255);
    }
    // Disque (plein) ou anneau (épaisseur ring), anticrénelé.
    circle(cx, cy, r, rgb, { ring = 0, alpha = 1 } = {}) {
        for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
            for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
                const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
                let cov = Math.min(1, Math.max(0, r - d + 0.5));
                if (ring) cov = Math.min(cov, Math.min(1, Math.max(0, d - (r - ring) + 0.5)));
                this.blend(x, y, rgb, cov * alpha);
            }
        }
    }
    // Étoile à 5 branches (dernier tampon = récompense).
    star(cx, cy, r, rgb, alpha = 1) {
        const pts = [];
        for (let i = 0; i < 10; i++) {
            const ang = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
            pts.push([cx + rr * Math.cos(ang), cy + rr * Math.sin(ang)]);
        }
        const inside = (x, y) => {
            let c = false;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const [xi, yi] = pts[i], [xj, yj] = pts[j];
                if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
            }
            return c;
        };
        for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
            for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
                let n = 0;
                for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) if (inside(x + ox, y + oy)) n++;
                this.blend(x, y, rgb, (n / 4) * alpha);
            }
        }
    }
    png() {
        const raw = Buffer.alloc((this.w * 4 + 1) * this.h);
        for (let y = 0; y < this.h; y++) {
            raw[y * (this.w * 4 + 1)] = 0;
            this.px.copy(raw, y * (this.w * 4 + 1) + 1, y * this.w * 4, (y + 1) * this.w * 4);
        }
        const chunk = (type, data) => {
            const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
            const td = Buffer.concat([Buffer.from(type), data]);
            const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
            return Buffer.concat([len, td, crc]);
        };
        const ihdr = Buffer.alloc(13);
        ihdr.writeUInt32BE(this.w, 0); ihdr.writeUInt32BE(this.h, 4);
        ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
        return Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
        ]);
    }
}

// Bande de tampons : 2 rangées de ronds (pleins = visites), étoile sur le dernier.
// scale 1 = 375×123 (taille « strip » Apple), 2 et 3 pour @2x/@3x.
function stampStripPng({ stamps, stampsRequired, color, width = 375, height = 123, scale = 1 }) {
    const W = Math.round(width * scale), H = Math.round(height * scale);
    const bg = hexToRgb(color);
    const c = new Canvas(W, H, bg);
    const n = Math.max(1, Math.min(50, stampsRequired | 0));
    const perRow = n <= 5 ? n : Math.ceil(n / 2);
    const rows = Math.ceil(n / perRow);
    const cell = Math.min(W / (perRow + 0.6), H / (rows + 0.4));
    const r = cell * 0.4;
    const x0 = (W - perRow * cell) / 2 + cell / 2;
    const y0 = (H - rows * cell) / 2 + cell / 2;
    const white = [255, 255, 255];
    for (let i = 0; i < n; i++) {
        const row = Math.floor(i / perRow), col = i % perRow;
        const cx = x0 + col * cell, cy = y0 + row * cell;
        if (i < stamps) {
            c.circle(cx, cy, r, white);
            c.circle(cx, cy, r * 0.32, bg);
        } else {
            c.circle(cx, cy, r, white, { alpha: 0.12 });
            c.circle(cx, cy, r, white, { ring: Math.max(1.5, r * 0.1), alpha: 0.6 });
            if (i === n - 1) c.star(cx, cy, r * 0.5, white, 0.85);
        }
    }
    return c.png();
}

// Icône carrée : rond blanc sur la couleur du salon.
function iconPng({ color, size = 29 }) {
    const bg = hexToRgb(color);
    const c = new Canvas(size, size, bg);
    c.circle(size / 2, size / 2, size * 0.32, [255, 255, 255]);
    c.circle(size / 2, size / 2, size * 0.12, bg);
    return c.png();
}

module.exports = { stampStripPng, iconPng, hexToRgb, crc32 };
