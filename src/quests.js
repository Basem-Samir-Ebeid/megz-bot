// 🗺️ نظام المهام (Quests) — خدمة جديدة 'quests' مبنية على wave-1:
// - النشاط: جداول activity (message_activity_daily / voice_activity_hourly من src/activity.js) —
//   التقدم بيتحسب من «خط أساس» (baseline) بيتسجل وقت توليد المجموعة، فمفيش كتابة DB مع كل رسالة.
// - الألعاب + الـ Rep: عدّادات (counter kinds) بتتغذى من trackEvent — الألعاب من هوك
//   src/events/quests.js (نفس حيلة events/coins.js: مراقبة INSERT INTO game_points)،
//   والـ rep_given من أوامر/أحداث السمعة (موثّق في INTEGRATION.md).
// - المكافآت: عملات على users.balance + سجل guild_coin_ledger (نمط cards.js)، و XP من
//   levels.applyGain — المنح الفعلي بيتم في طبقة الأمر بعد نجاح الادعاء الذرّي هنا.
// التوليد حتمي (deterministic): نفس (سيرفر، عضو، فترة) = نفس المهام دايمًا (seeded RNG).
const db = require('./db');
const cfg = require('./config');

cfg.DEFAULTS.quests = {
  enabled: true, daily_count: 3, weekly_count: 3,
  streak_enabled: true, streak_bonus_coins: 100, announce_channel: null,
};
const DEFAULT_CFG = cfg.DEFAULTS.quests;
const D = (deps) => ({ q: deps?.q || db.q, tx: deps?.withTransaction || db.withTransaction });
const dayKeyOf = (nowMs) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(nowMs));

// ---------- فترات ----------
// مفتاح الأسبوع ISO من يوم القاهرة (YYYY-MM-DD)
function weekKeyOf(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const fday = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - fday + 3);
  const week = 1 + Math.round((date - firstThu) / (7 * 864e5));
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
const periodKeyOf = (period, nowMs) => (period === 'weekly' ? weekKeyOf(dayKeyOf(nowMs)) : dayKeyOf(nowMs));
// pg بيرجع DATE كـ Date object — بنحوّله لـ YYYY-MM-DD بمكونات التاريخ المحلية
const fmtDay = (v) => {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const d = new Date(v);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function prevDayKey(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - 864e5).toISOString().slice(0, 10);
}

// ---------- توليد حتمي ----------
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// القوالب: source 'baseline' (من جداول النشاط) أو 'counter' (من trackEvent)
// coinPer/xpPer: مكافأة لكل وحدة هدف — المكافأة = round(target * per) بحدود دنيا/قصوى.
const TEMPLATES = [
  { kind: 'messages', source: 'baseline', icon: '💬', label: 'ابعت {n} رسالة في الشات', daily: [20, 60], weekly: [150, 400], step: 5, coinPer: 1.5, xpPer: 1 },
  { kind: 'voice_minutes', source: 'baseline', icon: '🎙️', label: 'اقعد {n} دقيقة في الرومات الصوتية', daily: [15, 45], weekly: [120, 300], step: 5, coinPer: 2, xpPer: 1.2 },
  { kind: 'games', source: 'counter', icon: '🎮', label: 'العب {n} لعبة من ألعاب البوت', daily: [2, 5], weekly: [10, 25], step: 1, coinPer: 25, xpPer: 15 },
  { kind: 'rep_given', source: 'counter', icon: '⭐', label: 'ادّي {n} نقطة سمعة لأعضاء تانيين', daily: [1, 2], weekly: [3, 7], step: 1, coinPer: 30, xpPer: 20 },
];
const TEMPLATE_BY_KIND = Object.fromEntries(TEMPLATES.map((t) => [t.kind, t]));

