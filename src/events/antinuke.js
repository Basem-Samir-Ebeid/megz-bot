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
    } else if (action === 'strip_roles') {
      const all = member.roles.cache.filter((r) => r.id !== guild.id && !r.managed && r.editable);
      if (all.size && (await member.roles.remove(all).then(() => true, () => false))) {
        done = `تجريد كل الرتب (${all.size})`;
        await db.q('INSERT INTO protection_removed(guild_id,user_id,roles) VALUES($1,$2,$3)', [guild.id, uid, all.map((r) => r.id)]).catch(() => {});
      }
    } else if (action === 'kick' && member.kickable) { await member.kick(`M̷e̷G̷z̷: ${why}`).catch(() => {}); done = 'طرد'; }
    else if (action === 'ban' && member.bannable) { await member.ban({ reason: `M̷e̷G̷z̷: ${why}` }).catch(() => {}); done = 'حظر'; }
  }
  const text = `**المنفّذ:** <@${uid}>\n**النشاط:** ${why}\n**الإجراء:** ${done}`;
  plog(guild, p, '🚨 حماية السيرفر', text);
  alertOwner(guild, embed(text, '🚨 حماية السيرفر'));
}

// قائمة بيضاء: مستخدمين (whitelist) أو رتب كاملة (whitelist_roles)
async function isWhitelisted(guild, p, uid) {
  if (String(p.whitelist || '').split(/[,\s]+/).filter(Boolean).includes(uid)) return true;
  const roles = Array.isArray(p.whitelist_roles) ? p.whitelist_roles.map(String) : String(p.whitelist_roles || '').split(/[,\s]+/).filter(Boolean);
  if (!roles.length) return false;
  const m = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
  return !!m && roles.some((r) => m.roles.cache.has(r));
}

// منع عدّ نفس قيد سجل التدقيق مرتين (أحداث متداخلة زي الويبهوك)
const seenEntries = new Map();
function firstSeen(id) {
  const now = Date.now();
  for (const [k, t] of seenEntries) if (now - t > 120000) seenEntries.delete(k);
  if (seenEntries.has(id)) return false;
  seenEntries.set(id, now); return true;
}

async function check(guild, type, key, label, targetId, undo) {
  try {
    if (!(await access.ok(guild.id, 'protection'))) return;
    const p = await cfg.get(guild.id, 'protection');
    const limit = Number(p[`${key}_limit`]) || 0, action = p[`${key}_action`];
    if (!limit || !action || action === 'none') return;
    const logs = await guild.fetchAuditLogs({ type, limit: 6 }).catch(() => null);
    const e = logs?.entries.find((x) => (!targetId || x.targetId === targetId) && Date.now() - x.createdTimestamp < 30000);
    if (!e || !firstSeen(e.id)) return;
    const uid = e.executorId;
    if (!uid || uid === guild.client.user.id || uid === guild.ownerId) return;
    if (await isWhitelisted(guild, p, uid)) return;
    // نافذة لكل قاعدة: ${key}_window_minutes لو مضبوطة، وإلا reset_hours العامة
    const winMin = Number(p[`${key}_window_minutes`]) > 0 ? Number(p[`${key}_window_minutes`]) : (Number(p.reset_hours) || 24) * 60;
    await db.q('INSERT INTO antinuke_actions(guild_id,executor_id,action) VALUES($1,$2,$3)', [guild.id, uid, key]);
    const { rows } = await db.q(`SELECT COUNT(*)::int AS n FROM antinuke_actions WHERE guild_id=$1 AND executor_id=$2 AND action=$3 AND created_at > NOW() - ($4 || ' minutes')::interval`, [guild.id, uid, key, String(winMin)]);
    if ((rows[0]?.n || 0) < limit) return;
    await db.q('DELETE FROM antinuke_actions WHERE guild_id=$1 AND executor_id=$2 AND action=$3', [guild.id, uid, key]).catch(() => {});
    await punish(guild, p, uid, action, `${label} (${limit}+ خلال ${winMin >= 60 ? `${Math.round(winMin / 60)} ساعة` : `${winMin} دقيقة`})`);
    // التراجع عن الفعل نفسه لو ممكن ومفعّل (إعادة إنشاء المحذوف/حذف المنشأ/فك الحظر...)
    if (undo && p.antinuke_undo !== false) {
      const r = await undo().then(() => 'اتنفذ').catch((err) => `فشل: ${err.message}`);
      plog(guild, p, '↩️ تراجع مضاد التدمير', `**النشاط:** ${label}\n**التراجع:** ${r}`);
    }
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
        if (await isWhitelisted(guild, p, uid)) continue;
        await punish(guild, p, uid, action, `برون جماعي (${removed} عضو خلال ${e.extraData?.days ?? e.extra?.days ?? '?'} يوم)`);
      }
    } catch (e) { console.error('[antinuke:prune]', e.message); }
  }
}

