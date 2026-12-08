// أزرار /imagine: «إعادة توليد» و«تنويعة تانية» تحت كل صورة مولّدة.
// الجلسة (الوصف + الأبعاد) محفوظة في ذاكرة المحرك (src/imagine.js) لمدة 30 دقيقة برقم سجل التوليد.
const { Events } = require('discord.js');
const engine = require('../imagine');
const { deliver } = require('../commands/imagine');
const { err, EPH } = require('../utils');

async function onInteraction(i) {
  if (!i.isButton() || !i.guild || !String(i.customId || '').startsWith('img:')) return;
  const [, action, idStr] = i.customId.split(':');
  if (!['regen', 'var'].includes(action)) return;
  const s = engine.getSession(idStr);
  if (!s) return i.reply({ embeds: [err('جلسة الصورة دي انتهت — استخدم /imagine من جديد.')], flags: EPH });
  if (s.gid !== i.guild.id) return i.reply({ embeds: [err('الزرار ده مش بتاع السيرفر ده.')], flags: EPH });
  if (s.uid !== i.user.id) return i.reply({ embeds: [err('الأزرار دي لصاحب الصورة بس — اعمل صورتك بـ /imagine.')], flags: EPH });
  await i.deferReply();
  const prompt = action === 'var' ? engine.variationPrompt(s.prompt) : s.prompt;
  return deliver(i, { prompt, aspect: s.aspect });
}

module.exports = [{ name: Events.InteractionCreate, execute: onInteraction }];
