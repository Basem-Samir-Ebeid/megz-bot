// ============================================================
// تتبّع النشاط العميق (Deep Activity Tracking) + رتب النشاط (StatRoles)
// ------------------------------------------------------------
// ليه ما اعتمدناش على اللي موجود؟
// - levels.voiceTick: بيمنح XP صوتي كل دقيقة للأعضاء الحاليين في الرومات،
//   لكنه مش بيحفظ «مين قعد فين وإمتى» (مفيش تاريخ لكل قناة/ساعة).
// - stats.js: بيجمّع عدّادات يومية على مستوى السيرفر كله (daily_stats)
//   وقناة/عضو للرسائل بس (channel_stats / member_daily_stats) من غير بُعد
//   «قناة صوتية × ساعة» — وملف stats.js مملوك لبنّاء تاني، فمش بنلمسه.
// هذا الموديول مستقل تمامًا: جداوله لوحده، وتجميعه متجمّع (batched)،
// ومفيش أي كتابة DB مع كل حدث صوتي.
//
// الجداول (بتتكوّن lazily أول استخدام):
// - voice_activity_hourly(guild_id, user_id, channel_id, hour_bucket, seconds)
//   hour_bucket = بداية الساعة (TIMESTAMPTZ)، والدقائق = seconds/60.
// - message_activity_daily(guild_id, user_id, channel_id, day, messages)
// - statrole_grants(guild_id, user_id, role_id, granted_at) — عشان الإزالة
//   تمس بس الرتب اللي إحنا منحناها، مش أي رتبة مع العضو من مصدر تاني.
//
// التوصيل (من غير تعديل أي ملف مملوك لغيرنا):
// - src/events/activity.js (ملف جديد) بيسجّل VoiceStateUpdate + MessageCreate
//   + ClientReady (بيشغّل init: السويب الدوري + الفلاش + تنضيف الاحتفاظ).
//   index.js بيحمّل كل ملفات src/events تلقائيًا فمفيش تعديل مطلوب هناك.
// - بديل/إضافة اختيارية موثّقة في snippets/activity.md لو حد عايز ينده
//   activity.onVoiceState من src/events/voice.js الحالي بدل ملف منفصل.
// ============================================================
const db = require('./db');
const cfg = require('./config');
const access = require('./access');

// القيم الافتراضية المحلية — بتندمج فوق أي config محفوظ تحت خدمة 'activity'
// (إضافة DEFAULTS الرسمية للداشبورد موثّقة في snippets/activity.md).
const DEFAULT_CFG = {
  enabled: true,
  count_deaf: false,        // الصامت سمعيًا (deaf) وقته ما يتحسبش — زي levels
  count_afk: false,         // روم الـ AFK ما يتحسبش
  ignore_channels: [],      // قنوات صوتية مستثناة
  ignore_roles: [],         // أعضاء بالرتب دي نشاطهم ما يتسجلش
  retention_days: 90,       // الاحتفاظ بالبيانات (≥ 90 يوم)
  sweep_seconds: 60,        // كل قد إيه السويب يجمّع الجلسات الجارية
  flush_seconds: 60,        // كل قد إيه البفر يتصبّ في الداتابيز
  statroles_enabled: true,
  statrole_sweep_minutes: 15,
  statroles: [],            // [{metric:'voice'|'messages', threshold:Number, window_days:Number, role:'<roleId>'}]
};

const HOUR = 3600000;
const DAY = 86400000;

// ---------- أدوات نقية (pure) — دي اللي الهيرنس بيختبرها مباشرة ----------
const hourStartMs = (ms) => Math.floor(ms / HOUR) * HOUR;

// بيقسّم مقطع [startMs, endMs) على حدود الساعات ويرجّع [{hourStart, seconds}]
function splitByHour(startMs, endMs) {
  const out = [];
  if (!(endMs > startMs)) return out;
  let cur = startMs;
  while (cur < endMs) {
    const next = Math.min(endMs, hourStartMs(cur) + HOUR);
    out.push({ hourStart: hourStartMs(cur), seconds: (next - cur) / 1000 });
    cur = next;
  }
  return out;
}

