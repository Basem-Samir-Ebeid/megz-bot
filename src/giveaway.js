const db = require('./db');
const cfg = require('./config');
const msgs = require('./message');
const { embed } = require('./utils');

// ===== حدود موسّعة (كانت 20 فائز / 30 يوم) =====
const MAX_WINNERS = 100;
const MAX_DURATION_MS = 365 * 864e5;
const MAX_MINUTES = 365 * 1440;
const DEFAULT_BUTTON_LABEL = 'دخول / انسحاب';
const DEFAULT_EMOJI = '🎉';

const clampWinners = (n) => Math.max(1, Math.min(MAX_WINNERS, Math.floor(Number(n) || 1)));
const clampMinutes = (m) => Math.max(1, Math.min(MAX_MINUTES, Number(m) || 0));

// ===== سكيما كسولة: أعمدة السحوبات لكل-سحب + سجل الفائزين السابقين =====
let ensured = null;
function ensureSchema() {
  if (!ensured) {
    ensured = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS giveaway_entries (giveaway_id INTEGER, user_id TEXT, PRIMARY KEY (giveaway_id, user_id))`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS entry_mode TEXT DEFAULT 'button'`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS winners_list TEXT DEFAULT ''`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS cancelled BOOLEAN DEFAULT FALSE`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS required_roles JSONB DEFAULT '[]'::jsonb`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS forbidden_roles JSONB DEFAULT '[]'::jsonb`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS min_account_days INTEGER DEFAULT 0`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS button_label TEXT`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS button_emoji TEXT`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS previous_winners JSONB DEFAULT '[]'::jsonb`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS custom_start BOOLEAN DEFAULT FALSE`);
      await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS shown_count INTEGER DEFAULT -1`);
    })().catch((e) => { ensured = null; console.error('[giveaway] ensure', e.message); });
  }
  return ensured;
}

// ===== أدوات نقية (قابلة للاختبار) =====
const asIdList = (v) => {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === 'string') {
    try { const p = JSON.parse(v); if (Array.isArray(p)) return p.map(String).filter(Boolean); } catch { /* mentions/text */ }
    const mentions = [...v.matchAll(/<@!?(\d+)>/g)].map((m) => m[1]);
    if (mentions.length) return mentions;
    return [...v.matchAll(/\d{5,}/g)].map((m) => m[0]);
  }
  return [];
};

// كل الفائزين السابقين للسحب ده: من previous_winners، وباحتياطي من winners_list (منشنات نصية)
function parsePreviousWinners(g) {
  const out = new Set(asIdList(g?.previous_winners));
  for (const id of asIdList(g?.winners_list)) out.add(id);
  return [...out];
}

// إعدادات فعّالة: إعدادات السحب نفسه تتفوّق، والعام (داشبورد الخدمة) احتياطي
function effectiveSettings(g, gc = {}) {
  const perReq = asIdList(g?.required_roles);
  const perForbid = asIdList(g?.forbidden_roles);
  return {
    requiredRoles: perReq.length ? perReq : asIdList(gc.required_roles),
    forbiddenRoles: [...new Set([...perForbid, ...asIdList(gc.forbidden_roles)])],
    minAccountDays: Math.max(0, Number(g?.min_account_days) || Number(gc.min_account_days) || 0),
    buttonLabel: String(g?.button_label || gc.button_label || DEFAULT_BUTTON_LABEL).slice(0, 80),
    buttonEmoji: String(g?.button_emoji || gc.emoji || gc.button_emoji || DEFAULT_EMOJI).slice(0, 16),
    winChances: Array.isArray(gc.win_chances) ? gc.win_chances.filter((c) => c && c.role) : [],
  };
}

