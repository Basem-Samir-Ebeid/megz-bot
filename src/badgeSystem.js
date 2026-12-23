// ============================================================
// نظام الشارات الموسّع (Badge System) — تعريفات + تقدّم + DB
// ------------------------------------------------------------
// الشارات الأصلية الثمانية مفاتيحها ثابتة زي ما هي (بيانات badges
// القديمة بتفضل صالحة)، واتضاف عليها:
// - عضوية: loyal3 / loyal6 / loyal12 (90/180/365 يوم — veteran الـ90
//   يوم الأصلية فضلت زي ما هي، فالعضو بياخد الاتنين عند 90 يوم).
// - ألعاب: شارة لكل لعبة حسب انتصارات game_wins + grandmaster للإجمالي.
// - سرية: night_owl (صوت ليلي) و wrapped_fan (شاف الـ Wrapped).
// كل شارة: {key, icon, name, desc, points, target, metric, secret?, game?}
// metric بيوصف مصدر القيمة في كائن metrics اللي بيتبني في المسح:
//   {level, balance, lastDaily, invites, gamePoints, joinedDays,
//    gameWins:{emoji: n, ...}, totalWins, nightVoiceSeconds, wrappedViewed}
// انتصارات الألعاب بتتسجل من برّه عبر recordGameWin(gid, uid, game, times)
// — دي الواجهة اللي أجزاء الألعاب التانية بتناديها عند كل فوز.
// ============================================================
const db = require('./db');

const BADGES = [
  // ---- الأصلية الثمانية (المفاتيح ثابتة) ----
  { key: 'first_daily', icon: '🌅', name: 'أول راتب', desc: 'استلم الراتب اليومي أول مرة', points: 10, target: 1, metric: 'lastDaily' },
  { key: 'level5', icon: '⭐', name: 'نجم صاعد', desc: 'وصل للمستوى 5', points: 15, target: 5, metric: 'level' },
  { key: 'level10', icon: '🌟', name: 'نجم لامع', desc: 'وصل للمستوى 10', points: 25, target: 10, metric: 'level' },
  { key: 'level25', icon: '💫', name: 'أسطورة السيرفر', desc: 'وصل للمستوى 25', points: 50, target: 25, metric: 'level' },
  { key: 'rich', icon: '💰', name: 'جيب مليان', desc: 'جمع 10,000 عملة', points: 30, target: 10000, metric: 'balance' },
  { key: 'recruiter', icon: '📣', name: 'مسوّق السيرفر', desc: 'جاب 5 أعضاء بدعواته', points: 30, target: 5, metric: 'invites' },
  { key: 'gamer', icon: '🎮', name: 'بطل الألعاب', desc: 'جمع 50 نقطة ألعاب', points: 25, target: 50, metric: 'gamePoints' },
  { key: 'veteran', icon: '🎖️', name: 'قديم الخير', desc: 'عضو في السيرفر من 90 يوم', points: 20, target: 90, metric: 'joinedDays' },
  // ---- محطات العضوية ----
  { key: 'loyal3', icon: '🏠', name: 'ابن السيرفر', desc: 'عضو من 90 يوم (3 شهور)', points: 20, target: 90, metric: 'joinedDays' },
  { key: 'loyal6', icon: '🏡', name: 'من أهل البيت', desc: 'عضو من 180 يوم (6 شهور)', points: 40, target: 180, metric: 'joinedDays' },
  { key: 'loyal12', icon: '👑', name: 'عمود السيرفر', desc: 'عضو من 365 يوم (سنة كاملة)', points: 80, target: 365, metric: 'joinedDays' },
  // ---- شارات الألعاب (انتصارات game_wins) ----
  { key: 'emoji_master', icon: '🎬', name: 'خبير الإيموجي', desc: 'كسب 25 مرة في لعبة الإيموجي', points: 30, target: 25, metric: 'gameWins', game: 'emoji' },
  { key: 'pubg_expert', icon: '🪖', name: 'خبير ببجي', desc: 'كسب 25 مرة في أسئلة ببجي', points: 30, target: 25, metric: 'gameWins', game: 'pubg' },
  { key: 'word_chain_master', icon: '🔗', name: 'ملك السلسلة', desc: 'كسب 25 مرة في سلسلة الكلمات', points: 30, target: 25, metric: 'gameWins', game: 'chain' },
  { key: 'place_explorer', icon: '🗺️', name: 'مستكشف الأماكن', desc: 'كسب 10 مرات في خمّن المكان', points: 25, target: 10, metric: 'gameWins', game: 'guessplace' },
  { key: 'clue_master', icon: '🔎', name: 'صياد الدليل', desc: 'كسب 10 مرات في دليل واحد', points: 25, target: 10, metric: 'gameWins', game: 'oneclue' },
  { key: 'grandmaster', icon: '🏆', name: 'البطل الشامل', desc: 'كسب 100 مرة في الألعاب كلها', points: 100, target: 100, metric: 'totalWins' },
  // ---- سرية (بتظهر 🔒 لحد ما تتاخد) ----
  { key: 'night_owl', icon: '🦉', name: 'بومة الليل', desc: 'قعد ساعة صوت بين 12 و5 الفجر', points: 40, target: 3600, metric: 'nightVoiceSeconds', secret: true },
  { key: 'wrapped_fan', icon: '🎁', name: 'عاشق الذكريات', desc: 'شاف ملخص السنة (Wrapped)', points: 15, target: 1, metric: 'wrappedViewed', secret: true },
];
const byKey = Object.fromEntries(BADGES.map((b) => [b.key, b]));

