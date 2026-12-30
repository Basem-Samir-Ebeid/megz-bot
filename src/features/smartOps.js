// عمليات جماعية من الداشبورد عبر جسر bot_commands:
//  - bulk_roles: منح/إزالة رتبة من مجموعة أعضاء (الكل/معاهم رتبة/مش معاهم/بوتات/بشر)
//    بسقوف أمان + تحقق حي من صلاحية المنفّذ + قضية مرقمة وسجل تدقيق.
//  - appeal_decide: قرار استئناف حظر من الداشبورد (المنطق في events/appeals.decideExternal).
const { PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const access = require('../access');
const modCases = require('../modCases');
const { log } = require('../log');
const { embed } = require('../utils');

const HARD_CAP = 500;
const FILTERS = ['all', 'has_role', 'no_role', 'humans', 'bots'];

function planBulk(members, { action, roleId, filter, filterRoleId, cap }) {
  const max = Math.max(1, Math.min(HARD_CAP, Math.floor(Number(cap) || 200)));
  const targets = [];
  for (const m of members || []) {
    if (m.user?.bot && filter !== 'bots' && filter !== 'all') continue;
    if (filter === 'humans' && m.user?.bot) continue;
    if (filter === 'bots' && !m.user?.bot) continue;
    if (filter === 'has_role' && !m.roles?.cache?.has(filterRoleId)) continue;
    if (filter === 'no_role' && m.roles?.cache?.has(filterRoleId)) continue;
    const has = !!m.roles?.cache?.has(roleId);
    if (action === 'add' && has) continue;
    if (action === 'remove' && !has) continue;
    targets.push(m);
  }
  return { targets: targets.slice(0, max), matched: targets.length, truncated: targets.length > max, cap: max };
}

async function bulkRoles(client, cmd) {
  const p = cmd.payload || {};
  const guild = client.guilds.cache.get(cmd.guild_id);
  if (!guild) throw new Error('البوت مش في السيرفر ده');
  const action = p.action === 'remove' ? 'remove' : 'add';
  const filter = FILTERS.includes(p.filter) ? p.filter : 'all';
  const roleId = String(p.role_id || '');
  const filterRoleId = String(p.filter_role_id || '');
  const actorId = String(p.actor_id || cmd.created_by || '');
  const role = guild.roles.cache.get(roleId);
  if (!role || role.id === guild.id || role.managed) throw new Error('رتبة غير صالحة (@everyone/مُدارة/مش موجودة)');
  if ((filter === 'has_role' || filter === 'no_role') && !guild.roles.cache.has(filterRoleId)) throw new Error('رتبة الفلتر مش موجودة');
  // تحقق حي: المنفّذ لازم يكون مالك أو معاه ManageRoles، والرتبة تحت أعلى رتبة ليه وللبوت
  const actor = await guild.members.fetch(actorId).catch(() => null);
  if (!actor) throw new Error('المنفّذ مش عضو في السيرفر');
  const isOwner = guild.ownerId === actorId;
  if (!isOwner && !actor.permissions.has(P.ManageRoles)) throw new Error('المنفّذ معندوش صلاحية Manage Roles');
  const me = guild.members.me;
  if (me && role.position >= me.roles.highest.position) throw new Error('الرتبة أعلى من رتبة البوت أو في نفس مستواها');
  if (!isOwner && role.position >= actor.roles.highest.position) throw new Error('الرتبة أعلى من أعلى رتبة عند المنفّذ');
  if (action === 'add' && !access.guardRoleGrant(guild, roleId, 'bulk-roles')) throw new Error('رتبة خطرة (صلاحيات إدارية) — المنح الجماعي ممنوع ليها');
  if (!me?.permissions.has(P.ManageRoles)) throw new Error('البوت معندوش صلاحية Manage Roles');

  const members = [...(await guild.members.fetch()).values()];
  const plan = planBulk(members, { action, roleId, filter, filterRoleId, cap: p.cap });
  let done = 0, failed = 0;
  const reason = `bulk ${action} role by ${actor.user.tag} (dashboard)`;
  // دفعات صغيرة متوازية — ديسكورد بيظبط الـrate limit، والسقف بيحمي من العمليات العملاقة
  for (let i = 0; i < plan.targets.length; i += 5) {
    const batch = plan.targets.slice(i, i + 5);
    const results = await Promise.allSettled(batch.map((m) => (action === 'add'
      ? m.roles.add(roleId, reason) : m.roles.remove(roleId, reason))));
    for (const r of results) { if (r.status === 'fulfilled') done++; else failed++; }
  }
  const summary = `${action === 'add' ? 'منح' : 'إزالة'} رتبة ${role.name} — فلتر: ${filter} — اتنفذ على ${done} عضو`
    + `${failed ? `، فشل ${failed}` : ''}${plan.truncated ? ` (اتقصّ عند سقف ${plan.cap} من ${plan.matched} مطابق)` : ''}`;
  let caseNo = null;
  try { caseNo = await modCases.createCase(guild.id, null, actorId, `bulk_roles:${action}`, summary); } catch { /* */ }
  try {
    await db.q('INSERT INTO audit_log(guild_id,user_id,user_name,service,action) VALUES($1,$2,$3,$4,$5)',
      [guild.id, actorId, actor.user.username, 'bulk_roles', summary]);
  } catch { /* */ }
  log(guild, embed(`**المنفّذ:** ${actor}\n**العملية:** ${summary}${caseNo ? `\n**قضية:** #${caseNo}` : ''}`, '👥 عمليات رتب جماعية'),
    'moderation', { actor: actorId, summary: `bulk_roles ${action} ${role.name} x${done}` });
  return summary + (caseNo ? ` · قضية #${caseNo}` : '');
}

function init(client, register) {
  register('bulk_roles', bulkRoles);
  register('appeal_decide', async (c, cmd) => {
    const appeals = require('../events/appeals');
    const p = cmd.payload || {};
    return appeals.decideExternal(c, {
      guildId: cmd.guild_id, appealId: Number(p.appeal_id),
      kind: p.kind === 'acc' ? 'acc' : 'rej', note: String(p.note || '').slice(0, 800),
      actorId: String(p.actor_id || cmd.created_by || ''),
    });
  });
}

module.exports = { init, _test: { planBulk, HARD_CAP, FILTERS } };
