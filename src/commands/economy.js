// /eco — كل أوامر الاقتصاد بقت فروع تحت أمر واحد (سقف ديسكورد 100 أمر سلاش).
// الأوامر الأصلية زي ما هي في groups/economy_items.js و groups/econplus_items.js
// وبتتوجّه بالفرع. (rank و top فئتهما «المستويات» وبتفضل متفعّلة بخدمة المستويات
// لأن الموزّع بيستخدم فئة العنصر الأصلي لكل فرع.)
const { makeGroup } = require('../commandGroup');

const items = [
  ...require('./groups/economy_items'),
  ...require('./groups/econplus_items'),
  ...require('./groups/econplus2_items'),
];

module.exports = [makeGroup({
  name: 'eco',
  description: 'أوامر الاقتصاد: رصيد وبنك ومتجر وشغل وسرقة وحيوانات ودخل رتب',
  items,
})];
