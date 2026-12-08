// أوضاع العدّ (ITEM 10): decimal / binary / roman / hex — تنسيق وتحليل صارم.
// وحدة نقية (من غير أي require) عشان تتجرب في الـ harness مباشرة.
// القاعدة: التحليل صارم وشكلي (canonical) — النص لازم يكون هو نفسه ناتج format(value)
// (بغض النظر عن حالة الحروف في hex/roman)، وإلا بيترفض وبيتعامل ككلام عادي مش محاولة عدّ.
// الاستثناء: decimal بيقبل أي أرقام عشرية عادية (نفس سلوك العدّ القديم).
const MODES = ['decimal', 'binary', 'roman', 'hex'];
const MAX = 999999999; // نفس حد العدّ القديم (9 أرقام)
const ROMAN_MAX = 3999; // أكبر رقم روماني قياسي (MMMCMXCIX) — حد موثّق في INTEGRATION

const ROMAN_TABLE = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
  [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
  [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
];
const ROMAN_RE = /^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;

function toRoman(n) {
  if (!Number.isInteger(n) || n < 1 || n > ROMAN_MAX) throw new RangeError(`roman: الرقم لازم يكون بين 1 و ${ROMAN_MAX}`);
  let out = '';
  for (const [v, s] of ROMAN_TABLE) while (n >= v) { out += s; n -= v; }
  return out;
}
function fromRoman(text) {
  const t = String(text || '').trim().toUpperCase();
  if (!t || !ROMAN_RE.test(t)) return null;
  let n = 0, i = 0;
  for (const [v, s] of ROMAN_TABLE) while (t.startsWith(s, i)) { n += v; i += s.length; }
  return i === t.length && n >= 1 && n <= ROMAN_MAX ? n : null;
}

// format(value, mode) -> نص العرض. بيرمي RangeError لو القيمة بره نطاق الوضع.
function format(value, mode = 'decimal') {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > MAX) throw new RangeError('counting: قيمة بره النطاق');
  switch (mode) {
    case 'binary': return n.toString(2);
    case 'hex': return n.toString(16).toUpperCase();
    case 'roman': return toRoman(n); // 0 مش مدعوم رومانيًا — بيرمي
    default: return String(n);
  }
}

// parse(text, mode) -> { ok:true, value } | { ok:false }
// صارم: النص (بعد trim) لازم يكون الشكل الشكلي الكامل للرقم في الوضع ده.
function parse(text, mode = 'decimal') {
  const t = String(text ?? '').trim();
  if (!t) return { ok: false };
  switch (mode) {
    case 'binary': {
      if (!/^[01]+$/.test(t) || t.length > 30) return { ok: false };
      const v = parseInt(t, 2);
      return v <= MAX && format(v, 'binary') === t ? { ok: true, value: v } : { ok: false };
    }
    case 'hex': {
      if (!/^[0-9a-fA-F]+$/.test(t) || t.length > 8) return { ok: false };
      const v = parseInt(t, 16);
      return v <= MAX && format(v, 'hex') === t.toUpperCase() ? { ok: true, value: v } : { ok: false };
    }
    case 'roman': {
      const v = fromRoman(t);
      return v == null ? { ok: false } : { ok: true, value: v };
    }
    default: {
      if (!/^\d{1,9}$/.test(t)) return { ok: false };
      return { ok: true, value: Number(t) };
    }
  }
}

// بيحاول يطلع محاولة عدّ من نص رسالة: أول «كلمة» بس (نفس فكرة العدّ القديم: الرقم في أول الرسالة).
// بيرجع { ok, value } — ok:false معناها الرسالة مش محاولة عدّ (كلام عادي مسموح).
function parseMessage(content, mode = 'decimal') {
  const t = String(content || '').trim();
  if (!t) return { ok: false };
  if (mode === 'decimal') {
    const mt = /^(\d{1,9})(\s|$)/.exec(t); // السلوك القديم بالحرف
    return mt ? { ok: true, value: Number(mt[1]) } : { ok: false };
  }
  const first = t.split(/\s+/)[0];
  return parse(first, mode);
}

// عرض «الرقم اللي بعده» بأمان: في roman الرقم 0 (بداية السلسلة) مالوش تمثيل، فبنعرض 1 كأول رقم.
function formatNext(count, mode = 'decimal') {
  const next = (Number(count) || 0) + 1;
  try { return format(next, mode); } catch { return String(next); }
}
function formatCount(count, mode = 'decimal') {
  const n = Number(count) || 0;
  if (mode === 'roman' && n === 0) return '—';
  try { return format(n, mode); } catch { return String(n); }
}

const isMode = (m) => MODES.includes(m);
const normMode = (m) => (isMode(m) ? m : 'decimal');

module.exports = { MODES, MAX, ROMAN_MAX, format, parse, parseMessage, formatNext, formatCount, toRoman, fromRoman, isMode, normMode };
