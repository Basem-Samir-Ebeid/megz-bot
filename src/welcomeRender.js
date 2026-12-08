// رسم كارت الترحيب من قالب (1200 قالب). بيستخدم نفس كود الرسم بتاع معاينة الداشبورد (src/welcomeTemplates.js).
// ملف مستقل: src/welcomeRender.js (+ src/welcomeTemplates.js)
const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const WT = require('./welcomeTemplates');

let fontsReady = false;
function fonts() {
  if (fontsReady) return;
  try {
    const dir = path.dirname(require.resolve('@fontsource/cairo/package.json')) + '/files';
    for (const w of [400, 700]) for (const sub of ['arabic', 'latin']) GlobalFonts.registerFromPath(`${dir}/cairo-${sub}-${w}-normal.woff2`, 'MegzCairo');
  } catch (e) { console.error('[welcomeRender] font:', e.message); }
  fontsReady = true;
}
const isTemplate = (t) => t !== '' && t != null && Number.isInteger(Number(t)) && Number(t) >= 0 && Number(t) < WT.COUNT;
const safe = async (src) => { try { return src ? await loadImage(src) : null; } catch { return null; } };

// cfg: { template, title, subtitle, text_color, accent_color, accent_custom, show_avatar, avatar_shape, bg_url, bg_file, kind,
//        free } — free (اختياري) هو config الترحيب الخام: لو المحرر الحر مفعّل (card_free_enabled) بيترسم الكارت الحر
//        بدل القالب، وأي إعداد حر ناقص/غلط بيرجع للقوالب تلقائيًا (graceful fallback).
// data: { username, avatarUrl, serverName, memberCount, memberNumber, vars } — memberNumber هو عدّاد الانضمام
//        التراكمي ({memberNumber} في النصوص)، وبيتبعت للقوالب كمتغير إضافي في vars.
async function renderTemplate(cfg, data) {
  const { username, avatarUrl, serverName, memberCount, memberNumber } = data;
  const vars = { ...(data.vars || {}), memberNumber: memberNumber ?? memberCount };
  if (cfg.free) {
    try {
      const wc = require('./welcomeConfig');
      const free = wc.normalizeFreeConfig(cfg.free);
      if (free.enabled) {
        return await require('./welcomeImage').renderFree(free,
          { username, avatarUrl, serverName, memberCount, memberNumber, bg_url: cfg.bg_url, bg_file: cfg.bg_file });
      }
    } catch (e) { console.error('[welcomeRender] free fallback:', e.message); /* نكمّل بالقالب */ }
  }
  fonts();
  const canvas = createCanvas(WT.W, WT.H);
  const bgSrc = cfg.bg_file && /^data:image\//.test(cfg.bg_file) ? cfg.bg_file : (cfg.bg_url && /^https?:\/\//.test(cfg.bg_url) ? cfg.bg_url : '');
  const [avatar, bgImage] = await Promise.all([safe(avatarUrl), safe(bgSrc)]);
  WT.draw(canvas.getContext('2d'), {
    template: Number(cfg.template), kind: cfg.kind || 'welcome', title: cfg.title, subtitle: cfg.subtitle, username, serverName, memberCount, vars,
    avatar, bgImage, accent: cfg.accent_custom ? cfg.accent_color : '', textColor: cfg.accent_custom ? cfg.text_color : '',
    showAvatar: cfg.show_avatar !== false, avatarShape: cfg.avatar_shape, font: 'MegzCairo, sans-serif',
  });
  return canvas.toBuffer('image/png');
}
module.exports = { renderTemplate, isTemplate };
