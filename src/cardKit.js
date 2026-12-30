// ============================================================
// Card Kit — نظام تصميم كروت MeGz الموحّد (كل كروت الخدمات)
// هوية MeGz: موف غامق أوي (قريب من الأسود) + لوحات سودا مموّفة + أبيض + دهبي التاج.
// ============================================================
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const path = require('path');
const { fetchImageBuffer } = require('./safeImage');

const GOLD = '#f5c542';
const PURPLE = '#7c3aed';
const PURPLE_LIGHT = '#c4b5fd';
const GREEN = PURPLE_LIGHT; // اسم قديم للتوافق — القيمة موف فاتح
const INK = '#0a0a0a';
const MUTED = '#e9e4f5';
const FAINT = '#c9bfe0';
const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
const accentOf = (c, d = GOLD) => (isHex(c) ? c : d);
const FONT = 'MegzCairo, Cairo, sans-serif';

let fontsReady = false;
function fonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    const dir = path.dirname(require.resolve('@fontsource/cairo/package.json')) + '/files';
    for (const w of [400, 700]) for (const sub of ['arabic', 'latin']) {
      for (const ext of ['woff2', 'woff']) {
        try { if (GlobalFonts.registerFromPath(`${dir}/cairo-${sub}-${w}-normal.${ext}`, 'MegzCairo')) break; } catch { /* next */ }
      }
    }
  } catch (e) { console.error('[cardKit] font:', e.message); }
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function fit(ctx, text, weight, size, maxW) {
  let s = size;
  const str = String(text ?? '');
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > 14 && ctx.measureText(str).width > maxW) { s -= 2; ctx.font = `${weight} ${s}px ${FONT}`; }
  if (ctx.measureText(str).width <= maxW) return str;
  let cut = str;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxW) cut = cut.slice(0, -1);
  return cut + '…';
}

function text(ctx, str, x, y, { weight = 400, size = 26, color = '#fff', align = 'left', maxW = 900 } = {}) {
  ctx.textAlign = align;
  ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
  ctx.fillStyle = color;
  ctx.fillText(fit(ctx, str, weight, size, maxW), x, y);
}

