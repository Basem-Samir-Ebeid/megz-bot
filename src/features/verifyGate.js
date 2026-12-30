// بوابة التحقق: تجهيز/إلغاء صلاحيات الرومات من الداشبورد (أوامر verify_gate_setup / verify_gate_teardown).
// الإصدار التاني: الرومات العامة بتتقفل عن @everyone نفسها وبتتفتح برتبة «المتحقق» بس (الإصدار الأول كان بيمنع
// رتبة «غير متحقق» بس — وسماح المشاهدة من أي رتبة تانية مع العضو، زي رتبة ترحيب تلقائية، كان بيكسب المنع ويسرّب البوابة).
// التجهيز بيكشف كمان أي تجهيز قديم (صف في verify_gate_state): بيرجّع لقطته الأول، وبعدين بيطبّق الإصدار التاني
// وبيحفظ لقطة جديدة (version=2) — فالضغط على «تجهيز» تاني بعد التحديث بيرقّي البوابة تلقائيًا.
// قبل أي تعديل: فحص كامل للصلاحيات والإعدادات — لو حاجة ناقصة الأمر بيقف وبيقول السبب بالظبط من غير ما يلمس حاجة.
// اللقطة الأصلية للصلاحيات بتتخزن في verify_gate_state عشان الإلغاء يرجّع كل حاجة زي ما كانت بالحرف.
const { PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const { embed } = require('../utils');
const gate = require('../verifyGate');

const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageMessages, P.MentionEveryone, P.ModerateMembers];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensure() {
  await db.q(`CREATE TABLE IF NOT EXISTS verify_gate_state (
    guild_id TEXT PRIMARY KEY, snapshot JSONB, created_at TIMESTAMPTZ DEFAULT NOW())`);
  // عمود الإصدار: الصفوف القديمة (تجهيز الإصدار الأول) بتاخد 1 افتراضيًا، وتجهيز الإصدار التاني بيخزن 2
  await db.q(`ALTER TABLE verify_gate_state ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1`);
}

function resolvedRoleIds(c) {
  const ids = [c.verified_role, ...(Array.isArray(c.verified_roles) ? c.verified_roles : [])];
  return [...new Set(ids.filter((x) => typeof x === 'string' && x))];
}

async function logTo(guild, c, text, title) {
  const ch = c.log_channel && guild.channels.cache.get(c.log_channel);
  if (ch?.isTextBased()) await ch.send({ embeds: [embed(text, title || '🔒 بوابة التحقق')], allowedMentions: { parse: [] } }).catch(() => {});
}

// رتب سماحاتها الصريحة بالمشاهدة مبتتحيّدش وقت التجهيز: رتب الطاقم (أي صلاحية إدارية) والرتب المُدارة (بوتات/تكاملات)
// وكل رتب المتحقق المضبوطة. غير كده أي سماح مشاهدة لرتبة عادية على روم عامة بيتحيّد (وبيترجع مع الإلغاء من اللقطة).
function keepAllowRoleIds(guild, c) {
  const keep = new Set(resolvedRoleIds(c));
  for (const role of guild.roles.cache.values()) {
    if (role.managed || DANGEROUS.some((f) => role.permissions.has(f))) keep.add(role.id);
  }
  return [...keep];
}

// تحقق كامل قبل أي لمس: بيرجع { c, unverified, verified, channel } أو بيرمي Error بالسبب الدقيق
async function precheck(guild) {
  const c = await cfg.get(guild.id, 'verify');
  if (!c.enabled) throw new Error('خدمة بوابة التحقق مش مفعّلة. فعّلها من الداشبورد واحفظ الأول.');
  if (!c.gate_mode) throw new Error('«وضع البوابة» مش مفعّل. فعّله في إعدادات التحقق واحفظ الأول.');
  if (!c.unverified_role) throw new Error('حدد رتبة «غير متحقق» في إعدادات التحقق واحفظ الأول.');
  const unverified = guild.roles.cache.get(c.unverified_role);
  if (!unverified) throw new Error('رتبة «غير متحقق» مش موجودة (اتمسحت؟). اختار رتبة موجودة واحفظ.');
  const vIds = resolvedRoleIds(c);
  if (!vIds.length) throw new Error('حدد رتبة المتحقق في إعدادات التحقق واحفظ الأول.');
  const verified = guild.roles.cache.get(vIds[0]);
  if (!verified) throw new Error('رتبة المتحقق مش موجودة (اتمسحت؟). اختار رتبة موجودة واحفظ.');
  if (!c.channel) throw new Error('حدد روم لوحة التحقق في إعدادات التحقق واحفظ الأول.');
  const channel = guild.channels.cache.get(c.channel);
  if (!channel || !channel.isTextBased()) throw new Error('روم لوحة التحقق مش موجود أو مش روم كتابة.');

  const me = guild.members.me || (await guild.members.fetchMe().catch(() => null));
  if (!me) throw new Error('مقدرتش أجيب عضوية البوت في السيرفر.');
  const missing = [];
  if (!me.permissions.has(P.ManageChannels)) missing.push('Manage Channels (إدارة الرومات)');
  if (!me.permissions.has(P.ManageRoles)) missing.push('Manage Roles (إدارة الرتب)');
  if (missing.length) throw new Error(`البوت ناقصه صلاحيات: ${missing.join('، ')}. ضيفها من إعدادات السيرفر وجرّب تاني — متعملش أي تغيير.`);
  for (const [role, label] of [[unverified, 'غير متحقق'], [verified, 'المتحقق']]) {
    if (role.id === guild.id) throw new Error(`مينفعش رتبة ${label} تكون @everyone.`);
    if (role.managed) throw new Error(`رتبة ${label} «${role.name}» تابعة لبوت/تكامل ومينفعش تتستخدم.`);
    if (role.position >= me.roles.highest.position) throw new Error(`رتبة ${label} «${role.name}» أعلى من أو تساوي أعلى رتبة للبوت. ارفع رتبة البوت فوقها وجرّب تاني — متعملش أي تغيير.`);
    if (DANGEROUS.some((f) => role.permissions.has(f))) throw new Error(`رتبة ${label} «${role.name}» فيها صلاحيات إدارية خطرة ومينفعش تتستخدم في البوابة.`);
  }
  return { c, unverified, verified, channel };
}

