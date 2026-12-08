// التحقق عبر الويب (Web Verification) — امتداد اختياري لخدمة verify (web_enabled).
// الفكرة: البوت يصدر توكن لمرة واحدة، العضو يفتح صفحة الداشبورد {DASHBOARD_URL}/verify/[token]،
// الصفحة (بعد تسجيل دخول Discord) بتعرض إشعار خصوصية عربي صريح وزر تشغيل الفحص،
// ومسار API في الداشبورد بيستعلم عن إشارة VPN/Proxy من ip-api.com (مجاني، من غير مفتاح)،
// وبيحسب درجة خطورة حساب بديل (alt-risk) 0..100 وبيخزّن النتيجة فقط:
//   الدرجة + الأعلام + هاش SHA-256 للـIP + الطابع الزمني.
// الـIP الخام مش بيتخزّن في أي مكان — لا هنا ولا في الداشبورد (اتأكد بالبحث في الكود).
// البوت بيقرأ النتائج في فحصه الدوري (sweep) وبيدّي رتب التحقق لو الدرجة تحت حد السيرفر،
// وغير كده بيحوّل العضو لمراجعة يدوية في روم المراجعة/السجل.
//
// الجداول (CREATE TABLE IF NOT EXISTS):
//   web_verify_tokens  (token_hash PK, guild_id, user_id, expires_at, used_at, created_at)
//   web_verify_results (id, guild_id, user_id, score, flags JSONB, ip_hash, created_at,
//                       processed_at, outcome) — outcome: granted | review | gone
const crypto = require('crypto');
// db بيتحمّل كسولًا عشان الدوال النقية تفضل قابلة للاختبار من غير اتصال قاعدة بيانات
let _db = null;
const db = () => (_db || (_db = require('./db')));

// ---------- دوال نقية (بيختبرها الـharness من غير DB) ----------

// توكن خام (بيتبعت للعضو في الرابط بس) + الهاش اللي بيتخزّن
function newToken() {
  return crypto.randomBytes(32).toString('base64url'); // 43 حرف
}
const hashToken = (raw) => crypto.createHash('sha256').update(String(raw || '')).digest('hex');
const hashIp = (ip) => crypto.createHash('sha256').update(String(ip || '')).digest('hex');

// حالة التوكن: ok | missing | used | expired
function tokenState(row, now = Date.now()) {
  if (!row) return 'missing';
  if (row.used_at) return 'used';
  if (new Date(row.expires_at).getTime() <= now) return 'expired';
  return 'ok';
}

// أوزان الدرجة — لازم تطابق dashpush/lib/webverify.js بالحرف (نفس الأرقام)
const WEIGHTS = { proxy: 45, hosting: 35, mobile: -10, ageLt1d: 40, ageLt7d: 25, ageLt30d: 10 };

// حساب درجة خطورة الحساب البديل 0..100 من إشارة الـIP + عمر الحساب.
// signals: { proxy, hosting, mobile } من ip-api.com، accountAgeDays: عمر حساب Discord بالأيام.
function computeScore(signals = {}, accountAgeDays = 0) {
  const flags = [];
  let score = 0;
  if (signals.proxy) { score += WEIGHTS.proxy; flags.push('proxy'); }
  if (signals.hosting) { score += WEIGHTS.hosting; flags.push('hosting'); }
  if (signals.mobile) { score += WEIGHTS.mobile; flags.push('mobile'); }
  const age = Number(accountAgeDays) || 0;
  if (age < 1) { score += WEIGHTS.ageLt1d; flags.push('age_lt_1d'); }
  else if (age < 7) { score += WEIGHTS.ageLt7d; flags.push('age_lt_7d'); }
  else if (age < 30) { score += WEIGHTS.ageLt30d; flags.push('age_lt_30d'); }
  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, flags };
}

