// كارت صورة للإنجاز/الترقية: PNG بيتولّد محليًا بـ @napi-rs/canvas (موجود أصلًا
// في dependencies زي rankCard/welcomeImage — مفيش أي dependency جديدة).
// الخط Cairo من @fontsource/cairo (موجود أصلًا) وبيشكّل العربي صح في canvas.
// أي فشل في تحميل الأفاتار بيرجع لخلفية ملوّنة، والكارت نفسه عمره ما بيوقع الرسالة:
// اللي بيناديه بيحطه في try/catch وبيبعت النص لوحده لو الكارت فشل.
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const path = require('path');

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
  } catch (e) { console.error('[achievementCard] font:', e.message); }
}
const FONT = 'MegzCairo, Cairo, sans-serif';
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
// بيصغّر الخط لحد ما النص يدخل في العرض المتاح، وبيقصّ بعلامة … لو لسه طويل
function fit(ctx, text, weight, size, maxW) {
  let s = size;
  const str = String(text || '');
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > 16 && ctx.measureText(str).width > maxW) { s -= 2; ctx.font = `${weight} ${s}px ${FONT}`; }
  if (ctx.measureText(str).width <= maxW) return str;
  let cut = str;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxW) cut = cut.slice(0, -1);
  return cut + '…';
}

// { username, avatarUrl, title, subtitle, guildName, color } -> Buffer PNG (900x300)
async function achievementCard({ username, avatarUrl, title, subtitle, guildName, color } = {}) {
  fonts();
  const W = 900, H = 300;
  const c = createCanvas(W, H), ctx = c.getContext('2d');
  const accent = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#d8b45a';

  // خلفية أوبسيديان/دهبي بهوية M̷e̷G̷z̷
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0d0a14'); g.addColorStop(1, '#241a08');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = accent; ctx.lineWidth = 4; rr(ctx, 8, 8, W - 16, H - 16, 24); ctx.stroke();
  // شريط دهبي علوي
  ctx.fillStyle = accent; rr(ctx, 8, 8, W - 16, 10, 5); ctx.fill();

  // الأفاتار دايرة على الشمال بإطار دهبي
  const R = 92, cx = 140, cy = H / 2;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  let drew = false;
  if (avatarUrl && /^https?:\/\//.test(avatarUrl)) {
    try { ctx.drawImage(await withTimeout(loadImage(avatarUrl), 8000), cx - R, cy - R, R * 2, R * 2); drew = true; } catch { /* fallback تحت */ }
  }
  if (!drew) {
    ctx.fillStyle = '#2a1470'; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = `700 72px ${FONT}`;
    ctx.fillText(String(username || '?').trim().charAt(0).toUpperCase() || '?', cx, cy + 26);
  }
  ctx.restore();
  ctx.lineWidth = 5; ctx.strokeStyle = accent;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

  // النصوص: العنوان (إنجاز/ترقية) + اسم العضو + التفاصيل + اسم السيرفر
  const tx = 270, maxW = W - tx - 40;
  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.fillText(fit(ctx, title || '🏅 إنجاز جديد!', 700, 34, maxW), tx, 84);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fit(ctx, username || '', 700, 46, maxW), tx, 142);
  ctx.fillStyle = '#e8dfc8';
  if (subtitle) ctx.fillText(fit(ctx, subtitle, 400, 30, maxW), tx, 192);
  ctx.fillStyle = '#a89f8d';
  if (guildName) ctx.fillText(fit(ctx, guildName, 400, 24, maxW), tx, 234);

  // براندنج تحت على اليمين
  ctx.textAlign = 'right'; ctx.fillStyle = accent; ctx.font = `700 24px ${FONT}`;
  ctx.fillText('M̷e̷G̷z̷', W - 36, H - 30);

  return c.toBuffer('image/png');
}

module.exports = { achievementCard };
