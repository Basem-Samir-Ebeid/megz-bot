// /mod — كل أوامر الإشراف بقت فروع تحت أمر واحد (سقف ديسكورد 100 أمر سلاش).
// الأوامر الأصلية زي ما هي في groups/moderation_items.js وبتتوجّه بالفرع،
// وصلاحيات Discord الافتراضية القديمة بتتفرض وقت التنفيذ جوه commandGroup.
const { makeGroup } = require('../commandGroup');

module.exports = [makeGroup({
  name: 'mod',
  description: 'أوامر الإشراف: حظر وطرد وإنذارات وقضايا ومسح وقفل رومات',
  items: [...require('./groups/moderation_items')],
})];
