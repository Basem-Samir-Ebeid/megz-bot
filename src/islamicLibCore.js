// منطق خالص (pure) للمكتبة الإسلامية عند الطلب — من غير ديسكورد ولا داتابيز، عشان يختبره الـ harness.
// ===== تطبيع العربية للبحث في الحديث =====
// بيشيل التشكيل والتطويل وبيوحّد الهمزات والألفات والتاء المربوطة عشان البحث يلاقي النص مهما اختلفت كتابته.
function normalizeArabic(s) {
  return String(s || '')
    .replace(/[ً-ٰٟ]/g, '') // التشكيل وعلامات المصحف
    .replace(/ـ/g, '') // التطويل
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// بحث نصي في مصفوفة أحاديث [{hadithnumber, text}] — بيرجع لحد limit نتيجة مرتبة بموضع أول تطابق.
function searchHadithInBook(hadiths, query, limit = 5) {
  const q = normalizeArabic(query);
  if (!q || !Array.isArray(hadiths)) return [];
  const out = [];
  for (const h of hadiths) {
    if (!h || !h.text) continue;
    const idx = normalizeArabic(h.text).indexOf(q);
    if (idx >= 0) out.push({ number: h.hadithnumber, text: h.text, _idx: idx });
  }
  out.sort((a, b) => a._idx - b._idx || a.number - b.number);
  return out.slice(0, limit).map(({ _idx, ...r }) => r);
}

// ===== الزكاة =====
const NISAB_GOLD_GRAMS = 85; // نصاب الذهب عند الجمهور
const ZAKAT_RATE = 0.025;

// بيحسب الزكاة: due لو المبلغ (بعد خصم الديون الحالّة) بلغ النصاب وحال عليه الحول (الحول شرط على المستخدم تأكيده).
function calcMoneyZakat({ amount = 0, debts = 0, nisab = 0 } = {}) {
  const a = Math.max(0, Number(amount) || 0);
  const d = Math.max(0, Number(debts) || 0);
  const n = Math.max(0, Number(nisab) || 0);
  const net = Math.max(0, a - d);
  const due = n > 0 && net >= n;
  return { net, nisab: n, due, zakat: due ? Math.round(net * ZAKAT_RATE * 100) / 100 : 0 };
}
const nisabFromGoldPrice = (pricePerGram) => Math.round(NISAB_GOLD_GRAMS * (Number(pricePerGram) || 0) * 100) / 100;

// ===== السبحة الإلكترونية =====
// state: {count (داخل الدورة), total (الإجمالي), cycles (دورات كاملة)}
function applyTap(state, target = 33) {
  const t = [33, 100].includes(Number(target)) ? Number(target) : 33;
  const s = { count: (state?.count || 0) + 1, total: (state?.total || 0) + 1, cycles: state?.cycles || 0 };
  let completedCycle = false;
  if (s.count >= t) { s.count = 0; s.cycles += 1; completedCycle = true; }
  return { state: s, completedCycle };
}

// ===== مهام اليوم =====
const DAILY_TASKS = [
  { id: 'fajr', label: 'صلاة الفجر' },
  { id: 'dhuhr', label: 'صلاة الظهر' },
  { id: 'asr', label: 'صلاة العصر' },
  { id: 'maghrib', label: 'صلاة المغرب' },
  { id: 'isha', label: 'صلاة العشاء' },
  { id: 'adhkar_am', label: 'أذكار الصباح' },
  { id: 'adhkar_pm', label: 'أذكار المساء' },
  { id: 'quran_page', label: 'قراءة صفحة من القرآن' },
  { id: 'witr', label: 'صلاة الوتر' },
];
const allTasksDone = (done) => DAILY_TASKS.every((t) => (done || []).includes(t.id));

// مفتاح اليوم بتوقيت القاهرة (المستخدمين مصريين غالبًا) — YYYY-MM-DD
function dayKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch { return date.toISOString().slice(0, 10); }
}
function prevDayKey(key) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// بيحدّث الستريك لما حالة إكمال اليوم تتغير. streakState: {streak, best, last_day}
// allDone=true وأول مرة لليوم ده: بيكمّل الستريك لو امبارح كان آخر يوم مكتمل، وإلا بيبدأ من 1.
// allDone=false وكان اليوم متسجل مكتمل: بيتراجع خطوة.
function applyCompletion(st, today, allDone) {
  const s = { streak: st?.streak || 0, best: st?.best || 0, last_day: st?.last_day || null };
  if (allDone && s.last_day !== today) {
    s.streak = s.last_day === prevDayKey(today) ? s.streak + 1 : 1;
    s.last_day = today;
  } else if (!allDone && s.last_day === today) {
    s.streak = Math.max(0, s.streak - 1);
    s.last_day = s.streak > 0 ? prevDayKey(today) : null;
  }
  s.best = Math.max(s.best, s.streak);
  return s;
}

// ===== تقسيم صفحات =====
function paginate(arr, page = 0, perPage = 5) {
  const pages = Math.max(1, Math.ceil(arr.length / perPage));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { items: arr.slice(p * perPage, p * perPage + perPage), page: p, pages };
}

module.exports = { normalizeArabic, searchHadithInBook, NISAB_GOLD_GRAMS, ZAKAT_RATE, calcMoneyZakat, nisabFromGoldPrice, applyTap, DAILY_TASKS, allTasksDone, dayKey, prevDayKey, applyCompletion, paginate };
