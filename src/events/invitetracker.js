// تتبع الدعوات (مستقل عن welcome): مين جاب كام عضو، /invites و /invite-leaderboard، ومكافآت رتب على عدد الدعوات.
// مقفول افتراضيًا (enabled=false). محتاج صلاحية Manage Server عشان البوت يقرا الدعوات.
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
      await db.q('CREATE TABLE IF NOT EXISTS invite_joins (guild_id TEXT, user_id TEXT, inviter_id TEXT, code TEXT, left_at TIMESTAMPTZ, joined_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id))');
      await db.q('CREATE TABLE IF NOT EXISTS invite_rewards_given (guild_id TEXT, user_id TEXT, role_id TEXT, PRIMARY KEY (guild_id, user_id, role_id))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 6 * 3600 * 1000);
  console.error('[invitetracker]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ تتبع الدعوات: مشكلة')] }); } catch { /* */ }
}
function roleProblem(guild, role) {
  if (!role) return 'رتبة مكافأة مش موجودة.';
  const me = guild.members.me;
  if (role.id === guild.id || role.managed) return `الرتبة «${role.name}» مينفعش تتدّي.`;
  if (!me?.permissions.has(P.ManageRoles)) return 'البوت معندوش صلاحية Manage Roles.';
  if (role.position >= me.roles.highest.position) return `رتبة «${role.name}» أعلى من رتبة البوت.`;
  if (DANGEROUS.some((f) => role.permissions.has(f))) return `رتبة «${role.name}» فيها صلاحيات إدارية، فمنعت إعطاءها كمكافأة.`;
  return null;
}
async function active(guild) {
  const c = await cfg.get(guild.id, 'invitetracker');
  if (!c.enabled) return null;
  if (!(await access.ok(guild.id, 'invitetracker').catch(() => true))) return null;
  return c;
}

const cache = new Map(); // guild -> Map(code -> uses)
async function snapshot(guild) {
  try { const inv = await guild.invites.fetch(); cache.set(guild.id, new Map(inv.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviterId }]))); return true; }
  catch { return false; }
}