// محطات العضوية اللي بتتعلن بسطر احتفال 🎉 في المسح
const MEMBERSHIP_KEYS = new Set(['veteran', 'loyal3', 'loyal6', 'loyal12']);

// ---------- منطق نقي (pure) ----------
// قيمة المقياس الخام لشارة معينة من كائن metrics
function metricValue(badge, metrics = {}) {
  const b = typeof badge === 'string' ? byKey[badge] : badge;
  if (!b) return 0;
  switch (b.metric) {
    case 'lastDaily': return metrics.lastDaily ? 1 : 0;
    case 'wrappedViewed': return metrics.wrappedViewed ? 1 : 0;
    case 'gameWins': return Number(metrics.gameWins?.[b.game]) || 0;
    case 'totalWins': {
      if (metrics.totalWins != null) return Number(metrics.totalWins) || 0;
      return Object.values(metrics.gameWins || {}).reduce((a, v) => a + (Number(v) || 0), 0);
    }
    default: return Number(metrics[b.metric]) || 0;
  }
}

// تقدّم شارة: current مقصوص عند target عشان العرض يبقى نضيف (25/25 مش 40/25)
function progressFor(badge, metrics = {}) {
  const b = typeof badge === 'string' ? byKey[badge] : badge;
  if (!b) return { current: 0, target: 0, earned: false, ratio: 0 };
  const raw = metricValue(b, metrics);
  const target = Number(b.target) || 0;
  return {
    current: Math.min(Math.max(raw, 0), target),
    target,
    earned: target > 0 && raw >= target,
    ratio: target > 0 ? Math.min(1, Math.max(0, raw / target)) : 0,
  };
}

// مفاتيح الشارات المستحقة من metrics (اللي المسح بيمنحها)
const earnedKeys = (metrics = {}) => BADGES.filter((b) => progressFor(b, metrics).earned).map((b) => b.key);

// مجموع نقاط مجموعة مفاتيح (المجهول بيتحسب صفر)
const badgePoints = (keys = []) => keys.reduce((a, k) => a + (byKey[k]?.points || 0), 0);

