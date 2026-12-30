// كشف الشكر: رسائل «شكرًا/شكرا/thanks @عضو» بتدي Rep تلقائيًا (قابلة للإقفال من إعدادات reputation).
// نفس كولداون/حد المنح اليدوي من جدول reputation_giver_state (source='thanks' له عدّاد كولداون منفصل
// لكن الحد اليومي مشترك) — فمفيش فارمنج: نفس السقف اليومي مهما كان المصدر.
// ملف مستقل: index.js بيحمّل كل src/events تلقائيًا، وبيشتغل جنب events/messageCreate.js من غير تعارض.
const { Events } = require('discord.js');
const access = require('../access');
const reputation = require('../reputation');
const quests = require('../quests');

module.exports = {
  name: Events.MessageCreate,
  async execute(msg) {
    try {
      if (!msg.guild || !msg.author || msg.author.bot || !msg.content) return;
      const conf = await reputation.getCfg(msg.guild.id);
      if (conf.enabled === false || !conf.thanks_detection) return;
      if (!(await access.ok(msg.guild.id, 'reputation').catch(() => false))) return;
      const mentioned = [...(msg.mentions?.users?.values() || [])];
      const targetId = reputation._pure.detectThanks(msg.content, mentioned.map((u) => u.id), msg.author.id);
      if (!targetId) return;
      const target = mentioned.find((u) => u.id === targetId);
      if (!target || target.bot) return;
      const r = await reputation.giveRep(null, msg.guild.id, msg.author.id, targetId, { source: 'thanks', conf, toIsBot: false });
      if (!r.ok) return; // كولداون/حد يومي: بنسكت عشان منزعجش الشات
      quests.trackEvent(null, msg.guild.id, msg.author.id, 'rep_given', 1).catch(() => {});
      const { name: repName, emoji: repEmoji } = reputation.label(conf);
      await msg.react(repEmoji).catch(() => msg.react('⭐').catch(() => {}));
      if (conf.log_channel) {
        const ch = msg.guild.channels.cache.get(conf.log_channel);
        if (ch) {
          const { embed } = require('../utils');
          ch.send({ embeds: [embed(`${msg.author} شكر ${target} في الشات وادّاه **${r.points}** نقطة ${repName} ${repEmoji}`, `${repEmoji} ${repName} من شكر`)], allowedMentions: { parse: [] } }).catch(() => {});
        }
      }
    } catch (e) { console.error('[reputation:thanks]', e.message); }
  },
};
