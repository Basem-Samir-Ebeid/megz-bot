// أمر العضو: /verify-web start (رابط تحقق ويب جديد) و /verify-web status (حالة آخر فحص).
// بيشتغل بس لو verify مفعّلة و web_enabled=true.
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const { embed, err, EPH } = require('../utils');
const wv = require('../webverify');
const ev = require('../events/webverify');

module.exports = [
  {
    category: '🛡️ الحماية',
    data: new B().setName('verify-web').setDescription('التحقق عبر الويب (فحص VPN/حساب بديل من المتصفح)')
      .setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('start').setDescription('اعمل رابط تحقق ويب جديد وابعه لنفسك'))
      .addSubcommand((s) => s.setName('status').setDescription('حالة آخر فحص تحقق ويب ليك')),
    async execute(i) {
      const c = await ev.webCfg(i.guild);
      if (!c) return i.reply({ embeds: [err('التحقق عبر الويب مش مفعّل في السيرفر ده.')], flags: EPH });
      const sub = i.options.getSubcommand();
      if (sub === 'start') {
        const r = await ev.issueFor(i.member, c);
        if (r.error) return i.reply({ content: r.error, flags: EPH });
        const text = `🌐 **التحقق عبر الويب — ${i.guild.name}**\nافتح الرابط وكمل من المتصفح (لازم تكون مسجل دخول في الداشبورد بنفس حساب Discord):\n${r.url}\n⏰ صالح لمدة **${r.expiresMinutes} دقيقة** ولمرة واحدة بس. النتيجة بتوصل هنا تلقائيًا خلال دقيقة من إتمام الفحص.`;
        try { await i.user.send({ embeds: [embed(text, '🌐 التحقق عبر الويب')] }); return i.reply({ content: 'بعتّلك رابط التحقق في الخاص 📩', flags: EPH }); }
        catch { return i.reply({ content: text, flags: EPH }); }
      }
      // status
      const last = await wv.latestResult(i.guild.id, i.user.id).catch(() => null);
      if (!last) return i.reply({ embeds: [embed('لسه معملتش أي فحص تحقق ويب. ابدأ بـ `/verify-web start`.', '🌐 حالة التحقق عبر الويب')], flags: EPH });
      const when = new Date(last.created_at).toLocaleString('ar-EG');
      const state = !last.processed_at ? '⏳ لسه بيتراجع من البوت…'
        : last.outcome === 'granted' ? '✅ اتقبل واتدّت الرتب'
        : last.outcome === 'review' ? '🔎 اتحوّل لمراجعة يدوية من الإدارة'
        : '—';
      return i.reply({ embeds: [embed(`آخر فحص: **${when}**\nالدرجة: **${last.score}**/100\nالحالة: ${state}`, '🌐 حالة التحقق عبر الويب')], flags: EPH });
    },
  },
];
