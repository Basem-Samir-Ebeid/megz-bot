// MeGz Wave2/STAFF — ثبات الرتب (Role Persist): بنحفظ رتب العضو + اسمه المستعار
// (+ حالة الكتم) لحظة خروجه من السيرفر أو كتمه، وبنرجّعهم له لو رجع تاني.
// الجدول: persist_roles(guild_id, user_id, role_ids TEXT[], nickname, muted_until, updated_at).
// إعدادات (خدمة moderation): persist_roles_enabled (افتراضي false)،
// persist_restore_mute (افتراضي true — إعادة الكتم المتبقي عند الرجوع)،
// persist_skip_admin_roles (افتراضي true — رتب Administrator مش بتترجع تلقائيًا لأسباب أمنية).
const { PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');

let _ensured = null;
function ensure() {
  if (!_ensured) {
    _ensured = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS persist_roles (
        guild_id TEXT NOT NULL, user_id TEXT NOT NULL, role_ids TEXT[] DEFAULT '{}',
        nickname TEXT, muted_until TIMESTAMPTZ, updated_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (guild_id, user_id))`);
    })().catch((e) => { _ensured = null; throw e; });
  }
  return _ensured;
}

// ================= منطق نقي: الالتقاط والاسترجاع =================
// رتب قابلة للحفظ من عضو: من غير @everyone ومن غير رتب مُدارة (بوتات/تكاملات)
function capturableRoles(roles, everyoneId) {
  return (roles || [])
    .filter((r) => r.id !== everyoneId && !r.managed)
    .map((r) => r.id);
}

// خطة الاسترجاع: بنقارن المحفوظ بالمتاح فعليًا وبنرجّع بس اللي البوت يقدر يديه.
// ctx: { guildRoleIds:Set, managedIds:Set, botTopPosition:int, positions:Map(id->pos), adminIds:Set, skipAdmin:bool, currentIds:Set }
function planRestore(savedIds, ctx) {
  const toAdd = []; const skipped = [];
  for (const id of savedIds || []) {
    if (ctx.currentIds?.has(id)) continue; // معاه أصلًا
    if (!ctx.guildRoleIds.has(id)) { skipped.push({ id, why: 'الرتبة اتحذفت' }); continue; }
    if (ctx.managedIds.has(id)) { skipped.push({ id, why: 'رتبة مُدارة' }); continue; }
    if (ctx.skipAdmin && ctx.adminIds.has(id)) { skipped.push({ id, why: 'رتبة إدارية (محظورة من الإعدادات)' }); continue; }
    const pos = ctx.positions.get(id) ?? 0;
    if (pos >= ctx.botTopPosition) { skipped.push({ id, why: 'أعلى من رتبة البوت' }); continue; }
    toAdd.push(id);
  }
  return { toAdd, skipped };
}

// المتبقي من الكتم عند الرجوع (ms) — 0 لو خلص أو مفيش
function remainingMuteMs(mutedUntil, nowMs = Date.now()) {
  if (!mutedUntil) return 0;
  const left = new Date(mutedUntil).getTime() - nowMs;
  return left > 0 ? Math.min(left, 28 * 864e5) : 0; // سقف التايم أوت في ديسكورد 28 يوم
}

// ================= DB + تطبيق =================
async function capture(member, { mutedUntil = undefined } = {}) {
  await ensure();
  const roleIds = capturableRoles([...member.roles.cache.values()], member.guild.id);
  const mute = mutedUntil !== undefined ? mutedUntil
    : (member.communicationDisabledUntilTimestamp && member.communicationDisabledUntilTimestamp > Date.now()
      ? new Date(member.communicationDisabledUntilTimestamp) : null);
  await db.q(`INSERT INTO persist_roles(guild_id, user_id, role_ids, nickname, muted_until, updated_at)
    VALUES($1,$2,$3,$4,$5,NOW())
    ON CONFLICT (guild_id, user_id) DO UPDATE SET
      role_ids=EXCLUDED.role_ids, nickname=EXCLUDED.nickname,
      muted_until=COALESCE(EXCLUDED.muted_until, persist_roles.muted_until), updated_at=NOW()`,
  [member.guild.id, member.id, roleIds, member.nickname || null, mute]);
  return { roleIds, nickname: member.nickname || null, mutedUntil: mute };
}

async function load(guildId, userId) {
  await ensure();
  const { rows: [r] } = await db.q('SELECT * FROM persist_roles WHERE guild_id=$1 AND user_id=$2', [guildId, userId]);
  return r || null;
}

async function clear(guildId, userId) {
  await ensure();
  await db.q('DELETE FROM persist_roles WHERE guild_id=$1 AND user_id=$2', [guildId, userId]);
}

// إعادة التطبيق عند الرجوع: رتب + اسم مستعار + كتم متبقي (لو مفعّل). بيرجع تقرير.
async function restore(member, mc = {}) {
  const saved = await load(member.guild.id, member.id);
  if (!saved) return null;
  const guild = member.guild;
  const me = guild.members.me;
  const roles = [...guild.roles.cache.values()];
  const ctx = {
    guildRoleIds: new Set(roles.map((r) => r.id)),
    managedIds: new Set(roles.filter((r) => r.managed).map((r) => r.id)),
    adminIds: new Set(roles.filter((r) => r.permissions.has(P.Administrator)).map((r) => r.id)),
    positions: new Map(roles.map((r) => [r.id, r.position])),
    botTopPosition: me?.roles.highest.position ?? 0,
    skipAdmin: mc.persist_skip_admin_roles !== false,
    currentIds: new Set(member.roles.cache.keys()),
  };
  const plan = planRestore(saved.role_ids || [], ctx);
  const report = { added: [], skipped: plan.skipped, nickname: false, muteMs: 0 };
  if (plan.toAdd.length && me?.permissions.has(P.ManageRoles)) {
    await member.roles.add(plan.toAdd, 'M̷e̷G̷z̷: استرجاع رتب (role persist)').catch(() => {});
    report.added = plan.toAdd;
  } else if (plan.toAdd.length) {
    report.skipped.push(...plan.toAdd.map((id) => ({ id, why: 'البوت معندوش Manage Roles' })));
  }
  if (saved.nickname && me?.permissions.has(P.ManageNicknames) && member.manageable) {
    await member.setNickname(saved.nickname, 'M̷e̷G̷z̷: استرجاع الاسم (role persist)').then(() => { report.nickname = true; }).catch(() => {});
  }
  if (mc.persist_restore_mute !== false) {
    const left = remainingMuteMs(saved.muted_until);
    if (left > 0 && member.moderatable) {
      await member.timeout(left, 'M̷e̷G̷z̷: استكمال كتم سابق (role persist)').then(() => { report.muteMs = left; }).catch(() => {});
    }
  }
  await clear(guild.id, member.id).catch(() => {}); // استُهلكت اللقطة
  return report;
}

module.exports = { ensure, capture, load, clear, restore };
module.exports._test = { capturableRoles, planRestore, remainingMuteMs };
