// أحداث التحقق عبر الويب: زر اللوحة (vfy:web) + سويب نتائج الداشبورد كل دقيقة.
// بيشتغل بس لو خدمة verify مفعّلة و web_enabled=true في إعداداتها. مقفول افتراضيًا.
// ملحوظة تكامل: لوحة التحقق الحالية (events/verify.js) بتنشر زر vfy:go بس؛
// عشان زر «التحقق عبر الويب» يظهر في اللوحة لازم تضيفه هناك لما web_enabled —
// الخطوات الدقيقة في INTEGRATION.md. الأمر /verify-web بيشتغل من غير تعديل اللوحة.
const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');
const wv = require('../webverify');

const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageMessages, P.MentionEveryone, P.ModerateMembers];

async function webCfg(guild) {
  const c = await cfg.get(guild.id, 'verify');
  if (!c.enabled || !c.web_enabled) return null;
  if (!(await access.ok(guild.id, 'verify').catch(() => true))) return null;
  return c;
}

function resolvedRoleIds(c) {
  const ids = [c.verified_role, ...(Array.isArray(c.verified_roles) ? c.verified_roles : [])];
  return [...new Set(ids.filter((x) => typeof x === 'string' && x))];
}

function roleProblem(guild, role) {
  if (!role) return 'الرتبة مش موجودة (اتمسحت؟)';
  const me = guild.members.me;
  if (role.id === guild.id) return 'مينفعش تستخدم رتبة @everyone.';
  if (role.managed) return `الرتبة «${role.name}» تابعة لبوت/تكامل ومينفعش تتدّي.`;
  if (!me?.permissions.has(P.ManageRoles)) return 'البوت معندوش صلاحية Manage Roles.';
  if (role.position >= me.roles.highest.position) return `رتبة «${role.name}» أعلى من أو تساوي أعلى رتبة للبوت.`;
  if (DANGEROUS.some((f) => role.permissions.has(f))) return `رتبة «${role.name}» فيها صلاحيات إدارية خطرة.`;
  return null;
}

async function logTo(guild, c, text, title = '🌐 التحقق عبر الويب') {
  const chId = c.web_review_channel || c.log_channel;
  const ch = chId && guild.channels.cache.get(chId);
  if (ch?.isTextBased()) await ch.send({ embeds: [embed(text, title)], allowedMentions: { parse: [] } }).catch(() => {});
}

// إصدار رابط تحقق ويب لعضو وبعته (بيتستخدم من الزر والأمر).
// بيرجع {url} أو {error: '...' رسالة عربي للمستخدم}
async function issueFor(member, c) {
  if (resolvedRoleIds(c)[0] && member.roles.cache.has(resolvedRoleIds(c)[0])) return { error: 'إنت متحقق بالفعل ✅' };
  const minDays = Number(c.min_account_days) || 0;
  if (minDays > 0 && (Date.now() - member.user.createdTimestamp) / 864e5 < minDays) {
    return { error: `حسابك جديد، لازم يكون عمره ${minDays} يوم على الأقل.` };
  }
  try {
    const { url, expiresMinutes } = await wv.issueToken(member.guild.id, member.id, c.web_token_ttl_minutes);
    return { url, expiresMinutes };
  } catch (e) { console.error('[webverify] issue:', e.message); return { error: 'مقدرتش أعمل رابط التحقق دلوقتي، حاول تاني بعد شوية.' }; }
}

async function sendLink(i, c) {
  const r = await issueFor(i.member, c);
  if (r.error) return i.reply({ content: r.error, ephemeral: true }).catch(() => {});
  const text = `🌐 **التحقق عبر الويب — ${i.guild.name}**\nافتح الرابط ده وكمل التحقق من المتصفح (لازم تكون مسجل دخول في الداشبورد بنفس حساب Discord):\n${r.url}\n⏰ الرابط صالح لمدة **${r.expiresMinutes} دقيقة** وبيشتغل مرة واحدة بس.`;
  // DM الأول (خصوصية)، ولو مقفولة بنعرض الرابط بشكل مؤقت (ephemeral) في نفس الروم
  try { await i.user.send({ embeds: [embed(text, '🌐 التحقق عبر الويب')] }); return i.reply({ content: 'بعتّلك رابط التحقق عبر الويب في الخاص 📩', ephemeral: true }); }
  catch { return i.reply({ content: text, ephemeral: true }); }
}

async function onInteraction(i) {
  if (!i.isButton() || i.customId !== 'vfy:web') return;
  if (!i.guild || !i.member) return;
  const c = await webCfg(i.guild);
  if (!c) return i.reply({ content: 'التحقق عبر الويب مش مفعّل في السيرفر ده.', ephemeral: true }).catch(() => {});
  return sendLink(i, c);
}