function generateSet(gid, uid, period, periodKey, count) {
  const rng = mulberry32(hashSeed(`${gid}:${uid}:${period}:${periodKey}`));
  const pool = [...TEMPLATES];
  const n = Math.max(1, Math.min(pool.length, Math.floor(Number(count) || 3)));
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = pool.splice(Math.floor(rng() * pool.length), 1)[0];
    const [lo, hi] = period === 'weekly' ? t.weekly : t.daily;
    let target = lo + Math.floor(rng() * (hi - lo + 1));
    target = Math.max(t.step, Math.round(target / t.step) * t.step);
    out.push({
      quest_uid: `${period}:${periodKey}:${i}`,
      kind: t.kind, target,
      reward_coins: Math.max(10, Math.round(target * t.coinPer)),
      reward_xp: Math.max(10, Math.round(target * t.xpPer)),
    });
  }
  return out;
}
const labelOf = (row) => {
  const t = TEMPLATE_BY_KIND[row.kind];
  return t ? `${t.icon} ${t.label.replace('{n}', String(row.target))}` : row.kind;
};
function progressBar(progress, target, width = 10) {
  const pct = target > 0 ? Math.min(1, Math.max(0, progress / target)) : 0;
  const filled = Math.round(pct * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

// ---------- قاعدة البيانات ----------
let ensured = null;
async function ensure(q = db.q) {
  if (ensured) return ensured;
  ensured = (async () => {
    await q(`CREATE TABLE IF NOT EXISTS quest_progress (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, quest_uid TEXT NOT NULL,
      period TEXT NOT NULL, period_key TEXT NOT NULL, kind TEXT NOT NULL,
      target INTEGER NOT NULL, baseline BIGINT NOT NULL DEFAULT 0, progress INTEGER NOT NULL DEFAULT 0,
      reward_coins INTEGER NOT NULL DEFAULT 0, reward_xp INTEGER NOT NULL DEFAULT 0,
      claimed BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (guild_id, user_id, quest_uid))`);
    await q(`CREATE TABLE IF NOT EXISTS quest_streaks (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, streak INTEGER NOT NULL DEFAULT 0,
      last_complete_day DATE, PRIMARY KEY (guild_id, user_id))`);
    await q(`CREATE INDEX IF NOT EXISTS quest_progress_user_period_idx ON quest_progress (guild_id, user_id, period, period_key)`).catch(() => {});
  })().catch((e) => { ensured = null; throw e; });
  return ensured;
}

async function getCfg(gid) {
  const c = await cfg.get(gid, 'quests').catch(() => ({}));
  return { ...DEFAULT_CFG, ...(c || {}) };
}

// إجماليات النشاط الحالية (من جداول activity بتاعة wave-1)
async function activityTotals(q, gid, uid) {
  const m = await q('SELECT COALESCE(SUM(messages),0)::bigint AS n FROM message_activity_daily WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  const v = await q('SELECT COALESCE(SUM(seconds),0)::bigint AS s FROM voice_activity_hourly WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  return { messages: Number(m.rows[0]?.n) || 0, voiceSeconds: Number(v.rows[0]?.s) || 0 };
}
const baselineFor = (totals, kind) => (kind === 'messages' ? totals.messages : kind === 'voice_minutes' ? totals.voiceSeconds : 0);
const progressFor = (totals, row) => {
  if (row.kind === 'messages') return Math.max(0, totals.messages - Number(row.baseline));
  if (row.kind === 'voice_minutes') return Math.max(0, Math.floor((totals.voiceSeconds - Number(row.baseline)) / 60));
  return Number(row.progress) || 0; // counter kinds: progress مخزّن
};

// جلب مجموعة الفترة (بيولّدها لو مش موجودة) مع تحديث تقدم الـ baseline وحفظه.
async function getSet(deps, gid, uid, period, { conf = null, now = Date.now() } = {}) {
  const { q } = D(deps); await ensure(q);
  const c = conf || deps?.conf || DEFAULT_CFG;
  const key = periodKeyOf(period, now);
  const sel = () => q('SELECT * FROM quest_progress WHERE guild_id=$1 AND user_id=$2 AND period=$3 AND period_key=$4 ORDER BY quest_uid', [gid, uid, period, key]);
  let { rows } = await sel();
  if (!rows.length) {
    const totals = await activityTotals(q, gid, uid);
    const count = period === 'weekly' ? c.weekly_count : c.daily_count;
    for (const g of generateSet(gid, uid, period, key, count)) {
      await q(`INSERT INTO quest_progress(guild_id,user_id,quest_uid,period,period_key,kind,target,baseline,progress,reward_coins,reward_xp)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10) ON CONFLICT DO NOTHING`,
      [gid, uid, g.quest_uid, period, key, g.kind, g.target, baselineFor(totals, g.kind), g.reward_coins, g.reward_xp]);
    }
    ({ rows } = await sel());
  }
  const totals = await activityTotals(q, gid, uid);
  const out = [];
  for (const r of rows) {
    const t = TEMPLATE_BY_KIND[r.kind];
    let progress = Math.min(Number(r.target), progressFor(totals, r));
    if (t?.source === 'baseline' && progress !== Number(r.progress)) {
      await q('UPDATE quest_progress SET progress=$4 WHERE guild_id=$1 AND user_id=$2 AND quest_uid=$3', [gid, uid, r.quest_uid, progress]);
    }
    out.push({ ...r, target: Number(r.target), progress, reward_coins: Number(r.reward_coins), reward_xp: Number(r.reward_xp), claimed: !!r.claimed, label: labelOf(r) });
  }
  return out;
}

// تغذية عدّاد (ألعاب / rep): بيحدّث مهام الفترة الحالية (يومي + أسبوعي) غير المُدّعاة، بسقف الهدف.
async function trackEvent(deps, gid, uid, kind, amount = 1, { now = Date.now() } = {}) {
  const { q } = D(deps); await ensure(q);
  const t = TEMPLATE_BY_KIND[kind];
  if (!t || t.source !== 'counter') return 0;
  const amt = Math.max(1, Math.floor(Number(amount) || 1));
  const keys = [periodKeyOf('daily', now), periodKeyOf('weekly', now)];
  const r = await q(`UPDATE quest_progress SET progress=LEAST(target, progress+$5)
    WHERE guild_id=$1 AND user_id=$2 AND kind=$3 AND claimed=FALSE AND period_key = ANY($4)`,
  [gid, uid, kind, keys, amt]);
  return r.rowCount || 0;
}

// ادعاء مكافأة مهمة: تحديث ذرّي مشروط (claimed=false + progress>=target) — مرة واحدة بس.
// بيرجع المكافآت؛ طبقة الأمر بتنفّذ منح العملات/XP فعليًا (econitems/levels).
// لو دي آخر مهمة يومية: بيحدّث سلسلة الأيام ويرجع علاوتها.
async function claim(deps, gid, uid, questUid, { conf = null, now = Date.now() } = {}) {
  const { q, tx } = D(deps); await ensure(q);
  const c = conf || deps?.conf || DEFAULT_CFG;
  const set = await getSet(deps, gid, uid, questUid.startsWith('weekly:') ? 'weekly' : 'daily', { conf: c, now });
  const row = set.find((r) => r.quest_uid === questUid);
  if (!row) return { ok: false, reason: 'notfound' };
  if (row.claimed) return { ok: false, reason: 'claimed' };
  if (row.progress < row.target) return { ok: false, reason: 'incomplete', progress: row.progress, target: row.target };
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const r = await cq(`UPDATE quest_progress SET claimed=TRUE WHERE guild_id=$1 AND user_id=$2 AND quest_uid=$3 AND claimed=FALSE AND progress>=target RETURNING *`,
      [gid, uid, questUid]);
    if (!r.rowCount) return { ok: false, reason: 'claimed' };
    let streak = 0; let streakBonus = 0;
    if (row.period === 'daily' && c.streak_enabled !== false) {
      const { rows: rest } = await cq('SELECT COUNT(*)::int AS n FROM quest_progress WHERE guild_id=$1 AND user_id=$2 AND period=$3 AND period_key=$4 AND claimed=FALSE',
        [gid, uid, 'daily', row.period_key]);
      if ((rest[0]?.n || 0) === 0) {
        const today = dayKeyOf(now);
        await cq('INSERT INTO quest_streaks(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
        const { rows: [s] } = await cq('SELECT * FROM quest_streaks WHERE guild_id=$1 AND user_id=$2 FOR UPDATE', [gid, uid]);
        const last = fmtDay(s?.last_complete_day);
        if (last !== today) {
          streak = last === prevDayKey(today) ? (Number(s.streak) || 0) + 1 : 1;
          await cq('UPDATE quest_streaks SET streak=$3, last_complete_day=$4 WHERE guild_id=$1 AND user_id=$2', [gid, uid, streak, today]);
          streakBonus = Math.max(0, Math.floor(Number(c.streak_bonus_coins) || 0));
        } else streak = Number(s.streak) || 0;
      }
    }
    return { ok: true, quest: row, rewardCoins: row.reward_coins, rewardXp: row.reward_xp, streak, streakBonus };
  });
}

async function getStreak(deps, gid, uid) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT streak FROM quest_streaks WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  return Number(rows[0]?.streak) || 0;
}

module.exports = {
  DEFAULT_CFG, getCfg, ensure, getSet, trackEvent, claim, getStreak,
  TEMPLATES, TEMPLATE_BY_KIND,
  _pure: { hashSeed, mulberry32, generateSet, weekKeyOf, periodKeyOf, prevDayKey, progressBar, labelOf, progressFor, baselineFor },
};
