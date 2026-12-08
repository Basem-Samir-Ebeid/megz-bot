// /play رجع أمر سلاش مستقل لوحده (طلب المالك 2026-12-08) — بيتصدّر قبل
// مجموعة /music بنفس العنصر الأصلي من groups/music_a بالظبط (نفس الخيارات
// والوصف والكولداون والهاندلر)، فبياناته وسلوكه ما اتغيروش. وباقي أوامر
// الموسيقى فروع تحت /music زي ما هي (سقف ديسكورد 100 أمر سلاش).
// الأوامر الأصلية زي ما هي في groups/music_a|b|c.js وبتتوجّه بالفرع.
const { makeGroup } = require('../commandGroup');

const allItems = [
  ...require('./groups/music_a'),
  ...require('./groups/music_b'),
  ...require('./groups/music_c'),
];
// playlist بره المجموعة: بيتصدّر مستقل من commands/playlist.js (حد الـ 8000 حرف)
// play بره المجموعة: أمر مستقل بيتصدّر من الملف ده نفسه قبل المجموعة
const playItem = allItems.find((c) => c.data.name === 'play');
const items = allItems.filter((c) => c.data.name !== 'playlist' && c.data.name !== 'play');

module.exports = [playItem, makeGroup({
  name: 'music',
  description: 'أوامر الموسيقى: تشغيل وإيقاف وقائمة وبحث وفلاتر وقوائم تشغيل',
  items,
  // سقف ديسكورد 25 خيار للأمر الواحد: أوامر تعديل القائمة والتحكم المتقدم
  // اتعشّشت تحت مجموعتين (edit / dj) عشان الإجمالي يفضل تحت السقف
  extraGroups: {
    edit: { description: 'تعديل ترتيب قائمة التشغيل', members: ['move', 'swap', 'sortqueue', 'reversequeue', 'removerange'] },
    dj: { description: 'تحكم متقدم: فلاتر وتصويت تخطي وتشغيل تلقائي', members: ['filter', 'voteskip', 'playskip', 'autoplay'] },
  },
})];
