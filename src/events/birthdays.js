// أعياد الميلاد: /birthday set|remove، والبوت يهنّي في اليوم (وياخد رتبة اليوم) حسب توقيت يحدده الأدمن.
// مقفولة افتراضيًا (enabled=false).
const { Events, SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, err, EPH } = require('../utils');

const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageMessages, P.MentionEveryone, P.ModerateMembers];
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS birthdays (guild_id TEXT, user_id TEXT, day INT, month INT, PRIMARY KEY (guild_id, user_id))');
      await db.q('CREATE TABLE IF NOT EXISTS birthday_state (guild_id TEXT PRIMARY KEY, last_date TEXT)');
      await db.q('CREATE TABLE IF NOT EXISTS birthday_roles (guild_id TEXT, user_id TEXT, on_date TEXT, PRIMARY KEY (guild_id, user_id))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 6 * 3600 * 1000);
  console.error('[birthdays]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ أعياد الميلاد: مشكلة')] }); } catch { /* */ }
}
function roleProblem(guild, role) {
  if (!role) return 'رتبة عيد الميلاد مش موجودة.';
  const me = guild.members.me;
  if (role.id === guild.id || role.managed) return `الرتبة «${role.name}» مينفعش تتدّي.`;
  if (!me?.permissions.has(P.ManageRoles)) return 'البوت معندوش صلاحية Manage Roles.';
  if (role.position >= me.roles.highest.position) return `رتبة «${role.name}» أعلى من رتبة البوت.`;
  if (DANGEROUS.some((f) => role.permissions.has(f))) return `رتبة «${role.name}» فيها صلاحيات إدارية، فمنعت إعطاءها.`;
  return null;
}
async function active(guild) {
  const c = await cfg.get(guild.id, 'birthdays');
  if (!c.enabled) return null;
  if (!(await access.ok(guild.id, 'birthdays').catch(() => true))) return null;
  return c;
}

// التاريخ والساعة بتوقيت الأدمن
function localNow(tz) {
  let zone = tz || 'Africa/Cairo';
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { zone = 'Africa/Cairo'; }
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hour12: false }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  return { y: +parts.year, m: +parts.month, d: +parts.day, h: +parts.hour % 24 };
}
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

async function sweepGuild(guild) {
  const on = await active(guild);
  const c = on || (await cfg.get(guild.id, 'birthdays'));
  await init();
  const t = localNow(c.timezone);
  const today = `${t.y}-${t.m}-${t.d}`;
  const role = c.role ? guild.roles.cache.get(c.role) : null;
  const roleOk = role && !roleProblem(guild, role);
  if (on && c.role && !roleOk) await notifyOwner(guild, roleProblem(guild, role) + ' هكمل التهنئة من غير رتبة.');
  // شيل رتبة اليوم اللي فات
  const { rows: old } = await db.q('SELECT * FROM birthday_roles WHERE guild_id=$1 AND on_date<>$2', [guild.id, today]);
  const stale = on ? old : (await db.q('SELECT * FROM birthday_roles WHERE guild_id=$1', [guild.id])).rows;
  for (const r of stale) {
    if (role && !roleProblem(guild, role)) { const m = await guild.members.fetch(r.user_id).catch(() => null); await m?.roles.remove(role, 'M̷e̷G̷z̷: انتهى يوم الميلاد').catch(() => {}); }
    await db.q('DELETE FROM birthday_roles WHERE guild_id=$1 AND user_id=$2', [guild.id, r.user_id]);
  }
  if (!on) return; // الخدمة مقفولة: بنشيل الرتب المتبقية بس (تراجع) ومنهنّيش
  if (t.h < (Number(c.hour) || 9)) return;
  const { rows: [st] } = await db.q('SELECT * FROM birthday_state WHERE guild_id=$1', [guild.id]);
  if (st?.last_date === today) return;
  const ch = c.channel && guild.channels.cache.get(c.channel);
  if (!ch || !ch.isTextBased() || !ch.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) { await notifyOwner(guild, 'أعياد الميلاد مفعّلة بس الروم مش متحدد أو البوت مش قادر يبعت فيه.'); return; }
  await db.q('INSERT INTO birthday_state(guild_id,last_date) VALUES($1,$2) ON CONFLICT (guild_id) DO UPDATE SET last_date=$2', [guild.id, today]);
  const feb29 = t.m === 2 && t.d === 28 && !isLeap(t.y);
  const { rows } = await db.q('SELECT user_id FROM birthdays WHERE guild_id=$1 AND ((day=$2 AND month=$3) OR ($4 AND day=29 AND month=2))', [guild.id, t.d, t.m, feb29]);
  for (const r of rows) {
    const m = await guild.members.fetch(r.user_id).catch(() => null); if (!m) continue;
    const text = String(c.message || '🎂 كل سنة وانت طيب {user}!').replace(/\{user\}/g, `<@${m.id}>`).replace(/\{server\}/g, guild.name).slice(0, 1500);
    await ch.send({ content: `<@${m.id}>`, embeds: [embed(text, '🎉 عيد ميلاد سعيد')], allowedMentions: { users: [m.id] } }).catch(() => {});
    if (roleOk) { await m.roles.add(role, 'M̷e̷G̷z̷: عيد ميلاده').then(() => db.q('INSERT INTO birthday_roles(guild_id,user_id,on_date) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET on_date=$3', [guild.id, m.id, today])).catch(() => {}); }
  }
}

const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
async function command(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('أعياد الميلاد مش مفعّلة في السيرفر ده.')], flags: EPH });
  await init();
  const sub = i.options.getSubcommand();
  if (sub === 'remove') {
    await db.q('DELETE FROM birthdays WHERE guild_id=$1 AND user_id=$2', [i.guild.id, i.user.id]);
    return i.reply({ embeds: [embed('اتمسح عيد ميلادك ✅')], flags: EPH });
  }
  const day = i.options.getInteger('اليوم', true), month = i.options.getInteger('الشهر', true);
  if (day > DAYS[month - 1]) return i.reply({ embeds: [err('التاريخ ده مش صحيح.')], flags: EPH });
  await db.q('INSERT INTO birthdays(guild_id,user_id,day,month) VALUES($1,$2,$3,$4) ON CONFLICT (guild_id,user_id) DO UPDATE SET day=$3, month=$4', [i.guild.id, i.user.id, day, month]);
  return i.reply({ embeds: [embed(`اتسجل عيد ميلادك: ${day}/${month} 🎂`)], flags: EPH });
}

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: (client) => {
    const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('birthdays sweep', e.message)); };
    setTimeout(run, 30000).unref(); setInterval(run, 5 * 60000).unref();
  },
}];
module.exports.sweepGuild = sweepGuild;
module.exports.cmds = [{
  category: '🎂 أعياد الميلاد',
  data: new B().setName('birthday').setDescription('سجّل عيد ميلادك').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('set').setDescription('سجّل أو غيّر عيد ميلادك')
      .addIntegerOption((o) => o.setName('اليوم').setDescription('اليوم').setRequired(true).setMinValue(1).setMaxValue(31))
      .addIntegerOption((o) => o.setName('الشهر').setDescription('الشهر').setRequired(true).setMinValue(1).setMaxValue(12)))
    .addSubcommand((s) => s.setName('remove').setDescription('امسح عيد ميلادك')),
  execute: command,
}];