const dayKey = (ms) => new Date(ms).toLocaleDateString('en-CA'); // YYYY-MM-DD بالتوقيت المحلي

// نطاقات الفترات للأوامر: today / week / month / all
function periodRange(period, nowMs = Date.now()) {
  if (period === 'today') { const d = new Date(nowMs); d.setHours(0, 0, 0, 0); return { fromMs: d.getTime(), label: 'اليوم' }; }
  if (period === 'week') return { fromMs: nowMs - 7 * DAY, label: 'آخر ٧ أيام' };
  if (period === 'month') return { fromMs: nowMs - 30 * DAY, label: 'آخر ٣٠ يوم' };
  return { fromMs: null, label: 'كل الوقت' };
}

// قرار رتب النشاط النقي: metrics = Map(userId -> value)، holders = Set(userId)
// اللي معاهم الرتبة *منّا* حاليًا (من statrole_grants).
// المنح: القيمة >= العتبة ومش حامل. الإزالة: حامل والقيمة < العتبة.
function decideStatroles(metrics, holders, threshold) {
  const grant = [];
  const remove = [];
  const t = Number(threshold) || 0;
  for (const uid of holders) if ((metrics.get(uid) || 0) < t) remove.push(uid);
  for (const [uid, v] of metrics) if (v >= t && !holders.has(uid)) grant.push(uid);
  return { grant, remove };
}

// ---------- الحالة الداخلية ----------
const sessions = new Map(); // `${gid}:${uid}` -> {gid, uid, cid, since}
const pendingVoice = new Map(); // `${gid}|${uid}|${cid}|${hourStartMs}` -> seconds (float)
const pendingMsgs = new Map(); // `${gid}|${uid}|${cid}|${day}` -> count
let tablesReady = null;
let timersStarted = false;

async function ensureTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS voice_activity_hourly (
        guild_id TEXT, user_id TEXT, channel_id TEXT, hour_bucket TIMESTAMPTZ, seconds BIGINT DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, channel_id, hour_bucket))`);
      await db.q(`CREATE INDEX IF NOT EXISTS voice_activity_guild_hour_idx ON voice_activity_hourly (guild_id, hour_bucket DESC)`).catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS message_activity_daily (
        guild_id TEXT, user_id TEXT, channel_id TEXT, day DATE, messages INTEGER DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, channel_id, day))`);
      await db.q(`CREATE TABLE IF NOT EXISTS statrole_grants (
        guild_id TEXT, user_id TEXT, role_id TEXT, granted_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (guild_id, user_id, role_id))`);
    })().catch((e) => { tablesReady = null; throw e; });
  }
  return tablesReady;
}

async function getCfg(gid) {
  const c = await cfg.get(gid, 'activity').catch(() => ({}));
  return { ...DEFAULT_CFG, ...(c || {}) };
}

// هل حالة الصوت دي «بتتحسب»؟ (في روم، مش بوت، مش AFK/مستثنى، ومش deaf لو متظبط كده)
function isCounting(state, c) {
  if (!state || !state.channelId || !state.member || state.member.user?.bot) return false;
  if (!c.count_afk && state.guild?.afkChannelId && state.channelId === state.guild.afkChannelId) return false;
  if ((c.ignore_channels || []).includes(state.channelId)) return false;
  if (!c.count_deaf && (state.selfDeaf || state.serverDeaf)) return false;
  if ((c.ignore_roles || []).length && state.member.roles?.cache
    && (c.ignore_roles || []).some((r) => state.member.roles.cache.has(r))) return false;
  return true;
}

// بيضيف مقطع جلسة للبفر مقسّمًا على حدود الساعات (من غير أي كتابة DB)
function accrue(sess, nowMs) {
  if (!sess || nowMs <= sess.since) return;
  for (const part of splitByHour(sess.since, nowMs)) {
    const k = `${sess.gid}|${sess.uid}|${sess.cid}|${part.hourStart}`;
    pendingVoice.set(k, (pendingVoice.get(k) || 0) + part.seconds);
  }
  sess.since = nowMs;
}