// ===== تغطية مضاد التدمير: 22 نوع نشاط (كل نوع: حد + نافذة + عقوبة مستقلة) =====
// حذف رتب/رومات/إيموجي/ستيكر/ويبهوك/دعوات، إنشاء رومات/رتب/ويبهوك/إيموجي/ستيكر،
// حظر/فك حظر/طرد/برون/تايم أوت، تعديل رومات/رتب/سيرفر، منح رتب خطرة، إضافة بوتات،
// + حماية noadmin. التراجع (antinuke_undo) بيتنفذ عند تجاوز الحد لو الفعل قابل للعكس.
const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks, P.BanMembers, P.KickMembers];
const hasDangerous = (role) => DANGEROUS.some((f) => role.permissions?.has(f));

module.exports = [
  { name: Events.GuildRoleDelete, async execute(r) {
    await check(r.guild, AuditLogEvent.RoleDelete, 'roles', 'حذف رتب', r.id, async () => {
      if (r.managed) throw new Error('رتبة managed');
      await r.guild.roles.create({ name: r.name, color: r.color || 0, hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: r.permissions.bitfield & r.guild.members.me.permissions.bitfield, reason: 'M̷e̷G̷z̷: تراجع عن حذف رتبة' });
    });
  } },
  { name: Events.ChannelDelete, async execute(c) {
    if (!c.guild) return;
    await check(c.guild, AuditLogEvent.ChannelDelete, 'channels', 'حذف رومات', c.id, async () => {
      const opts = { name: c.name, type: c.type, reason: 'M̷e̷G̷z̷: تراجع عن حذف روم' };
      if (c.parentId && c.guild.channels.cache.has(c.parentId)) opts.parent = c.parentId;
      if (c.topic) opts.topic = c.topic;
      if (c.permissionOverwrites?.cache) opts.permissionOverwrites = [...c.permissionOverwrites.cache.values()].map((o) => ({ id: o.id, allow: o.allow.bitfield, deny: o.deny.bitfield }));
      await c.guild.channels.create(opts);
    });
  } },
  { name: Events.ChannelCreate, async execute(c) { if (c.guild) await check(c.guild, AuditLogEvent.ChannelCreate, 'channels_create', 'إنشاء رومات', c.id, () => c.delete('M̷e̷G̷z̷: تراجع عن إنشاء روم')); } },
  { name: Events.GuildRoleCreate, async execute(r) { await check(r.guild, AuditLogEvent.RoleCreate, 'roles_create', 'إنشاء رتب', r.id, () => (r.editable ? r.delete('M̷e̷G̷z̷: تراجع عن إنشاء رتبة') : Promise.reject(new Error('رتبة فوق البوت')))); } },
  {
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
  { name: Events.GuildBanAdd, async execute(b) { await check(b.guild, AuditLogEvent.MemberBanAdd, 'bans', 'حظر أعضاء', b.user.id, () => b.guild.members.unban(b.user.id, 'M̷e̷G̷z̷: تراجع عن حظر جماعي')); } },
  { name: Events.GuildBanRemove, async execute(b) { await check(b.guild, AuditLogEvent.MemberBanRemove, 'unbans', 'فك حظر أعضاء', b.user.id, () => b.guild.members.ban(b.user.id, { reason: 'M̷e̷G̷z̷: تراجع عن فك حظر' })); } },
  { name: Events.GuildMemberRemove, async execute(m) { await check(m.guild, AuditLogEvent.MemberKick, 'kicks', 'طرد أعضاء', m.id); } },
  { name: Events.GuildMemberAdd, async execute(m) { if (m.user.bot) await check(m.guild, AuditLogEvent.BotAdd, 'bot_add', 'إضافة بوتات', m.id, () => m.kick('M̷e̷G̷z̷: تراجع عن إضافة بوت')); } },
  { name: Events.GuildEmojiDelete, async execute(e) { await check(e.guild, AuditLogEvent.EmojiDelete, 'emojis', 'حذف إيموجي', e.id); } },
  { name: Events.GuildEmojiCreate, async execute(e) { await check(e.guild, AuditLogEvent.EmojiCreate, 'emojis_create', 'إنشاء إيموجي', e.id, () => e.delete('M̷e̷G̷z̷: تراجع عن إنشاء إيموجي')); } },
  { name: Events.GuildStickerDelete, async execute(st) { await check(st.guild, AuditLogEvent.StickerDelete, 'stickers', 'حذف ستيكر', st.id); } },
  { name: Events.GuildStickerCreate, async execute(st) { await check(st.guild, AuditLogEvent.StickerCreate, 'stickers_create', 'إنشاء ستيكر', st.id, () => st.delete('M̷e̷G̷z̷: تراجع عن إنشاء ستيكر')); } },
  { name: Events.InviteDelete, async execute(inv) { if (inv.guild) await check(inv.guild, AuditLogEvent.InviteDelete, 'invites_delete', 'حذف دعوات'); } },
  { name: Events.GuildUpdate, async execute(o, n) {
    if (o.name === n.name && o.icon === n.icon && o.verificationLevel === n.verificationLevel) return;
    await check(n, AuditLogEvent.GuildUpdate, 'guild_update', 'تعديل إعدادات السيرفر', n.id, async () => { if (o.name !== n.name) await n.setName(o.name, 'M̷e̷G̷z̷: تراجع عن تعديل السيرفر'); });
  } },
  { name: Events.ChannelUpdate, async execute(o, n) {
    if (!n.guild || o.partial) return;
    const ow = (c) => [...(c.permissionOverwrites?.cache.values() || [])].map((x) => `${x.id}:${x.allow.bitfield}:${x.deny.bitfield}`).sort().join('|');
    if (o.name === n.name && ow(o) === ow(n)) return;
    await check(n.guild, AuditLogEvent.ChannelUpdate, 'channels_update', 'تعديل رومات/صلاحياتها', n.id, async () => {
      if (o.name !== n.name) await n.setName(o.name, 'M̷e̷G̷z̷: تراجع عن تعديل روم');
      await n.permissionOverwrites.set([...o.permissionOverwrites.cache.values()].map((x) => ({ id: x.id, allow: x.allow.bitfield, deny: x.deny.bitfield })), 'M̷e̷G̷z̷: تراجع عن تعديل صلاحيات روم');
    });
  } },
  {
    name: Events.GuildMemberUpdate,
    async execute(o, n) {
      if (o.partial) return;
      if (n.communicationDisabledUntilTimestamp && n.communicationDisabledUntilTimestamp !== o.communicationDisabledUntilTimestamp) {
        await check(n.guild, AuditLogEvent.MemberUpdate, 'timeouts', 'تايم أوت لأعضاء', n.id, () => n.timeout(null, 'M̷e̷G̷z̷: تراجع عن تايم أوت'));
      }
      // منح رتب خطرة (إدارة/حظر/طرد...) — الفعل نفسه بيتلغي فورًا عند تجاوز الحد
      const added = n.roles.cache.filter((r) => !o.roles.cache.has(r.id) && hasDangerous(r));
      if (added.size) {
        await check(n.guild, AuditLogEvent.MemberRoleUpdate, 'member_roles', 'منح رتب خطرة', n.id, () => n.roles.remove(added.filter((r) => r.editable), 'M̷e̷G̷z̷: تراجع عن منح رتب خطرة'));
      }
    },
  },
  {
    // حماية رتب ما ينفعش تاخد صلاحية Administrator + تصعيد صلاحيات أي رتبة
    name: Events.GuildRoleUpdate,
    async execute(o, n) {
      try {
        if (!(await access.ok(n.guild.id, 'protection'))) return;
        const p = await cfg.get(n.guild.id, 'protection');
        if ((p.noadmin_roles || []).includes(n.id) && !o.permissions.has(P.Administrator) && n.permissions.has(P.Administrator)) {
          await n.setPermissions(o.permissions, 'M̷e̷G̷z̷: حماية الرتب').catch(() => {});
          const logs = await n.guild.fetchAuditLogs({ type: AuditLogEvent.RoleUpdate, limit: 3 }).catch(() => null);
          const e = logs?.entries.find((x) => x.targetId === n.id && Date.now() - x.createdTimestamp < 30000);
          plog(n.guild, p, '🛡️ حماية رتبة', `حاول حد يدّي الرتبة ${n} صلاحية Administrator واتلغت.${e ? `\n**المنفّذ:** <@${e.executorId}>` : ''}`);
          if (e && e.executorId !== n.guild.ownerId && e.executorId !== n.client.user.id && p.noadmin_action !== 'none' && !(await isWhitelisted(n.guild, p, e.executorId))) await punish(n.guild, p, e.executorId, p.noadmin_action, 'محاولة إعطاء صلاحيات إدارية لرتبة محمية');
          return;
        }
        const gained = DANGEROUS.filter((f) => !o.permissions.has(f) && n.permissions.has(f));
        if (gained.length) {
          await check(n.guild, AuditLogEvent.RoleUpdate, 'roles_update', 'تصعيد صلاحيات رتب', n.id, () => n.setPermissions(o.permissions, 'M̷e̷G̷z̷: تراجع عن تصعيد صلاحيات'));
        }
      } catch (e) { console.error('[noadmin]', e.message); }
    },
  },
];
