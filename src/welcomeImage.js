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

// ---------- الكارت الحر (ITEM 11) ----------
// رسم «طبقي» بسيط من إعدادات المحرر الحر المطبّعة (src/welcomeConfig.normalizeFreeConfig):
// خلفية (لون / تدرّج لونين / صورة) + أفاتار (دائرة/مربع) + عنوان واسم ونص فرعي بمواضع قابلة للاختيار + إطار اختياري.
// القوالب النصية بتدعم {memberNumber} (عدّاد الانضمام التراكمي) و{memberCount} و{userName} و{serverName}.
// أي فشل في تحميل صورة الخلفية بيرجع للتدرّج بدل ما يوقّع الكارت.
// free: ناتج normalizeFreeConfig. data: { username, avatarUrl, serverName, memberCount, memberNumber, bg_url, bg_file }
async function renderFree(free, data) {
  fonts();
  const { fillCardText } = require('./welcomeConfig');
  const W = 1024, H = 420;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const accent = hex(free.accent_color, '#7c5cff');
  const color = hex(free.text_color, '#ffffff');
  const vars = {
    userName: data.username, displayName: data.username, serverName: data.serverName,
    memberCount: data.memberCount, memberNumber: data.memberNumber ?? data.memberCount,
  };

  // الخلفية
  let drawn = false;
  if (free.bg_mode === 'image') {
    const src = data.bg_file && /^data:image\//.test(data.bg_file) ? data.bg_file
      : (data.bg_url && /^https?:\/\//.test(data.bg_url) ? data.bg_url : '');
    if (src) {
      try {
        const img = await loadImage(src);
        const r = Math.max(W / img.width, H / img.height);
        ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r);
        drawn = true;
      } catch { /* fallback للتدرّج */ }
    }
  }
  if (!drawn) {
    if (free.bg_mode === 'color') { ctx.fillStyle = free.bg_color; ctx.fillRect(0, 0, W, H); }
    else {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, free.bg_color); g.addColorStop(1, free.bg_color2);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
  }
  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(0,0,0,.15)'); shade.addColorStop(1, 'rgba(0,0,0,.55)');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);

  // الإطار (اختياري)
  if (free.border) {
    ctx.strokeStyle = accent; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.roundRect(14, 14, W - 28, H - 28, 26); ctx.stroke();
  }

  // مواضع العناصر حسب موضع النص المختار
  const pos = free.text_position || 'center';
  const showAv = free.show_avatar !== false;
  let av = null, tx = W / 2, align = 'center', ty = [300, 350, 392];
  if (pos === 'center') { av = [W / 2, 148, 86]; ty = [298, 350, 394]; }
  else if (pos === 'top') { av = [W / 2, 292, 68]; ty = [86, 142, 188]; }
  else if (pos === 'bottom') { av = [W / 2, 128, 72]; ty = [272, 326, 372]; }
  else if (pos === 'left') { av = [188, H / 2, 102]; tx = 336; align = 'left'; ty = [168, 232, 292]; }
  else if (pos === 'right') { av = [W - 188, H / 2, 102]; tx = W - 336; align = 'right'; ty = [168, 232, 292]; }
  if (!showAv) { av = null; if (pos === 'left' || pos === 'right') { tx = W / 2; align = 'center'; } ty = [168, 232, 292]; }

  // الصورة الشخصية
  if (av) {
    const [cx, cy, R] = av;
    ctx.save();
    ctx.beginPath();
    if (free.avatar_shape === 'square') ctx.roundRect(cx - R, cy - R, R * 2, R * 2, 22); else ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.closePath(); ctx.clip();
    try { ctx.drawImage(await loadImage(data.avatarUrl), cx - R, cy - R, R * 2, R * 2); }
    catch { ctx.fillStyle = accent; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); }
    ctx.restore();
    ctx.lineWidth = 6; ctx.strokeStyle = accent; ctx.beginPath();
    if (free.avatar_shape === 'square') ctx.roundRect(cx - R, cy - R, R * 2, R * 2, 22); else ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
  }

  // النصوص
  const fit = (text, size, weight, maxW) => {
    let s = size;
    do { ctx.font = `${weight} ${s}px MegzCairo`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 16);
    return text;
  };
  const maxW = align === 'center' ? W - 120 : W - 336 - 70;
  const title = fillCardText(free.title || 'WELCOME', vars);
  const sub = fillCardText(free.subtitle || '', vars);
  ctx.textAlign = align; ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 8;
  ctx.fillStyle = color; ctx.fillText(fit(title, 44, 700, maxW), tx, ty[0]);
  ctx.fillStyle = accent; ctx.fillText(fit(String(data.username || ''), 40, 700, maxW), tx, ty[1]);
  if (sub) { ctx.fillStyle = color; ctx.fillText(fit(sub, 27, 400, maxW), tx, ty[2]); }

  return canvas.toBuffer('image/png');
}

module.exports = { renderWelcome, renderFree };