// member: { roleIds: string[], createdTimestamp: number } — null لو العضو مش موجود/ساب السيرفر
function checkEligibility(member, s, now = Date.now()) {
  if (!member) return { ok: false, reason: 'not_member', msg: 'العضو مش موجود في السيرفر' };
  const roles = member.roleIds || [];
  if ((s.forbiddenRoles || []).some((r) => roles.includes(r))) return { ok: false, reason: 'forbidden_role', msg: 'عندك رتبة ممنوعة من السحب ده' };
  if ((s.requiredRoles || []).length && !s.requiredRoles.some((r) => roles.includes(r))) return { ok: false, reason: 'required_role', msg: 'مش عندك الرتبة المطلوبة للمشاركة' };
  if (s.minAccountDays > 0 && now - (member.createdTimestamp || 0) < s.minAccountDays * 864e5) return { ok: false, reason: 'account_age', msg: `حسابك أحدث من الحد الأدنى (${s.minAccountDays} يوم)` };
  return { ok: true };
}

// وزن العضو من win_chances: أعلى نسبة مطابقة، والأرضية 1 (نفس دلالة الكود الأصلي: percent/10)
function weightOf(roleIds, chances) {
  let w = 1;
  for (const c of chances || []) if ((roleIds || []).includes(String(c.role))) w = Math.max(w, Number(c.percent) / 10 || 1);
  return w;
}

function pick(pool, n, rng = Math.random) {
  const arr = [...new Set(pool)], out = [];
  const count = Math.min(Math.max(0, Math.floor(n) || 0), arr.length);
  while (out.length < count) out.push(arr.splice(Math.floor(rng() * arr.length), 1)[0]);
  return out;
}

function weightedPickIds(ids, n, weightFn, rng = Math.random) {
  const pool = [...new Set(ids)], out = [];
  const count = Math.min(Math.max(0, Math.floor(n) || 0), pool.length);
  while (out.length < count && pool.length) {
    const weights = pool.map((id) => Math.max(0, Number(weightFn(id)) || 0));
    const total = weights.reduce((a, b) => a + b, 0);
    if (!(total > 0)) { out.push(...pick(pool, count - out.length, rng)); break; }
    let r = rng() * total, k = 0;
    for (; k < pool.length - 1; k++) { r -= weights[k]; if (r <= 0) break; }
    out.push(pool.splice(k, 1)[0]);
  }
  return out;
}

// اختيار فائزين: بيستبعد السابقين دايمًا، وبيحترم العدد المطلوب أو المتاح أيهما أقل
function selectWinners(ids, n, { exclude = [], weightFn = null, rng = Math.random } = {}) {
  const skip = new Set(exclude.map(String));
  const eligible = [...new Set((ids || []).map(String))].filter((id) => !skip.has(id));
  const requested = Math.max(0, Math.floor(Number(n) || 0));
  const winners = weightFn ? weightedPickIds(eligible, requested, weightFn, rng) : pick(eligible, requested, rng);
  return { winners, eligible, requested, shortage: winners.length < requested };
}

// تنسيق مدة بالعربي: «يومان و 3 ساعات و 15 دقيقة» (حتى 3 وحدات، الأكبر أولًا)
function formatDuration(ms) {
  let s = Math.floor((Number(ms) || 0) / 1000);
  if (s <= 0) return 'أقل من ثانية';
  const units = [
    [86400, 'يوم', 'يومان', 'أيام', 'يوم'],
    [3600, 'ساعة', 'ساعتان', 'ساعات', 'ساعة'],
    [60, 'دقيقة', 'دقيقتان', 'دقائق', 'دقيقة'],
    [1, 'ثانية', 'ثانيتان', 'ثوانٍ', 'ثانية'],
  ];
  const parts = [];
  for (const [sec, one, two, few, many] of units) {
    const n = Math.floor(s / sec);
    if (!n) continue;
    s -= n * sec;
    parts.push(n === 1 ? one : n === 2 ? two : `${n} ${n <= 10 ? few : many}`);
    if (parts.length >= 3) break;
  }
  return parts.join(' و ');
}

