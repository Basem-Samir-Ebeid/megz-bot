// ============================================================
// MeGz Wrapped — ملخص سنوي لكل عضو (رسائل / صوت / انتصارات ألعاب)
// ------------------------------------------------------------
// جداول النشاط الأصلية (voice_activity_hourly / message_activity_daily)
// احتفاظها 90 يوم بس، فالـ Wrapped بيجمّع في جداوله السنوية الخاصة
// من غير حذف، وبيتغذى من:
// - activity.flush() بعد كل كتابة ناجحة (recordVoice / recordMessages)
// - badgeSystem.recordGameWin عند كل فوز (recordGameWin)
// أول ensure() بيعمل backfill مرة واحدة بس من بيانات الـ90 يوم الموجودة
// أصلًا (لو الجداول موجودة) وبيعلّم في wrapped_state عشان ما يتكررش —
// يعني أول ملخص بيشمل اللي لسه موجود من آخر 90 يوم، واللي قبل كده راح
// مع تنضيف الاحتفاظ ومش بيترجع.
// ============================================================
const db = require('./db');
const cfg = require('./config');

// مفتاح الداشبورد wrapped_enabled (خدمة achievements): مقفول = لا تجميع ولا عرض.
// cfg.get بيكاش 5 دقايق وبيقع على الافتراضي (مفتوح) لو الاتصال وقع لحظيًا.
async function wrappedEnabled(gid) {
  try { return (await cfg.get(gid, 'achievements')).wrapped_enabled !== false; }
  catch { return true; }
}
async function filterEnabled(rows, gidOf) {
  const gids = [...new Set(rows.map(gidOf).filter(Boolean).map(String))];
  if (!gids.length) return rows;
  const on = new Map(await Promise.all(gids.map(async (g) => [g, await wrappedEnabled(g)])));
  return rows.filter((r) => on.get(String(gidOf(r))));
}

let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS wrapped_yearly (
        guild_id TEXT, user_id TEXT, year INTEGER,
        messages BIGINT DEFAULT 0, voice_seconds BIGINT DEFAULT 0, game_wins INTEGER DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, year))`);
      await db.q(`CREATE TABLE IF NOT EXISTS wrapped_voice_hours (
        guild_id TEXT, user_id TEXT, year INTEGER, hour INTEGER, seconds BIGINT DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, year, hour))`);
      await db.q(`CREATE TABLE IF NOT EXISTS wrapped_state (key TEXT PRIMARY KEY, value TEXT)`);
      await db.q(`CREATE TABLE IF NOT EXISTS wrapped_views (
        guild_id TEXT, user_id TEXT, year INTEGER, snapshot JSONB, viewed_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (guild_id, user_id, year))`);
      await backfillOnce().catch((e) => console.error('[wrapped:backfill]', e.message));
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// backfill مرة واحدة: بيستورد مجاميع جداول النشاط الحالية (اللي لسه
// عايشة ضمن احتفاظ الـ90 يوم) في الجداول السنوية. ON CONFLICT DO NOTHING
// بيخلي أي إعادة محاولة بعد فشل جزئي آمنة من التكرار، والعلم في
// wrapped_state بيمنع التشغيل تاني خالص بعد النجاح.
async function backfillOnce() {
  const { rows } = await db.q("SELECT value FROM wrapped_state WHERE key='backfill_v1'");
  if (rows.length) return;
  const exists = async (t) => {
    const r = await db.q('SELECT to_regclass($1) AS reg', [`public.${t}`]);
    return !!r.rows[0]?.reg;
  };
  if (await exists('message_activity_daily')) {
    await db.q(`INSERT INTO wrapped_yearly(guild_id,user_id,year,messages)
      SELECT guild_id, user_id, EXTRACT(YEAR FROM day)::int, SUM(messages)
      FROM message_activity_daily GROUP BY guild_id, user_id, EXTRACT(YEAR FROM day)
      ON CONFLICT (guild_id,user_id,year) DO NOTHING`);
  }
  if (await exists('voice_activity_hourly')) {
    await db.q(`INSERT INTO wrapped_yearly(guild_id,user_id,year,voice_seconds)
      SELECT guild_id, user_id, EXTRACT(YEAR FROM hour_bucket)::int, SUM(seconds)
      FROM voice_activity_hourly GROUP BY guild_id, user_id, EXTRACT(YEAR FROM hour_bucket)
      ON CONFLICT (guild_id,user_id,year) DO UPDATE
        SET voice_seconds = wrapped_yearly.voice_seconds + EXCLUDED.voice_seconds
        WHERE wrapped_yearly.voice_seconds = 0`);
    await db.q(`INSERT INTO wrapped_voice_hours(guild_id,user_id,year,hour,seconds)
      SELECT guild_id, user_id, EXTRACT(YEAR FROM hour_bucket)::int,
             EXTRACT(HOUR FROM hour_bucket)::int, SUM(seconds)
      FROM voice_activity_hourly
      GROUP BY guild_id, user_id, EXTRACT(YEAR FROM hour_bucket), EXTRACT(HOUR FROM hour_bucket)
      ON CONFLICT (guild_id,user_id,year,hour) DO NOTHING`);
  }
  await db.q("INSERT INTO wrapped_state(key,value) VALUES('backfill_v1', NOW()::text) ON CONFLICT DO NOTHING");
}

// ---------- تسجيل (بيتنادى من activity.flush و badgeSystem) ----------
// rows: [{gid, uid, day:'YYYY-MM-DD'|Date, n}]
async function recordMessages(rows = []) {
  rows = await filterEnabled(rows, (r) => r?.gid);
  const agg = new Map();
  for (const r of rows) {
    const n = Math.floor(Number(r?.n));
    if (!r?.gid || !r?.uid || !(n > 0)) continue;
    const year = Number(String(r.day instanceof Date ? r.day.toISOString() : r.day).slice(0, 4));
    if (!year) continue;
    const k = `${r.gid}|${r.uid}|${year}`;
    agg.set(k, (agg.get(k) || 0) + n);
  }
  if (!agg.size) return;
  await ensure();
  const vals = []; const params = [];
  [...agg.entries()].forEach(([k, n], i) => {
    const [gid, uid, year] = k.split('|'); const b = i * 4;
    vals.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4})`); params.push(gid, uid, Number(year), n);
  });
  await db.q(`INSERT INTO wrapped_yearly(guild_id,user_id,year,messages) VALUES ${vals.join(',')}
    ON CONFLICT (guild_id,user_id,year)
    DO UPDATE SET messages = wrapped_yearly.messages + EXCLUDED.messages`, params);
}

