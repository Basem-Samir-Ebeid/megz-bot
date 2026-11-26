// ستاربورد: الرسائل اللي بتاخد عدد معين من ⭐ بتتنشر في روم «قاعة المشاهير».
// - مقفولة افتراضيًا (enabled=false).
// - بتشتغل بالفحص الدوري (REST) فمش محتاجة إنتنت ريأكشن جديد ولا تعديل في index.js.
// - أمان: المصدر لازم يكون في القايمة المسموحة + شانل عام (@everyone يشوفه) + مش NSFW، والوجهة لازم تكون عامة.
const { Events, EmbedBuilder, PermissionFlagsBits: P, ChannelType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');

const EVERY = 90 * 1000;
const MAX_AGE = 7 * 864e5;
let ready = null;
function init() {
  if (!ready) {
    ready = db.q(`CREATE TABLE IF NOT EXISTS starboard_posts (
      guild_id TEXT, source_id TEXT, source_channel TEXT, dest_channel TEXT, dest_id TEXT, stars INT DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, source_id))`).catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 6 * 3600 * 1000);
  console.error('[starboard]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ ستاربورد: مشكلة')] }); } catch { /* */ }
}

const isPublic = (guild, ch) => {
  const p = ch.permissionsFor(guild.roles.everyone);
  return !!p && p.has([P.ViewChannel, P.ReadMessageHistory]);
};
const TEXT_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

function matches(reaction, emoji) {
  const e = reaction.emoji; const want = String(emoji || '⭐').trim();
  return e.name === want || e.id === want || `<:${e.name}:${e.id}>` === want || `<a:${e.name}:${e.id}>` === want;
}

function buildPost(msg, stars, emoji) {
  const e = new EmbedBuilder().setColor(0xffb84d)
    .setAuthor({ name: (msg.member?.displayName || msg.author.username).slice(0, 256), iconURL: msg.author.displayAvatarURL() })
    .setDescription(((msg.content || '') + `\n\n[الرسالة الأصلية](${msg.url})`).slice(0, 4000))
    .setTimestamp(msg.createdAt);
  const img = msg.attachments.find((a) => (a.contentType || '').startsWith('image/'));
  if (img) e.setImage(img.url);
  return { content: `${emoji || '⭐'} **${stars}** | <#${msg.channelId}>`, embeds: [e], allowedMentions: { parse: [] } };
}

async function purge(guild, c) {
  const { rows } = await db.q('SELECT * FROM starboard_posts WHERE guild_id=$1', [guild.id]);
  for (const r of rows) { const ch = guild.channels.cache.get(r.dest_channel); await ch?.messages?.delete(r.dest_id).catch(() => {}); }
  await db.q('DELETE FROM starboard_posts WHERE guild_id=$1', [guild.id]);
  await cfg.set(guild.id, 'starboard', { purge: false });
}

async function sweepGuild(guild) {
  const c = await cfg.get(guild.id, 'starboard');
  if (c.purge) { await init(); await purge(guild, c); return; }
  if (!c.enabled) return;
  if (!(await access.ok(guild.id, 'starboard').catch(() => true))) return;
  await init();
  const dest = c.channel && guild.channels.cache.get(c.channel);
  if (!dest || !TEXT_TYPES.includes(dest.type)) return notifyOwner(guild, 'الستاربورد مفعّل بس «روم قاعة المشاهير» مش متحدد أو مش روم كتابي.');
  if (!isPublic(guild, dest)) return notifyOwner(guild, `روم قاعة المشاهير <#${dest.id}> مش عام (@everyone مش بيشوفه)، فوقفت الستاربورد عشان مفيش رسالة تتسرّب. خلّي الروم عام أو اختار روم تاني.`);
  if (!dest.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) return notifyOwner(guild, `البوت محتاج View Channel و Send Messages و Embed Links في <#${dest.id}>.`);
  const threshold = Math.min(50, Math.max(1, Number(c.threshold) || 3));
  const sources = (c.source_channels || []).filter((id) => id !== dest.id).slice(0, 10);
  const emoji = c.emoji || '⭐';
  for (const sid of sources) {
    const src = guild.channels.cache.get(sid);
    if (!src || !TEXT_TYPES.includes(src.type)) continue;
    if (src.nsfw) continue;
    if (!isPublic(guild, src)) { await notifyOwner(guild, `الشانل <#${src.id}> مش عام (@everyone مش بيشوفه) فمستبعد من الستاربورد عشان محتواه مينزلش في روم عام.`); continue; }
    if (!src.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.ReadMessageHistory])) continue;
    const msgs = await src.messages.fetch({ limit: 50 }).catch(() => null);
    if (!msgs) continue;
    for (const msg of msgs.values()) {
      if (Date.now() - msg.createdTimestamp > MAX_AGE) continue;
      if (!msg.author || (msg.author.bot && !c.allow_bots)) continue;
      const rx = msg.reactions.cache.find((r) => matches(r, emoji));
      const { rows: [post] } = await db.q('SELECT * FROM starboard_posts WHERE guild_id=$1 AND source_id=$2', [guild.id, msg.id]);
      let stars = rx ? rx.count : 0;
      if (rx && stars >= 1 && !c.allow_self) {
        const users = await rx.users.fetch({ limit: 100 }).catch(() => null);
        if (users && users.has(msg.author.id)) stars -= 1;
      }
      if (!post) {
        if (stars < threshold) continue;
        let sent; try { sent = await dest.send(buildPost(msg, stars, emoji)); } catch (e) { await notifyOwner(guild, 'مقدرتش أنشر في الستاربورد: ' + String(e?.message || e)); return; }
        await db.q('INSERT INTO starboard_posts(guild_id,source_id,source_channel,dest_channel,dest_id,stars) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [guild.id, msg.id, src.id, dest.id, sent.id, stars]);
      } else if (post.stars !== stars) {
        const dch = guild.channels.cache.get(post.dest_channel);
        if (stars <= 0) { await dch?.messages?.delete(post.dest_id).catch(() => {}); await db.q('DELETE FROM starboard_posts WHERE guild_id=$1 AND source_id=$2', [guild.id, msg.id]); continue; }
        await dch?.messages?.edit(post.dest_id, buildPost(msg, stars, emoji)).catch(() => {});
        await db.q('UPDATE starboard_posts SET stars=$3 WHERE guild_id=$1 AND source_id=$2', [guild.id, msg.id, stars]);
      }
    }
  }
}

async function onReady(client) {
  const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('starboard sweep', e.message)); };
  setTimeout(run, 20000).unref();
  setInterval(run, EVERY).unref();
}

module.exports = [{ name: Events.ClientReady, once: true, execute: onReady }];
module.exports.sweepGuild = sweepGuild;