// ---------- سويب النتائج: منح الرتب أو تحويل لمراجعة يدوية ----------
async function grantWeb(member, c) {
  const guild = member.guild;
  const ids = resolvedRoleIds(c);
  if (!ids.length) return { error: 'config' };
  const primary = guild.roles.cache.get(ids[0]);
  const prob = roleProblem(guild, primary);
  if (prob) return { error: 'role', prob };
  try {
    await member.roles.add(primary, 'M̷e̷G̷z̷: عدّى التحقق عبر الويب');
    for (const id of ids.slice(1)) {
      const r = guild.roles.cache.get(id);
      if (!roleProblem(guild, r)) await member.roles.add(r, 'M̷e̷G̷z̷: عدّى التحقق عبر الويب').catch(() => {});
    }
    if (c.unverified_role && member.roles.cache.has(c.unverified_role)) {
      await member.roles.remove(c.unverified_role, 'M̷e̷G̷z̷: اتحقق عبر الويب').catch(() => {});
    }
  } catch (e) { return { error: 'add', prob: String(e?.message || e) }; }
  // إنهاء مهلة التحقق لو شغالة (نفس جدول verify_deadline بتاع events/verify.js)
  await db.q('DELETE FROM verify_deadline WHERE guild_id=$1 AND user_id=$2', [guild.id, member.id]).catch(() => {});
  await db.q('INSERT INTO verify_events(guild_id,user_id,event,mode) VALUES($1,$2,$3,$4)',
    [guild.id, member.id, 'completed', 'web']).catch(() => {});
  return { ok: true };
}

async function sweepResults(client) {
  const rows = await wv.pendingResults(50);
  if (!rows.length) return;
  const cfgCache = new Map();
  for (const row of rows) {
    const guild = client.guilds.cache.get(row.guild_id);
    if (!guild) { await wv.markProcessed(row.id, 'gone'); continue; }
    if (!cfgCache.has(guild.id)) cfgCache.set(guild.id, await webCfg(guild).catch(() => null));
    const c = cfgCache.get(guild.id);
    if (!c) continue; // الخدمة اتقفلت: سيب النتيجة لحد ما تتفتح تاني (أو التنضيف الدوري يشيلها)
    const member = await guild.members.fetch(row.user_id).catch(() => null);
    if (!member) { await wv.markProcessed(row.id, 'gone'); continue; }
    const threshold = c.web_score_threshold;
    if (wv.decision(row.score, threshold) === 'grant') {
      const r = await grantWeb(member, c);
      if (r.ok) {
        await wv.markProcessed(row.id, 'granted');
        await logTo(guild, c, `✅ <@${row.user_id}> اتحقق عبر الويب (الدرجة: **${row.score}**) وأخد رتب التحقق.`);
        await member.send({ embeds: [embed(`تم التحقق بنجاح في سيرفر **${guild.name}** ✅ أهلاً بيك!`, '🌐 التحقق عبر الويب')] }).catch(() => {});
      } else {
        // مشكلة رتب/إعدادات: متعلمش النتيجة عشان تتعاد المحاولة بعد الإصلاح، وبلّغ في السجل مرة
        console.error('[webverify] grant failed', guild.id, row.user_id, r.prob || r.error);
        await logTo(guild, c, `⚠️ <@${row.user_id}> عدّى فحص الويب (الدرجة: **${row.score}**) بس مقدرتش أدّيله الرتب: ${r.prob || r.error}. راجع إعدادات رتب التحقق.`);
      }
    } else {
      await wv.markProcessed(row.id, 'review');
      await db.q('INSERT INTO verify_events(guild_id,user_id,event,mode) VALUES($1,$2,$3,$4)',
        [guild.id, row.user_id, 'failed', 'web']).catch(() => {});
      const flags = Array.isArray(row.flags) ? row.flags.join('، ') : '';
      await logTo(guild, c,
        `🔎 **مراجعة يدوية مطلوبة**\nالعضو: <@${row.user_id}>\nالدرجة: **${row.score}** (الحد: ${Number(threshold) || wv.DEFAULT_THRESHOLD})\nالأعلام: ${flags || '—'}\nراجع العضو يدويًا، ولو تمام ادّيله رتبة التحقق بنفسك.`,
        '🔎 مراجعة تحقق ويب');
      await member.send({ embeds: [embed(`فحص التحقق عبر الويب في سيرفر **${guild.name}** محتاج مراجعة يدوية من الإدارة. استنى قرارهم أو كلّمهم.`, '🌐 التحقق عبر الويب')] }).catch(() => {});
    }
  }
}

async function onReady(client) {
  await wv.init();
  const run = async () => {
    await sweepResults(client).catch((e) => console.error('[webverify] sweep:', e.message));
    await wv.cleanup().catch(() => {});
  };
  run();
  setInterval(run, 60000).unref();
}

const events = [
  { name: Events.ClientReady, once: true, execute: onReady },
  { name: Events.InteractionCreate, execute: onInteraction },
];
events._test = { webCfg, resolvedRoleIds, roleProblem, grantWeb, sweepResults, issueFor };
module.exports = events;
module.exports.issueFor = issueFor;
module.exports.webCfg = webCfg;
