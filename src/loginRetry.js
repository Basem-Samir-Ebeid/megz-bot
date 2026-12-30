// 🔌 صمود تسجيل الدخول: شبكة الشغل بطيئة/بتقطع، و«Opening handshake has timed out»
// كان بيوقع العملية كلها (uncaughtException → exit) فالبوتات تفضل واقعة رغم إن
// العمليات RUNNING. هنا تصنيف الأخطاء المؤقتة + backoff + تأخير إقلاع متدرج للعيلة
// (الستة ما يفتحوش handshake في نفس اللحظة ويخنقوا الشبكة).
const TRANSIENT_CODES = ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH', 'ECONNABORTED'];
const TRANSIENT_TEXT = /handshake has timed out|socket hang up|network|websocket.*(closed|error)|connection (reset|timed out|closed)|getaddrinfo|TLS.*timeout/i;

function isTransientNetworkError(e) {
  if (!e) return false;
  if (TRANSIENT_CODES.includes(e.code)) return true;
  return TRANSIENT_TEXT.test(String(e.message || e));
}
function isFatalLoginError(e) {
  const t = String(e?.message || e || '');
  return /token.*invalid|invalid.*token|401|unauthorized|disallowed intents|used disallowed/i.test(t) || e?.code === 'TokenInvalid';
}
// 5s,10s,20s,40s ثم سقف 60s + jitter بسيط
function backoffMs(attempt, rand = Math.random) {
  const base = Math.min(60000, 5000 * 2 ** Math.max(0, attempt));
  return base + Math.floor(rand() * 2000);
}
// إقلاع متدرج: الأساسي والقرآن أولًا، الموسيقى بعدها
const START_DELAYS = { main: 0, quran: 5000, voice: 10000, pop: 15000, rock: 25000, jazz: 35000 };
function startDelayMs(id, env = process.env) {
  const override = Number(env.BOT_START_DELAY_MS);
  if (Number.isFinite(override) && override >= 0 && env.BOT_START_DELAY_MS !== undefined && env.BOT_START_DELAY_MS !== '') return override;
  return START_DELAYS[id] ?? 0;
}
module.exports = { isTransientNetworkError, isFatalLoginError, backoffMs, startDelayMs, START_DELAYS };
