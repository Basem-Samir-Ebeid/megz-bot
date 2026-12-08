// طبقة بيانات المكتبة الإسلامية: تصفح الأذكار/الأدعية المحلية + API الحديث (CDN مجاني تم التحقق منه حيًّا).
// مصدر الحديث: fawazahmed0/hadith-api عبر jsDelivr — ملفات JSON عربية كاملة من غير مفتاح.
// اتأكدنا بالـ curl (2026-12-07): ara-bukhari و ara-muslim بيردوا بنص عربي مشكول، والنسخة "1" من غير تشكيل للبحث.
// البدائل الميتة: api.hadith.gading.dev (مش بيرد)، hadithapi.com (محتاج مفتاح)، dorar.net (محجوب بـ Cloudflare).
const core = require('./islamicLibCore');

const LIB = (() => { try { return require('./data/islamiclib.json'); } catch { return { asma: [], ruqyah: [], sunan: { rawatib: [], daily: [] }, hajj: [], umrah: [], fatwaFaq: [], fatwaLinks: [] }; } })();
const ISLAMIC_JSON = (() => { try { return require('./data/islamic.json'); } catch { return { adhkar: [], duas: [] }; } })();
const pool = (() => { try { return require('./islamicpool'); } catch { return { ADHKAR: [], DUAS: [] }; } })();

// ===== تصنيفات الأذكار والأدعية (من حصن المسلم في islamic.json + بنك السنة في islamicpool) =====
function buildCategories(kind) {
  const map = new Map();
  const push = (cat, text, src) => {
    if (!map.has(cat)) map.set(cat, []);
    map.get(cat).push({ text, src });
  };
  for (const [text, cat] of ISLAMIC_JSON[kind] || []) push(String(cat || 'عام'), String(text), '');
  const poolItems = kind === 'adhkar' ? pool.ADHKAR : pool.DUAS;
  for (const [text, src] of poolItems || []) push(kind === 'adhkar' ? 'أذكار مشهورة من السنة' : 'أدعية مشهورة من السنة', String(text), String(src || ''));
  return [...map.entries()].map(([name, items]) => ({ name, items }));
}
const CATEGORIES = { adhkar: buildCategories('adhkar'), duas: buildCategories('duas') };

// ===== الحديث =====
const BOOKS = {
  bukhari: { ar: 'صحيح البخاري', max: 7563 },
  muslim: { ar: 'صحيح مسلم', max: 3033 },
  abudawud: { ar: 'سنن أبي داود', max: 5274 },
  tirmidhi: { ar: 'سنن الترمذي', max: 3956 },
  nasai: { ar: 'سنن النسائي', max: 5758 },
  ibnmajah: { ar: 'سنن ابن ماجه', max: 4341 },
  nawawi: { ar: 'الأربعون النووية', max: 42 },
  qudsi: { ar: 'الأحاديث القدسية', max: 40 },
};
const CDN = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions';
const bookCache = new Map(); // book -> [{hadithnumber, text}] (النسخة من غير تشكيل للبحث)

async function fetchJson(url, ms = 20000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`hadith api ${r.status}`);
  return r.json();
}

// حديث برقمه من النسخة المشكولة (للعرض) — بيرجع null لو مش موجود/فاضي فبنرجع للنسخة من غير تشكيل.
async function hadithByNumber(book, n) {
  if (!BOOKS[book]) throw new Error('unknown book');
  for (const ed of [`ara-${book}`, `ara-${book}1`]) {
    try {
      const j = await fetchJson(`${CDN}/${ed}/${n}.json`, 12000);
      const h = (j.hadiths || []).find((x) => x.text && x.text.trim());
      if (h) return { number: h.hadithnumber, text: h.text, book };
    } catch { /* جرّب النسخة اللي بعدها */ }
  }
  return null;
}

async function loadBookForSearch(book) {
  if (bookCache.has(book)) return bookCache.get(book);
  const j = await fetchJson(`${CDN}/ara-${book}1.min.json`, 30000);
  const arr = (j.hadiths || []).filter((h) => h.text && h.text.trim());
  bookCache.set(book, arr);
  if (bookCache.size > 3) bookCache.delete(bookCache.keys().next().value); // حد للذاكرة (الملف ~5MB)
  return arr;
}

// بحث بالكلمة: افتراضيًا في البخاري ومسلم، وبيرقّي أول النتائج للنص المشكول.
async function searchHadith(query, books = ['bukhari', 'muslim'], limit = 5) {
  const results = [];
  for (const book of books) {
    if (results.length >= limit) break;
    const arr = await loadBookForSearch(book);
    for (const hit of core.searchHadithInBook(arr, query, limit - results.length)) {
      const nice = await hadithByNumber(book, hit.number).catch(() => null);
      results.push({ book, number: hit.number, text: (nice && nice.text) || hit.text });
    }
  }
  return results;
}

// ===== جلسات تفاعلية في الذاكرة (تصفح/نتائج بحث) — بتضيع مع الريستارت وده مقبول =====
const sessions = new Map();
function newSession(data) {
  const id = Math.random().toString(36).slice(2, 9);
  sessions.set(id, { ...data, t: Date.now() });
  if (sessions.size > 300) sessions.delete(sessions.keys().next().value);
  return id;
}
function getSession(id, userId) {
  const s = sessions.get(id);
  if (!s || Date.now() - s.t > 15 * 60000 || (userId && s.userId !== userId)) return null;
  s.t = Date.now();
  return s;
}

module.exports = { LIB, CATEGORIES, BOOKS, hadithByNumber, searchHadith };
module.exports._sessions = { newSession, getSession };