// خلفية الكارت الموحّدة: تدرّج موف غامق + نجوم/مدارات خفيفة + إطار دهبي.
// gradient اختياري [من, ل] لثيمات الرانك/البروفايل المختارة من العضو.
function canvas(W, H, { accent = GOLD, gradient = null } = {}) {
  fonts();
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H);
  if (gradient && gradient[0] && gradient[1]) {
    g.addColorStop(0, gradient[0]); g.addColorStop(0.55, gradient[1]); g.addColorStop(1, gradient[0]);
  } else {
    g.addColorStop(0, '#12071f'); g.addColorStop(0.55, '#1e0a33'); g.addColorStop(1, '#2a1150');
  }
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const halo = ctx.createRadialGradient(W - 140, 30, 10, W - 140, 30, 460);
  halo.addColorStop(0, 'rgba(245,197,66,.16)'); halo.addColorStop(1, 'rgba(245,197,66,0)');
  ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);
  const halo2 = ctx.createRadialGradient(60, H - 40, 10, 60, H - 40, 380);
  halo2.addColorStop(0, 'rgba(124,58,237,.22)'); halo2.addColorStop(1, 'rgba(196,181,253,0)');
  ctx.fillStyle = halo2; ctx.fillRect(0, 0, W, H);
  // نجوم وخطوط مدارية خفيفة (ثابتة لكل مقاس — من غير عشوائية وقت التشغيل)
  let seed = (W * 73856093) ^ (H * 19349663);
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(255,255,255,${(0.12 + rnd() * 0.5).toFixed(2)})`;
    ctx.beginPath(); ctx.arc(rnd() * W, rnd() * H, rnd() * 1.6 + 0.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(196,181,253,.14)'; ctx.lineWidth = 1.5;
  for (const [ox, oy, orad] of [[W * 0.82, H * 0.16, W * 0.34], [W * 0.9, H * 0.05, W * 0.42], [W * 0.08, H * 0.96, W * 0.3]]) {
    ctx.beginPath(); ctx.ellipse(ox, oy, orad, orad * 0.32, -0.35, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.strokeStyle = accentOf(accent) === GOLD ? 'rgba(245,197,66,.9)' : accentOf(accent);
  ctx.lineWidth = 3;
  rr(ctx, 12, 12, W - 24, H - 24, 30); ctx.stroke();
  return { c, ctx };
}

// صورة خلفية اختيارية فوق الخلفية الموحّدة بتعتيم ثابت؛ الفشل بيسيب الخلفية زي ما هي.
async function bgImage(ctx, W, H, url) {
  if (!url || !/^https?:\/\//.test(url)) return false;
  try {
    const img = await loadImage(await fetchImageBuffer(url));
    const r = Math.max(W / img.width, H / img.height);
    ctx.save(); rr(ctx, 12, 12, W - 24, H - 24, 30); ctx.clip();
    ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r);
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 0, W, H);
    ctx.restore();
    ctx.strokeStyle = 'rgba(245,197,66,.9)'; ctx.lineWidth = 3;
    rr(ctx, 12, 12, W - 24, H - 24, 30); ctx.stroke();
    return true;
  } catch { return false; }
}

// هيكل الكارت: خلفية + هيدر (البراند + الاسم + رقم الصفحة) + فوتر
function shell(W, H, { kicker = 'MEGZ', username = '', page = null, total = null, footer = '', accent = GOLD, gradient = null } = {}) {
  const { c, ctx } = canvas(W, H, { accent, gradient });
  text(ctx, kicker, 52, 62, { weight: 700, size: 24, color: GOLD, maxW: 420 });
  if (username) text(ctx, username, W / 2, 62, { weight: 700, size: 26, color: '#fff', align: 'center', maxW: 380 });
  if (page != null && total) {
    text(ctx, `${page + 1} / ${total}`, W - 52, 62, { weight: 700, size: 24, color: MUTED, align: 'right', maxW: 160 });
  }
  if (footer) text(ctx, footer, 52, H - 36, { size: 21, color: '#fff', maxW: W - 260 });
  text(ctx, 'M̷e̷G̷z̷', W - 52, H - 36, { weight: 700, size: 25, color: GOLD, align: 'right', maxW: 160 });
  return { c, ctx };
}

// عنوان ثنائي اللغة: إنجليزي شمال + عربي يمين (زي أسلوب الكروت المرجعية)
function titleRow(ctx, W, en, ar, y = 132) {
  text(ctx, en, 52, y, { weight: 700, size: 40, maxW: (W - 130) * 0.55 });
  text(ctx, ar, W - 52, y, { weight: 700, size: 40, color: GOLD, align: 'right', maxW: (W - 130) * 0.45 });
}

// لوحة زجاجية موحّدة
function panel(ctx, x, y, w, h, { accent = GOLD, fill = 'rgba(12,5,24,.86)' } = {}) {
  ctx.fillStyle = fill; rr(ctx, x, y, w, h, 18); ctx.fill();
  ctx.strokeStyle = accentOf(accent) === GOLD ? 'rgba(245,197,66,.55)' : accentOf(accent);
  ctx.lineWidth = 2; rr(ctx, x, y, w, h, 18); ctx.stroke();
}

// صندوق إحصائية: ليبل عربي يمين صغير + قيمة كبيرة + ليبل إنجليزي صغير
function statBox(ctx, x, y, w, h, { ar, en, value, accent = GOLD }) {
  panel(ctx, x, y, w, h, { accent });
  // ليبل عربي فوق يمين، قيمة تحت شمال، ليبل إنجليزي تحتها — من غير تداخل
  text(ctx, ar, x + w - 20, y + 32, { size: 21, color: MUTED, align: 'right', maxW: w - 40 });
  text(ctx, value, x + 20, y + h - 30, { weight: 700, size: w < 300 ? 34 : 40, color: accentOf(accent), maxW: w - 40 });
  text(ctx, en, x + 20, y + h - 9, { size: 15, color: FAINT, maxW: w - 40 });
}

function progressBar(ctx, x, y, w, ratio, color = GOLD, h = 16) {
  const r = Math.min(1, Math.max(0, Number(ratio) || 0));
  ctx.fillStyle = 'rgba(0,0,0,.4)'; rr(ctx, x, y, w, h, h / 2); ctx.fill();
  if (r > 0) { ctx.fillStyle = color; rr(ctx, x, y, Math.max(h, w * r), h, h / 2); ctx.fill(); }
}

async function avatar(ctx, url, username, cx, cy, R, { crown = true, ring = GOLD, shape = 'circle' } = {}) {
  const pathShape = () => { ctx.beginPath(); if (shape === 'square') rr(ctx, cx - R, cy - R, R * 2, R * 2, 22); else ctx.arc(cx, cy, R, 0, Math.PI * 2); };
  ctx.save(); pathShape(); ctx.clip();
  let drew = false;
  if (url && /^https?:\/\//.test(url)) {
    try { ctx.drawImage(await loadImage(await fetchImageBuffer(url)), cx - R, cy - R, R * 2, R * 2); drew = true; } catch { /* fallback */ }
  }
  if (!drew) {
    ctx.fillStyle = '#0a0a0a'; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    text(ctx, String(username || '?').trim().charAt(0).toUpperCase() || '?', cx, cy + R * 0.36,
      { weight: 700, size: Math.round(R * 1.1), align: 'center', maxW: R * 2 });
  }
  ctx.restore();
  ctx.lineWidth = 5; ctx.strokeStyle = accentOf(ring);
  pathShape(); ctx.stroke();
  // تاج صغير فوق الأفاتار (هوية MeGz)
  if (crown) text(ctx, '👑', cx, cy - R - 6, { size: Math.round(R * 0.62), align: 'center', maxW: R * 2 });
}

const num = (n) => (Number(n) || 0).toLocaleString('en-US');


// شبكة بلاطات إحصائيات، بترجع y اللي بعد الشبكة
function statGrid(ctx, W, boxes, y, { cols = 2, gh = 100, gap = 14 } = {}) {
  const gx = 52; const gw = (W - gx * 2 - gap * (cols - 1)) / cols;
  boxes.forEach((b, idx) => {
    statBox(ctx, gx + (idx % cols) * (gw + gap), y + Math.floor(idx / cols) * (gh + gap), gw, gh, b);
  });
  return y + Math.ceil(boxes.length / cols) * (gh + gap);
}

// صفوف قائمة موحّدة (متصدرين/مواقيت): أيقونة + اسم (+فرعي) + قيمة يمين
function listRows(ctx, rows, x, y, w, { rowH = 56, gap = 10, accent = GOLD } = {}) {
  rows.forEach((r, idx) => {
    const ry = y + idx * (rowH + gap);
    panel(ctx, x, ry, w, rowH, {
      accent: r.highlight ? PURPLE_LIGHT : accent,
      fill: r.highlight ? 'rgba(76,29,149,.55)' : 'rgba(12,5,24,.86)',
    });
    if (r.icon) text(ctx, r.icon, x + 40, ry + rowH / 2 + 12, { size: 32, align: 'center', maxW: 76 });
    const tx = x + (r.icon ? 86 : 24);
    text(ctx, r.label, tx, ry + (r.sub ? rowH / 2 - 2 : rowH / 2 + 10),
      { weight: 700, size: 27, maxW: w - (tx - x) - 230 });
    if (r.sub) text(ctx, r.sub, tx, ry + rowH / 2 + 24, { size: 19, color: FAINT, maxW: w - (tx - x) - 230 });
    if (r.value != null && r.value !== '') {
      text(ctx, r.value, x + w - 22, ry + rowH / 2 + 10,
        { weight: 700, size: 26, color: accentOf(r.accent || accent), align: 'right', maxW: 210 });
    }
  });
  return y + rows.length * (rowH + gap);
}

// شريط أيقونات (شارات مختارة) في دواير موحّدة
function iconStrip(ctx, icons, x, cy, { r = 22, gap = 12, accent = GOLD } = {}) {
  ctx.textBaseline = 'middle';
  icons.slice(0, 8).forEach((icon, idx) => {
    const cx = x + r + idx * (r * 2 + gap);
    ctx.fillStyle = 'rgba(12,5,24,.86)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = accentOf(accent);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    text(ctx, icon, cx, cy + 1, { size: Math.round(r * 1.15), align: 'center', maxW: r * 2 });
  });
  ctx.textBaseline = 'alphabetic';
}

// كارت خدمة عام 1000×600: هيدر + عنوان ثنائي + أفاتار/أيقونة
// + بلاطات و/أو صفوف و/أو شريط تقدم (نشاط/متصدرين/خدمات جديدة).
async function serviceCard({
  kicker = 'MEGZ', en = '', ar = '', username = '', avatarUrl = '', guildName = '',
  stats = [], rows = [], progress = null, bigIcon = '', bigText = '', accent = GOLD, footer = '',
} = {}) {
  const W = 1000;
  const rowCount = Math.min(rows.length, 10);
  const H = Math.max(600, 168 + (avatarUrl || username ? 124 : bigIcon ? 172 : 0)
    + (rowCount ? rowCount * 51 + 6 : 0)
    + (stats.length ? Math.ceil(Math.min(stats.length, 6) / (stats.length > 4 ? 3 : 2)) * 114 : 0)
    + (progress ? 70 : 0) + 70);
  const { c, ctx } = shell(W, H, { kicker, username, footer: footer || guildName, accent });
  titleRow(ctx, W, en, ar);
  let y = 168;
  if (avatarUrl || username) {
    await avatar(ctx, avatarUrl, username, 104, 222, 46, { ring: accent });
    if (bigText) text(ctx, bigText, 176, 216, { weight: 700, size: 32, color: accentOf(accent), maxW: W - 240 });
    y = 292;
  } else if (bigIcon) {
    text(ctx, bigIcon, W / 2, 268, { size: 96, align: 'center', maxW: 300 });
    if (bigText) text(ctx, bigText, W / 2, 316, { size: 26, color: MUTED, align: 'center', maxW: W - 140 });
    y = 340;
  }
  if (rows.length) {
    const shown = rows.slice(0, 10);
    const rowH = shown.length > 6 ? 42 : shown.length > 5 ? 46 : 54;
    listRows(ctx, shown, 52, y, W - 104, { rowH, gap: 9, accent });
    y += shown.length * (rowH + 9) + 6;
  }
  if (stats.length) {
    const cols = stats.length > 4 ? 3 : 2;
    y = statGrid(ctx, W, stats.slice(0, 6), y, { cols, gh: 100 }) + 4;
  }
  if (progress && y < H - 90) {
    text(ctx, progress.labelAr || '', W - 52, y + 8, { size: 21, color: MUTED, align: 'right', maxW: 380 });
    text(ctx, progress.labelEn || '', 52, y + 8, { weight: 700, size: 20, color: '#fff', maxW: 420 });
    progressBar(ctx, 52, y + 22, W - 104, progress.ratio, accentOf(accent));
  }
  return c.toBuffer('image/png');
}

module.exports = {
  GOLD, PURPLE, PURPLE_LIGHT, GREEN, INK, MUTED, FAINT, FONT, isHex, accentOf,
  fonts, rr, fit, text, canvas, bgImage, shell, titleRow,
  panel, statBox, statGrid, progressBar, listRows, iconStrip,
  avatar, num, serviceCard,
};
