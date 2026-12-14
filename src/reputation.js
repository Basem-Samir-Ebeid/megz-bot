// ⭐ نظام السمعة (Reputation) — خدمة جديدة 'reputation'
// - /rep give: نقطة سمعة لعضو، بكولداون قابل للضبط (افتراضي 12 ساعة) + حد يومي (daily_cap).
// - كشف الشكر: رسائل «شكرًا/شكرا/thanks @عضو» بتدي Rep تلقائيًا لو مفعّلة (نفس الكولداون + نفس الحد اليومي = anti-farm).
// - ممنوع: Rep لنفسك أو لبوت.
// الجداول (إنشاء كسول زي levels/activity):
// - reputation_points(guild_id, user_id, points, received_count, given_count, last_received_at)
// - reputation_giver_state(guild_id, user_id, last_given_at, last_thanks_at, day, day_count) — حالة المانح (كولداون + عدّاد يومي)
// - reputation_log(id, guild_id, from_id, to_id, points, reason, source, created_at)
// deps قابلة للحقن للاختبارات زي cards.js: { q, withTransaction }.
const db = require('./db');
const cfg = require('./config');

// إضافة DEFAULTS من غير تعديل config.js (نفس نمط features/econitems.js) —
// سطر config.js الرسمي موثّق في INTEGRATION.md.
cfg.DEFAULTS.reputation = {
  enabled: true, cooldown_hours: 12, thanks_detection: true, thanks_cooldown_hours: 12,
  daily_cap: 3, points_per_rep: 1, log_channel: null, global_card_enabled: true,
  // اسم/إيموجي قابلين للتغيير لكل سيرفر (منفصلين تمامًا عن XP والعملات)
  name: 'سمعة', emoji: '⭐',
};
const DEFAULT_CFG = cfg.DEFAULTS.reputation;

const HOUR = 36e5;
const D = (deps) => ({ q: deps?.q || db.q, tx: deps?.withTransaction || db.withTransaction });
const dayKeyOf = (nowMs) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(nowMs));

