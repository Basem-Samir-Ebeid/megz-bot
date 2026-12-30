// حماية متقدمة: الحجر (Quarantine) + وضع الذعر (Panic) + القفل الشامل (Lockdown) + تصعيد العقوبات + بوابة الدخول.
// كل الإجراءات المدمّرة بتفحص صلاحيات البوت وتسلسل الرتب الأول، وبتتخطى + تتلج بدل ما توقّع خط الأنابيب.
// الجداول بتتخلق lazily هنا (مش في db.js). إعدادات الخدمة من cfg.get(gid,'protection') — الافتراضيات المقترحة في snippets/protection.md.
const { PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const { embed } = require('./utils');
const { log } = require('./log');
const { alertOwner } = require('./ownerAlert');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS protection_quarantine (
        id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, roles TEXT[] DEFAULT '{}',
        quarantine_role_id TEXT, by_id TEXT, reason TEXT, active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMPTZ DEFAULT NOW(), released_at TIMESTAMPTZ, released_by TEXT)`);
      await db.q(`CREATE TABLE IF NOT EXISTS protection_offenses (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, kind TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE INDEX IF NOT EXISTS protection_offenses_lookup ON protection_offenses (guild_id, user_id, created_at)`);
      await db.q(`CREATE TABLE IF NOT EXISTS protection_lockdowns (
        id SERIAL PRIMARY KEY, guild_id TEXT, label TEXT, snapshot JSONB, by_id TEXT, reason TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(), restored_at TIMESTAMPTZ)`);
      await db.q(`CREATE TABLE IF NOT EXISTS protection_panic (
        guild_id TEXT PRIMARY KEY, active BOOLEAN DEFAULT FALSE, lockdown_id INTEGER,
        started_at TIMESTAMPTZ, started_by TEXT, reason TEXT, attacker_id TEXT, incident_since TIMESTAMPTZ)`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
async function prot(guildId) { return cfg.get(guildId, 'protection'); }

async function plog(guild, title, text, meta) {
  try { await log(guild, embed(text, title), 'moderation', meta); } catch { /* السجل اختياري */ }
  try { await alertOwner(guild, embed(text, title)); } catch { /* تنبيه اختياري */ }
}

function botCan(guild, flag) {
  try { return !!guild.members?.me?.permissions?.has(flag); } catch { return false; }
}
// رتبة قابلة للتعديل من البوت؟ (مش @everyone، مش managed، وتحت أعلى رتبة للبوت)
function roleEditable(guild, role) {
  if (!role || role.id === guild.id || role.managed) return false;
  if (role.editable !== undefined) return !!role.editable;
  const highest = guild.members?.me?.roles?.highest;
  return highest ? role.position < highest.position : false;
}

// ================= تصعيد العقوبات =================
// المخالفة رقم n (خلال نافذة الاضمحلال) مضروبها n — التانية x2 والتالتة x3 — بسقف قابل للضبط.
function multiplierFor(offenseCount, cap) {
  const c = Math.max(1, Math.floor(Number(offenseCount) || 1));
  const m = Math.max(1, Math.floor(Number(cap) || 5));
  return Math.min(c, m);
}
function escalatedTimeout(baseMinutes, offenseCount, cap) {
  const base = Math.max(1, Number(baseMinutes) || 1);
  return base * multiplierFor(offenseCount, cap);
}
async function recordOffense(guildId, userId, kind = 'antinuke') {
  await init();
  const p = await prot(guildId);
  const hours = num(p.escalation_decay_hours, 24);
  const { rows } = await db.q(
    `INSERT INTO protection_offenses(guild_id,user_id,kind) VALUES($1,$2,$3) RETURNING id`, [guildId, userId, kind]).catch(() => ({ rows: [] }));
  void rows;
  const { rows: c } = await db.q(
    `SELECT COUNT(*)::int AS n FROM protection_offenses WHERE guild_id=$1 AND user_id=$2 AND created_at > NOW() - ($3 || ' hours')::interval`,
    [guildId, userId, String(hours)]);
  db.q(`DELETE FROM protection_offenses WHERE guild_id=$1 AND user_id=$2 AND created_at <= NOW() - ($3 || ' hours')::interval`,
    [guildId, userId, String(hours)]).catch(() => {});
  return c[0]?.n || 1;
}
async function offenseCount(guildId, userId) {
  await init();
  const p = await prot(guildId);
  const hours = num(p.escalation_decay_hours, 24);
  const { rows } = await db.q(
    `SELECT COUNT(*)::int AS n FROM protection_offenses WHERE guild_id=$1 AND user_id=$2 AND created_at > NOW() - ($3 || ' hours')::interval`,
    [guildId, userId, String(hours)]);
  return rows[0]?.n || 0;
}
async function resetOffenses(guildId, userId) {
  await init();
  await db.q('DELETE FROM protection_offenses WHERE guild_id=$1 AND user_id=$2', [guildId, userId]);
}

// ================= الحجر (Quarantine) =================
async function ensureQuarantineRole(guild, p) {
  if (!botCan(guild, P.ManageRoles)) return { role: null, why: 'البوت معندوش صلاحية Manage Roles' };
  let role = (p.quarantine_role_id && guild.roles.cache.get(String(p.quarantine_role_id)))
    || guild.roles.cache.find((r) => r.name === (p.quarantine_role_name || '🔒 حجر MeGz'));
  if (!role) {
    role = await guild.roles.create({
      name: p.quarantine_role_name || '🔒 حجر MeGz', color: 0x992d22, permissions: 0n,
      reason: 'M̷e̷G̷z̷: إنشاء رتبة الحجر',
    }).catch(() => null);
    if (!role) return { role: null, why: 'معرفتش أنشئ رتبة الحجر' };
    if (p.quarantine_role_id !== role.id) await cfg.set(guild.id, 'protection', { quarantine_role_id: role.id }).catch(() => {});
  }
  // حط الرتبة تحت رتبة البوت مباشرة على قد ما ينفع
  const highest = guild.members.me?.roles?.highest;
  if (highest && role.position >= highest.position) {
    await role.setPosition(Math.max(1, highest.position - 1)).catch(() => {});
  }
  // امنع الرؤية/الدخول/الكلام في كل الرومات على قد ما الـ API يسمح — كل روم لوحده، والفشل بيتخطى
  let denied = 0, skipped = 0;
  for (const ch of guild.channels.cache.values()) {
    if (!ch || !ch.permissionOverwrites) continue;
    try { await ch.permissionOverwrites.edit(role.id, { ViewChannel: false, SendMessages: false, Connect: false, Speak: false }, { reason: 'M̷e̷G̷z̷: رتبة الحجر' }); denied++; }
    catch { skipped++; }
  }
  return { role, denied, skipped };
}

async function quarantineMember(guild, member, { byId = null, reason = 'حجر من الحماية' } = {}) {
  await init();
  const p = await prot(guild.id);
  if (!member) return { ok: false, why: 'العضو مش موجود' };
  if (member.id === guild.ownerId) return { ok: false, why: 'مينفعش حجر مالك السيرفر' };
  if (!botCan(guild, P.ManageRoles)) return { ok: false, why: 'البوت معندوش صلاحية Manage Roles' };
  const { rows: existing } = await db.q(
    'SELECT id FROM protection_quarantine WHERE guild_id=$1 AND user_id=$2 AND active=TRUE ORDER BY id DESC LIMIT 1', [guild.id, member.id]);
  if (existing[0]) return { ok: false, why: 'العضو محجور بالفعل', already: true, id: existing[0].id };

  const { role, why, denied, skipped } = await ensureQuarantineRole(guild, p);
  if (!role) return { ok: false, why };

  // احفظ القايمة الدقيقة الأول — بس الرتب اللي البوت يقدر يشيلها فعلًا (الباقي بيتدوّن كمتخطى)
  const all = [...member.roles.cache.values()].filter((r) => r.id !== guild.id);
  const removable = all.filter((r) => roleEditable(guild, r)).map((r) => r.id);
  const skippedRoles = all.filter((r) => !roleEditable(guild, r)).map((r) => r.id);
  const { rows } = await db.q(
    'INSERT INTO protection_quarantine(guild_id,user_id,roles,quarantine_role_id,by_id,reason) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
    [guild.id, member.id, removable, role.id, byId, String(reason).slice(0, 300)]);
  const recId = rows[0]?.id;
  try {
    if (removable.length) await member.roles.remove(removable, `M̷e̷G̷z̷: ${reason}`);
    if (roleEditable(guild, role) || role.position < (guild.members.me?.roles?.highest?.position ?? Infinity)) {
      await member.roles.add(role.id, `M̷e̷G̷z̷: ${reason}`);
    }
  } catch (e) {
    await db.q('UPDATE protection_quarantine SET active=FALSE, released_at=NOW() WHERE id=$1', [recId]).catch(() => {});
    return { ok: false, why: `فشل تعديل الرتب: ${e.message}` };
  }
  await plog(guild, '🔒 حجر عضو',
    `**العضو:** <@${member.id}> (${member.user?.tag || member.id})\n**الرتب المحفوظة:** ${removable.length}${skippedRoles.length ? `\n**رتب اتخطت (فوق البوت أو managed):** ${skippedRoles.length}` : ''}\n**السبب:** ${reason}${byId ? `\n**بواسطة:** <@${byId}>` : ''}\n**رومات اتمنعت:** ${denied ?? 0}${skipped ? ` (اتخطى ${skipped})` : ''}`,
    { actor: byId, target: member.id, summary: `حجر ${member.user?.tag || member.id}` });
  return { ok: true, id: recId, saved: removable, skippedRoles, roleId: role.id };
}

async function releaseQuarantine(guild, member, { byId = null } = {}) {
  await init();
  if (!member) return { ok: false, why: 'العضو مش موجود في السيرفر' };
  const { rows } = await db.q(
    'SELECT * FROM protection_quarantine WHERE guild_id=$1 AND user_id=$2 AND active=TRUE ORDER BY id DESC LIMIT 1', [guild.id, member.id]);
  if (!rows[0]) return { ok: false, why: 'العضو مش محجور' };
  const rec = rows[0];
  if (!botCan(guild, P.ManageRoles)) return { ok: false, why: 'البوت معندوش صلاحية Manage Roles' };
  if (rec.quarantine_role_id && member.roles.cache.has(rec.quarantine_role_id)) {
    await member.roles.remove(rec.quarantine_role_id, 'M̷e̷G̷z̷: فك الحجر').catch(() => {});
  }
  // رجّع المحفوظ بالظبط: اللي لسه موجود وقابل للتعديل بس
  const restorable = (rec.roles || []).filter((id) => {
    const r = guild.roles.cache.get(id);
    return r && roleEditable(guild, r);
  });
  const missing = (rec.roles || []).filter((id) => !guild.roles.cache.has(id));
  if (restorable.length) await member.roles.add(restorable, 'M̷e̷G̷z̷: فك الحجر').catch(() => {});
  await db.q('UPDATE protection_quarantine SET active=FALSE, released_at=NOW(), released_by=$2 WHERE id=$1', [rec.id, byId]);
  await plog(guild, '🔓 فك حجر عضو',
    `**العضو:** <@${member.id}>\n**رتب اترجعت:** ${restorable.length}${missing.length ? `\n**رتب اتحذفت من السيرفر ومترجعتش:** ${missing.length}` : ''}${byId ? `\n**بواسطة:** <@${byId}>` : ''}`,
    { actor: byId, target: member.id, summary: `فك حجر ${member.user?.tag || member.id}` });
  return { ok: true, restored: restorable, missing };
}

// ================= القفل الشامل / لقطة الصلاحيات =================
const TEXT_TYPES = new Set([0, 5, 10, 11, 12, 15, 16]); // نصي/إعلانات/ثريدز/منتدى/ميديا
const VOICE_TYPES = new Set([2, 13]); // صوتي/ستيج
// خطة نقية (قابلة للاختبار): إيه هيتdeny لـ @everyone في كل روم
function planLockdown(channels, everyoneId) {
  const plan = [];
  for (const ch of channels || []) {
    if (!ch || !ch.permissionOverwrites) continue;
    let deny = null;
    if (ch.type === 4) deny = { SendMessages: false, Connect: false, Speak: false }; // كاتيجوري
    else if (TEXT_TYPES.has(ch.type)) deny = { SendMessages: false };
    else if (VOICE_TYPES.has(ch.type)) deny = { Connect: false, Speak: false };
    if (deny) plan.push({ channelId: ch.id, type: ch.type, targetId: everyoneId, deny });
  }
  return plan;
}
// لقطة كاملة لكل overwrites كل روم (allow/deny كنص) — للاسترجاع الدقيق
function snapshotGuild(guild) {
  const snap = [];
  for (const ch of guild.channels.cache.values()) {
    if (!ch || !ch.permissionOverwrites) continue;
    const ows = [...ch.permissionOverwrites.cache.values()].map((o) => ({
      id: o.id, type: o.type, allow: String(o.allow?.bitfield ?? o.allow ?? 0), deny: String(o.deny?.bitfield ?? o.deny ?? 0),
    }));
    snap.push({ channel_id: ch.id, overwrites: ows });
  }
  return snap;
}

async function applyLockdown(guild, { label = 'lockdown', byId = null, reason = '' } = {}) {
  await init();
  if (!botCan(guild, P.ManageChannels) && !botCan(guild, P.Administrator)) {
    return { ok: false, why: 'البوت معندوش صلاحية Manage Channels', locked: [], skipped: [] };
  }
  const snapshot = snapshotGuild(guild);
  const { rows } = await db.q(
    'INSERT INTO protection_lockdowns(guild_id,label,snapshot,by_id,reason) VALUES($1,$2,$3,$4,$5) RETURNING id',
    [guild.id, label, JSON.stringify(snapshot), byId, String(reason).slice(0, 300)]);
  const id = rows[0]?.id;
  const plan = planLockdown([...guild.channels.cache.values()], guild.id);
  const locked = [], skipped = [];
  for (const step of plan) {
    const ch = guild.channels.cache.get(step.channelId);
    if (!ch) { skipped.push({ id: step.channelId, why: 'الروم اختفى' }); continue; }
    try {
      const perms = typeof ch.permissionsFor === 'function' ? ch.permissionsFor(guild.members.me) : null;
      if (perms && !perms.has(P.ManageChannels) && !perms.has(P.Administrator)) { skipped.push({ id: ch.id, why: 'مفيش صلاحية على الروم ده' }); continue; }
      await ch.permissionOverwrites.edit(guild.id, step.deny, { reason: `M̷e̷G̷z̷: ${reason || 'قفل شامل'}` });
      locked.push(ch.id);
    } catch (e) { skipped.push({ id: ch.id, why: e.message }); }
  }
  return { ok: true, id, locked, skipped, plan };
}

async function restoreLockdown(guild, lockdownId) {
  await init();
  let rec;
  if (lockdownId) {
    const { rows } = await db.q('SELECT * FROM protection_lockdowns WHERE id=$1 AND guild_id=$2 AND restored_at IS NULL', [lockdownId, guild.id]);
    rec = rows[0];
  } else {
    const { rows } = await db.q('SELECT * FROM protection_lockdowns WHERE guild_id=$1 AND restored_at IS NULL ORDER BY id DESC LIMIT 1', [guild.id]);
    rec = rows[0];
  }
  if (!rec) return { ok: false, why: 'مفيش قفل نشط ليه لقطة محفوظة' };
  const snapshot = typeof rec.snapshot === 'string' ? JSON.parse(rec.snapshot) : rec.snapshot;
  let restored = 0; const skipped = [];
  for (const entry of snapshot || []) {
    const ch = guild.channels.cache.get(entry.channel_id);
    if (!ch?.permissionOverwrites) { skipped.push(entry.channel_id); continue; }
    try {
      await ch.permissionOverwrites.set((entry.overwrites || []).map((o) => ({
        id: o.id, type: o.type, allow: BigInt(o.allow || 0), deny: BigInt(o.deny || 0),
      })), 'M̷e̷G̷z̷: استرجاع صلاحيات ما قبل القفل');
      restored++;
    } catch (e) { skipped.push(`${entry.channel_id}: ${e.message}`); }
  }
  await db.q('UPDATE protection_lockdowns SET restored_at=NOW() WHERE id=$1', [rec.id]);
  return { ok: true, id: rec.id, restored, skipped };
}

// ================= وضع الذعر (Panic) =================
async function latestBackupId(guildId) {
  const { rows } = await db.q('SELECT id FROM backups WHERE guild_id=$1 ORDER BY id DESC LIMIT 1', [guildId]).catch(() => ({ rows: [] }));
  return rows[0]?.id || null;
}
// الاستعادة بتتم عن طريق جسر الداشبورد: backupRestore.js مسجّل handler اسمه backup_restore على bot_commands.
// البوت بيحط أمر في الجدول والجسر (نفس العملية) بينفّذه — مفيش إعادة اختراع لمنطق الاستعادة.
async function queueBackupRestore(guildId, backupId, byId) {
  await db.q('INSERT INTO bot_commands(guild_id,kind,payload,created_by) VALUES($1,$2,$3,$4)',
    [guildId, 'backup_restore', JSON.stringify({ backup_id: backupId }), byId || 'panic']);
  return backupId;
}

// حذف الرومات/الرتب اللي المهاجم عملها خلال نافذة الحادثة (من سجل التدقيق)
async function cleanupIncident(guild, attackerId, sinceTs) {
  const out = { channels: 0, roles: 0, skipped: [] };
  if (!attackerId || !sinceTs) return out;
  try {
    const { AuditLogEvent } = require('discord.js');
    for (const [type, kind] of [[AuditLogEvent.ChannelCreate, 'channel'], [AuditLogEvent.RoleCreate, 'role']]) {
      const logs = await guild.fetchAuditLogs({ type, limit: 50 }).catch(() => null);
      if (!logs) continue;
      for (const e of logs.entries.values ? [...logs.entries.values()] : [...logs.entries]) {
        if (e.executorId !== attackerId || e.createdTimestamp < sinceTs) continue;
        try {
          if (kind === 'channel') {
            const ch = guild.channels.cache.get(e.targetId);
            if (ch) { await ch.delete('M̷e̷G̷z̷: تنظيف حادثة (وضع الذعر)'); out.channels++; }
          } else {
            const role = guild.roles.cache.get(e.targetId);
            if (role && roleEditable(guild, role)) { await role.delete('M̷e̷G̷z̷: تنظيف حادثة (وضع الذعر)'); out.roles++; }
            else if (role) out.skipped.push(`رتبة ${role.name}: فوق البوت أو managed`);
          }
        } catch (err) { out.skipped.push(`${kind} ${e.targetId}: ${err.message}`); }
      }
    }
  } catch (e) { out.skipped.push(e.message); }
  return out;
}

async function startPanic(guild, { byId = null, reason = 'وضع الذعر', attackerId = null, incidentSince = null, restoreBackup = null } = {}) {
  await init();
  const p = await prot(guild.id);
  const { rows: cur } = await db.q('SELECT * FROM protection_panic WHERE guild_id=$1', [guild.id]);
  if (cur[0]?.active) return { ok: false, why: 'وضع الذعر شغّال بالفعل', already: true };
  const since = incidentSince || Date.now() - num(p.panic_incident_minutes, 10) * 60000;
  const lock = await applyLockdown(guild, { label: 'panic', byId, reason });
  if (!lock.ok) return { ok: false, why: lock.why };
  await db.q(`INSERT INTO protection_panic(guild_id,active,lockdown_id,started_at,started_by,reason,attacker_id,incident_since)
    VALUES($1,TRUE,$2,NOW(),$3,$4,$5,$6)
    ON CONFLICT (guild_id) DO UPDATE SET active=TRUE, lockdown_id=$2, started_at=NOW(), started_by=$3, reason=$4, attacker_id=$5, incident_since=$6`,
  [guild.id, lock.id, byId, String(reason).slice(0, 300), attackerId, new Date(since).toISOString()]);
  const cleanup = attackerId ? await cleanupIncident(guild, attackerId, since) : { channels: 0, roles: 0, skipped: [] };
  let backupNote = '';
  const wantRestore = restoreBackup !== null ? restoreBackup : p.panic_restore_backup === true;
  if (wantRestore) {
    const bid = await latestBackupId(guild.id);
    if (bid) { await queueBackupRestore(guild.id, bid, byId).catch(() => {}); backupNote = `\n**استعادة:** اتحط أمر استعادة النسخة #${bid} في طابور الجسر.`; }
    else backupNote = '\n**استعادة:** مفيش نسخة احتياطية موجودة.';
  }
  const text = `**السبب:** ${reason}\n**رومات اتقفلت:** ${lock.locked.length}${lock.skipped.length ? ` (اتخطى ${lock.skipped.length})` : ''}\n**تنظيف الحادثة:** ${cleanup.channels} روم و${cleanup.roles} رتبة اتحذفوا${cleanup.skipped.length ? ` — اتخطى: ${cleanup.skipped.slice(0, 3).join('؛ ')}` : ''}${backupNote}\nلفك الوضع: \`/protection panic-off\``;
  await plog(guild, '🚨 وضع الذعر اتفعّل', text, { actor: byId, target: attackerId, summary: 'وضع الذعر' });
  return { ok: true, lockdownId: lock.id, locked: lock.locked, skipped: lock.skipped, cleanup, backupNote };
}

