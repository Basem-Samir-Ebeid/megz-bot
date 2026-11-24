const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { renderWelcome } = require('./welcomeImage'); // بيسجّل الخط

async function rankCard({ username, avatarUrl, level, xp, need, rank, vlevel, bg, color }) {
  void renderWelcome; // تأكيد تحميل الخطوط
  const W = 900, H = 260;
  const c = createCanvas(W, H), ctx = c.getContext('2d');
  const accent = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#7c5cff';
  let ok = false;
  if (bg && /^https?:\/\//.test(bg)) {
    try { const img = await loadImage(bg); const r = Math.max(W / img.width, H / img.height); ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r); ok = true; } catch { /* */ }
  }
  if (!ok) { const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#12082e'); g.addColorStop(1, '#2a1470'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, W, H);

  const R = 80, cx = 130, cy = H / 2;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  try { ctx.drawImage(await loadImage(avatarUrl), cx - R, cy - R, R * 2, R * 2); } catch { ctx.fillStyle = accent; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); }
  ctx.restore(); ctx.lineWidth = 5; ctx.strokeStyle = accent; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

  ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
  ctx.font = '700 38px MegzCairo'; ctx.fillText(username.slice(0, 22), 250, 95);
  ctx.font = '400 24px MegzCairo'; ctx.fillStyle = '#cfcfe6';
  ctx.fillText(`Rank #${rank}   ·   Level ${level}   ·   Voice ${vlevel || 0}`, 250, 135);
  const bx = 250, by = 165, bw = 600, bh = 28, pct = Math.min(1, xp / need);
  ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 14); ctx.fill();
  ctx.fillStyle = accent; ctx.beginPath(); ctx.roundRect(bx, by, Math.max(bh, bw * pct), bh, 14); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = '400 20px MegzCairo'; ctx.textAlign = 'right'; ctx.fillText(`${xp} / ${need} XP`, bx + bw, by + 58);
  return c.toBuffer('image/png');
}

module.exports = { rankCard };
