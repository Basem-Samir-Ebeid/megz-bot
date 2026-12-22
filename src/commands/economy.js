// /eco — أوامر الاقتصاد فروع تحت أمر واحد (سقف ديسكورد 100 أمر سلاش).
// الأوامر الأصلية زي ما هي في groups/economy_items.js و groups/econplus_items.js
// وبتتوجّه بالفرع. (rank و top فئتهما «المستويات» وبتفضل متفعّلة بخدمة المستويات
// لأن الموزّع بيستخدم فئة العنصر الأصلي لكل فرع.)
// store بره المجموعة: بيتصدّر مستقل من commands/store.js (حد الـ 8000 حرف
// لحجم الأمر الواحد — /eco بالمتجر كان 9331 فوق الحد فالنشر كان واقف).
const { makeGroup } = require('../commandGroup');

const items = [
  ...require('./groups/economy_items'),
  ...require('./groups/econplus_items'),
  ...require('./groups/econplus2_items'),
].filter((c) => c.data.name !== 'store');

module.exports = [makeGroup({
  name: 'eco',
  description: 'أوامر الاقتصاد: رصيد وبنك وشغل وسرقة وحيوانات ودخل رتب',
  items,
})];