function channelData(guild) {
  return [...guild.channels.cache.values()].map((ch) => ({
    id: ch.id,
    type: ch.type,
    overwrites: [...ch.permissionOverwrites.cache.values()].map((o) => ({
      id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString(),
    })),
  }));
}

async function applyEdits(guild, edits) {
  let ok = 0;
  const failed = [];
  for (const e of edits) {
    const ch = guild.channels.cache.get(e.channelId);
    if (!ch) continue;
    try {
      await ch.permissionOverwrites.set(e.overwrites.map((o) => ({ id: o.id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) })), 'M̷e̷G̷z̷: بوابة التحقق');
      ok++;
    } catch (err) { failed.push(`#${ch.name}: ${String(err?.message || err)}`); }
    await sleep(250); // تهدئة عشان حدود ديسكورد
  }
  return { ok, failed };
}

async function setup(client, cmd) {
  const guild = client.guilds.cache.get(cmd.guild_id);
  if (!guild) throw new Error('البوت مش في السيرفر ده');
  await ensure();
  const { c, unverified, verified, channel } = await precheck(guild);

  // تجهيز قديم؟ (الإصدار الأول أو تاني) — إعادة التجهيز بتتم تلقائيًا بأربع خطوات:
  // (أ) استرجاع لقطة التجهيز القديم بالحرف على ديسكورد، (ب) مسح حالة التجهيز القديمة،
  // (ج) تجهيز جديد كامل بالإعدادات الحالية من الداشبورد، (د) التقرير بـ «تم تحديث تجهيز البوابة».
  // مفيش رفض «معمول بالفعل»: أي ضغطة على «تجهيز» بعد تغيير الإعدادات بتحدّث البوابة فورًا.
  const { rows } = await db.q('SELECT snapshot, version FROM verify_gate_state WHERE guild_id=$1', [guild.id]);
  const existing = rows.length ? rows[0] : null;
  let updated = false;
  if (existing) {
    const oldSnapshot = typeof existing.snapshot === 'string' ? JSON.parse(existing.snapshot) : existing.snapshot;
    const back = await applyEdits(guild, gate.planRestore(oldSnapshot));
    if (back.failed.length) {
      // الاسترجاع نفسه فشل جزئيًا: منكمّلش على حالة ملخبطة — اللقطة القديمة لسه محفوظة زي ما هي
      throw new Error(`تعذّر تحديث التجهيز: استرجاع التجهيز القديم فشل في ${back.failed.length} روم (${back.failed.slice(0, 3).join('؛ ')}) — متعملش أي تغيير جديد، واللقطة القديمة محفوظة. راجع صلاحيات البوت وجرّب تاني.`);
    }
    updated = true;
  }

  // الخطة بتتحسب على حالة الرومات الحالية (بعد الاسترجاع لو حصل) عشان اللقطة الجديدة تسجّل الأصول الحقيقية
  const plan = gate.planSetup({
    channels: channelData(guild),
    verifyChannelId: channel.id,
    everyoneId: guild.id,
    unverifiedRoleId: unverified.id,
    verifiedRoleId: verified.id,
    keepAllowRoleIds: keepAllowRoleIds(guild, c),
  });
  if (!plan.stats.verifyFound) throw new Error('روم التحقق مش ظاهر في قايمة رومات السيرفر عند البوت.');

  // (ب) مسح حالة التجهيز القديمة — بيحصل هنا بس، بعد ما الخطة الجديدة اتحسبت بنجاح،
  // فأي فشل قبل النقطة دي بيسيب اللقطة القديمة سليمة وقابلة للاسترجاع/الإلغاء.
  if (updated) await db.q('DELETE FROM verify_gate_state WHERE guild_id=$1', [guild.id]);

  // اللقطة الجديدة (الأصول) بتتخزن قبل أي تعديل: لو حصل أي فشل في النص، الإلغاء يقدر يرجّع كل حاجة
  await db.q(`INSERT INTO verify_gate_state(guild_id,snapshot,version) VALUES($1,$2,2)
    ON CONFLICT (guild_id) DO UPDATE SET snapshot=EXCLUDED.snapshot, version=2, created_at=NOW()`,
    [guild.id, JSON.stringify(plan.snapshot)]);

  const { ok, failed } = await applyEdits(guild, plan.edits);

  const text = `${updated ? 'تم تحديث تجهيز البوابة 🔒' : 'اتجهزت بوابة التحقق 🔒 (الإصدار التاني)'}${updated ? `\n• كان فيه تجهيز قديم (إصدار ${existing.version || 1}): اترجعت صلاحياته الأصلية الأول واتمسحت حالته، وبعدين اتطبّق تجهيز جديد بالإعدادات الحالية` : ''}
• روم التحقق: <#${channel.id}> (اتفتح لـ <@&${unverified.id}> بس واتقفل عن @everyone)
• اتقفلت **${plan.stats.closed}** روم/كاتيجوري عامة عن @everyone واتفتحت برتبة المتحقق <@&${verified.id}> بس
• اتحجبت **${plan.stats.gated}** روم/كاتيجوري عن غير المتحققين (طبقة إضافية)
• **${plan.stats.privateSkipped}** روم خاصة أصلًا اتسابت زي ما هي — البوابة مكشفتهاش لحد
${plan.stats.leaksFixed ? `• اتحيّدت **${plan.stats.leaksFixed}** سماحات مشاهدة متعارضة من رتب تانية على رومات عامة (كانت هتسرّب البوابة) — وبتترجع مع إلغاء التجهيز\n` : ''}• اتظبطت صلاحيات **${ok}** روم بنجاح${failed.length ? `\n⚠️ فشل ${failed.length}: ${failed.slice(0, 5).join('؛ ')}` : ''}
الأعضاء الجداد هياخدوا رتبة «غير متحقق» تلقائيًا ومش هيشوفوا غير روم التحقق لحد ما يتحققوا — حتى لو معاهم رتب تانية.`;
  await logTo(guild, c, text);
  if (failed.length) throw new Error(`التجهيز اكتمل جزئيًا (${ok} روم نجحت، ${failed.length} فشلت). التفاصيل في روم سجل التحقق، و«إلغاء التجهيز» بيرجع الأصل.`);
  return text.split('\n')[0] + ` — ${ok} روم اتظبطت.`;
}