function closeSession(gid, uid, nowMs) {
  const k = `${gid}:${uid}`;
  const s = sessions.get(k);
  if (s) { accrue(s, nowMs); sessions.delete(k); }
  return s;
}

// مدخل حدث الصوت: join / leave / move / deaf-toggle — كله بيتحل بقاعدة واحدة:
// اقفل أي مقطع مفتوح (واتحسب لحد دلوقتي)، وافتح مقطع جديد لو الحالة الجديدة بتتحسب.
async function onVoiceState(o, n, nowMs = Date.now()) {
  const guild = n?.guild || o?.guild;
  if (!guild) return;
  const member = n?.member || o?.member;
  if (!member || member.user?.bot) return;
  const gid = guild.id;
  const uid = member.id;
  const c = await getCfg(gid);
  if (c.enabled === false) { closeSession(gid, uid, nowMs); return; }
  if (!(await access.ok(gid, 'activity').catch(() => false))) { closeSession(gid, uid, nowMs); return; }
  closeSession(gid, uid, nowMs);
  if (isCounting(n, c)) sessions.set(`${gid}:${uid}`, { gid, uid, cid: n.channelId, since: nowMs });
}

// مدخل الرسائل: عدّاد في الذاكرة بس، والفلاش بيكتبه مجمّعًا (بيتنادى من ملف الحدث الجديد)
function onMessage(msg, cid, nowMs = Date.now()) {
  if (!msg?.guild || !msg.author || msg.author.bot) return;
  const channelId = cid || msg.channelId || msg.channel?.id;
  if (!channelId) return;
  const k = `${msg.guild.id}|${msg.author.id}|${channelId}|${dayKey(nowMs)}`;
  pendingMsgs.set(k, (pendingMsgs.get(k) || 0) + 1);
}

// سويب دوري: بيظبط الجلسات على الحقيقة من voiceStates (بيعالج ضياع حدث أو
// إعادة تشغيل البوت) وبيجمّع وقت الجلسات الجارية لحد دلوقتي في البفر.
async function sweep(client, nowMs = Date.now()) {
  for (const guild of client.guilds.cache.values()) {
    const c = await getCfg(guild.id);
    const on = c.enabled !== false && await access.ok(guild.id, 'activity').catch(() => false);
    const seen = new Set();
    if (on) {
      for (const v of guild.voiceStates.cache.values()) {
        if (!isCounting(v, c)) continue;
        const uid = v.member.id;
        seen.add(uid);
        const k = `${guild.id}:${uid}`;
        const s = sessions.get(k);
        if (!s) sessions.set(k, { gid: guild.id, uid, cid: v.channelId, since: nowMs });
        else if (s.cid !== v.channelId) { accrue(s, nowMs); s.cid = v.channelId; }
      }
    }
    // جلسات مفتوحة لأعضاء مبقوش في صوت (أو الخدمة اتقفلت) → اقفلها
    for (const [k, s] of [...sessions]) if (s.gid === guild.id && !seen.has(s.uid)) closeSession(s.gid, s.uid, nowMs);
    // تجميع الجلسات الجارية لحد دلوقتي (من غير قفلها)
    for (const s of sessions.values()) if (s.gid === guild.id) accrue(s, nowMs);
  }
}

