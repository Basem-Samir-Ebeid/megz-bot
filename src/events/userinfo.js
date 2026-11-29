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
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Africa/Cairo' }) : '-');

async function build(i, user, m, w) {
  fonts();
  const sorted = [...m.roles.cache.values()].filter((r) => r.id !== i.guild.id).sort((a, b) => b.position - a.position);
  const info = {
    id: user.id, created: fmtDate(user.createdTimestamp), joined: fmtDate(m.joinedTimestamp), roles: sorted.length,
    topRoles: sorted.slice(0, 4).map((r) => ({ name: r.name, color: r.color ? r.hexColor : '' })), moreRoles: Math.max(0, sorted.length - 4),
  };
  if (w.info_image_stats !== false) {
    try { info.level = (await db.getUser(i.guild.id, user.id)).level ?? 0; } catch { info.level = 0; }
    try { const { rows } = await db.q('SELECT balance FROM coin_wallets WHERE user_id=$1', [user.id]); info.coins = Number(rows[0]?.balance || 0).toLocaleString('en-US'); } catch { info.coins = '0'; }
  }
  const bgSrc = w.info_image_bg_file && /^data:image\//.test(w.info_image_bg_file) ? w.info_image_bg_file : '';
  const [avatar, bgImage] = await Promise.all([safe(user.displayAvatarURL({ extension: 'png', size: 256 })), safe(bgSrc)]);
  const canvas = createCanvas(WT.W, WT.H);
  WT.draw(canvas.getContext('2d'), {
    template: Number(w.info_image_template), kind: 'info', title: w.info_image_title, username: m.displayName || user.username, serverName: i.guild.name, memberCount: i.guild.memberCount,
    info, avatar, bgImage, showAvatar: w.info_image_avatar !== false, avatarShape: w.info_image_shape, font: 'MegzCairo, sans-serif',
  });
  return canvas.toBuffer('image/png');
}

// بنلفّ أمر userinfo الموجود: لو الكارت شغّال بنرد بصورة، غير كده بنكمل بالأمبد القديم.
try {
  const list = require('../commands/utility');
  const cmd = list.find((c) => c.data && c.data.name === 'userinfo');
  if (cmd && !cmd.__cardPatched) {
    cmd.__cardPatched = true;
    const orig = cmd.execute;
    cmd.execute = async function (i) {
      let buf = null;
      try {
        if (i.guild && (await access.ok(i.guild.id, 'welcome'))) {
          const w = await cfg.get(i.guild.id, 'welcome');
          const t = Number(w.info_image_template);
          if (w.info_image_enabled && Number.isInteger(t) && t >= WT.IN0 && t < WT.COUNT) {
            const user = i.options.getUser('user') || i.user;
            const m = await i.guild.members.fetch(user.id).catch(() => null);
            if (m) buf = await Promise.race([build(i, user, m, w), new Promise((r) => setTimeout(() => r(null), 3500))]);
          }
        }
      } catch (e) { console.error('[userinfo]', e.message); buf = null; }
      if (!buf) return orig.apply(this, arguments);
      return i.reply({ files: [new AttachmentBuilder(buf, { name: 'userinfo.png' })], allowedMentions: { parse: [] } });
    };
  }
} catch (e) { console.error('[userinfo] patch:', e.message); }

module.exports = [{ name: Events.InteractionCreate, execute: async () => {} }];