async function onJoin(member) {
  const guild = member.guild;
  const c = await active(guild); if (!c || member.user.bot) return;
  await init();
  const before = cache.get(guild.id);
  let found = null;
  try {
    const inv = await guild.invites.fetch();
    for (const i of inv.values()) { if ((i.uses || 0) > (before?.get(i.code)?.uses || 0)) { found = { inviter: i.inviterId, code: i.code }; break; } }
    cache.set(guild.id, new Map(inv.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviterId }])));
  } catch { await notifyOwner(guild, 'تتبع الدعوات مفعّل بس البوت مش قادر يقرا الدعوات. محتاج صلاحية Manage Server.'); }
  await db.q('INSERT INTO invite_joins(guild_id,user_id,inviter_id,code) VALUES($1,$2,$3,$4) ON CONFLICT (guild_id,user_id) DO UPDATE SET inviter_id=$3, code=$4, left_at=NULL, joined_at=NOW()', [guild.id, member.id, found?.inviter || null, found?.code || null]);
  const lc = c.log_channel && guild.channels.cache.get(c.log_channel);
  if (lc?.isTextBased()) await lc.send({ embeds: [embed(`<@${member.id}> دخل ${found?.inviter ? `بدعوة من <@${found.inviter}> (\`${found.code}\`)` : 'بدعوة غير معروفة'}`, '📨 دخول بدعوة')], allowedMentions: { parse: [] } }).catch(() => {});
}
async function onLeave(member) {
  const c = await active(member.guild); if (!c) return;
  await init();
  await db.q('UPDATE invite_joins SET left_at=NOW() WHERE guild_id=$1 AND user_id=$2', [member.guild.id, member.id]).catch(() => {});
}

async function statsFor(gid, uid) {
  const { rows: [r] } = await db.q('SELECT COUNT(*)::int AS total, COUNT(left_at)::int AS left FROM invite_joins WHERE guild_id=$1 AND inviter_id=$2', [gid, uid]);
  return { total: r?.total || 0, left: r?.left || 0, active: (r?.total || 0) - (r?.left || 0) };
}

async function rewards(guild, c) {
  const list = (c.rewards || []).filter((r) => Number(r.invites) > 0 && r.role);
  if (!list.length) return;
  for (const rw of list) {
    const role = guild.roles.cache.get(rw.role);
    const prob = roleProblem(guild, role);
    if (prob) { await notifyOwner(guild, 'مكافآت الدعوات: ' + prob); continue; }
    const { rows } = await db.q(`SELECT inviter_id FROM invite_joins WHERE guild_id=$1 AND inviter_id IS NOT NULL AND left_at IS NULL GROUP BY inviter_id HAVING COUNT(*) >= $2
      AND NOT EXISTS (SELECT 1 FROM invite_rewards_given g WHERE g.guild_id=$1 AND g.user_id=invite_joins.inviter_id AND g.role_id=$3) LIMIT 25`, [guild.id, Number(rw.invites), role.id]);
    for (const r of rows) {
      const m = await guild.members.fetch(r.inviter_id).catch(() => null);
      await db.q('INSERT INTO invite_rewards_given(guild_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, r.inviter_id, role.id]);
      if (m) await m.roles.add(role, `MeGz: ${rw.invites} دعوة`).catch(() => {});
    }
  }
}

async function sweepGuild(guild) {
  const c = await active(guild); if (!c) return;
  await init();
  if (!cache.has(guild.id)) await snapshot(guild);
  await rewards(guild, c);
}

async function inviteInfo(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('تتبع الدعوات مش مفعّل في السيرفر ده.')], flags: EPH });
  await init();
  const u = i.options.getUser('العضو') || i.user;
  const s = await statsFor(i.guild.id, u.id);
  return i.reply({ embeds: [embed(`**دعوات <@${u.id}>**\nإجمالي: **${s.total}**\nلسه في السيرفر: **${s.active}**\nغادروا: **${s.left}**`, '📨 الدعوات')], flags: EPH, allowedMentions: { parse: [] } });
}
async function board(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('تتبع الدعوات مش مفعّل في السيرفر ده.')], flags: EPH });
  await init();
  const { rows } = await db.q('SELECT inviter_id, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE left_at IS NULL)::int AS active FROM invite_joins WHERE guild_id=$1 AND inviter_id IS NOT NULL GROUP BY inviter_id ORDER BY active DESC, total DESC LIMIT 10', [i.guild.id]);
  if (!rows.length) return i.reply({ embeds: [embed('لسه مفيش دعوات متسجلة.', '🏆 أكتر المدعوين')], flags: EPH });
  return i.reply({ embeds: [embed(rows.map((r, n) => `**${n + 1}.** <@${r.inviter_id}> · ${r.active} (من ${r.total})`).join('\n'), '🏆 أكتر الناس جابت أعضاء')], allowedMentions: { parse: [] } });
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: (client) => {
    const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('invitetracker sweep', e.message)); };
    setTimeout(run, 25000).unref(); setInterval(run, 2 * 60000).unref();
  } },
  { name: Events.InviteCreate, execute: (i) => { if (!i.guild) return; const m = cache.get(i.guild.id); m?.set(i.code, { uses: i.uses || 0, inviter: i.inviterId }); } },
  { name: Events.InviteDelete, execute: (i) => { if (i.guild) cache.get(i.guild.id)?.delete(i.code); } },
  { name: Events.GuildMemberAdd, execute: onJoin },
  { name: Events.GuildMemberRemove, execute: onLeave },
];
module.exports.sweepGuild = sweepGuild;
module.exports.cmds = [
  { category: '📨 الدعوات', data: new B().setName('invites').setDescription('شوف عدد الدعوات بتاعتك أو بتاعة عضو').setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('العضو').setDescription('العضو (الافتراضي إنت)')), execute: inviteInfo },
  { category: '📨 الدعوات', data: new B().setName('invite-leaderboard').setDescription('أكتر ناس جابت أعضاء للسيرفر').setContexts(InteractionContextType.Guild), execute: board },
];
