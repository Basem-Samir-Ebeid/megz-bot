// مصدر آيات «أكمل الآية» + توليد السؤال + فحص الإجابة بتطبيع عربي متسامح.
// مصدر الآيات هو نفس مصدر باقي الخدمات الإسلامية: API موقع alquran.cloud مع كاش
// جدول ayah_cache (نفس مفتاح الكاش اللي بيستخدمه src/islamic.js: `${n}|quran-uthmani`).
// ولو الـ API والكاش مش متاحين، فيه بنك محلي صغير من آيات مشهورة قصيرة (نصوص كاملة
// أو بدايات آيات معلّمة بـ part) عشان الميزة متقفش أبدًا.
const db = require('./db');

// ===== تطبيع عربي متسامح: بيشيل التشكيل والتطويل وبيوحّد الألفات والهاء/التاء والياء =====
function normalizeArabic(s) {
  return String(s || '')
    .replace(/[ً-ٰٟـ]/g, '') // تنوين وحركات وعلامات + ألف خنجرية + تطويل
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^ء-ي0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// فحص إجابة اللاعب: مقبولة لو بعد التطبيع طابقت النص المحذوف بالظبط (بمسافات أو من غير)
function checkAnswer(input, answer) {
  const a = normalizeArabic(input), b = normalizeArabic(answer);
  if (!a || !b) return false;
  return a === b || a.replace(/ /g, '') === b.replace(/ /g, '');
}

// ===== بنك محلي احتياطي (آيات قصيرة مشهورة) =====
// { surah, ayah, text, part? } — part=true يعني النص بداية الآية مش الآية كاملة
const FALLBACK = [
  { surah: 'الفاتحة', ayah: 1, text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ' },
  { surah: 'الفاتحة', ayah: 2, text: 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ' },
  { surah: 'الفاتحة', ayah: 5, text: 'إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ' },
  { surah: 'البقرة', ayah: 152, text: 'فَاذْكُرُونِي أَذْكُرْكُمْ وَاشْكُرُوا لِي وَلَا تَكْفُرُونِ' },
  { surah: 'البقرة', ayah: 286, text: 'لَا يُكَلِّفُ اللَّهُ نَفْسًا إِلَّا وُسْعَهَا', part: true },
  { surah: 'آل عمران', ayah: 139, text: 'وَلَا تَهِنُوا وَلَا تَحْزَنُوا وَأَنتُمُ الْأَعْلَوْنَ إِن كُنتُم مُّؤْمِنِينَ' },
  { surah: 'طه', ayah: 114, text: 'وَقُل رَّبِّ زِدْنِي عِلْمًا', part: true },
  { surah: 'يس', ayah: 58, text: 'سَلَامٌ قَوْلًا مِّن رَّبٍّ رَّحِيمٍ' },
  { surah: 'الرحمن', ayah: 13, text: 'فَبِأَيِّ آلَاءِ رَبِّكُمَا تُكَذِّبَانِ' },
  { surah: 'الشرح', ayah: 5, text: 'فَإِنَّ مَعَ الْعُسْرِ يُسْرًا' },
  { surah: 'الشرح', ayah: 6, text: 'إِنَّ مَعَ الْعُسْرِ يُسْرًا' },
  { surah: 'الفيل', ayah: 1, text: 'أَلَمْ تَرَ كَيْفَ فَعَلَ رَبُّكَ بِأَصْحَابِ الْفِيلِ' },
  { surah: 'الكوثر', ayah: 1, text: 'إِنَّا أَعْطَيْنَاكَ الْكَوْثَرَ' },
  { surah: 'الكوثر', ayah: 2, text: 'فَصَلِّ لِرَبِّكَ وَانْحَرْ' },
  { surah: 'الكافرون', ayah: 1, text: 'قُلْ يَا أَيُّهَا الْكَافِرُونَ' },
  { surah: 'النصر', ayah: 1, text: 'إِذَا جَاءَ نَصْرُ اللَّهِ وَالْفَتْحُ' },
  { surah: 'الإخلاص', ayah: 1, text: 'قُلْ هُوَ اللَّهُ أَحَدٌ' },
  { surah: 'الإخلاص', ayah: 2, text: 'اللَّهُ الصَّمَدُ' },
  { surah: 'الإخلاص', ayah: 3, text: 'لَمْ يَلِدْ وَلَمْ يُولَدْ' },
  { surah: 'الإخلاص', ayah: 4, text: 'وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ' },
  { surah: 'الفلق', ayah: 1, text: 'قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ' },
  { surah: 'الناس', ayah: 1, text: 'قُلْ أَعُوذُ بِرَبِّ النَّاسِ' },
  { surah: 'العصر', ayah: 2, text: 'إِنَّ الْإِنسَانَ لَفِي خُسْرٍ' },
];

// بيولّد سؤال «أكمل الآية»: بيخفي كلمة (أو كلمتين متتاليتين في الآيات الطويلة)
// ويرجّع النص بالفراغ + الإجابة الصحيحة الأصلية. rng قابلة للحقن للاختبار.
function makeVerseQuestion(verse, rng = Math.random) {
  const words = String(verse.text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 3) return null;
  const two = words.length >= 7 && rng() < 0.5;
  const count = two ? 2 : 1;
  const start = Math.floor(rng() * (words.length - count + 1));
  const answer = words.slice(start, start + count).join(' ');
  const shown = words.map((w, i) => (i >= start && i < start + count ? '﹏﹏﹏﹏' : w)).join(' ');
  return { prompt: shown, answer, blankStart: start, blankCount: count, surah: verse.surah, ayah: verse.ayah, part: !!verse.part, fullText: verse.text };
}

// نفس جلب الآية بتاع islamic.js (نفس الـ API ونفس جدول/مفتاح الكاش)
const ayahMem = new Map();
async function ayah(n, editions) {
  const key = `${n}|${editions}`;
  if (ayahMem.has(key)) return ayahMem.get(key);
  const { rows } = await db.q('SELECT data FROM ayah_cache WHERE cache_key=$1', [key]).catch(() => ({ rows: [] }));
  if (rows[0]) { ayahMem.set(key, rows[0].data); return rows[0].data; }
  const r = await fetch(`https://api.alquran.cloud/v1/ayah/${n}/editions/${editions}`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('quran api');
  const data = (await r.json()).data;
  ayahMem.set(key, data);
  await db.q('INSERT INTO ayah_cache(cache_key,data) VALUES($1,$2) ON CONFLICT DO NOTHING', [key, JSON.stringify(data)]).catch(() => {});
  return data;
}

const wordsOf = (t) => String(t || '').trim().split(/\s+/).filter(Boolean).length;
function fromApiData(a) {
  if (!a || !a.text) return null;
  return { surah: String(a.surah?.name || '').replace(/^سورة\s*/, ''), ayah: a.numberInSurah, text: a.text, part: false };
}

// بيجيب آية صالحة للسؤال (٤ كلمات على الأقل): كاش الداتابيز أولًا، بعدين الـ API،
// وبعدين البنك المحلي. rng قابلة للحقن للاختبار.
async function fetchVerse(rng = Math.random) {
  try {
    const { rows } = await db.q('SELECT data FROM ayah_cache ORDER BY random() LIMIT 25');
    const pool = [];
    for (const r of rows) {
      try { const d = typeof r.data === 'string' ? JSON.parse(r.data) : r.data; const v = fromApiData(Array.isArray(d) ? d[0] : d); if (v && wordsOf(v.text) >= 4 && wordsOf(v.text) <= 40) pool.push(v); } catch { /* skip */ }
    }
    if (pool.length) return pool[Math.floor(rng() * pool.length)];
  } catch { /* fallthrough */ }
  try {
    for (let k = 0; k < 3; k++) {
      const n = 1 + Math.floor(rng() * 6236);
      const [a] = await ayah(n, 'quran-uthmani');
      const v = fromApiData(a);
      if (v && wordsOf(v.text) >= 4 && wordsOf(v.text) <= 40) return v;
    }
  } catch { /* fallthrough */ }
  return FALLBACK[Math.floor(rng() * FALLBACK.length)];
}

module.exports = { normalizeArabic, checkAnswer, makeVerseQuestion, fetchVerse, FALLBACK, _t: { fromApiData, wordsOf } };
