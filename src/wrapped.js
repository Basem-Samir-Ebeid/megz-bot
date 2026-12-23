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

// ---------- كارت الصورة (تصميم MeGz أصلي: بنفسجي غامق + دهبي) ----------
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const path = require('path');
const { fetchImageBuffer } = require('./safeImage');

let fontsReady = false;
function fonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    const dir = path.dirname(require.resolve('@fontsource/cairo/package.json')) + '/files';
    for (const w of [400, 700]) for (const sub of ['arabic', 'latin']) {
      for (const ext of ['woff2', 'woff']) {
        try { if (GlobalFonts.registerFromPath(`${dir}/cairo-${sub}-${w}-normal.${ext}`, 'MegzCairo')) break; } catch { /* next */ }
      }
    }
  } catch (e) { console.error('[wrapped] font:', e.message); }
}
const FONT = 'MegzCairo, Cairo, sans-serif';
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function fit(ctx, text, weight, size, maxW) {
  let s = size;
  const str = String(text || '');
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > 16 && ctx.measureText(str).width > maxW) { s -= 2; ctx.font = `${weight} ${s}px ${FONT}`; }
  if (ctx.measureText(str).width <= maxW) return str;
  let cut = str;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxW) cut = cut.slice(0, -1);
  return cut + '…';
}

// {username, avatarUrl, year, recap, guildName} -> Buffer PNG (1000x560)
async function wrappedCard({ username, avatarUrl, year, recap = {}, guildName } = {}) {
  fonts();
  const W = 1000, H = 560;
  const GOLD = '#d8b45a'; const VIOLET = '#7c5cff';
  const c = createCanvas(W, H); const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#12082e'); g.addColorStop(0.6, '#241254'); g.addColorStop(1, '#12082e');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // هالة دهبية خفيفة فوق على اليمين + إطار
  const halo = ctx.createRadialGradient(W - 120, 40, 10, W - 120, 40, 420);
  halo.addColorStop(0, 'rgba(216,180,90,.35)'); halo.addColorStop(1, 'rgba(216,180,90,0)');
  ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = GOLD; ctx.lineWidth = 4; rr(ctx, 10, 10, W - 20, H - 20, 28); ctx.stroke();

  // الأفاتار + الاسم + عنوان السنة
  const R = 74; const cx = 128; const cy = 138;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  let drew = false;
  if (avatarUrl && /^https?:\/\//.test(avatarUrl)) {
    try { ctx.drawImage(await loadImage(await fetchImageBuffer(avatarUrl)), cx - R, cy - R, R * 2, R * 2); drew = true; } catch { /* fallback */ }
  }
  if (!drew) {
    ctx.fillStyle = VIOLET; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = `700 64px ${FONT}`;
    ctx.fillText(String(username || '?').trim().charAt(0).toUpperCase() || '?', cx, cy + 22);
  }
  ctx.restore();
  ctx.lineWidth = 5; ctx.strokeStyle = GOLD;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

  const tx = 240; const maxW = W - tx - 48;
  ctx.textAlign = 'left';
  ctx.fillStyle = GOLD;
  ctx.fillText(fit(ctx, `🎁 ملخص ${year || ''} | ${year || ''} Wrapped`, 700, 40, maxW), tx, 104);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fit(ctx, username || '', 700, 48, maxW), tx, 162);
  ctx.fillStyle = '#cfcfe6';
  ctx.fillText(fit(ctx, titleFor(recap), 400, 30, maxW), tx, 206);

  // شبكة إحصائيات 2×2
  const stats = [
    ['💬 الرسائل | Messages', (Number(recap.messages) || 0).toLocaleString('en-US')],
    ['🎙️ وقت الصوت | Voice', fmtDuration(recap.voiceSeconds)],
    ['🏆 انتصارات الألعاب | Wins', String(Number(recap.gameWins) || 0)],
    ['🕐 أنشط ساعة | Peak hour', hourLabel(recap.peakHour)],
  ];
  const gx = 56; const gy = 258; const gw = (W - gx * 2 - 24) / 2; const gh = 104;
  stats.forEach(([label, value], idx) => {
    const x = gx + (idx % 2) * (gw + 24);
    const y = gy + Math.floor(idx / 2) * (gh + 20);
    ctx.fillStyle = 'rgba(255,255,255,.07)'; rr(ctx, x, y, gw, gh, 18); ctx.fill();
    ctx.strokeStyle = 'rgba(216,180,90,.45)'; ctx.lineWidth = 2; rr(ctx, x, y, gw, gh, 18); ctx.stroke();
    ctx.textAlign = 'left'; ctx.fillStyle = '#cfcfe6';
    ctx.fillText(fit(ctx, label, 400, 24, gw - 40), x + 24, y + 40);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(fit(ctx, value, 700, 38, gw - 40), x + 24, y + 84);
  });

  ctx.fillStyle = '#a89f8d'; ctx.textAlign = 'left'; ctx.font = `400 24px ${FONT}`;
  if (guildName) ctx.fillText(fit(ctx, guildName, 400, 24, W - 240), 56, H - 34);
  ctx.fillStyle = GOLD; ctx.textAlign = 'right'; ctx.font = `700 26px ${FONT}`;
  ctx.fillText('M̷e̷G̷z̷', W - 48, H - 34);
  return c.toBuffer('image/png');
}

module.exports = {
  ensure, recordMessages, recordVoice, recordGameWin, getRecap, wrappedCard,
  titleFor, scoreFor, fmtDuration, hourLabel,
};