// rows: [{gid, uid, hourStartMs, sec}] — الساعة والسنة بالتوقيت المحلي للسيرفر
async function recordVoice(rows = []) {
  rows = await filterEnabled(rows, (r) => r?.gid);
  const yearly = new Map(); const hours = new Map();
  for (const r of rows) {
    const sec = Math.round(Number(r?.sec));
    const ms = Number(r?.hourStartMs);
    if (!r?.gid || !r?.uid || !(sec > 0) || !Number.isFinite(ms)) continue;
    const d = new Date(ms);
    const yk = `${r.gid}|${r.uid}|${d.getFullYear()}`;
    yearly.set(yk, (yearly.get(yk) || 0) + sec);
    const hk = `${yk}|${d.getHours()}`;
    hours.set(hk, (hours.get(hk) || 0) + sec);
  }
  if (!yearly.size) return;
  await ensure();
  {
    const vals = []; const params = [];
    [...yearly.entries()].forEach(([k, sec], i) => {
      const [gid, uid, year] = k.split('|'); const b = i * 4;
      vals.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4})`); params.push(gid, uid, Number(year), sec);
    });
    await db.q(`INSERT INTO wrapped_yearly(guild_id,user_id,year,voice_seconds) VALUES ${vals.join(',')}
      ON CONFLICT (guild_id,user_id,year)
      DO UPDATE SET voice_seconds = wrapped_yearly.voice_seconds + EXCLUDED.voice_seconds`, params);
  }
  {
    const vals = []; const params = [];
    [...hours.entries()].forEach(([k, sec], i) => {
      const [gid, uid, year, hour] = k.split('|'); const b = i * 5;
      vals.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`); params.push(gid, uid, Number(year), Number(hour), sec);
    });
    await db.q(`INSERT INTO wrapped_voice_hours(guild_id,user_id,year,hour,seconds) VALUES ${vals.join(',')}
      ON CONFLICT (guild_id,user_id,year,hour)
      DO UPDATE SET seconds = wrapped_voice_hours.seconds + EXCLUDED.seconds`, params);
  }
}

async function recordGameWin(gid, uid, times = 1, year = new Date().getFullYear()) {
  const n = Math.floor(Number(times));
  if (!gid || !uid || !(n > 0)) return;
  if (!(await wrappedEnabled(gid))) return;
  await ensure();
  await db.q(`INSERT INTO wrapped_yearly(guild_id,user_id,year,game_wins) VALUES($1,$2,$3,$4)
    ON CONFLICT (guild_id,user_id,year)
    DO UPDATE SET game_wins = wrapped_yearly.game_wins + EXCLUDED.game_wins`,
    [String(gid), String(uid), Number(year), n]);
}

