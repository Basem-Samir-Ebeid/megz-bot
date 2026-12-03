// عملات MeGz من الألعاب: كل فوز في ألعاب البوت (اللي بتسجّل نقاط في game_points) بيدّي اللاعب +20 عملة MeGz
// (حد أقصى 100 في اليوم). بيشتغل من غير تعديل games.js: بيراقب تسجيل النقاط. ملف مستقل: src/events/coins.js
const db = require('../db');

const PER_WIN = 20, DAILY_CAP = 100, MIN_ACCOUNT_DAYS = 14, MIN_MEMBERS = 30, MIN_SERVER_DAYS = 7, MIN_GAP_MS = 20000;
const DAY = "(now() AT TIME ZONE 'Africa/Cairo')::date";
const last = new Map(), guildOk = new Map();
let firstSeenWarned = false;
const INS = /^\s*INSERT INTO game_points\(guild_id,user_id,points\) VALUES\(\$1,\$2,\$3\) ON CONFLICT \(guild_id,user_id\) DO UPDATE SET points=game_points\.points\+EXCLUDED\.points/;

async function init() {
  const q = db.q;
  await q(`CREATE TABLE IF NOT EXISTS coin_wallets (user_id TEXT PRIMARY KEY, balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0), earned BIGINT NOT NULL DEFAULT 0, spent BIGINT NOT NULL DEFAULT 0,
      frozen BOOLEAN NOT NULL DEFAULT FALSE, streak INTEGER NOT NULL DEFAULT 0, last_checkin DATE, updated_at TIMESTAMPTZ DEFAULT NOW())`);
  await q(`CREATE TABLE IF NOT EXISTS coin_ledger (id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, delta BIGINT NOT NULL, balance_after BIGINT NOT NULL, kind TEXT NOT NULL, ref TEXT,
      note TEXT DEFAULT '', guild_id TEXT, actor TEXT, reversed BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW())`);
  await q(`CREATE TABLE IF NOT EXISTS coin_daily (user_id TEXT, day DATE, kind TEXT, amount INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day, kind))`);
}

const accountAgeDays = (uid) => { try { return (Date.now() - (Number(BigInt(uid) >> 22n) + 1420070400000)) / 864e5; } catch { return 0; } };

async function serverOk(gid) {
  const c = guildOk.get(gid);
  if (c && Date.now() - c.t < 300000) return c.v;
  let v = false;
  try {
    const { rows } = await db.q(`SELECT 1 FROM bot_guilds WHERE guild_id=$1 AND member_count >= $2 AND first_seen <= now() - ($3 || ' days')::interval`, [gid, MIN_MEMBERS, String(MIN_SERVER_DAYS)]);
    v = rows.length > 0;
  } catch (e) {
    v = false;
    if (!firstSeenWarned) { firstSeenWarned = true; console.warn('[coins] first_seen check failed (bot_guilds.first_seen missing?):', e.message); }
  }
  guildOk.set(gid, { t: Date.now(), v });
  return v;
}

async function onWin(gid, uid) {
  if (!/^\d{17,20}$/.test(String(uid)) || !/^\d{17,20}$/.test(String(gid))) return null;
  if (accountAgeDays(uid) < MIN_ACCOUNT_DAYS) return null;
  const now = Date.now();
  if (now - (last.get(uid) || 0) < MIN_GAP_MS) return null;
  if (!(await serverOk(gid))) return null;
  last.set(uid, now);
  const q = db.q;
  await q('INSERT INTO coin_wallets(user_id) VALUES($1) ON CONFLICT DO NOTHING', [uid]);
  await q(`INSERT INTO coin_daily(user_id,day,kind,amount) VALUES($1,${DAY},'games',0) ON CONFLICT DO NOTHING`, [uid]);
  const r = await q(`WITH w AS (SELECT balance FROM coin_wallets WHERE user_id=$1 AND NOT frozen FOR UPDATE),
    o AS (SELECT amount FROM coin_daily WHERE user_id=$1 AND day=${DAY} AND kind='games' AND amount < $3 FOR UPDATE),
    g AS (SELECT LEAST($4::int, $3::int - o.amount) AS n FROM o, w),
    ud AS (UPDATE coin_daily SET amount = amount + g.n FROM g WHERE user_id=$1 AND day=${DAY} AND kind='games' RETURNING 1),
    uw AS (UPDATE coin_wallets SET balance = balance + g.n, earned = earned + g.n, updated_at = now() FROM g WHERE user_id=$1 RETURNING balance, g.n AS n),
    li AS (INSERT INTO coin_ledger(user_id,delta,balance_after,kind,note,guild_id) SELECT $1, n, balance, 'game', 'فوز في لعبة', $2 FROM uw RETURNING delta)
    SELECT (SELECT n FROM uw) AS n`, [uid, gid, DAILY_CAP, PER_WIN]);
  return r.rows[0]?.n ?? 0;
}

// مراقبة تسجيل نقاط الألعاب (من غير تعديل games.js / games2.js)
if (!db.__coinsPatched) {
  db.__coinsPatched = true;
  const orig = db.q;
  db.q = function (text, params) {
    const p = orig.apply(this, arguments);
    try {
      if (typeof text === 'string' && INS.test(text) && Array.isArray(params)) p.then(() => onWin(params[0], params[1])).catch((e) => console.error('[coins]', e.message));
    } catch { /* */ }
    return p;
  };
  init().catch((e) => console.error('[coins] init', e.message));
}

module.exports = [];
module.exports._t = { onWin, init, accountAgeDays, INS };
