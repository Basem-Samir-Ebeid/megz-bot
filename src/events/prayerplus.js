// واجهة prayerPlus: مؤقّت التنبيهات قبل الأذان + أمر كارت المواقيت (/prayertimes).
// المنطق كله في src/prayerPlus.js — الملف ده بس بيربطه بدورة حياة البوت والأوامر.
const { Events, AttachmentBuilder, SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const { embed, EPH } = require('../utils');
const prayerPlus = require('../prayerPlus');

async function cardCmd(i) {
  const c = await cfg.get(i.guild.id, 'prayer');
  if (!(c.schedules || []).some((s) => s.city)) return i.reply({ embeds: [embed('مفيش جداول مواقيت مضبوطة في السيرفر ده لسه (من إعدادات خدمة مواقيت الصلاة).')], flags: EPH });
  if (!(await access.ok(i.guild.id, 'prayer').catch(() => true))) return i.reply({ embeds: [embed('الخدمة دي متاحة للمشتركين بس.')], flags: EPH });
  await i.deferReply();
  try {
    const buf = await prayerPlus.cardForGuild(i.guild, c);
    if (!buf) return i.editReply({ embeds: [embed('معرفتش أجهّز الكارت دلوقتي.')] });
    return i.editReply({ files: [new AttachmentBuilder(buf, { name: 'prayer-times.png' })] });
  } catch (e) {
    console.error('[prayertimes]', e.message);
    return i.editReply({ embeds: [embed('حصل خطأ وأنا بجيب المواقيت، جرب تاني بعد شوية.')] });
  }
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: (client) => { setTimeout(() => prayerPlus.tick(client).catch(() => {}), 30000).unref(); setInterval(() => prayerPlus.tick(client).catch((e) => console.error('[prayerPlus]', e.message)), 30000).unref(); } },
];
module.exports.cmds = [{
  category: '🕌 إسلامي',
  data: new B().setName('prayertimes').setDescription('كارت صورة بمواقيت الصلاة النهاردة لمدن السيرفر المضبوطة').setContexts(InteractionContextType.Guild),
  cooldown: 10,
  execute: (i) => cardCmd(i).catch((e) => { console.error('[prayertimes]', e); return (i.replied || i.deferred ? i.followUp : i.reply).call(i, { embeds: [embed('حصل خطأ، جرب تاني.')], flags: EPH }).catch(() => {}); }),
}];