// ---------- نقية (pure) ----------
const normAr = (s) => String(s || '').toLowerCase().replace(/[ً-ٰٟ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
// كشف الشكر: لازم كلمة شكر + منشن لشخص غير الكاتب (المنشنات بتتوفر من طبقة الحدث).
const THANKS_RE = /(شكرا|مشكور|تسلم|متشكر|جزاك الله|thanks|thank you|thx|tyvm)/;
function detectThanks(content, mentionedIds, authorId) {
  if (!THANKS_RE.test(normAr(content))) return null;
  const target = (mentionedIds || []).find((id) => id && id !== authorId);
  return target || null;
}
// قرار المنح النقي: state = {lastGivenAt, lastThanksAt, day, dayCount} أو null
function canGive(state, { source = 'command', cooldownHours = 12, thanksCooldownHours = 12, dailyCap = 3, now = Date.now() } = {}) {
  const cdMs = Math.max(0, Number(source === 'thanks' ? thanksCooldownHours : cooldownHours) || 0) * HOUR;
  const last = state ? Number(source === 'thanks' ? state.lastThanksAt : state.lastGivenAt) || 0 : 0;
  if (last && now - last < cdMs) return { ok: false, reason: 'cooldown', waitMs: last + cdMs - now };
  const cap = Math.max(0, Math.floor(Number(dailyCap) || 0));
  const todayCount = state && state.day === dayKeyOf(now) ? Number(state.dayCount) || 0 : 0;
  if (cap > 0 && todayCount >= cap) return { ok: false, reason: 'daily_cap', waitMs: 0 };
  return { ok: true };
}
function validateGive({ fromId, toId, toIsBot }) {
  if (!toId) return 'no_target';
  if (fromId === toId) return 'self';
  if (toIsBot) return 'bot';
  return null;
}

// ---------- قاعدة البيانات ----------
let ensured = null;
async function ensure(q = db.q) {
  if (ensured) return ensured;
  ensured = (async () => {
    await q(`CREATE TABLE IF NOT EXISTS reputation_points (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, points INTEGER NOT NULL DEFAULT 0,
      received_count INTEGER NOT NULL DEFAULT 0, given_count INTEGER NOT NULL DEFAULT 0,
      last_received_at TIMESTAMPTZ, PRIMARY KEY (guild_id, user_id))`);
    await q(`CREATE TABLE IF NOT EXISTS reputation_giver_state (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, last_given_at TIMESTAMPTZ, last_thanks_at TIMESTAMPTZ,
      day DATE, day_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id))`);
    await q(`CREATE TABLE IF NOT EXISTS reputation_log (
      id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, from_id TEXT, to_id TEXT NOT NULL,
      points INTEGER NOT NULL DEFAULT 1, reason TEXT DEFAULT '', source TEXT NOT NULL DEFAULT 'command',
      created_at TIMESTAMPTZ DEFAULT NOW())`);
    await q(`CREATE INDEX IF NOT EXISTS reputation_points_guild_idx ON reputation_points (guild_id, points DESC)`).catch(() => {});
    await q(`CREATE INDEX IF NOT EXISTS reputation_points_user_idx ON reputation_points (user_id)`).catch(() => {});
  })().catch((e) => { ensured = null; throw e; });
  return ensured;
}

async function getCfg(gid) {
  const c = await cfg.get(gid, 'reputation').catch(() => ({}));
  return { ...DEFAULT_CFG, ...(c || {}) };
}

// pg بيرجع DATE كـ Date object — بنحوّله لـ YYYY-MM-DD بمكونات التاريخ المحلية
const fmtDay = (v) => {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const d = new Date(v);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const rowToState = (r) => (r ? {
  lastGivenAt: r.last_given_at ? new Date(r.last_given_at).getTime() : 0,
  lastThanksAt: r.last_thanks_at ? new Date(r.last_thanks_at).getTime() : 0,
  day: fmtDay(r.day),
  dayCount: Number(r.day_count) || 0,
} : null);

// منح Rep: كل شيء في معاملة واحدة — فحص الكولداون/الحد على صف المانح (FOR UPDATE)،
// ثم تحديث نقاط المستقبِل + حالة المانح + سطر السجل. reason/source: 'command' | 'thanks'.
// opts.now قابل للحقن للاختبارات.
async function giveRep(deps, gid, fromId, toId, { reason = '', source = 'command', conf = null, now = Date.now(), toIsBot = false } = {}) {
  const { q, tx } = D(deps); await ensure(q);
  const bad = validateGive({ fromId, toId, toIsBot });
  if (bad) return { ok: false, reason: bad };
  const c = conf || (deps?.conf) || DEFAULT_CFG;
  if (c.enabled === false) return { ok: false, reason: 'disabled' };
  const pts = Math.max(1, Math.floor(Number(c.points_per_rep) || 1));
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    await cq('INSERT INTO reputation_giver_state(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, fromId]);
    const { rows } = await cq('SELECT * FROM reputation_giver_state WHERE guild_id=$1 AND user_id=$2 FOR UPDATE', [gid, fromId]);
    const st = rowToState(rows[0]);
    const verdict = canGive(st, { source, cooldownHours: c.cooldown_hours, thanksCooldownHours: c.thanks_cooldown_hours ?? c.cooldown_hours, dailyCap: c.daily_cap, now });
    if (!verdict.ok) return verdict;
    const nowIso = new Date(now).toISOString();
    const today = dayKeyOf(now);
    const newCount = (st && st.day === today ? st.dayCount : 0) + 1;
    if (source === 'thanks') await cq('UPDATE reputation_giver_state SET last_thanks_at=$3, day=$4, day_count=$5 WHERE guild_id=$1 AND user_id=$2', [gid, fromId, nowIso, today, newCount]);
    else await cq('UPDATE reputation_giver_state SET last_given_at=$3, day=$4, day_count=$5 WHERE guild_id=$1 AND user_id=$2', [gid, fromId, nowIso, today, newCount]);
    await cq('INSERT INTO reputation_points(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, toId]);
    await cq('UPDATE reputation_points SET points=points+$3, received_count=received_count+1, last_received_at=$4 WHERE guild_id=$1 AND user_id=$2', [gid, toId, pts, nowIso]);
    await cq('INSERT INTO reputation_points(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, fromId]);
    await cq('UPDATE reputation_points SET given_count=given_count+1 WHERE guild_id=$1 AND user_id=$2', [gid, fromId]);
    await cq('INSERT INTO reputation_log(guild_id,from_id,to_id,points,reason,source) VALUES($1,$2,$3,$4,$5,$6)', [gid, fromId, toId, pts, String(reason || '').slice(0, 300), source]);
    const prof = await cq('SELECT points FROM reputation_points WHERE guild_id=$1 AND user_id=$2', [gid, toId]);
    return { ok: true, points: pts, total: Number(prof.rows[0]?.points) || 0 };
  });
}

async function profile(deps, gid, uid) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT * FROM reputation_points WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  const r = rows[0];
  const base = r ? { points: Number(r.points) || 0, received: Number(r.received_count) || 0, given: Number(r.given_count) || 0 } : { points: 0, received: 0, given: 0 };
  const { rows: rk } = await q('SELECT COUNT(*)::int+1 AS r FROM reputation_points WHERE guild_id=$1 AND points>$2', [gid, base.points]);
  return { ...base, rank: base.points > 0 ? Number(rk[0]?.r) || 1 : null };
}

async function top(deps, gid, limit = 10) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT user_id, points FROM reputation_points WHERE guild_id=$1 AND points>0 ORDER BY points DESC, user_id LIMIT $2', [gid, limit]);
  return rows.map((r) => ({ user_id: r.user_id, points: Number(r.points) || 0 }));
}

// الإجمالي العالمي: مجموع نقاط العضو عبر كل السيرفرات (قراءة فقط — مفيش دمج اقتصادات)
async function globalTotal(deps, uid) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT COALESCE(SUM(points),0)::bigint AS total, COUNT(*)::int AS guilds FROM reputation_points WHERE user_id=$1 AND points>0', [uid]);
  return { total: Number(rows[0]?.total) || 0, guilds: Number(rows[0]?.guilds) || 0 };
}

// تعديل إداري: mode set|add|remove — بيتسجل في السجل بـ source='admin' ومن غير كولداون
async function adminAdjust(deps, gid, uid, { mode, amount }) {
  const { q } = D(deps); await ensure(q);
  const amt = Math.floor(Number(amount) || 0);
  await q('INSERT INTO reputation_points(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
  if (mode === 'set') await q('UPDATE reputation_points SET points=$3 WHERE guild_id=$1 AND user_id=$2', [gid, uid, Math.max(0, amt)]);
  else if (mode === 'add') await q('UPDATE reputation_points SET points=points+$3 WHERE guild_id=$1 AND user_id=$2', [gid, uid, Math.abs(amt)]);
  else if (mode === 'remove') await q('UPDATE reputation_points SET points=GREATEST(0, points-$3) WHERE guild_id=$1 AND user_id=$2', [gid, uid, Math.abs(amt)]);
  else throw new Error('invalid mode');
  await q('INSERT INTO reputation_log(guild_id,from_id,to_id,points,reason,source) VALUES($1,$2,$3,$4,$5,$6)',
    [gid, null, uid, mode === 'remove' ? -Math.abs(amt) : amt, `admin:${mode}`, 'admin']);
  const p = await profile(deps, gid, uid);
  return p.points;
}

// تسمية العرض من الإعدادات (تنضيف صارم: الاسم حتى 30 حرف والإيموجي حتى 32)
function label(conf) {
  const name = String(conf?.name || 'سمعة').trim().slice(0, 30) || 'سمعة';
  const emoji = String(conf?.emoji || '⭐').trim().slice(0, 32) || '⭐';
  return { name, emoji };
}

module.exports = {
  DEFAULT_CFG, getCfg, label, ensure, giveRep, profile, top, globalTotal, adminAdjust,
  _pure: { normAr, detectThanks, canGive, validateGive, dayKeyOf },
};
