const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const path = require('path');
const { fetchImageBuffer } = require('./safeImage');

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
  } catch (e) { console.error('[rankCard] font:', e.message); }
}
const FONT = 'MegzCairo, Cairo, sans-serif';
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// بريسيتات خلفية جاهزة (تدرّج لونين + لون مميز افتراضي) — صورة الخلفية لو موجودة بتكسب دايمًا
const RANK_PRESETS = {
  violet: ['#12082e', '#2a1470', '#7c5cff'],
  obsidian: ['#0a0a0a', '#1c1a14', '#c9a227'],
  ocean: ['#04182b', '#0a3a5c', '#22b8f0'],
  sunset: ['#2b0a1e', '#7a1e3f', '#ff8a3d'],
  forest: ['#071a10', '#12402a', '#2ecc71'],
  rose: ['#26081a', '#5c1440', '#ff5c9e'],
  midnight: ['#050914', '#101c3a', '#5c8aff'],
  ember: ['#1c0703', '#4a1408', '#ff5a2a'],
  // ثيمات مدفوعة من متجر البطاقة (src/rankThemes.js) — ألوان MeGz أصلية
  nebula: ['#0d0221', '#3b0f63', '#b388ff'],
  aurora: ['#02131a', '#07332e', '#2ee6a8'],
  crimson: ['#1a0208', '#57081c', '#ff2e4d'],
  ice: ['#06121f', '#123a5e', '#9be7ff'],
  sakura: ['#1f0a16', '#5e2144', '#ffb7d5'],
  carbon: ['#050505', '#232323', '#9e9e9e'],
  emerald_night: ['#02120b', '#0a3d24', '#00e676'],
  royal_gold: ['#140d02', '#4a3205', '#ffd54f'],
  wrapped_gold: ['#07130c', '#14532d', '#d8b45a'],
};

async function rankCard({ username, avatarUrl, level, xp, need, rank, vlevel, bg, color, prestige, preset, coins, weeklyPoints, badges, badgePoints }) {
  fonts();
  // إضافات اختيارية (عملات/نقاط أسبوع/شارات) — من غيرها البطاقة زي ما هي بالظبط (900x260)
  const badgeIcons = (Array.isArray(badges) ? badges : []).map((b) => String(b || '')).filter(Boolean).slice(0, 6);
  const hasStats = coins != null || weeklyPoints != null || badgePoints != null;
  const W = 900, H = 260 + (hasStats ? 36 : 0) + (badgeIcons.length ? 48 : 0);
  const c = createCanvas(W, H), ctx = c.getContext('2d');
  const presetDef = RANK_PRESETS[String(preset || '').toLowerCase()] || RANK_PRESETS.violet;
  const accent = /^#[0-9a-f]{6}$/i.test(color || '') ? color : presetDef[2];
  let ok = false;
  if (bg && /^https?:\/\//.test(bg)) {
    try { const img = await loadImage(await fetchImageBuffer(bg)); const r = Math.max(W / img.width, H / img.height); ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r); ok = true; } catch (e) { console.error('[rankCard] bg failed:', e.message); }
  }
  if (!ok) { const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, presetDef[0]); g.addColorStop(1, presetDef[1]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, W, H);

  const R = 80, cx = 130, cy = H / 2;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  try { ctx.drawImage(await loadImage(await fetchImageBuffer(avatarUrl)), cx - R, cy - R, R * 2, R * 2); } catch { ctx.fillStyle = accent; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); }
  ctx.restore(); ctx.lineWidth = 5; ctx.strokeStyle = accent; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

  ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
  ctx.font = `700 38px ${FONT}`; ctx.fillText(String(username || '').slice(0, 22), 250, 95);
  ctx.font = `400 24px ${FONT}`; ctx.fillStyle = '#cfcfe6';
  ctx.fillText(`Rank #${rank}   ·   Level ${level}   ·   Voice ${vlevel || 0}${prestige ? `   ·   ✦${prestige}` : ''}`, 250, 135);
  if (hasStats) {
    const num = (v) => (Number(v) || 0).toLocaleString('en-US');
    const parts = [];
    if (coins != null) parts.push(`Coins ${num(coins)}`);
    if (weeklyPoints != null) parts.push(`Weekly ${num(weeklyPoints)} pts`);
    if (badgePoints != null) parts.push(`Badge pts ${num(badgePoints)}`);
    ctx.font = `400 22px ${FONT}`; ctx.fillStyle = accent;
    ctx.fillText(parts.join('   ·   '), 250, 170);
  }
  const bx = 250, by = 165 + (hasStats ? 36 : 0), bw = 600, bh = 28, pct = Math.min(1, xp / need);
  ctx.fillStyle = 'rgba(255,255,255,.15)'; rr(ctx, bx, by, bw, bh, 14); ctx.fill();
  ctx.fillStyle = accent; rr(ctx, bx, by, Math.max(bh, bw * pct), bh, 14); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = `400 20px ${FONT}`; ctx.textAlign = 'right'; ctx.fillText(`${xp} / ${need} XP`, bx + bw, by + 58);
  if (badgeIcons.length) {
    // شريط الشارات المختارة (لحد 6) — دايرة بلون مميز شفاف والأيقونة جواها
    const cyB = by + 58 + 34, rB = 17;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    badgeIcons.forEach((icon, idx) => {
      const cxB = 250 + rB + idx * (rB * 2 + 10);
      ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.beginPath(); ctx.arc(cxB, cyB, rB, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = accent; ctx.beginPath(); ctx.arc(cxB, cyB, rB, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = `400 20px ${FONT}`; ctx.fillText(icon, cxB, cyB + 1);
    });
    ctx.textBaseline = 'alphabetic';
  }
  return c.toBuffer('image/png');
}

module.exports = { rankCard, RANK_PRESETS };
