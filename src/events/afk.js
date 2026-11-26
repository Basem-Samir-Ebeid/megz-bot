// AFK: /afk [سبب] — البوت يرد لما حد يعمل منشن لعضو AFK، وبيشيل الحالة أول ما العضو يكتب.
// مقفول افتراضيًا (enabled=false). مفيش منشنات بتتبعت (الردود من غير ping).
const { Events, SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, err, EPH } = require('../utils');

let ready = null;
function init() {
  if (!ready) ready = db.q('CREATE TABLE IF NOT EXISTS afk_status (guild_id TEXT, user_id TEXT, reason TEXT, since TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id))').catch((e) => { ready = null; throw e; });
  return ready;
}
async function active(gid) {
  const c = await cfg.get(gid, 'afk');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'afk').catch(() => true))) return null;
  return c;
}
const cache = new Map(); // guild -> {t, map}
async function statuses(gid) {
  const c = cache.get(gid);
  if (c && Date.now() - c.t < 15000) return c.map;
  const { rows } = await db.q('SELECT user_id, reason, since FROM afk_status WHERE guild_id=$1', [gid]);
  const map = new Map(rows.map((r) => [r.user_id, r]));
  cache.set(gid, { t: Date.now(), map });
  return map;
}
const drop = (gid) => cache.delete(gid);
const tmp = (m, ms) => setTimeout(() => m.delete().catch(() => {}), ms).unref();

async function onMessage(m) {
  if (!m.guild || m.author.bot || m.webhookId) return;
  const c = await active(m.guild.id); if (!c) return;
  await init();
  const map = await statuses(m.guild.id);
  if (map.size === 0) return;
  const canSend = m.channel.permissionsFor(m.guild.members.me)?.has(['SendMessages']);
  if (map.has(m.author.id)) {
    await db.q('DELETE FROM afk_status WHERE guild_id=$1 AND user_id=$2', [m.guild.id, m.author.id]); drop(m.guild.id);
    if (canSend) { const r = await m.reply({ embeds: [embed('رجعت! شيلت حالة الـ AFK بتاعتك 👋')], allowedMentions: { parse: [], repliedUser: false } }).catch(() => null); if (r) tmp(r, 8000); }
    return;
  }
  const hit = [...new Set(m.mentions.users.keys())].filter((id) => map.has(id) && id !== m.author.id).slice(0, 5);
  if (!hit.length || !canSend) return;
  const lines = hit.map((id) => { const s = map.get(id); return `<@${id}> ماشي من <t:${Math.floor(new Date(s.since).getTime() / 1000)}:R>${s.reason ? ` · ${String(s.reason).slice(0, 150)}` : ''}`; });
  const r = await m.reply({ embeds: [embed(lines.join('\n'), '💤 AFK')], allowedMentions: { parse: [], repliedUser: false } }).catch(() => null);
  if (r) tmp(r, 15000);
}

async function command(i) {
  const c = await active(i.guild.id);
  if (!c) return i.reply({ embeds: [err('خدمة AFK مش مفعّلة في السيرفر ده.')], flags: EPH });
  await init();
  const reason = (i.options.getString('السبب') || '').replace(/@/g, '＠').slice(0, 200);
  await db.q('INSERT INTO afk_status(guild_id,user_id,reason) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET reason=$3, since=NOW()', [i.guild.id, i.user.id, reason]);
  drop(i.guild.id);
  return i.reply({ embeds: [embed(`خلاص، إنت دلوقتي AFK${reason ? `: ${reason}` : ''}. هتتشال لما تكتب أي رسالة.`)], flags: EPH });
}

module.exports = [{ name: Events.MessageCreate, execute: onMessage }];
module.exports.cmds = [{
  category: '💤 AFK',
  data: new B().setName('afk').setDescription('خلّي حالتك AFK لحد ما ترجع').setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('السبب').setDescription('السبب (اختياري)').setMaxLength(200)),
  execute: command,
}];
