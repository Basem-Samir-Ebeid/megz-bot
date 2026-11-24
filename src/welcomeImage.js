const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

let fontsReady = false;
function fonts() {
  if (fontsReady) return;
  try {
    const dir = path.dirname(require.resolve('@fontsource/cairo/package.json')) + '/files';
    for (const w of [400, 700]) for (const sub of ['arabic', 'latin']) {
      GlobalFonts.registerFromPath(`${dir}/cairo-${sub}-${w}-normal.woff2`, 'MegzCairo');
    }
  } catch (e) { console.error('[welcomeImage] font:', e.message); }
  fontsReady = true;
}

const hex = (c, d) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : d);

// cfg: { bg_url, title, subtitle, text_color, accent_color, show_avatar, avatar_shape }
async function renderWelcome(cfg, { username, avatarUrl, serverName, memberCount }) {
  fonts();
  const W = 1024, H = 420;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const accent = hex(cfg.accent_color, '#7c5cff');
  const color = hex(cfg.text_color, '#ffffff');

  // الخلفية
  let drawn = false;
  if (cfg.bg_url && /^https?:\/\//.test(cfg.bg_url)) {
    try {
      const img = await loadImage(cfg.bg_url);
      const r = Math.max(W / img.width, H / img.height);
      ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r);
      drawn = true;
    } catch { /* fallback */ }
  }
  if (!drawn) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#12082e'); g.addColorStop(0.6, '#2a1470'); g.addColorStop(1, accent);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(0,0,0,.15)'); shade.addColorStop(1, 'rgba(0,0,0,.6)');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);

  // الصورة الشخصية
  const cx = W / 2, cy = 150, R = 88;
  if (cfg.show_avatar !== false) {
    ctx.save();
    ctx.beginPath();
    if (cfg.avatar_shape === 'square') ctx.roundRect(cx - R, cy - R, R * 2, R * 2, 22); else ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.closePath(); ctx.clip();
    try { ctx.drawImage(await loadImage(avatarUrl), cx - R, cy - R, R * 2, R * 2); }
    catch { ctx.fillStyle = accent; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); }
    ctx.restore();
    ctx.lineWidth = 6; ctx.strokeStyle = accent; ctx.beginPath();
    if (cfg.avatar_shape === 'square') ctx.roundRect(cx - R, cy - R, R * 2, R * 2, 22); else ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
  }

  // النصوص
  const fill = (t) => String(t || '').replaceAll('{userName}', username).replaceAll('{serverName}', serverName).replaceAll('{memberCount}', memberCount);
  ctx.textAlign = 'center'; ctx.fillStyle = color; ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 8;
  const fit = (text, size, weight, maxW) => {
    let s = size;
    do { ctx.font = `${weight} ${s}px MegzCairo`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 18);
  };
  const title = fill(cfg.title || 'WELCOME');
  const sub = fill(cfg.subtitle || 'أنت العضو رقم {memberCount}');
  const showAv = cfg.show_avatar !== false;
  fit(title, 46, 700, W - 80); ctx.fillText(title, cx, showAv ? 290 : 150);
  fit(username, 40, 700, W - 80); ctx.fillStyle = accent; ctx.fillText(username, cx, showAv ? 340 : 205);
  fit(sub, 28, 400, W - 100); ctx.fillStyle = color; ctx.fillText(sub, cx, showAv ? 385 : 250);

  return canvas.toBuffer('image/png');
}

module.exports = { renderWelcome };
