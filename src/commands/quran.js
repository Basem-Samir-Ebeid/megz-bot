const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType } = require('discord.js');
const access = require('../access');
const radio = require('../quranRadio');
const { RECITERS, surahName } = require('../quranData');
const { embed, ok, err, EPH } = require('../utils');

const fmt = (surah, reciter) => `سورة **${surahName(surah)}** (${surah}/114) بصوت **${(RECITERS[reciter] || RECITERS.alafasy).name}**`;

module.exports = [
  {
    category: '🕌 الإسلامي',
    data: new B().setName('quran').setDescription('التحكم في إذاعة القرآن الكريم')
      .setDefaultMemberPermissions(P.ManageGuild).setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('play').setDescription('تشغيل الإذاعة في الروم المخصصة'))
      .addSubcommand((s) => s.setName('stop').setDescription('إيقاف الإذاعة'))
      .addSubcommand((s) => s.setName('next').setDescription('السورة اللي بعدها'))
      .addSubcommand((s) => s.setName('prev').setDescription('السورة اللي قبلها'))
      .addSubcommand((s) => s.setName('surah').setDescription('القفز لسورة معينة')
        .addIntegerOption((o) => o.setName('number').setDescription('رقم السورة (1 - 114)').setRequired(true).setMinValue(1).setMaxValue(114)))
      .addSubcommand((s) => s.setName('now').setDescription('إيه اللي شغال دلوقتي؟')),
    async execute(i) {
      if (!(await access.ok(i.guild.id, 'quranradio')))
        return i.reply({ embeds: [err('خدمة إذاعة القرآن مش مفعّلة في السيرفر ده — فعّلها من الداشبورد.')], flags: EPH });
      const sub = i.options.getSubcommand();
      await i.deferReply({ flags: EPH });

      if (sub === 'play') {
        const r = await radio.playCmd(i.guild);
        if (r.error) return i.editReply({ embeds: [err(r.error)] });
        if (r.queued) return i.editReply({ embeds: [ok(`الموسيقى شغالة دلوقتي — الإذاعة هتبدأ من ${fmt(r.surah, r.reciter)} أول ما الموسيقى تخلص.`)] });
        return i.editReply({ embeds: [ok(`الإذاعة اشتغلت 📻 ${fmt(r.surah, r.reciter)}`)] });
      }
      if (sub === 'stop') {
        const r = await radio.stopCmd(i.guild);
        return i.editReply({ embeds: [ok(`الإذاعة وقفت ⏹️ آخر مكان: ${fmt(r.surah, r.reciter)} — هتكمل منه لما تشغّلها تاني.`)] });
      }
      if (sub === 'next' || sub === 'prev') {
        const r = await radio.skipCmd(i.guild, sub === 'next' ? 1 : -1);
        return i.editReply({ embeds: [ok(`${sub === 'next' ? '⏭️' : '⏮️'} ${fmt(r.surah, r.reciter)}${r.playing ? '' : ' (هتشتغل لما الإذاعة ترجع)'}`)] });
      }
      if (sub === 'surah') {
        const r = await radio.jumpCmd(i.guild, i.options.getInteger('number'));
        return i.editReply({ embeds: [ok(`📖 ${fmt(r.surah, r.reciter)}${r.playing ? '' : ' (هتشتغل لما الإذاعة ترجع)'}`)] });
      }
      // now
      const s = await radio.statusCmd(i.guild);
      const lines = [
        `**القارئ:** ${(RECITERS[s.reciter] || RECITERS.alafasy).name}`,
        `**السورة الحالية:** ${surahName(s.surah)} (${s.surah}/114)`,
        s.channelId ? `**الروم:** <#${s.channelId}>` : '**الروم:** لسه متحددتش من الداشبورد',
        `**التشغيل التلقائي:** ${s.autoplay ? 'شغال' : 'مقفول'}`,
        `**المصدر:** ${s.source === 'local' ? `ملفات محلية${s.localFile ? ' (ملف السورة الحالية موجود ✅)' : ' (ملف السورة الحالية مش موجود — هيتشغّل أونلاين)'}` : 'بث أونلاين'}`,
        ...(s.schedule ? [`**الجدولة:** من ${s.schedule.start} لـ ${s.schedule.end} (القاهرة) — ${s.schedule.inside ? 'جوه الوقت دلوقتي' : 'بره الوقت دلوقتي'}`] : []),
      ];
      const state = s.playing ? '▶️ شغالة دلوقتي' : (s.yielded ? '⏸️ واقفة مؤقتًا عشان الموسيقى' : '⏹️ واقفة');
      return i.editReply({ embeds: [embed(lines.join('\n'), `📻 إذاعة القرآن الكريم — ${state}`)] });
    },
  },
];
