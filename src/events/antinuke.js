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
  // تصعيد العقوبات: كل عقوبة بتتسجل كمخالفة (بتضمحل بعد escalation_decay_hours)
  const plus = require('../protectionPlus');
  const offenses = await plus.recordOffense(guild.id, uid, 'antinuke').catch(() => 1);
  if (member) {
    if (action === 'quarantine') {
      const r = await plus.quarantineMember(guild, member, { reason: `مضاد التدمير: ${why}` }).catch((e) => ({ ok: false, why: e.message }));
      done = r.ok ? `حجر (المخالفة رقم ${offenses})` : `الحجر فشل: ${r.why}`;
    } else if (action === 'timeout') {
      const base = Number(p.antinuke_timeout_minutes) || 60;
      const mins = plus.escalatedTimeout(base, offenses, p.escalation_max_multiplier);
      if (member.moderatable) { await member.timeout(mins * 60000, `M̷e̷G̷z̷: ${why}`).catch(() => {}); done = `تايم أوت ${mins} دقيقة (أساسي ${base} × ${plus.multiplierFor(offenses, p.escalation_max_multiplier)} — المخالفة رقم ${offenses})`; }
    } else if (action === 'panic') {
      const r = await plus.startPanic(guild, { reason: `تشغيل تلقائي: ${why}`, attackerId: uid }).catch((e) => ({ ok: false, why: e.message }));
      done = r.ok || r.already ? 'تفعيل وضع الذعر + قفل السيرفر' : `وضع الذعر فشل: ${r.why}`;
      if (member.bannable) { await member.ban({ reason: `M̷e̷G̷z̷: ${why}` }).catch(() => {}); done += ' + حظر المهاجم'; }
    } else if (action === 'remove_admin') {
      const admin = member.roles.cache.filter((r) => r.permissions.has(P.Administrator) && r.editable);
      if (admin.size && (await member.roles.remove(admin).then(() => true, () => false))) {
        done = 'إزالة رتب الإدارة';
        await db.q('INSERT INTO protection_removed(guild_id,user_id,roles) VALUES($1,$2,$3)', [guild.id, uid, admin.map((r) => r.id)]).catch(() => {});
      }
    } else if (action === 'kick' && member.kickable) { await member.kick(`M̷e̷G̷z̷: ${why}`).catch(() => {}); done = 'طرد'; }
    else if (action === 'ban' && member.bannable) { await member.ban({ reason: `M̷e̷G̷z̷: ${why}` }).catch(() => {}); done = 'حظر'; }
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

// ===== كشف الـ Prune: مفيش حدث Gateway للبرون — بنسحب سجل التدقيق دوريًا =====
// حدود صريحة: محتاج صلاحية View Audit Log، والكشف متأخر لحد دورة السحب (دقيقتين)،
// وبيانات العدد من extraData بتاعة سجل التدقيق (days/removed) زي ما ديسكورد بيبعتها.
const pruneSeen = new Map(); // guild_id -> آخر entry id اتشاف
async function pruneSweep(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!(await access.ok(guild.id, 'protection'))) continue;
      const p = await cfg.get(guild.id, 'protection');
      const limit = Number(p.prune_limit) || 0, action = p.prune_action;
      if (!limit || !action || action === 'none') continue;
      const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberPrune, limit: 5 }).catch(() => null);
      if (!logs) continue;
      const entries = [...logs.entries.values()];
      const lastSeen = pruneSeen.get(guild.id);
      pruneSeen.set(guild.id, entries[0]?.id || lastSeen);
      if (!lastSeen) continue; // أول دورة: بنعلّم بس من غير عقاب على التاريخ القديم
      for (const e of entries) {
        try { if (BigInt(e.id) <= BigInt(lastSeen)) break; } catch { if (e.id <= lastSeen) break; }
        const removed = Number(e.extraData?.removed ?? e.extra?.removed) || 0;
        if (removed < limit) continue;
        const uid = e.executorId;
        if (!uid || uid === guild.client.user.id || uid === guild.ownerId) continue;
        if (String(p.whitelist || '').split(/[,\s]+/).includes(uid)) continue;
        await punish(guild, p, uid, action, `برون جماعي (${removed} عضو خلال ${e.extraData?.days ?? e.extra?.days ?? '?'} يوم)`);
      }
    } catch (e) { console.error('[antinuke:prune]', e.message); }
  }
}

module.exports = [
  { name: Events.GuildRoleDelete, async execute(r) { await check(r.guild, AuditLogEvent.RoleDelete, 'roles', 'حذف رتب', r.id); } },
  { name: Events.ChannelDelete, async execute(c) { if (c.guild) await check(c.guild, AuditLogEvent.ChannelDelete, 'channels', 'حذف رومات', c.id); } },
  { name: Events.ChannelCreate, async execute(c) { if (c.guild) await check(c.guild, AuditLogEvent.ChannelCreate, 'channels_create', 'إنشاء رومات', c.id); } },
  { name: Events.GuildRoleCreate, async execute(r) { await check(r.guild, AuditLogEvent.RoleCreate, 'roles_create', 'إنشاء رتب', r.id); } },
  {
    // WebhooksUpdate بييجي مع أي تغيير ويبهوك في روم — بنفرّق إنشاء/حذف من سجل التدقيق.
    // حد: الحدث مش بيقول مين عمل إيه؛ الاعتماد كله على سجل التدقيق وصلاحية View Audit Log.
    name: Events.WebhooksUpdate,
    async execute(c) {
      if (!c.guild) return;
      await check(c.guild, AuditLogEvent.WebhookCreate, 'webhook_create', 'إنشاء ويبهوك');
      await check(c.guild, AuditLogEvent.WebhookDelete, 'webhook_delete', 'حذف ويبهوك');
    },
  },
  {
    name: Events.ClientReady, once: true,
    async execute(client) { setInterval(() => pruneSweep(client).catch(() => {}), 120000).unref(); },
  },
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
        await n.setPermissions(o.permissions, 'M̷e̷G̷z̷: حماية الرتب').catch(() => {});
        const logs = await n.guild.fetchAuditLogs({ type: AuditLogEvent.RoleUpdate, limit: 3 }).catch(() => null);
        const e = logs?.entries.find((x) => x.targetId === n.id && Date.now() - x.createdTimestamp < 30000);
        plog(n.guild, p, '🛡️ حماية رتبة', `حاول حد يدّي الرتبة ${n} صلاحية Administrator واتلغت.${e ? `\n**المنفّذ:** <@${e.executorId}>` : ''}`);
        if (e && e.executorId !== n.guild.ownerId && e.executorId !== n.client.user.id && p.noadmin_action !== 'none') await punish(n.guild, p, e.executorId, p.noadmin_action, 'محاولة إعطاء صلاحيات إدارية لرتبة محمية');
      } catch (e) { console.error('[noadmin]', e.message); }
    },
  },
];
