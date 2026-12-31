// واجهة prayerPlus: مؤقّت التنبيهات قبل الأذان + أمر كارت المواقيت (/prayertimes).
// المنطق كله في src/prayerPlus.js — الملف ده بس بيربطه بدورة حياة البوت والأوامر.
const { Events, AttachmentBuilder, SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const { embed, EPH } = require('../utils');
const prayerPlus = require('../prayerPlus');

async function cardCmd(i) {
  const c = await cfg.get(i.guild.id, 'prayer');
  const schedules = (c.schedules || []).filter((s) => s.city).slice(0, 4);
  if (!schedules.length) return i.reply({ embeds: [embed('مفيش جداول مواقيت مضبوطة في السيرفر ده لسه (من إعدادات خدمة مواقيت الصلاة).')], flags: EPH });
  if (!(await access.ok(i.guild.id, 'prayer').catch(() => true))) return i.reply({ embeds: [embed('الخدمة دي متاحة للمشتركين بس.')], flags: EPH });
  await i.deferReply();
  try {
    const { EmbedBuilder } = require('discord.js');
    const islamic = require('../islamic');
    const dateKey = new Date().toISOString().slice(0, 10);
    const files = []; const embeds = [];
    let firstDay = null;
    for (const [idx, s] of schedules.entries()) {
      const day = await islamic.dayTimings(s, dateKey);
      if (!firstDay) firstDay = day;
      const name = `prayer-day-${idx}.png`;
      files.push(new AttachmentBuilder(prayerPlus.renderDayCard({ schedule: s, day }), { name }));
      embeds.push(new EmbedBuilder().setColor(0xf5c542)
        .setTitle(`مواقيت الصلاة في ${prayerPlus._t.placeLabel(s)} اليوم`)
        .setImage(`attachment://${name}`));
    }
    // الصلاة الجاية لزرار «معلومات عن صلاة …»
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: firstDay.tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    const nowMin = prayerPlus._t.hmToMin(local) ?? 0;
    const upcoming = prayerPlus._t.ORDER.find((k) => (prayerPlus._t.hmToMin(firstDay.t[k]) ?? -1) > nowMin) || 'Fajr';
    return i.editReply({ embeds, files, components: prayerPlus.prayerButtons(upcoming) });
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
