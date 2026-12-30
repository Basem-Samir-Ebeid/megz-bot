// /store — متجر العملات أمر سلاش مستقل لوحده (2026-12-22): كان فرع جوه /eco
// وحجم /eco الكلي عدّى حد ديسكورد 8000 حرف (9331) فالنشر وقف. بيتصدّر بنفس
// العنصر الأصلي من groups/econplus_items بالظبط (نفس الفروع والخيارات والوصف
// والفئة «💰 الاقتصاد» والهاندلر)، فبياناته وسلوكه ما اتغيروش — والتعطيل
// المحفوظ من الداشبورد بمساره أيام الدمج (eco store) لسه شغال عليه
// (LEGACY_PATHS في events/interactionCreate.js).
const storeItem = require('./groups/econplus_items').find((c) => c.data.name === 'store');

module.exports = [storeItem];
