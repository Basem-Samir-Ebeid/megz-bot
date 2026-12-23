// ============================================================
// Card Kit — أدوات رسم مشتركة لكروت Wrapped والشارات
// هوية MeGz الأصلية: أوبسيديان غامق + أخضر زمردي + دهبي.
// ============================================================
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const path = require('path');
const { fetchImageBuffer } = require('./safeImage');

const GOLD = '#d8b45a';
const GREEN = '#2ecc71';
const INK = '#0b0f0d';
const MUTED = '#b9c4bb';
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
  ctx.fillStyle = color;
  ctx.fillText(fit(ctx, str, weight, size, maxW), x, y);
}

// هيكل الكارت: خلفية + هالة + إطار + هيدر (البراند + الاسم + رقم الصفحة) + فوتر
function shell(W, H, { kicker = 'MEGZ', username = '', page = null, total = null, footer = '' } = {}) {
  fonts();
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#07130c'); g.addColorStop(0.55, '#0d2117'); g.addColorStop(1, INK);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const halo = ctx.createRadialGradient(W - 140, 30, 10, W - 140, 30, 460);
  halo.addColorStop(0, 'rgba(216,180,90,.32)'); halo.addColorStop(1, 'rgba(216,180,90,0)');
  ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);
  const halo2 = ctx.createRadialGradient(60, H - 40, 10, 60, H - 40, 380);
  halo2.addColorStop(0, 'rgba(46,204,113,.22)'); halo2.addColorStop(1, 'rgba(46,204,113,0)');
  ctx.fillStyle = halo2; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(216,180,90,.75)'; ctx.lineWidth = 3;
  rr(ctx, 12, 12, W - 24, H - 24, 30); ctx.stroke();

  text(ctx, kicker, 52, 62, { weight: 700, size: 24, color: GREEN, maxW: 420 });
  if (username) text(ctx, username, W / 2, 62, { weight: 700, size: 26, color: '#fff', align: 'center', maxW: 380 });
  if (page != null && total) {
    text(ctx, `${page + 1} / ${total}`, W - 52, 62, { weight: 700, size: 24, color: MUTED, align: 'right', maxW: 160 });
  }
  if (footer) text(ctx, footer, 52, H - 36, { size: 21, color: '#8fa294', maxW: W - 260 });
  text(ctx, 'M̷e̷G̷z̷', W - 52, H - 36, { weight: 700, size: 25, color: GOLD, align: 'right', maxW: 160 });
  return { c, ctx };
}

// عنوان ثنائي اللغة: إنجليزي شمال + عربي يمين (زي أسلوب الكروت المرجعية)
function titleRow(ctx, W, en, ar, y = 132) {
  text(ctx, en, 52, y, { weight: 700, size: 40, maxW: (W - 130) * 0.55 });
  text(ctx, ar, W - 52, y, { weight: 700, size: 40, color: GOLD, align: 'right', maxW: (W - 130) * 0.45 });
}

// صندوق إحصائية: ليبل عربي يمين صغير + قيمة كبيرة + ليبل إنجليزي صغير
function statBox(ctx, x, y, w, h, { ar, en, value, accent = GOLD }) {
  ctx.fillStyle = 'rgba(255,255,255,.06)'; rr(ctx, x, y, w, h, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(216,180,90,.35)'; ctx.lineWidth = 2; rr(ctx, x, y, w, h, 18); ctx.stroke();
  text(ctx, ar, x + w - 22, y + 38, { size: 23, color: MUTED, align: 'right', maxW: w - 44 });
  text(ctx, value, x + 22, y + h - 30, { weight: 700, size: 42, color: accent, maxW: w - 44 });
  text(ctx, en, x + 22, y + h - 8, { size: 17, color: '#8fa294', maxW: w - 44 });
}

function progressBar(ctx, x, y, w, ratio, color = GREEN) {
  const r = Math.min(1, Math.max(0, Number(ratio) || 0));
  ctx.fillStyle = 'rgba(255,255,255,.12)'; rr(ctx, x, y, w, 16, 8); ctx.fill();
  if (r > 0) { ctx.fillStyle = color; rr(ctx, x, y, Math.max(16, w * r), 16, 8); ctx.fill(); }
}

async function avatar(ctx, url, username, cx, cy, R) {
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  let drew = false;
  if (url && /^https?:\/\//.test(url)) {
    try { ctx.drawImage(await loadImage(await fetchImageBuffer(url)), cx - R, cy - R, R * 2, R * 2); drew = true; } catch { /* fallback */ }
  }
  if (!drew) {
    ctx.fillStyle = '#14532d'; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    text(ctx, String(username || '?').trim().charAt(0).toUpperCase() || '?', cx, cy + R * 0.36,
      { weight: 700, size: Math.round(R * 1.1), align: 'center', maxW: R * 2 });
  }
  ctx.restore();
  ctx.lineWidth = 5; ctx.strokeStyle = GOLD;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  // تاج صغير فوق الأفاتار (هوية MeGz)
  text(ctx, '👑', cx, cy - R - 6, { size: Math.round(R * 0.62), align: 'center', maxW: R * 2 });
}

const num = (n) => (Number(n) || 0).toLocaleString('en-US');

module.exports = { GOLD, GREEN, INK, MUTED, FONT, fonts, rr, fit, text, shell, titleRow, statBox, progressBar, avatar, num };
