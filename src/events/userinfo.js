// كارت /userinfo بقالب (صورة) بدل الأمبد العادي. بيتفعّل من الداشبورد: خدمة الترحيب > كارت معلومات العضو (مقفول افتراضيًا).
// لو الكارت مقفول أو حصل أي خطأ أو بطّأ الرسم، الأمر بيرجع للأمبد القديم زي ما هو. ملف مستقل: src/events/userinfo.js
// محتاج src/welcomeTemplates.js (النسخة الجديدة) و src/welcomeRender.js. مفيش تعديل على أي ملف تاني.
const path = require('path');
const { AttachmentBuilder, Events } = require('discord.js');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const WT = require('../welcomeTemplates');

let fontsReady = false;
function fonts() {
  if (fontsReady) return;
  try {
    const dir = path.dirname(require.resolve('@fontsource/cairo/package.json')) + '/files';
    for (const w of [400, 700]) for (const sub of ['arabic', 'latin']) GlobalFonts.registerFromPath(`${dir}/cairo-${sub}-${w}-normal.woff2`, 'MegzCairo');
  } catch (e) { console.error('[userinfo] font:', e.message); }
  fontsReady = true;
}
const safe = async (src) => { try { return src ? await loadImage(src) : null; } catch { return null; } };
// الأفاتار: تحميل الصورة بـ fetch الأول (مع رسالة خطأ واضحة في اللوج) وبعدين رسمها، ولو فشل نجرب loadImage على الرابط مباشرة
const safeUrl = async (url) => {
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await loadImage(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    console.error('[userinfo] avatar fetch:', e.message);
    return safe(url);
  }
};
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Africa/Cairo' }) : '-');

// أي خطوة بتتأخر أكتر من الحد بتتسيب بقيمة بديلة، عشان الرسم ما يعلقش أبدًا
const lim = (p, ms, def, name) => Promise.race([Promise.resolve(p).catch((e) => { console.error('[userinfo] ' + name + ' failed:', e && e.message); return def; }), new Promise((r) => setTimeout(() => { console.error('[userinfo] ' + name + ' timeout ' + ms + 'ms'); r(def); }, ms))]);

async function build(i, user, m, w) {
  const t0 = Date.now(), T = {};
  const mark = (k) => { T[k] = Date.now() - t0; };
  fonts(); mark('fonts');
  const sorted = [...m.roles.cache.values()].filter((r) => r.id !== i.guild.id).sort((a, b) => b.position - a.position);
  const info = {
    id: user.id, created: fmtDate(user.createdTimestamp), joined: fmtDate(m.joinedTimestamp), roles: sorted.length,
    topRoles: sorted.slice(0, 4).map((r) => ({ name: r.name, color: r.color ? r.hexColor : '' })), moreRoles: Math.max(0, sorted.length - 4),
  };
  const bgSrc = w.info_image_bg_file && /^data:image\//.test(w.info_image_bg_file) ? w.info_image_bg_file : '';
  const stats = w.info_image_stats !== false;
  const [avatar, bgImage, lvl, coins] = await Promise.all([
    lim(safeUrl(user.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true })), 6000, null, 'avatar'),
    lim(safe(bgSrc), 6000, null, 'bg'),
    stats ? lim(db.getUser(i.guild.id, user.id).then((u) => u.level ?? 0), 4000, '-', 'level') : null,
    stats ? lim(db.q('SELECT balance FROM coin_wallets WHERE user_id=$1', [user.id]).then(({ rows }) => Number(rows[0]?.balance || 0).toLocaleString('en-US')), 4000, '-', 'coins') : null,
  ]);
  mark('data');
  if (stats) { info.level = lvl; info.coins = coins; }
  const canvas = createCanvas(WT.W, WT.H);
  WT.draw(canvas.getContext('2d'), {
    template: Number(w.info_image_template), kind: 'info', title: w.info_image_title, username: m.displayName || user.username, serverName: i.guild.name, memberCount: i.guild.memberCount,
    info, avatar, bgImage, showAvatar: w.info_image_avatar !== false, avatarShape: w.info_image_shape, font: 'MegzCairo, sans-serif',
  });
  mark('draw');
  const buf = canvas.toBuffer('image/png'); mark('png');
  console.log('[userinfo] ms', JSON.stringify(T));
  return buf;
}

// بنلفّ أمر userinfo الموجود: لو الكارت شغّال بنرد بصورة، غير كده بنكمل بالأمبد القديم.
try {
  const list = require('../commands/utility');
  const cmd = list.find((c) => c.data && c.data.name === 'userinfo');
  if (cmd && !cmd.__cardPatched) {
    cmd.__cardPatched = true;
    const orig = cmd.execute;
    cmd.execute = async function (i) {
      let on = false, w = null;
      try {
        if (i.guild && (await access.ok(i.guild.id, 'welcome'))) {
          w = await cfg.get(i.guild.id, 'welcome');
          const t = Number(w.info_image_template);
          on = !!(w.info_image_enabled && Number.isInteger(t) && t >= WT.IN0 && t < WT.COUNT);
        }
      } catch (e) { console.error('[userinfo]', e.message); on = false; }
      if (!on) return orig.apply(this, arguments);
      // نرد بـ defer الأول عشان رسم الصورة ممكن ياخد أكتر من 3 ثواني (أول مرة بالذات)
      try { await i.deferReply(); } catch (e) { console.error('[userinfo] defer:', e.message); return; }
      let buf = null;
      try {
        const user = i.options.getUser('user') || i.user;
        const m = await i.guild.members.fetch(user.id).catch(() => null);
        if (m) buf = await Promise.race([build(i, user, m, w), new Promise((r) => setTimeout(() => r(null), 14000))]);
      } catch (e) { console.error('[userinfo]', e.message); buf = null; }
      try {
        if (buf) return await i.editReply({ files: [new AttachmentBuilder(buf, { name: 'userinfo.png' })], allowedMentions: { parse: [] } });
        // رجوع للأمبد القديم بعد الـ defer: reply بتتحوّل لـ editReply
        i.reply = (o) => i.editReply(o);
        return await orig.apply(this, arguments);
      } catch (e) { console.error('[userinfo] reply:', e.message); }
    };
  }
} catch (e) { console.error('[userinfo] patch:', e.message); }

module.exports = [{ name: Events.InteractionCreate, execute: async () => {} }];
