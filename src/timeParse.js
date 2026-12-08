// محلّل أوقات مشترك (أحداث + تذكيرات): ISO، مدد نسبية (2h / 1h30m / بعد ساعتين)،
// كلمات عربية (غدًا/بكرة/اليوم) وساعات (8م / 8:30ص / 20:00) — كله بيتفسّر في توقيت العضو.
// دوال نقية (من غير أي require) عشان تتجرب في الـ harness مباشرة.

const DEFAULT_TZ = 'Africa/Cairo';

function arDigits(s) {
  return String(s || '')
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/ـ/g, '');
}

// إزاحة المنطقة الزمنية (ms) عند لحظة معينة — من غير مكتبات خارجية.
function tzOffsetMs(tz, ms) {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    });
    const p = {};
    for (const part of dtf.formatToParts(new Date(ms))) p[part.type] = part.value;
    const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute, +p.second);
    return asUTC - Math.floor(ms / 1000) * 1000;
  } catch { return 2 * 36e5; } // القاهرة افتراضيًا لو الـ tz غلط
}

// مكوّنات التاريخ/الوقت داخل منطقة زمنية.
function partsInTz(tz, ms) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const p = {};
  for (const part of dtf.formatToParts(new Date(ms))) p[part.type] = part.value;
  return { y: +p.year, mo: +p.month, d: +p.day, h: (+p.hour) % 24, mi: +p.minute };
}

// وقت جداري (سنة/شهر/يوم/ساعة/دقيقة) في منطقة زمنية → لحظة UTC (ms).
function wallToUtc(tz, y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi || 0);
  let utc = guess - tzOffsetMs(tz, guess);
  utc = guess - tzOffsetMs(tz, utc); // تصحيح تاني حوالين تغييرات التوقيت الصيفي
  return utc;
}

const UNIT_MS = {
  s: 1e3, sec: 1e3, ث: 1e3, ثانية: 1e3, ثواني: 1e3, ثوان: 1e3,
  m: 6e4, min: 6e4, دقيقة: 6e4, دقائق: 6e4, دقايق: 6e4,
  h: 36e5, hr: 36e5, ساعة: 36e5, ساعات: 36e5, ساعتين: 36e5,
  d: 864e5, day: 864e5, يوم: 864e5, أيام: 864e5, ايام: 864e5, يومين: 864e5,
  w: 6048e5, week: 6048e5, أسبوع: 6048e5, اسبوع: 6048e5,
};
const UNIT_RE = /(\d+(?:\.\d+)?)\s*(ثواني|ثوان|ثانية|دقائق|دقايق|دقيقة|ساعتين|ساعات|ساعة|يومين|أيام|ايام|يوم|أسبوع|اسبوع|sec|min|hr|week|day|[smhdw])/gi;

// مدة نسبية كاملة ("2h" / "1h30m" / "بعد ساعتين" / "3 ساعات") → ms أو null لو النص مش مدة صافية.
function parseRelativeMs(raw) {
  let s = arDigits(raw).trim().replace(/^بعد\s+/, '').replace(/\s+/g, ' ');
  if (!s) return null;
  // كلمات عددية شائعة من غير رقم: "ساعتين" / "يومين" لوحدها
  const bare = { ساعتين: 2 * 36e5, يومين: 2 * 864e5, ساعة: 36e5, يوم: 864e5, دقيقة: 6e4, أسبوع: 6048e5, اسبوع: 6048e5 };
  if (bare[s] != null) return bare[s];
  let total = 0, consumed = '';
  for (const m of s.matchAll(UNIT_RE)) { total += Number(m[1]) * (UNIT_MS[m[2].toLowerCase()] || 0); consumed += m[0]; }
  if (!total) return null;
  // لازم الاستهلاك يغطي النص كله (غير مسافات وفواصل) عشان منفسرش نص حر كمدة
  if (consumed.replace(/[\s,،]/g, '') !== s.replace(/[\s,،]/g, '')) return null;
  return total;
}

// الساعة من نص زي "8م" / "8:30 ص" / "20:00" / "الساعة 9" → {h, mi} بنظام 24 أو null.
function parseClock(raw) {
  const s = arDigits(raw).replace(/الساعة/g, ' ').replace(/الساعه/g, ' ');
  const m = /(\d{1,2})(?::(\d{2}))?\s*(ص|م|am|pm)?/i.exec(s);
  if (!m) return null;
  let h = Number(m[1]); const mi = Number(m[2] || 0);
  if (h > 23 || mi > 59) return null;
  const suf = (m[3] || '').toLowerCase();
  if (suf === 'م' || suf === 'pm') { if (h < 12) h += 12; }
  else if (suf === 'ص' || suf === 'am') { if (h === 12) h = 0; }
  return { h, mi };
}

/**
 * بيحوّل نص وقت لحدث/تذكير مطلق → لحظة ms أو null.
 * بيدعم: ISO (2026-12-10T20:00 أو 2026-12-10 20:00 — بيتفسر في tz لو من غير إزاحة)،
 * مدد نسبية، "غدًا 8م"، "بكرة"، "اليوم 20:00"، "بعد بكرة 9ص"، وساعة لوحدها (النهارده أو بكرة لو عدّت).
 */
function parseEventTime(raw, nowMs = Date.now(), tz = DEFAULT_TZ) {
  if (raw == null) return null;
  const orig = String(raw).trim();
  if (!orig) return null;
  const s = arDigits(orig);

  // ISO صريح فيه Z أو إزاحة → Date.parse مباشرة
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const t = Date.parse(s.replace(' ', 'T'));
    return Number.isFinite(t) ? t : null;
  }
  // ISO/تاريخ جداري من غير إزاحة → بيتفسر في tz
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (iso) {
    const t = wallToUtc(tz, +iso[1], +iso[2], +iso[3], +(iso[4] || 9), +(iso[5] || 0));
    return Number.isFinite(t) ? t : null;
  }

  // مدة نسبية صافية
  const rel = parseRelativeMs(s);
  if (rel != null) return nowMs + rel;

  // كلمات اليوم
  let dayOffset = null;
  if (/بعد\s*(بكرة|بكرا|غدًا|غدا)/.test(s)) dayOffset = 2;
  else if (/(غدًا|غدا|بكرة|بكرا)/.test(s)) dayOffset = 1;
  else if (/(اليوم|النهارده|النهاردة)/.test(s)) dayOffset = 0;

  const clock = parseClock(s);
  if (dayOffset != null) {
    const p = partsInTz(tz, nowMs);
    const base = new Date(Date.UTC(p.y, p.mo - 1, p.d + dayOffset));
    const hh = clock ? clock.h : 9, mm = clock ? clock.mi : 0; // من غير ساعة: 9 الصبح
    return wallToUtc(tz, base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), hh, mm);
  }
  if (clock) {
    const p = partsInTz(tz, nowMs);
    let t = wallToUtc(tz, p.y, p.mo, p.d, clock.h, clock.mi);
    if (t <= nowMs) { // عدّت النهارده → بكرة
      const nx = new Date(Date.UTC(p.y, p.mo - 1, p.d + 1));
      t = wallToUtc(tz, nx.getUTCFullYear(), nx.getUTCMonth() + 1, nx.getUTCDate(), clock.h, clock.mi);
    }
    return t;
  }
  // أخيرًا: أي حاجة Date.parse يفهمها (إنجليزي حر زي "Dec 10 20:00")
  const t = Date.parse(orig);
  return Number.isFinite(t) ? t : null;
}

module.exports = { DEFAULT_TZ, arDigits, tzOffsetMs, partsInTz, wallToUtc, parseRelativeMs, parseClock, parseEventTime };