async function stopPanic(guild, { byId = null } = {}) {
  await init();
  const { rows: cur } = await db.q('SELECT * FROM protection_panic WHERE guild_id=$1', [guild.id]);
  if (!cur[0]?.active) return { ok: false, why: 'وضع الذعر مش شغّال' };
  const res = await restoreLockdown(guild, cur[0].lockdown_id);
  await db.q('UPDATE protection_panic SET active=FALSE WHERE guild_id=$1', [guild.id]);
  await plog(guild, '✅ وضع الذعر اتقفل',
    `اترجعت صلاحيات ${res.restored ?? 0} روم لما قبل الذعر.${res.skipped?.length ? `\nاتخطى ${res.skipped.length} روم.` : ''}${byId ? `\n**بواسطة:** <@${byId}>` : ''}`,
    { actor: byId, summary: 'إيقاف وضع الذعر' });
  return { ok: true, ...res };
}

async function panicState(guildId) {
  await init();
  const { rows } = await db.q('SELECT * FROM protection_panic WHERE guild_id=$1', [guildId]);
  return rows[0] || null;
}

// ================= بوابة الدخول (Join-gate) =================
// فلتر نقي قابل للاختبار: بيرجّع أسباب الرفض/العلم من غير ما ينفّذ حاجة
function evaluateJoinGate(memberLike, p) {
  const reasons = [];
  const user = memberLike?.user || {};
  if (p.joingate_no_avatar && !user.avatar) reasons.push('no_avatar');
  const patterns = Array.isArray(p.joingate_patterns) ? p.joingate_patterns : String(p.joingate_patterns || '').split(/[\n,]+/);
  const names = [user.username, user.globalName, memberLike?.displayName].filter(Boolean).map((s) => String(s).toLowerCase());
  for (const raw of patterns) {
    const pat = String(raw || '').trim();
    if (!pat) continue;
    let hit = false;
    const rx = /^\/(.+)\/([a-z]*)$/.exec(pat);
    if (rx) { try { hit = new RegExp(rx[1], rx[2].includes('i') ? rx[2] : rx[2] + 'i').test(names.join(' ')); } catch { hit = false; } }
    else hit = names.some((n) => n.includes(pat.toLowerCase()));
    if (hit) { reasons.push(`pattern:${pat}`); break; }
  }
  return { blocked: reasons.length > 0, reasons };
}

module.exports = {
  init, prot, botCan, roleEditable,
  multiplierFor, escalatedTimeout, recordOffense, offenseCount, resetOffenses,
  ensureQuarantineRole, quarantineMember, releaseQuarantine,
  planLockdown, snapshotGuild, applyLockdown, restoreLockdown,
  latestBackupId, queueBackupRestore, cleanupIncident, startPanic, stopPanic, panicState,
  evaluateJoinGate,
  TEXT_TYPES, VOICE_TYPES,
};