// متغيرات رسالة بدء السحب (start_msg) — مصدر واحد بيستخدمه السلاش والداشبورد.
// فيها duration + أسماء عربية بديلة عشان القوالب اللي صاحب السيرفر كاتب فيها [مدة المسابقة] تشتغل زي ما هي.
function startMessageVars({ prize, winners, hoster, durationMs, endsAt, buttonEmoji, participants = 0 } = {}) {
  const dur = formatDuration(durationMs);
  const ts = endsAt ? Math.floor(new Date(endsAt).getTime() / 1000) : null;
  return {
    prize, winners, hoster, participants,
    starEmoji: buttonEmoji,
    endsAt: ts ? `<t:${ts}:R>` : '',
    endsAtFull: ts ? `<t:${ts}:F>` : '',
    duration: dur,
    minutes: Math.max(0, Math.round((Number(durationMs) || 0) / 60000)),
    'مدة المسابقة': dur, 'مدة السحب': dur, 'المدة': dur,
  };
}

// متغيرات رسالة انتهاء السحب (end_msg) — مصدر واحد لرسالة الإعلان عن النتيجة.
// فيها المتغيرات اللاتينية الموثقة في الداشبورد (prize/winners/winnersCount/starEmoji)
// + بدائل عربية بنفس المعنى، عشان القوالب اللي صاحب السيرفر كاتب فيها [اسم الجائزة]
// و[أسماء الفائزين] تشتغل زي ما هي بدل ما تطلع خام.
// ولو مفيش فائزين خالص، قيمة الفائزين بتبقى «لا يوجد فائز» (نص ثابت بيطلب المالك).
function endMessageVars({ prize, winnersText, winnersCount } = {}) {
  const count = Math.max(0, Math.floor(Number(winnersCount) || 0));
  const w = count > 0 ? String(winnersText ?? '') : 'لا يوجد فائز';
  return {
    prize, winners: w, winnersCount: count, starEmoji: '🎉',
    'اسم الجائزة': prize, 'الجائزة': prize,
    'أسماء الفائزين': w, 'أسماء الفائزون': w, 'الفائزين': w, 'الفائزون': w,
    'عدد الفائزين': count, 'عدد الفائزون': count, 'عددهم': count,
    'إيموجي': '🎉', 'الإيموجي': '🎉',
  };
}

// ===== إمبيد السحب (فيه عدّاد مشاركين حي) =====
function counterLine(count) { return `👥 المشاركين: **${Math.max(0, Number(count) || 0)}**`; }

function giveawayEmbed(g, { count = 0, ended = false, winnersText = null } = {}) {
  const endsTs = g.ends_at ? Math.floor(new Date(g.ends_at).getTime() / 1000) : null;
  const lines = [`🎁 **${g.prize}**`];
  if (ended) lines.push(`🏆 الفائزين: ${winnersText || 'مفيش مشاركين'}`);
  else if (endsTs) lines.push(`⏰ ينتهي: <t:${endsTs}:R>`);
  lines.push(`🏆 عدد الفائزين: ${clampWinners(g.winners)}`, counterLine(count));
  if (!ended) lines.push('', g.entry_mode === 'reaction' ? 'اضغط الريأكشن تحت الرسالة عشان تشارك!' : 'اضغط الزر عشان تشارك!');
  return embed(lines.join('\n'), ended ? '🎉 انتهى السحب' : '🎉 سحب جديد').setFooter({ text: `ID: ${g.id}` });
}

// تحديث عدّاد المشاركين في رسالة السحب (بيتخطى الرسائل المخصصة من الداشبورد عشان ميبوّظش شكلها)
async function refreshCounter(client, g, knownCount = null) {
  if (!g || g.ended || g.custom_start || !g.message_id) return false;
  await ensureSchema();
  const count = knownCount !== null ? knownCount
    : Number((await db.q('SELECT COUNT(*)::int AS c FROM giveaway_entries WHERE giveaway_id=$1', [g.id])).rows[0]?.c || 0);
  if (Number(g.shown_count) === count) return false;
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  const msg = ch && await ch.messages.fetch(g.message_id).catch(() => null);
  if (!msg) return false;
  await msg.edit({ embeds: [giveawayEmbed(g, { count })], components: msg.components || [] }).catch(() => {});
  await db.q('UPDATE giveaways SET shown_count=$2 WHERE id=$1', [g.id, count]).catch(() => {});
  g.shown_count = count;
  return true;
}

