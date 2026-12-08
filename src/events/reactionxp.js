// XP الريأكشن: إضافة ريأكشن أو استقباله بيكسب XP (مصدر تالت جنب الرسائل والصوت).
// المنطق كله في levels.onReactionAdd (كول داون ضد الفارم، مفيش ريأكشن على النفس، رسائل البوتات برّه،
// وبيحترم القنوات/الرتب المتجاهلة والمضاعفات) — الملف ده بس بيربط الإيفنت.
const { Events } = require('discord.js');
const levels = require('../levels');

module.exports = {
  name: Events.MessageReactionAdd,
  async execute(reaction, user) {
    await levels.onReactionAdd(reaction, user);
  },
};