// ---------- الملخص ----------
// بيرجّع {year, messages, voiceSeconds, gameWins, peakHour, topGame, sinceLast}
// وبيحدّث snapshot المشاهدة — sinceLast هو الفرق عن آخر مرة اتشاف فيها
// الملخص ده (null أول مرة). topGame من game_wins (إجمالي كل الوقت، مش
// سنوي — جدول الانتصارات مفيهوش بُعد سنة) و null لو الجدول مش موجود.
async function getRecap(gid, uid, year = new Date().getFullYear()) {
  await ensure();
  const y = Number(year) || new Date().getFullYear();
  const [yr, peak, prev] = await Promise.all([
    db.q('SELECT messages, voice_seconds, game_wins FROM wrapped_yearly WHERE guild_id=$1 AND user_id=$2 AND year=$3', [gid, uid, y]),
    db.q('SELECT hour, seconds FROM wrapped_voice_hours WHERE guild_id=$1 AND user_id=$2 AND year=$3 ORDER BY seconds DESC LIMIT 1', [gid, uid, y]),
    db.q('SELECT snapshot FROM wrapped_views WHERE guild_id=$1 AND user_id=$2 AND year=$3', [gid, uid, y]),
  ]);
  const recap = {
    year: y,
    messages: Number(yr.rows[0]?.messages) || 0,
    voiceSeconds: Number(yr.rows[0]?.voice_seconds) || 0,
    gameWins: Number(yr.rows[0]?.game_wins) || 0,
    peakHour: peak.rows[0] ? Number(peak.rows[0].hour) : null,
    topGame: null,
    sinceLast: null,
  };
  try {
    const t = await db.q(
      'SELECT game, wins FROM game_wins WHERE guild_id=$1 AND user_id=$2 ORDER BY wins DESC LIMIT 1',
      [gid, uid],
    );
    if (t.rows[0]) recap.topGame = { game: t.rows[0].game, wins: Number(t.rows[0].wins) || 0 };
  } catch { /* جدول game_wins لسه ما اتعملش — topGame يفضل null */ }
  // إضافات الكروت متعددة الصفحات — كلها best-effort، غياب أي جدول مش خطأ
  recap.voiceHours = Array(24).fill(0);
  recap.gamesTried = 0; recap.winRank = null; recap.voiceRank = null;
  recap.level = 0; recap.xp = 0; recap.coins = 0;
  recap.badgesCount = 0; recap.badgePoints = 0;
  const soft = async (sql, params) => { try { return (await db.q(sql, params)).rows; } catch { return []; } };
  const [hours, tried, winRank, voiceRank, userRow, badgeRows] = await Promise.all([
    soft('SELECT hour, seconds FROM wrapped_voice_hours WHERE guild_id=$1 AND user_id=$2 AND year=$3', [gid, uid, y]),
    soft('SELECT COUNT(DISTINCT game)::int AS n FROM game_wins WHERE guild_id=$1 AND user_id=$2', [gid, uid]),
    soft(`SELECT COUNT(*)::int + 1 AS r FROM (
            SELECT user_id, SUM(wins) AS w FROM game_wins WHERE guild_id=$1 GROUP BY user_id
          ) t WHERE t.w > (SELECT COALESCE(SUM(wins),0) FROM game_wins WHERE guild_id=$1 AND user_id=$2)`, [gid, uid]),
    soft(`SELECT COUNT(*)::int + 1 AS r FROM wrapped_yearly
          WHERE guild_id=$1 AND year=$3 AND voice_seconds > $2`, [gid, recap.voiceSeconds, y]),
    soft('SELECT level, xp, balance FROM users WHERE guild_id=$1 AND user_id=$2', [gid, uid]),
    soft('SELECT badge FROM badges WHERE guild_id=$1 AND user_id=$2', [gid, uid]),
  ]);
  for (const r of hours) {
    const h = Number(r.hour);
    if (h >= 0 && h < 24) recap.voiceHours[h] = Number(r.seconds) || 0;
  }
  recap.gamesTried = Number(tried[0]?.n) || 0;
  if (recap.gameWins > 0 && winRank[0]) recap.winRank = Number(winRank[0].r) || null;
  if (recap.voiceSeconds > 0 && voiceRank[0]) recap.voiceRank = Number(voiceRank[0].r) || null;
  recap.level = Number(userRow[0]?.level) || 0;
  recap.xp = Number(userRow[0]?.xp) || 0;
  recap.coins = Number(userRow[0]?.balance) || 0;
  recap.badgesCount = badgeRows.length;
  try { recap.badgePoints = require('./badgeSystem').badgePoints(badgeRows.map((r) => r.badge)); } catch { /* صفر */ }

  const snap = prev.rows[0]?.snapshot;
  if (snap && typeof snap === 'object') {
    recap.sinceLast = {
      messages: Math.max(0, recap.messages - (Number(snap.messages) || 0)),
      voiceSeconds: Math.max(0, recap.voiceSeconds - (Number(snap.voice_seconds ?? snap.voiceSeconds) || 0)),
      gameWins: Math.max(0, recap.gameWins - (Number(snap.game_wins ?? snap.gameWins) || 0)),
      winRankFrom: snap.winRank != null ? Number(snap.winRank) : null,
      winRankTo: recap.winRank,
    };
  }
  await db.q(`INSERT INTO wrapped_views(guild_id,user_id,year,snapshot,viewed_at) VALUES($1,$2,$3,$4,NOW())
    ON CONFLICT (guild_id,user_id,year)
    DO UPDATE SET snapshot = EXCLUDED.snapshot, viewed_at = NOW()`,
    [gid, uid, y, JSON.stringify({
      messages: recap.messages, voiceSeconds: recap.voiceSeconds,
      gameWins: recap.gameWins, winRank: recap.winRank,
    })]);
  return recap;
}