// ===== جلب الأعضاء وتصفية المؤهلين =====
async function resolveMember(client, guild, uid) {
  if (!guild) return null;
  const cached = guild.members?.cache?.get?.(uid);
  const m = cached || await guild.members.fetch(uid).catch(() => null);
  if (!m) return null;
  return { roleIds: [...(m.roles?.cache?.keys?.() || [])], createdTimestamp: m.user?.createdTimestamp || 0, raw: m };
}

async function eligibleEntrants(client, g, gc, ids) {
  const s = effectiveSettings(g, gc);
  const needsMember = s.requiredRoles.length || s.forbiddenRoles.length || s.minAccountDays > 0 || s.winChances.length;
  if (!needsMember) return { eligible: [...new Set(ids.map(String))], s, weightFn: null, rejected: [] };
  const guild = client.guilds.cache.get(g.guild_id);
  const eligible = [], rejected = [], weights = new Map();
  for (const uid of [...new Set(ids.map(String))]) {
    const member = await resolveMember(client, guild, uid);
    const chk = checkEligibility(member, s);
    if (!chk.ok) { rejected.push({ user_id: uid, reason: chk.reason }); continue; }
    eligible.push(uid);
    weights.set(uid, weightOf(member.roleIds, s.winChances));
  }
  return { eligible, s, rejected, weightFn: s.winChances.length ? (id) => weights.get(id) || 1 : null };
}

async function entryIds(giveawayId) {
  const { rows } = await db.q('SELECT user_id FROM giveaway_entries WHERE giveaway_id=$1', [giveawayId]);
  return rows.map((r) => String(r.user_id));
}

async function persistWinners(g, allWinners) {
  const mentions = allWinners.map((w) => `<@${w}>`).join(' ');
  await db.q('UPDATE giveaways SET previous_winners=$2::jsonb, winners_list=$3 WHERE id=$1',
    [g.id, JSON.stringify(allWinners), mentions.slice(0, 500)]).catch(() => {});
  g.previous_winners = allWinners;
  g.winners_list = mentions;
}

async function dmWinners(client, gc, g, winners, winnersText) {
  if (!(gc.dm_winners || !msgs.isEmpty(gc.winner_msg))) return;
  for (const w of winners) {
    client.users.fetch(w).then((u) => u.send(msgs.build(gc.winner_msg, { user: `<@${w}>`, userName: u.username, prize: g.prize, winners: winnersText, 'اسم الجائزة': g.prize, 'الجائزة': g.prize, 'أسماء الفائزين': winnersText, 'الفائز': `<@${w}>` }) || `🎉 كسبت **${g.prize}**!`)).catch(() => {});
  }
}

