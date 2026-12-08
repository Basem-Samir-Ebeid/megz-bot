// /info — أوامر المعلومات والدعم بقت فروع تحت أمر واحد (سقف ديسكورد 100 أمر سلاش).
// الأوامر الأصلية زي ما هي في groups/info_items.js وبتتوجّه بالفرع.
const { makeGroup } = require('../commandGroup');

module.exports = [makeGroup({
  name: 'info',
  description: 'معلومات ودعم: الدوكس والحالة والخصوصية والشروط ومسح بياناتك',
  items: [...require('./groups/info_items')],
})];