// ---------- أدوات نقية للعرض ----------
// لقب السنة حسب النشاط الغالب (ثنائي اللغة عشان الكارت والإمبد)
function titleFor(recap = {}) {
  const messages = Number(recap.messages) || 0;
  const voiceHours = (Number(recap.voiceSeconds) || 0) / 3600;
  const wins = Number(recap.gameWins) || 0;
  if (wins >= 100) return '🏆 بطل الألعاب الأول | Game Champion';
  if (voiceHours >= 100) return '🎙️ صوت السيرفر | Voice of the Server';
  if (messages >= 5000) return '💬 ماكينة الكلام | Chat Machine';
  if (wins >= 25) return '🎮 نجم الألعاب | Game Star';
  if (voiceHours >= 25) return '🔊 مقيم في الصوتيات | Voice Regular';
  if (messages >= 1000) return '🗣️ حاضر دايمًا | Always Around';
  if (messages + voiceHours * 10 + wins * 5 >= 100) return '🌱 عضو نشيط | Active Member';
  return '✨ بداية الحكاية | Just Getting Started';
}

const scoreFor = (recap = {}) =>
  (Number(recap.messages) || 0)
  + Math.round((Number(recap.voiceSeconds) || 0) / 60)
  + (Number(recap.gameWins) || 0) * 25;

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h > 0) return `${h} ساعة و ${m} دقيقة`;
  if (m > 0) return `${m} دقيقة`;
  return `${s} ثانية`;
}

const hourLabel = (h) => (h == null || !Number.isFinite(Number(h))
  ? '—'
  : `${String(((Number(h) % 24) + 24) % 24).padStart(2, '0')}:00`);

// ---------- كارت الصورة المفرد (cardKit الموحّد؛ الكروت متعددة الصفحات في wrappedCards) ----------
const kit = require('./cardKit');

// {username, avatarUrl, year, recap, guildName} -> Buffer PNG (1000x600)
async function wrappedCard({ username, avatarUrl, year, recap = {}, guildName } = {}) {
  return kit.serviceCard({
    kicker: `MEGZ | WRAPPED ${year || ''}`,
    en: `${year || ''} Wrapped`, ar: `ملخص ${year || ''}`,
    username: username || '', avatarUrl, guildName,
    bigText: titleFor(recap),
    stats: [
      { ar: 'رسايلك', en: 'Messages', value: kit.num(recap.messages) },
      { ar: 'وقتك مع الناس', en: 'Voice time', value: fmtDuration(recap.voiceSeconds), accent: kit.GREEN },
      { ar: 'انتصارات الألعاب', en: 'Game wins', value: kit.num(recap.gameWins) },
      { ar: 'ساعة الذروة', en: 'Peak hour · Cairo', value: hourLabel(recap.peakHour), accent: kit.GREEN },
    ],
  });
}

module.exports = {
  ensure, recordMessages, recordVoice, recordGameWin, getRecap, wrappedCard, wrappedEnabled,
  titleFor, scoreFor, fmtDuration, hourLabel,
};
