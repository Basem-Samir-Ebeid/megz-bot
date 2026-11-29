// كروت بالقوالب (نفس قوالب الترحيب): كارت مغادرة، كارت بوست، وكارت ترقية لفل. كل واحد بيتفعّل من إعدادات خدمته في الداشبورد (مقفول افتراضيًا).
// بيتبعت كرسالة صورة في روم الخدمة، وبعد رسالة النص العادية (لو عايز الكارت لوحده فضّي رسالة النص).
// ملف مستقل: src/events/cards.js (محتاج src/welcomeTemplates.js و src/welcomeRender.js)
const { Events, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { renderTemplate, isTemplate } = require('../welcomeRender');

const COPY = {
  leave: { title: 'وداعًا', subtitle: 'نتمنى نشوفك قريب في {serverName}' },
  boost: { title: 'شكرًا على البوست!', subtitle: 'ساعدتنا نكبر في {serverName}' },
  rank: { title: 'مستوى جديد!', subtitle: 'وصلت للفل {level}' },
};

async function card(kind, c, member, extra) {
  const get = (k) => c[`${k}`];
  const buf = await renderTemplate(
    { template: get('image_template'), kind, title: get('image_title') || COPY[kind].title, subtitle: get('image_subtitle') || COPY[kind].subtitle, bg_file: get('image_bg_file'), accent_custom: false, show_avatar: get('image_avatar') !== false, avatar_shape: get('image_shape') },
    { username: member.displayName || member.user?.username || '', avatarUrl: (member.user || member).displayAvatarURL({ extension: 'png', size: 256 }), serverName: member.guild.name, memberCount: member.guild.memberCount, vars: extra || {} });
  return { files: [new AttachmentBuilder(buf, { name: `${kind}.png` })], allowedMentions: { parse: [] } };
}
const on = (c) => c && c.image_enabled && isTemplate(c.image_template);

// ===== مغادرة =====
async function onLeave(m) {
  try {
    if (!(await access.ok(m.guild.id, 'welcome'))) return;
    const s = await db.getSettings(m.guild.id);
    const w = await cfg.get(m.guild.id, 'welcome');
    const c = { image_enabled: w.leave_image_enabled, image_template: w.leave_image_template, image_title: w.leave_image_title, image_subtitle: w.leave_image_subtitle, image_bg_file: w.leave_image_bg_file, image_avatar: w.leave_image_avatar, image_shape: w.leave_image_shape };
    if (!on(c) || !s.leave_channel) return;
    const ch = m.guild.channels.cache.get(s.leave_channel);
    if (ch) ch.send(await card('leave', c, m)).catch(() => {});
  } catch (e) { console.error('[cards:leave]', e.message); }
}

// ===== بوست =====
async function onBoost(o, n) {
  try {
    if (o.partial || o.premiumSince || !n.premiumSince) return;
    if (!(await access.ok(n.guild.id, 'boosts'))) return;
    const b = await cfg.get(n.guild.id, 'boosts');
    if (!on(b) || !b.channel) return;
    const ch = n.guild.channels.cache.get(b.channel);
    if (ch) ch.send(await card('boost', b, n, { boostCount: n.guild.premiumSubscriptionCount || 0 })).catch(() => {});
  } catch (e) { console.error('[cards:boost]', e.message); }
}

// ===== ترقية لفل (نصي): بنقارن اللفل الحالي بآخر لفل اتسجّل =====
let ready = null;
function init() { if (!ready) ready = db.q('CREATE TABLE IF NOT EXISTS card_levels (guild_id TEXT, user_id TEXT, level INTEGER, PRIMARY KEY (guild_id, user_id))').catch((e) => { ready = null; throw e; }); return ready; }
const seen = new Map();
async function onMessage(msg) {
  try {
    if (!msg.guild || msg.author.bot || !msg.member) return;
    const key = `${msg.guild.id}:${msg.author.id}`;
    if ((seen.get(key) || 0) > Date.now()) return;
    const lv = await cfg.get(msg.guild.id, 'levels');
    if (!on(lv)) return;
    seen.set(key, Date.now() + 5000);
    setTimeout(() => seen.delete(key), 8000).unref();
    if (!(await access.ok(msg.guild.id, 'levels'))) return;
    await init();
    setTimeout(async () => {
      try {
        const u = await db.getUser(msg.guild.id, msg.author.id);
        const { rows: [p] } = await db.q('SELECT level FROM card_levels WHERE guild_id=$1 AND user_id=$2', [msg.guild.id, msg.author.id]);
        await db.q('INSERT INTO card_levels(guild_id,user_id,level) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET level=$3', [msg.guild.id, msg.author.id, u.level]);
        if (!p || u.level <= p.level) return;
        const target = (lv.levelup_channel && msg.guild.channels.cache.get(lv.levelup_channel)) || (lv.announce_channel && msg.guild.channels.cache.get(lv.announce_channel)) || msg.channel;
        if (target) target.send(await card('rank', lv, msg.member, { level: u.level })).catch(() => {});
      } catch (e) { console.error('[cards:rank]', e.message); }
    }, 3000).unref();
  } catch (e) { console.error('[cards:rank]', e.message); }
}

module.exports = [
  { name: Events.GuildMemberRemove, execute: onLeave },
  { name: Events.GuildMemberUpdate, execute: onBoost },
  { name: Events.MessageCreate, execute: onMessage },
];
module.exports._t = { card, on, onLeave, onBoost, onMessage, init };
