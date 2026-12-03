const { Events, AuditLogEvent, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const msgs = require('../message');
const { embed } = require('../utils');
const { log } = require('../log');
const { alertOwner } = require('../ownerAlert');

async function plog(guild, p, title, text) {
  const ch = p.log_channel && guild.channels.cache.get(p.log_channel);
  if (ch) ch.send({ embeds: [embed(text, title).setColor(msgs.colorOf(p.log_color)).setTimestamp()] }).catch(() => {});
  else log(guild, embed(text, title), 'moderation');
}

async function punish(guild, p, uid, action, why) {
  const member = await guild.members.fetch(uid).catch(() => null);
  let done = 'لم يتم تنفيذ إجراء (صلاحيات البوت ناقصة)';
  if (member) {
    if (action === 'remove_admin') {
      const admin = member.roles.cache.filter((r) => r.permissions.has(P.Administrator) && r.editable);
      if (admin.size && (await member.roles.remove(admin).then(() => true, () => false))) {
        done = 'إزالة رتب الإدارة';
        await db.q('INSERT INTO protection_removed(guild_id,user_id,roles) VALUES($1,$2,$3)', [guild.id, uid, admin.map((r) => r.id)]).catch(() => {});
      }
    } else if (action === 'kick' && member.kickable) { await member.kick(`MeGz: ${why}`).catch(() => {}); done = 'طرد'; }
    else if (action === 'ban' && member.bannable) { await member.ban({ reason: `MeGz: ${why}` }).catch(() => {}); done = 'حظر'; }
  }
  const text = `**المنفّذ:** <@${uid}>\n**النشاط:** ${why}\n**الإجراء:** ${done}`;
  plog(guild, p, '🚨 حماية السيرفر', text);
  alertOwner(guild, embed(text, '🚨 حماية السيرفر'));
}

async function check(guild, type, key, label, targetId) {
  try {
    if (!(await access.ok(guild.id, 'protection'))) return;
    const p = await cfg.get(guild.id, 'protection');
    const limit = Number(p[`${key}_limit`]) || 0, action = p[`${key}_action`];
    if (!limit || !action || action === 'none') return;
    const logs = await guild.fetchAuditLogs({ type, limit: 6 }).catch(() => null);
    const e = logs?.entries.find((x) => (!targetId || x.targetId === targetId) && Date.now() - x.createdTimestamp < 30000);
    if (!e) return;
    const uid = e.executorId;
    if (!uid || uid === guild.client.user.id || uid === guild.ownerId) return;
    if (String(p.whitelist || '').split(/[,\s]+/).includes(uid)) return;
    const hours = Number(p.reset_hours) || 24;
    await db.q('INSERT INTO antinuke_actions(guild_id,executor_id,action) VALUES($1,$2,$3)', [guild.id, uid, key]);
    const { rows } = await db.q(`SELECT COUNT(*)::int AS n FROM antinuke_actions WHERE guild_id=$1 AND executor_id=$2 AND action=$3 AND created_at > NOW() - ($4 || ' hours')::interval`, [guild.id, uid, key, String(hours)]);
    if ((rows[0]?.n || 0) < limit) return;
    await db.q('DELETE FROM antinuke_actions WHERE guild_id=$1 AND executor_id=$2 AND action=$3', [guild.id, uid, key]).catch(() => {});
    await punish(guild, p, uid, action, `${label} (${limit}+ خلال ${p.reset_hours} ساعة)`);
  } catch (e) { console.error('[antinuke]', e.message); }
}

module.exports = [
  { name: Events.GuildRoleDelete, async execute(r) { await check(r.guild, AuditLogEvent.RoleDelete, 'roles', 'حذف رتب', r.id); } },
  { name: Events.ChannelDelete, async execute(c) { if (c.guild) await check(c.guild, AuditLogEvent.ChannelDelete, 'channels', 'حذف رومات', c.id); } },
  { name: Events.GuildBanAdd, async execute(b) { await check(b.guild, AuditLogEvent.MemberBanAdd, 'bans', 'حظر أعضاء', b.user.id); } },
  { name: Events.GuildEmojiDelete, async execute(e) { await check(e.guild, AuditLogEvent.EmojiDelete, 'emojis', 'حذف إيموجي', e.id); } },
  {
    name: Events.GuildMemberUpdate,
    async execute(o, n) {
      if (o.partial || !n.communicationDisabledUntilTimestamp || n.communicationDisabledUntilTimestamp === o.communicationDisabledUntilTimestamp) return;
      await check(n.guild, AuditLogEvent.MemberUpdate, 'timeouts', 'تايم أوت لأعضاء', n.id);
    },
  },
  {
    // حماية رتب ما ينفعش تاخد صلاحية Administrator
    name: Events.GuildRoleUpdate,
    async execute(o, n) {
      try {
        if (!(await access.ok(n.guild.id, 'protection'))) return;
        const p = await cfg.get(n.guild.id, 'protection');
        if (!(p.noadmin_roles || []).includes(n.id) || o.permissions.has(P.Administrator) || !n.permissions.has(P.Administrator)) return;
        await n.setPermissions(o.permissions, 'MeGz: حماية الرتب').catch(() => {});
        const logs = await n.guild.fetchAuditLogs({ type: AuditLogEvent.RoleUpdate, limit: 3 }).catch(() => null);
        const e = logs?.entries.find((x) => x.targetId === n.id && Date.now() - x.createdTimestamp < 30000);
        plog(n.guild, p, '🛡️ حماية رتبة', `حاول حد يدّي الرتبة ${n} صلاحية Administrator واتلغت.${e ? `\n**المنفّذ:** <@${e.executorId}>` : ''}`);
        if (e && e.executorId !== n.guild.ownerId && e.executorId !== n.client.user.id && p.noadmin_action !== 'none') await punish(n.guild, p, e.executorId, p.noadmin_action, 'محاولة إعطاء صلاحيات إدارية لرتبة محمية');
      } catch (e) { console.error('[noadmin]', e.message); }
    },
  },
];
