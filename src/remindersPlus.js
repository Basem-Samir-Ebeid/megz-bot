// منطق التذكيرات المتقدم (نقي — من غير أي require): التكرار، حساب المرة الجاية، والـ snooze.
// بيعتمد على timeParse لحسابات المنطقة الزمنية بس.
const { wallToUtc, partsInTz, DEFAULT_TZ } = require('./timeParse');

// أشكال التكرار المدعومة: 'daily' | 'weekly' | 'every:<N>h' | 'every:<N>m' | null
function parseRecurrence(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toLowerCase();
  if (s === 'daily' || s === 'يوميًا' || s === 'يومي') return 'daily';
  if (s === 'weekly' || s === 'أسبوعيًا' || s === 'اسبوعي') return 'weekly';
  const m = /^every:(\d{1,3})(h|m)$/.exec(s);
  if (m) { const n = Number(m[1]); if (n >= 1 && n <= 720) return `every:${n}${m[2]}`; }
  const ar = /^كل\s*(\d{1,3})\s*(ساعة|ساعات|دقيقة|دقائق)$/.exec(s);
  if (ar) { const n = Number(ar[1]); return ar[2].startsWith('ساع') ? `every:${n}h` : `every:${n}m`; }
  return null;
}

function recurrenceMs(rec) {
  if (rec === 'daily') return 864e5;
  if (rec === 'weekly') return 6048e5;
  const m = /^every:(\d+)(h|m)$/.exec(rec || '');
  if (m) return Number(m[1]) * (m[2] === 'h' ? 36e5 : 6e4);
  return 0;
}

function recurrenceLabel(rec) {
  if (rec === 'daily') return 'يوميًا';
  if (rec === 'weekly') return 'أسبوعيًا';
  const m = /^every:(\d+)(h|m)$/.exec(rec || '');
  if (m) return `كل ${m[1]} ${m[2] === 'h' ? 'ساعة' : 'دقيقة'}`;
  return '';
}

/** المرة الجاية بعد الاستحقاق: بنقدّم بخطوات التكرار لحد ما نعدّي "دلوقتي" (catch-up من غير ما نفوّت دور). */
function nextFire(dueMs, rec, nowMs) {
  const step = recurrenceMs(rec);
  if (!step) return null;
  let t = dueMs + step;
  while (t <= nowMs) t += step;
  return t;
}

/** حساب الاستحقاق الجديد بعد snooze: '10m' | '1h' | 'tomorrow' (بكرة 9 الصبح بتوقيت العضو). */
function snoozeDue(kind, nowMs, tz = DEFAULT_TZ) {
  if (kind === '10m') return nowMs + 10 * 6e4;
  if (kind === '1h') return nowMs + 36e5;
  if (kind === 'tomorrow') {
    const p = partsInTz(tz, nowMs);
    const nx = new Date(Date.UTC(p.y, p.mo - 1, p.d + 1));
    return wallToUtc(tz, nx.getUTCFullYear(), nx.getUTCMonth() + 1, nx.getUTCDate(), 9, 0);
  }
  return null;
}

module.exports = { parseRecurrence, recurrenceMs, recurrenceLabel, nextFire, snoozeDue };
