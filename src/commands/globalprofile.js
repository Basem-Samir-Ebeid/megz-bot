// /globalprofile — كارت عام قراءة فقط: ليفل ورصيد السيرفر الحالي + إجمالي السمعة العالمي.
// مفيش دمج اقتصادات: الرصيد المعروض بتاع السيرفر الحالي بس (توضيح صريح في الكارت نفسه).
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const gp = require('../globalprofile');
const reputation = require('../reputation');
const levels = require('../levels');
const { embed, err, EPH } = require('../utils');

const cat = '⭐ السمعة';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);

module.exports = [
  {
    category: cat,
    data: guildOnly(new B().setName('globalprofile').setDescription('الكارت العام: ليفلك ورصيدك هنا + سمعتك العالمية')
      .addUserOption((o) => o.setName('user').setDescription('العضو'))),
    async execute(i) {
      const gid = i.guild.id;
      const repCfg = await reputation.getCfg(gid);
      if (repCfg.global_card_enabled === false) return i.reply({ embeds: [err('الكارت العام مقفول في السيرفر ده.')], flags: EPH });
      if (!(await access.ok(gid, 'reputation', i.user.id))) return i.reply({ embeds: [err('خدمة السمعة غير متاحة حاليًا.')], flags: EPH });
      const target = i.options.getUser('user') || i.user;
      const a = await gp.aggregate(null, gid, target.id);
      const lv = await cfg.get(gid, 'levels');
      const need = levels.needFor(lv, a.level);
      const lines = [
        `⭐ **مستوى السيرفر ده:** ${a.level} (XP: ${a.xp}/${need})${a.voiceLevel ? ` · 🎙️ صوتي: ${a.voiceLevel}` : ''}`,
        `💰 **رصيد السيرفر ده:** ${a.balance.toLocaleString()} عملة`,
        `⭐ **سمعة السيرفر ده:** ${a.repHere.points} نقطة${a.repHere.rank ? ` (#${a.repHere.rank})` : ''}`,
        `🌍 **السمعة العالمية:** ${a.repGlobal.total} نقطة من ${a.repGlobal.guilds} سيرفر`,
        `🗺️ **سلسلة المهام اليومية:** ${a.questStreak} يوم`,
        a.partnerId ? `💍 **الشريك هنا:** <@${a.partnerId}>` : null,
        '',
        'ℹ️ الرصيد والمستوى خاصين بالسيرفر ده بس — السمعة العالمية رقم إجمالي للعرض ومفيش تحويل بين السيرفرات.',
      ].filter((x) => x !== null);
      return i.reply({ embeds: [embed(lines.join('\n'), `🌍 الكارت العام — ${target.username}`)], allowedMentions: { parse: [] } });
    },
  },
];