// ===== إنهاء السحب =====
async function endGiveaway(client, g) {
  await ensureSchema();
  const gc = await cfg.get(g.guild_id, 'giveaways');
  const ids = await entryIds(g.id);
  const previous = parsePreviousWinners(g);
  const { eligible, weightFn, rejected } = await eligibleEntrants(client, g, gc, ids);
  const { winners, shortage } = selectWinners(eligible, clampWinners(g.winners), { exclude: previous, weightFn });
  await db.q('UPDATE giveaways SET ended=TRUE WHERE id=$1', [g.id]);
  const allWinners = [...previous, ...winners];
  if (winners.length) await persistWinners(g, allWinners);

  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  if (!ch) return winners;
  const text = winners.length ? winners.map((w) => `<@${w}>`).join('، ') : 'مفيش مشاركين مؤهلين';
  const msg = await ch.messages.fetch(g.message_id).catch(() => null);
  if (msg) {
    await msg.edit({ embeds: [giveawayEmbed(g, { count: ids.length, ended: true, winnersText: text })], components: [] }).catch(() => {});
  }
  let note = '';
  if (shortage && winners.length) note = `\n⚠️ عدد المشاركين المؤهلين (${eligible.length}) أقل من عدد الفائزين المطلوب (${clampWinners(g.winners)})، فتم اختيارهم كلهم.`;
  else if (!winners.length && ids.length) note = `\n⚠️ كان فيه ${ids.length} مشارك لكن محدش فيهم مؤهل (رتب مطلوبة/ممنوعة أو حد أدنى لعمر الحساب)${rejected.length ? ` — مستبعدين: ${rejected.length}` : ''}.`;
  // القالب المخصص بيتبنى دايمًا (حتى من غير فائزين: [أسماء الفائزين] بتطلع «لا يوجد فائز»)،
  // ولو القالب فاضي أصلًا build بترجع null فبيتنشر الإعلان الافتراضي تحت زي ما هو.
  const custom = msgs.build(gc.end_msg, endMessageVars({ prize: g.prize, winnersText: text, winnersCount: winners.length }));
  await ch.send(custom || {
    content: (winners.length ? `🎉 مبروك ${text}! كسبتوا **${g.prize}**` : `😢 السحب على **${g.prize}** انتهى من غير فائزين.`) + note,
    allowedMentions: { parse: ['users'] },
  }).catch(() => {});
  await dmWinners(client, gc, g, winners, text);
  return winners;
}

// ===== إعادة السحب: فائزين جداد تمامًا، السابقين مستبعدين دايمًا =====
async function reroll(client, g, count = 1) {
  await ensureSchema();
  const gc = await cfg.get(g.guild_id, 'giveaways');
  const ids = await entryIds(g.id);
  const previous = parsePreviousWinners(g);
  const { eligible, weightFn } = await eligibleEntrants(client, g, gc, ids);
  const { winners, shortage } = selectWinners(eligible, clampWinners(count), { exclude: previous, weightFn });
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  if (!winners.length) {
    if (ch) await ch.send(ids.length
      ? `⚠️ مفيش مشاركين مؤهلين متبقيين لإعادة السحب على **${g.prize}** — كل المؤهلين كسبوا قبل كده أو مش مستوفين الشروط.`
      : '⚠️ مفيش مشاركين في السحب ده أصلًا، فمش هينفع إعادة سحب.').catch(() => {});
    return [];
  }
  await persistWinners(g, [...previous, ...winners]);
  const text = winners.map((w) => `<@${w}>`).join('، ');
  if (ch) {
    await ch.send(`🔄 ${winners.length > 1 ? 'فائزين جداد' : 'فائز جديد'}: ${text} — مبروك على **${g.prize}**!${shortage ? `\n⚠️ دول كل المؤهلين المتبقيين (${winners.length}).` : ''}`, { allowedMentions: { parse: ['users'] } }).catch(() => {});
    const msg = await ch.messages.fetch(g.message_id).catch(() => null);
    if (msg && !g.custom_start) {
      const allText = [...previous, ...winners].map((w) => `<@${w}>`).join('، ');
      await msg.edit({ embeds: [giveawayEmbed(g, { count: ids.length, ended: true, winnersText: allText })], components: [] }).catch(() => {});
    }
  }
  await dmWinners(client, gc, g, winners, text);
  return winners;
}

module.exports = {
  endGiveaway, reroll, refreshCounter, ensureSchema, giveawayEmbed, counterLine, effectiveSettings,
  checkEligibility, formatDuration, startMessageVars, endMessageVars,
  MAX_WINNERS, MAX_DURATION_MS, MAX_MINUTES, DEFAULT_BUTTON_LABEL, DEFAULT_EMOJI,
  // أدوات نقية للاختبارات
  _pure: { pick, weightedPickIds, selectWinners, checkEligibility, effectiveSettings, parsePreviousWinners, asIdList, weightOf, clampWinners, clampMinutes, formatDuration, startMessageVars, endMessageVars },
};