async function teardown(client, cmd) {
  const guild = client.guilds.cache.get(cmd.guild_id);
  if (!guild) throw new Error('البوت مش في السيرفر ده');
  await ensure();
  const { rows } = await db.q('SELECT snapshot FROM verify_gate_state WHERE guild_id=$1', [guild.id]);
  if (!rows.length) throw new Error('مفيش تجهيز بوابة محفوظ عشان يتلغي.');
  const me = guild.members.me || (await guild.members.fetchMe().catch(() => null));
  if (!me?.permissions.has(P.ManageChannels)) throw new Error('البوت ناقصه صلاحية Manage Channels (إدارة الرومات) — ضيفها وجرّب تاني. متعملش أي تغيير.');
  const snapshot = typeof rows[0].snapshot === 'string' ? JSON.parse(rows[0].snapshot) : rows[0].snapshot;
  const edits = gate.planRestore(snapshot);
  const { ok, failed } = await applyEdits(guild, edits);
  if (!failed.length) await db.q('DELETE FROM verify_gate_state WHERE guild_id=$1', [guild.id]);
  const c = await cfg.get(guild.id, 'verify').catch(() => ({}));
  const text = `اتلغى تجهيز بوابة التحقق ↩️ وصلاحيات **${ok}** روم رجعت زي ما كانت قبل التجهيز بالظبط.${failed.length ? `\n⚠️ فشل ${failed.length}: ${failed.slice(0, 5).join('؛ ')} — اللقطة لسه محفوظة، جرّب الإلغاء تاني.` : ''}`;
  await logTo(guild, c, text);
  if (failed.length) throw new Error(`الإلغاء اكتمل جزئيًا (${ok} نجحت، ${failed.length} فشلت) — اللقطة محفوظة، جرّب تاني.`);
  return text.split('\n')[0];
}

module.exports = {
  async init(client, register) {
    await ensure().catch((e) => console.error('[verifyGate] ensure', e.message));
    register('verify_gate_setup', async (c, cmd) => setup(client, cmd));
    register('verify_gate_teardown', async (c, cmd) => teardown(client, cmd));
  },
  _test: { precheck, resolvedRoleIds, keepAllowRoleIds },
};