// ---------- DB ----------
let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS badges (
        guild_id TEXT, user_id TEXT, badge TEXT, awarded_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (guild_id, user_id, badge))`);
      // سحب يدوي من الداشبورد: المسح التلقائي ما يرجّعش شارة اتسحبت
      // يدويًا حتى لو شرطها لسه متحقق، لحد ما تتمنح يدويًا تاني.
      await db.q(`CREATE TABLE IF NOT EXISTS badge_revoked (
        guild_id TEXT, user_id TEXT, badge TEXT, revoked_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (guild_id, user_id, badge))`);
      await db.q(`CREATE TABLE IF NOT EXISTS badge_grants_log (
        id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, badge TEXT,
        action TEXT, actor_id TEXT, actor_name TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS game_wins (
        guild_id TEXT, user_id TEXT, game TEXT, wins INTEGER DEFAULT 0,
        last_win_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (guild_id, user_id, game))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// تسجيل فوز لعبة: بيحدّث game_wins وبيبلّغ الـ Wrapped السنوي.
// الواجهة للأجزاء التانية: recordGameWin(guildId, userId, 'emoji'|'pubg'|'chain'|'guessplace'|'oneclue'|..., times=1)
// بيرجّع إجمالي انتصارات اللعبة دي بعد التحديث (أو null لو المدخلات بايظة).
async function recordGameWin(gid, uid, game, times = 1) {
  const n = Math.floor(Number(times));
  if (!gid || !uid || !game || !(n > 0)) return null;
  await ensure();
  const { rows } = await db.q(
    `INSERT INTO game_wins(guild_id,user_id,game,wins,last_win_at) VALUES($1,$2,$3,$4,NOW())
     ON CONFLICT (guild_id,user_id,game)
     DO UPDATE SET wins = game_wins.wins + EXCLUDED.wins, last_win_at = NOW()
     RETURNING wins`,
    [String(gid), String(uid), String(game), n],
  );
  try { await require('./wrapped').recordGameWin(gid, uid, n); } catch (e) { console.error('[badgeSystem:wrapped]', e.message); }
  return Number(rows[0]?.wins) || 0;
}

// منح شارة واحدة مباشرة (مثلًا wrapped_fan عند عرض الملخص) — true لو جديدة
async function awardBadge(gid, uid, key) {
  if (!byKey[key]) return false;
  await ensure();
  const r = await db.q('INSERT INTO badges(guild_id,user_id,badge) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [gid, uid, key]);
  return !!r.rowCount;
}

// ندرة الشارات في سيرفر: Map(key -> عدد الحاصلين عليها)
async function rarity(gid) {
  await ensure();
  const { rows } = await db.q('SELECT badge, COUNT(*)::int AS n FROM badges WHERE guild_id=$1 GROUP BY badge', [gid]);
  return new Map(rows.map((r) => [r.badge, Number(r.n)]));
}

// إجمالي الأعضاء اللي معاهم شارة واحدة على الأقل (مقام نسبة الندرة)
async function holdersCount(gid) {
  await ensure();
  const { rows } = await db.q('SELECT COUNT(DISTINCT user_id)::int AS n FROM badges WHERE guild_id=$1', [gid]);
  return Number(rows[0]?.n) || 0;
}

// لوحة جامعي الشارات: [{userId, count, points}] مرتبة بالنقاط ثم العدد
async function collectors(gid, limit = 10) {
  await ensure();
  const { rows } = await db.q('SELECT user_id, badge FROM badges WHERE guild_id=$1', [gid]);
  const per = new Map();
  for (const r of rows) {
    if (!per.has(r.user_id)) per.set(r.user_id, { userId: r.user_id, count: 0, points: 0 });
    const e = per.get(r.user_id);
    e.count += 1;
    e.points += byKey[r.badge]?.points || 0;
  }
  return [...per.values()]
    .sort((a, b) => b.points - a.points || b.count - a.count)
    .slice(0, Math.max(1, Number(limit) || 10));
}

// شارات عضو: [{key, awardedAt}] بترتيب المنح
async function userBadges(gid, uid) {
  await ensure();
  const { rows } = await db.q(
    'SELECT badge, awarded_at FROM badges WHERE guild_id=$1 AND user_id=$2 ORDER BY awarded_at',
    [gid, uid],
  );
  return rows.map((r) => ({ key: r.badge, awardedAt: r.awarded_at }));
}

// شارات مسحوبة يدويًا في سيرفر: Set("userId:badge") — المسح بيخطيها
async function revokedSet(gid) {
  await ensure();
  const { rows } = await db.q('SELECT user_id, badge FROM badge_revoked WHERE guild_id=$1', [gid]).catch(() => ({ rows: [] }));
  return new Set(rows.map((r) => `${r.user_id}:${r.badge}`));
}

module.exports = {
  BADGES, byKey, MEMBERSHIP_KEYS,
  progressFor, metricValue, earnedKeys, badgePoints,
  ensure, recordGameWin, awardBadge, rarity, holdersCount, collectors, userBadges, revokedSet,
};