// الفلاش المجمّع: كويري واحدة متعددة الصفوف لكل جدول، مش كتابة لكل حدث.
async function flush() {
  if (!pendingVoice.size && !pendingMsgs.size) return;
  await ensureTables();
  const v = new Map(pendingVoice); pendingVoice.clear();
  const m = new Map(pendingMsgs); pendingMsgs.clear();
  // نسخة لملخص الـ Wrapped السنوي — بتتبعت بس بعد نجاح الكتابة الأصلية كلها
  let wrappedVoice = [];
  let wrappedMsgs = [];
  let flushed = false;
  try {
    if (v.size) {
      const rows = [...v.entries()].map(([k, sec]) => { const [gid, uid, cid, h] = k.split('|'); return { gid, uid, cid, h: Number(h), sec: Math.round(sec) }; }).filter((r) => r.sec > 0);
      if (rows.length) {
        const vals = [];
        const params = [];
        rows.forEach((r, i) => { const b = i * 5; vals.push(`($${b + 1},$${b + 2},$${b + 3},to_timestamp($${b + 4}),$${b + 5})`); params.push(r.gid, r.uid, r.cid, r.h / 1000, r.sec); });
        await db.q(`INSERT INTO voice_activity_hourly(guild_id,user_id,channel_id,hour_bucket,seconds) VALUES ${vals.join(',')}
                    ON CONFLICT (guild_id,user_id,channel_id,hour_bucket)
                    DO UPDATE SET seconds = voice_activity_hourly.seconds + EXCLUDED.seconds`, params);
        wrappedVoice = rows.map((r) => ({ gid: r.gid, uid: r.uid, hourStartMs: r.h, sec: r.sec }));
      }
    }
    if (m.size) {
      const rows = [...m.entries()].map(([k, n]) => { const [gid, uid, cid, day] = k.split('|'); return { gid, uid, cid, day, n }; });
      const vals = [];
      const params = [];
      rows.forEach((r, i) => { const b = i * 5; vals.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4}::date,$${b + 5})`); params.push(r.gid, r.uid, r.cid, r.day, r.n); });
      await db.q(`INSERT INTO message_activity_daily(guild_id,user_id,channel_id,day,messages) VALUES ${vals.join(',')}
                  ON CONFLICT (guild_id,user_id,channel_id,day)
                  DO UPDATE SET messages = message_activity_daily.messages + EXCLUDED.messages`, params);
      wrappedMsgs = rows.map((r) => ({ gid: r.gid, uid: r.uid, day: r.day, n: r.n }));
    }
    flushed = true;
  } catch (e) {
    // رجّع البيانات للبفر عشان ما تضيعش مع فشل مؤقت
    for (const [k, sec] of v) pendingVoice.set(k, (pendingVoice.get(k) || 0) + sec);
    for (const [k, n] of m) pendingMsgs.set(k, (pendingMsgs.get(k) || 0) + n);
    console.error('[activity:flush]', e.message);
  }
  // تغذية الـ Wrapped السنوي (جداوله مفيهاش حذف احتفاظ) — فشله عمره ما
  // يوقّع الفلاش ولا يرجّع البفر؛ أقصى حاجة ملخص ناقص حبة.
  if (flushed && (wrappedVoice.length || wrappedMsgs.length)) {
    try {
      const wrapped = require('./wrapped');
      if (wrappedVoice.length) await wrapped.recordVoice(wrappedVoice);
      if (wrappedMsgs.length) await wrapped.recordMessages(wrappedMsgs);
    } catch (e) { console.error('[activity:wrapped]', e.message); }
  }
}

// تنضيف الاحتفاظ: أقدم من retention_days بتاعة كل سيرفر يتحذف (بيشتغل
// يوميًا من init). الإعداد كان وهميًا والتنضيف ثابت 90 يوم (تدقيق
// 2026-12-29). سيرفر من غير إعداد = 90؛ القيمة بتتقيّد 7..3650 يوم عشان
// غلطة إدخال ما تمسحش التاريخ كله.
const clampRetention = (v) => Math.min(3650, Math.max(7, Math.floor(Number(v)) || 90));
async function cleanup() {
  await ensureTables();
  const { rows } = await db.q("SELECT guild_id, config FROM service_config WHERE service='activity'").catch(() => ({ rows: [] }));
  const configured = new Set();
  for (const r of rows) {
    configured.add(String(r.guild_id));
    const days = clampRetention(r.config?.retention_days);
    await db.q("DELETE FROM voice_activity_hourly WHERE guild_id=$1 AND hour_bucket < NOW() - ($2 || ' days')::interval", [r.guild_id, String(days)]);
    await db.q('DELETE FROM message_activity_daily WHERE guild_id=$1 AND day < CURRENT_DATE - $2::int', [r.guild_id, days]);
  }
  // سيرفرات من غير صف إعدادات: الافتراضي 90 يوم زي ما كان
  const rest = [...configured];
  await db.q("DELETE FROM voice_activity_hourly WHERE hour_bucket < NOW() - INTERVAL '90 days' AND guild_id <> ALL($1::text[])", [rest]);
  await db.q('DELETE FROM message_activity_daily WHERE day < CURRENT_DATE - 90 AND guild_id <> ALL($1::text[])', [rest]);
}

// ---------- استعلامات الأوامر ----------
const periodClause = (period, nowMs) => {
  const { fromMs, label } = periodRange(period, nowMs);
  return { fromMs, label };
};

async function userSummary(gid, uid) {
  await ensureTables();
  const [voiceAll, voiceWeek, msgAll, msgWeek, topCh, bestHour] = await Promise.all([
    db.q('SELECT COALESCE(SUM(seconds),0)::bigint AS s FROM voice_activity_hourly WHERE guild_id=$1 AND user_id=$2', [gid, uid]),
    db.q("SELECT COALESCE(SUM(seconds),0)::bigint AS s FROM voice_activity_hourly WHERE guild_id=$1 AND user_id=$2 AND hour_bucket >= NOW() - INTERVAL '7 days'", [gid, uid]),
    db.q('SELECT COALESCE(SUM(messages),0)::bigint AS n FROM message_activity_daily WHERE guild_id=$1 AND user_id=$2', [gid, uid]),
    db.q("SELECT COALESCE(SUM(messages),0)::bigint AS n FROM message_activity_daily WHERE guild_id=$1 AND user_id=$2 AND day >= CURRENT_DATE - 7", [gid, uid]),
    db.q('SELECT channel_id, SUM(seconds)::bigint AS s FROM voice_activity_hourly WHERE guild_id=$1 AND user_id=$2 GROUP BY channel_id ORDER BY s DESC LIMIT 1', [gid, uid]),
    db.q("SELECT EXTRACT(HOUR FROM hour_bucket)::int AS h, SUM(seconds)::bigint AS s FROM voice_activity_hourly WHERE guild_id=$1 AND user_id=$2 AND hour_bucket >= NOW() - INTERVAL '28 days' GROUP BY h ORDER BY s DESC LIMIT 1", [gid, uid]),
  ]);
  return {
    voiceSecondsAll: Number(voiceAll.rows[0].s), voiceSecondsWeek: Number(voiceWeek.rows[0].s),
    messagesAll: Number(msgAll.rows[0].n), messagesWeek: Number(msgWeek.rows[0].n),
    topChannelId: topCh.rows[0]?.channel_id || null, topChannelSeconds: Number(topCh.rows[0]?.s || 0),
    bestHour: bestHour.rows[0] ? Number(bestHour.rows[0].h) : null,
  };
}

// metric: 'voice' (ثواني) | 'messages' (عدد) — period: today|week|month|all
async function topList(gid, metric, period, limit = 10) {
  await ensureTables();
  const { fromMs } = periodClause(period);
  if (metric === 'voice') {
    const { rows } = fromMs
      ? await db.q('SELECT user_id, SUM(seconds)::bigint AS v FROM voice_activity_hourly WHERE guild_id=$1 AND hour_bucket >= to_timestamp($2) GROUP BY user_id ORDER BY v DESC LIMIT $3', [gid, fromMs / 1000, limit])
      : await db.q('SELECT user_id, SUM(seconds)::bigint AS v FROM voice_activity_hourly WHERE guild_id=$1 GROUP BY user_id ORDER BY v DESC LIMIT $2', [gid, limit]);
    return rows.map((r) => ({ userId: r.user_id, value: Number(r.v) }));
  }
  const { rows } = fromMs
    ? await db.q('SELECT user_id, SUM(messages)::bigint AS v FROM message_activity_daily WHERE guild_id=$1 AND day >= $2::date GROUP BY user_id ORDER BY v DESC LIMIT $3', [gid, dayKey(fromMs), limit])
    : await db.q('SELECT user_id, SUM(messages)::bigint AS v FROM message_activity_daily WHERE guild_id=$1 GROUP BY user_id ORDER BY v DESC LIMIT $2', [gid, limit]);
  return rows.map((r) => ({ userId: r.user_id, value: Number(r.v) }));
}

async function channelDrilldown(gid, cid, period) {
  await ensureTables();
  const { fromMs, label } = periodClause(period);
  const vq = fromMs
    ? await db.q('SELECT user_id, SUM(seconds)::bigint AS v FROM voice_activity_hourly WHERE guild_id=$1 AND channel_id=$2 AND hour_bucket >= to_timestamp($3) GROUP BY user_id ORDER BY v DESC LIMIT 10', [gid, cid, fromMs / 1000])
    : await db.q('SELECT user_id, SUM(seconds)::bigint AS v FROM voice_activity_hourly WHERE guild_id=$1 AND channel_id=$2 GROUP BY user_id ORDER BY v DESC LIMIT 10', [gid, cid]);
  const mq = fromMs
    ? await db.q('SELECT COALESCE(SUM(messages),0)::bigint AS n, COUNT(DISTINCT user_id)::int AS u FROM message_activity_daily WHERE guild_id=$1 AND channel_id=$2 AND day >= $3::date', [gid, cid, dayKey(fromMs)])
    : await db.q('SELECT COALESCE(SUM(messages),0)::bigint AS n, COUNT(DISTINCT user_id)::int AS u FROM message_activity_daily WHERE guild_id=$1 AND channel_id=$2', [gid, cid]);
  return {
    label,
    voiceUsers: vq.rows.map((r) => ({ userId: r.user_id, value: Number(r.v) })),
    voiceSeconds: vq.rows.reduce((a, r) => a + Number(r.v), 0),
    voiceUnique: vq.rows.length,
    messages: Number(mq.rows[0].n), messageUsers: Number(mq.rows[0].u),
  };
}

// خريطة حرارة: مصفوفة [يوم الأسبوع 0=الأحد..6][ساعة 0..23] = ثواني صوت (آخر 28 يوم افتراضيًا)
// uid اختياري: عضو معيّن، أو null = السيرفر كله.
async function heatmap(gid, uid, days = 28) {
  await ensureTables();
  const { rows } = uid
    ? await db.q("SELECT hour_bucket, SUM(seconds)::bigint AS s FROM voice_activity_hourly WHERE guild_id=$1 AND user_id=$2 AND hour_bucket >= NOW() - ($3 || ' days')::interval GROUP BY hour_bucket", [gid, uid, String(days)])
    : await db.q("SELECT hour_bucket, SUM(seconds)::bigint AS s FROM voice_activity_hourly WHERE guild_id=$1 AND hour_bucket >= NOW() - ($2 || ' days')::interval GROUP BY hour_bucket", [gid, String(days)]);
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const r of rows) { const d = new Date(r.hour_bucket); grid[d.getDay()][d.getHours()] += Number(r.s); }
  return grid;
}

// ---------- رتب النشاط (StatRoles) ----------
async function metricForWindow(gid, metric, windowDays) {
  await ensureTables();
  const days = Math.max(1, Number(windowDays) || 7);
  if (metric === 'voice') {
    const { rows } = await db.q("SELECT user_id, SUM(seconds)::float8 / 3600 AS v FROM voice_activity_hourly WHERE guild_id=$1 AND hour_bucket >= NOW() - ($2 || ' days')::interval GROUP BY user_id", [gid, String(days)]);
    return new Map(rows.map((r) => [r.user_id, Number(r.v)]));
  }
  const { rows } = await db.q('SELECT user_id, SUM(messages)::float8 AS v FROM message_activity_daily WHERE guild_id=$1 AND day > CURRENT_DATE - $2 GROUP BY user_id', [gid, days]);
  return new Map(rows.map((r) => [r.user_id, Number(r.v)]));
}

// سويب الرتب: منح عند تجاوز العتبة داخل النافذة، وإزالة عند النزول تحتها.
// الإزالة بتطال بس الرتب المسجّلة عندنا في statrole_grants.
const statroleLastRun = new Map(); // guild_id -> آخر سويب (لـstatrole_sweep_minutes لكل سيرفر)
async function statroleSweep(client, nowMs = Date.now()) {
  await ensureTables();
  for (const guild of client.guilds.cache.values()) {
    const c = await getCfg(guild.id);
    // statrole_sweep_minutes كان وهميًا والفاصل ثابت 15 دقيقة: دلوقتي كل
    // سيرفر بيشتغل بفاصله (1..1440 دقيقة) والفحص نفسه كل دقيقة من init.
    const everyMs = Math.min(1440, Math.max(1, Number(c.statrole_sweep_minutes) || 15)) * 60000;
    if (nowMs - (statroleLastRun.get(guild.id) || 0) < everyMs) continue;
    statroleLastRun.set(guild.id, nowMs);
    if (c.enabled === false || !c.statroles_enabled || !Array.isArray(c.statroles) || !c.statroles.length) continue;
    if (!(await access.ok(guild.id, 'activity').catch(() => false))) continue;
    for (const rule of c.statroles) {
      if (!rule?.role || !['voice', 'messages'].includes(rule.metric)) continue;
      const threshold = Number(rule.threshold) || 0;
      if (threshold <= 0) continue;
      const metrics = await metricForWindow(guild.id, rule.metric, rule.window_days);
      const { rows: grantRows } = await db.q('SELECT user_id FROM statrole_grants WHERE guild_id=$1 AND role_id=$2', [guild.id, rule.role]);
      const holders = new Set(grantRows.map((r) => r.user_id));
      const { grant, remove } = decideStatroles(metrics, holders, threshold);
      for (const uid of grant) {
        const member = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
        if (!member || member.roles.cache.has(rule.role)) { if (member) await db.q('INSERT INTO statrole_grants(guild_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, uid, rule.role]); continue; }
        if (!access.guardRoleGrant(guild, rule.role, 'statrole')) continue;
        const okAdd = await member.roles.add(rule.role).then(() => true, () => false);
        if (okAdd) await db.q('INSERT INTO statrole_grants(guild_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, uid, rule.role]);
      }
      for (const uid of remove) {
        const member = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
        if (member && member.roles.cache.has(rule.role)) await member.roles.remove(rule.role).catch(() => {});
        await db.q('DELETE FROM statrole_grants WHERE guild_id=$1 AND user_id=$2 AND role_id=$3', [guild.id, uid, rule.role]);
      }
    }
  }
}

// ---------- التشغيل ----------
function init(client) {
  if (timersStarted) return;
  timersStarted = true;
  ensureTables().catch((e) => console.error('[activity:init]', e.message));
  let sweepEvery = 60000;
  let flushEvery = 60000;
  // بنقرأ إعدادات أول سيرفر متاح كمرجع للتوقيتات (الافتراضي 60s) — التوقيت عالمي للموديول
  const first = client.guilds.cache.first();
  if (first) getCfg(first.id).then((c) => { sweepEvery = Math.max(15, Number(c.sweep_seconds) || 60) * 1000; flushEvery = Math.max(15, Number(c.flush_seconds) || 60) * 1000; }).catch(() => {});
  const runSweep = () => sweep(client).catch((e) => console.error('[activity:sweep]', e.message));
  const runFlush = () => flush().catch((e) => console.error('[activity:flush]', e.message));
  const runRoles = () => statroleSweep(client).catch((e) => console.error('[activity:statroles]', e.message));
  const runClean = () => cleanup().catch((e) => console.error('[activity:cleanup]', e.message));
  setTimeout(runSweep, 20000); setInterval(runSweep, sweepEvery).unref?.();
  setTimeout(runFlush, 45000); setInterval(runFlush, flushEvery).unref?.();
  setTimeout(runRoles, 90000); setInterval(runRoles, 60000).unref?.(); // الفاصل الفعلي لكل سيرفر جوه statroleSweep
  setTimeout(runClean, 120000); setInterval(runClean, 24 * 3600000).unref?.();
}

module.exports = {
  DEFAULT_CFG, getCfg, ensureTables,
  onVoiceState, onMessage, sweep, flush, cleanup, init,
  userSummary, topList, channelDrilldown, heatmap,
  metricForWindow, statroleSweep,
  // للاختبارات فقط
  _pure: { hourStartMs, splitByHour, dayKey, periodRange, decideStatroles, isCounting, clampRetention },
  _state: { sessions, pendingVoice, pendingMsgs, accrue, closeSession },
};
