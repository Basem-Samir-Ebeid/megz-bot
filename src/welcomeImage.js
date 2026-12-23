// كروت الترحيب (العادي + الحر) — على نظام تصميم cardKit الموحّد،
// مع الحفاظ على إعدادات الداشبورد (خلفية/لون/شكل أفاتار/مواضع النص).
const kit = require('./cardKit');
const { loadImage } = require('@napi-rs/canvas');

const hex = (c, d) => kit.accentOf(c, d);

// cfg: { bg_url, title, subtitle, text_color, accent_color, show_avatar, avatar_shape }
async function renderWelcome(cfg, { username, avatarUrl, serverName, memberCount }) {
  const W = 1024; const H = 460;
  const accent = hex(cfg.accent_color, kit.GOLD);
  const color = hex(cfg.text_color, '#ffffff');
  const { c, ctx } = kit.shell(W, H, {
    kicker: 'MEGZ | WELCOME', username: username || '', accent,
    footer: serverName || '',
  });
  await kit.bgImage(ctx, W, H, cfg.bg_url);
  kit.titleRow(ctx, W, 'Welcome', 'أهلاً بيك');
  const fill = (t) => String(t || '').replaceAll('{userName}', username)
    .replaceAll('{serverName}', serverName).replaceAll('{memberCount}', memberCount);
  const showAv = cfg.show_avatar !== false;
  if (showAv) {
    await kit.avatar(ctx, avatarUrl, username, W / 2, 252, 62,
      { ring: accent, shape: cfg.avatar_shape === 'square' ? 'square' : 'circle' });
  }
  const title = fill(cfg.title || 'WELCOME');
  const sub = fill(cfg.subtitle || 'أنت العضو رقم {memberCount}');
  kit.text(ctx, title, W / 2, showAv ? 372 : 250,
    { weight: 700, size: 40, color, align: 'center', maxW: W - 120 });
  kit.text(ctx, sub, W / 2, showAv ? 416 : 306,
    { size: 27, color: accent, align: 'center', maxW: W - 120 });
  return c.toBuffer('image/png');
}

// الكارت الحر: إعدادات المحرر الحر (welcomeConfig.normalizeFreeConfig) —
// خلفية (لون/تدرّج/صورة) + أفاتار + نصوص بمواضع قابلة للاختيار + إطار.
// التصميم الأساسي (هالات/إطار/فوتر) من cardKit، واختيارات العضو بتكسب.
async function renderFree(free, data) {
  const { fillCardText } = require('./welcomeConfig');
  const W = 1024; const H = 460;
  const accent = hex(free.accent_color, kit.GOLD);
  const color = hex(free.text_color, '#ffffff');
  const vars = {
    userName: data.username, displayName: data.username, serverName: data.serverName,
    memberCount: data.memberCount, memberNumber: data.memberNumber ?? data.memberCount,
  };
  const gradient = free.bg_mode === 'gradient' || free.bg_mode === 'color'
    ? [hex(free.bg_color, '#07130c'), hex(free.bg_color2 || free.bg_color, '#0d2117')]
    : null;
  const { c, ctx } = kit.canvas(W, H, { accent, gradient });
  if (free.bg_mode === 'image') {
    const src = data.bg_file && /^data:image\//.test(data.bg_file) ? data.bg_file
      : (data.bg_url && /^https?:\/\//.test(data.bg_url) ? data.bg_url : '');
    if (src) {
      try {
        const img = await loadImage(src);
        const r = Math.max(W / img.width, H / img.height);
        ctx.save(); kit.rr(ctx, 12, 12, W - 24, H - 24, 30); ctx.clip();
        ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r);
        ctx.fillStyle = 'rgba(4,10,7,.55)'; ctx.fillRect(0, 0, W, H);
        ctx.restore();
      } catch { /* fallback للتدرّج الموحّد */ }
    }
  }
  if (free.border !== false) {
    ctx.strokeStyle = accent; ctx.lineWidth = 4;
    kit.rr(ctx, 14, 14, W - 28, H - 28, 26); ctx.stroke();
  }
  kit.text(ctx, 'MEGZ | WELCOME', 52, 62, { weight: 700, size: 24, color: kit.GREEN, maxW: 420 });
  kit.text(ctx, 'M̷e̷G̷z̷', W - 52, H - 36, { weight: 700, size: 25, color: kit.GOLD, align: 'right', maxW: 160 });
  if (data.serverName) kit.text(ctx, data.serverName, 52, H - 36, { size: 21, color: kit.FAINT, maxW: W - 260 });

  const pos = free.text_position || 'center';
  const showAv = free.show_avatar !== false;
  let av = null; let tx = W / 2; let align = 'center'; let ty = [330, 382, 424];
  if (pos === 'center') { av = [W / 2, 196, 70]; ty = [330, 382, 424]; }
  else if (pos === 'top') { av = [W / 2, 330, 60]; ty = [130, 186, 234]; }
  else if (pos === 'bottom') { av = [W / 2, 170, 64]; ty = [306, 362, 408]; }
  else if (pos === 'left') { av = [188, H / 2 + 10, 92]; tx = 336; align = 'left'; ty = [196, 262, 322]; }
  else if (pos === 'right') { av = [W - 188, H / 2 + 10, 92]; tx = W - 336; align = 'right'; ty = [196, 262, 322]; }
  if (!showAv) { av = null; if (pos === 'left' || pos === 'right') { tx = W / 2; align = 'center'; } ty = [196, 262, 322]; }
  if (av) {
    await kit.avatar(ctx, data.avatarUrl, data.username, av[0], av[1], av[2],
      { ring: accent, shape: free.avatar_shape === 'square' ? 'square' : 'circle' });
  }
  const maxW = align === 'center' ? W - 120 : W - 336 - 70;
  const title = fillCardText(free.title || 'WELCOME', vars);
  const sub = fillCardText(free.subtitle || '', vars);
  kit.text(ctx, title, tx, ty[0], { weight: 700, size: 42, color, align, maxW });
  kit.text(ctx, data.username || '', tx, ty[1], { weight: 700, size: 38, color: accent, align, maxW });
  if (sub) kit.text(ctx, sub, tx, ty[2], { size: 26, color, align, maxW });
  return c.toBuffer('image/png');
}

module.exports = { renderWelcome, renderFree };
