// قلب الهايلايتس (Dyno-style) — دوال نقية: تطبيع النص، المطابقة، البلاك ليست، والـ rate limit.
// قواعد المطابقة: كلمة لاتينية واحدة → حدود كلمة (word boundary) فـ "cat" متطابقش "catalog".
// عربي أو عبارة متعددة الكلمات → مطابقة جزئية (substring) على النص المُطبّع
// (تشكيل وتطويل بيتمسحوا، إ/أ/آ → ا، ة → ه، ى → ي) عشان "صلاة" تطابق "الصَّلَاة".

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '') // التشكيل
    .replace(/ـ/g, '') // التطويل
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

const ARABIC_RE = /[؀-ۿ]/;
function matchesKeyword(content, keyword) {
  const c = normalize(content);
  const k = normalize(keyword);
  if (!k || !c) return false;
  if (ARABIC_RE.test(k) || k.includes(' ')) return c.includes(k);
  const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, 'u').test(c);
}

function containsBlocked(content, blocklist) {
  return (blocklist || []).some((w) => w && matchesKeyword(content, w));
}

/** محدّد معدل بسيط في الذاكرة: مفتاح → آخر وقت تنبيه. */
class RateLimiter {
  constructor(windowMs) { this.windowMs = windowMs; this.last = new Map(); }
  allow(key, nowMs) {
    const t = this.last.get(key) || 0;
    if (nowMs - t < this.windowMs) return false;
    this.last.set(key, nowMs);
    return true;
  }
  peek(key, nowMs) { return nowMs - (this.last.get(key) || 0) >= this.windowMs; }
  prune(nowMs) { for (const [k, v] of this.last) if (nowMs - v > this.windowMs * 4) this.last.delete(k); }
}

/**
 * خطة التنبيهات لرسالة واحدة (نقية): بترجع [{ userId, keyword }] بعد تطبيق كل القواعد:
 * تجاهل البوتات/النفس/صاحب الرسالة، البلاك ليست، حد عمر الحساب، والـ rate limit (بيتسجل عند القبول).
 * subs: [{ user_id, keyword }] — msg: { authorId, authorBot, authorCreatedMs, content }
 */
function planAlerts(msg, subs, opts, limiter, nowMs) {
  const { blocklist = [], minAccountDays = 0 } = opts || {};
  if (!msg || msg.authorBot) return [];
  if (containsBlocked(msg.content, blocklist)) return [];
  const out = [];
  const seen = new Set();
  for (const s of subs || []) {
    if (s.user_id === msg.authorId) continue;
    if (seen.has(s.user_id)) continue; // تنبيه واحد للعضو مهما تعددت الكلمات المطابقة
    if (minAccountDays > 0 && msg.authorCreatedMs && nowMs - msg.authorCreatedMs < minAccountDays * 864e5) continue;
    if (!matchesKeyword(msg.content, s.keyword)) continue;
    const key = `${s.user_id}:${normalize(s.keyword)}`;
    if (limiter && !limiter.allow(key, nowMs)) continue;
    seen.add(s.user_id);
    out.push({ userId: s.user_id, keyword: s.keyword });
  }
  return out;
}

module.exports = { normalize, matchesKeyword, containsBlocked, RateLimiter, planAlerts };
