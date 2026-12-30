// سياسة فشل تنبيهات الخلاصات: الحالات المعروفة/المؤقتة لا تصل لروم الأخطاء.
// Reddit من غير OAuth محجوب معروفًا من شبكات كثيرة، وYouTube 502/503/504
// خطأ بوابة/خادم مؤقت. هذه الحالات تُسجل محليًا فقط، مع تراجع زمني متدرج،
// وتنبيه مجمع واحد للمالك إذا استمرت 24 ساعة، ثم مرة أسبوعيًا كحد أقصى.
// الأخطاء الأخرى (قناة محذوفة، إعداد غلط، OAuth مضبوط وفاشل...) تفضل حقيقية
// وتُبلَّغ بعد 5 فشلات متتالية كما كان.

const LONG_ALERT_AFTER_MS = 24 * 3600 * 1000;
const LONG_ALERT_REPEAT_MS = 7 * 24 * 3600 * 1000;
const REAL_ALERT_AT = 5;
// بعد كل فشل مؤقت: 15د، 30د، ساعة، ساعتان، 4 ساعات، ثم 6 ساعات كحد أقصى.
const TRANSIENT_BACKOFF_MS = [15, 30, 60, 120, 240, 360].map((m) => m * 60000);
// بعد إبلاغ خطأ حقيقي لا نضرب المصدر كل جولة؛ إعادة فحص كل ساعة تكفي لاكتشاف الرجوع.
const REAL_BACKOFF_MS = 3600 * 1000;

function whyOf(err) {
  return String(err?.cause?.code || err?.message || err || 'unknown');
}

function isGatewayError(err) {
  return /\bHTTP (502|503|504)\b/.test(whyOf(err));
}

function hasRedditOAuth(env = process.env) {
  return Boolean(env.REDDIT_CLIENT_ID && env.REDDIT_CLIENT_SECRET);
}

// Reddit بلا OAuth: الرد المحجوب يظهر كـ403/404/429/5xx أو صفحة HTML
// لا تُحلَّل كخلاصة («خلاصة غير صالحة») أو فشل شبكة. كلها حالة معروفة
// لا يستطيع المالك إصلاحها من الإعدادات، فلا نزعجه بها.
// لو OAuth مضبوط أصلًا وفشل، فهذا خطأ حقيقي قابل للإصلاح ويُبلَّغ.
function isKnownRedditBlock(err, env = process.env) {
  if (hasRedditOAuth(env)) return false;
  const why = whyOf(err);
  return /خلاصة غير صالحة|رد ريديت غير صالح/.test(why)
    || /\bHTTP (403|404|429|5\d\d)\b/.test(why)
    || /fetch failed|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|AbortError|TimeoutError/i.test(why);
}

function classifyPlatformFailure(platform, err, env = process.env) {
  if (platform === 'reddit' && isKnownRedditBlock(err, env)) return 'transient';
  if (isGatewayError(err)) return 'transient';
  return 'real';
}

function classifyYouTubeFailure(err) {
  return isGatewayError(err) ? 'transient' : 'real';
}

class FailureTracker {
  constructor() {
    this.state = new Map(); // key -> { kind, count, firstAt, lastAt, nextTryAt, longAlertedAt }
  }

  shouldTry(key, now = Date.now()) {
    const s = this.state.get(key);
    return !s || now >= s.nextTryAt;
  }

  // يسجل فشلًا ويرجع قرار الإبلاغ والتراجع. kind: 'transient' | 'real'
  recordFailure(key, kind, now = Date.now()) {
    let s = this.state.get(key);
    if (!s || s.kind !== kind) {
      // تغيّر نوع الفشل يبدأ سلسلة جديدة: 503 طويل ثم 404 مثلًا يُعامل
      // كخطأ حقيقي جديد يحتاج 5 فشلات قبل الإبلاغ، لا يرث عدّ المؤقت.
      s = { kind, count: 0, firstAt: now, lastAt: now, nextTryAt: 0, longAlertedAt: 0 };
      this.state.set(key, s);
    }
    s.count += 1;
    s.lastAt = now;

    let delayMs = 0;
    let alert = null; // 'long' | 'real' | null
    if (kind === 'transient') {
      delayMs = TRANSIENT_BACKOFF_MS[Math.min(s.count - 1, TRANSIENT_BACKOFF_MS.length - 1)];
      const longEnough = now - s.firstAt >= LONG_ALERT_AFTER_MS;
      const repeatDue = !s.longAlertedAt || now - s.longAlertedAt >= LONG_ALERT_REPEAT_MS;
      if (longEnough && repeatDue) {
        alert = 'long';
        s.longAlertedAt = now;
      }
    } else {
      if (s.count === REAL_ALERT_AT) alert = 'real';
      if (s.count >= REAL_ALERT_AT) delayMs = REAL_BACKOFF_MS;
    }
    s.nextTryAt = now + delayMs;
    return {
      kind,
      count: s.count,
      firstAt: s.firstAt,
      durationMs: now - s.firstAt,
      delayMs,
      nextTryAt: s.nextTryAt,
      alert,
    };
  }

  // نجاح يصفّر السلسلة. يرجع الحالة السابقة لو كانت أُبلغت كاستمرار طويل
  // حتى يسجل المستدعي الرجوع محليًا.
  recordSuccess(key) {
    const s = this.state.get(key) || null;
    this.state.delete(key);
    return s;
  }
}

module.exports = {
  FailureTracker,
  classifyPlatformFailure,
  classifyYouTubeFailure,
  isGatewayError,
  isKnownRedditBlock,
  hasRedditOAuth,
  whyOf,
  LONG_ALERT_AFTER_MS,
  LONG_ALERT_REPEAT_MS,
  REAL_ALERT_AT,
  TRANSIENT_BACKOFF_MS,
  REAL_BACKOFF_MS,
};