// القرار: تحت الحد → منح الرتب، عند/فوق الحد → مراجعة يدوية
const DEFAULT_THRESHOLD = 50;
function decision(score, threshold = DEFAULT_THRESHOLD) {
  const t = Number.isFinite(Number(threshold)) ? Number(threshold) : DEFAULT_THRESHOLD;
  return score < t ? 'grant' : 'review';
}

// عمر الحساب من Snowflake بتاع Discord (نفس اللي الداشبورد بيستخدمه من جلسة المستخدم)
function accountAgeDaysFromSnowflake(id, now = Date.now()) {
  try {
    const ms = Number((BigInt(String(id)) >> 22n) + 1420070400000n);
    return Math.max(0, (now - ms) / 864e5);
  } catch { return 0; }
}

// ---------- DB ----------
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db().q(`CREATE TABLE IF NOT EXISTS web_verify_tokens (
        token_hash TEXT PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db().q('CREATE INDEX IF NOT EXISTS web_verify_tokens_user_idx ON web_verify_tokens (guild_id, user_id)');
      await db().q(`CREATE TABLE IF NOT EXISTS web_verify_results (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
        score INTEGER NOT NULL, flags JSONB DEFAULT '[]', ip_hash TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(), processed_at TIMESTAMPTZ, outcome TEXT)`);
      await db().q('CREATE INDEX IF NOT EXISTS web_verify_results_pending_idx ON web_verify_results (processed_at, id)');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// إصدار توكن جديد لعضو (بيبطل أي توكنات قديمة غير مستخدمة لنفس العضو في نفس السيرفر).
// بيرجع الرابط الكامل لصفحة التحقق.
async function issueToken(guildId, userId, ttlMinutes = 15) {
  await init();
  const ttl = Math.min(120, Math.max(5, Number(ttlMinutes) || 15));
  await db().q('DELETE FROM web_verify_tokens WHERE guild_id=$1 AND user_id=$2 AND used_at IS NULL', [guildId, userId]);
  const raw = newToken();
  await db().q('INSERT INTO web_verify_tokens(token_hash,guild_id,user_id,expires_at) VALUES($1,$2,$3,$4)',
    [hashToken(raw), guildId, userId, new Date(Date.now() + ttl * 60000)]);
  const base = (process.env.DASHBOARD_URL || 'https://megz-dashboard.vercel.app').replace(/\/+$/, '');
  return { url: `${base}/verify/${raw}`, expiresMinutes: ttl };
}

// آخر نتيجة تحقق ويب لعضو (لعرض الحالة في /verify-web status)
async function latestResult(guildId, userId) {
  await init();
  const { rows: [r] } = await db().q(
    'SELECT score, flags, outcome, processed_at, created_at FROM web_verify_results WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 1',
    [guildId, userId]);
  return r || null;
}

// نتائج لسه البوت ماعالجهاش (للسويب)
async function pendingResults(limit = 50) {
  await init();
  const { rows } = await db().q(
    'SELECT * FROM web_verify_results WHERE processed_at IS NULL ORDER BY id ASC LIMIT $1', [limit]);
  return rows;
}

async function markProcessed(id, outcome) {
  await db().q('UPDATE web_verify_results SET processed_at=NOW(), outcome=$2 WHERE id=$1', [id, outcome]).catch(() => {});
}

// تنضيف دوري: توكنات منتهية/مستخدمة أقدم من يوم + نتائج أقدم من 90 يوم (حد أدنى للاحتفاظ)
async function cleanup() {
  await init();
  await db().q("DELETE FROM web_verify_tokens WHERE (used_at IS NOT NULL OR expires_at < NOW()) AND created_at < NOW() - INTERVAL '1 day'").catch(() => {});
  await db().q("DELETE FROM web_verify_results WHERE created_at < NOW() - INTERVAL '90 days'").catch(() => {});
}

module.exports = {
  newToken, hashToken, hashIp, tokenState, computeScore, decision,
  accountAgeDaysFromSnowflake, WEIGHTS, DEFAULT_THRESHOLD,
  init, issueToken, latestResult, pendingResults, markProcessed, cleanup,
};
