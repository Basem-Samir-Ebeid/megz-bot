// أوامر الشراكة الاقتصادية: /partner propose|accept|reject|cancel|divorce|status|bonus
// الأزرار (قبول/رفض من رسالة العرض) بتتوصل من buttons.js بسطر موثّق في INTEGRATION.md.
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const access = require('../access');
const partner = require('../partner');
const { embed, ok, err, EPH, fmtMs } = require('../utils');

const cat = '💰 الاقتصاد';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);
const REASON = {
  self: 'مينفعش تعرض شراكة على نفسك 😅',
  bot: 'مينفعش تعرض شراكة على بوت.',
  disabled: 'الشراكة مقفولة في السيرفر ده.',
  from_partnered: 'إنت مرتبط بشريك بالفعل — انهِ الشراكة الحالية الأول.',
  to_partnered: 'العضو ده مرتبط بشريك بالفعل.',
  from_pending: 'عندك عرض شراكة معلّق بالفعل — الغيه الأول من /partner cancel.',
  to_pending: 'العضو ده عنده عرض شراكة معلّق بالفعل.',
  cooldown: 'لسه في فترة انتظار بعد إنهاء شراكة سابقة.',
  no_ring: 'لازم يكون عندك خاتم الشراكة في مخزونك الأول (من متجر الاقتصاد).',
  funds: 'رصيدك مش كفاية لتكلفة الخاتم.',
  notfound: 'العرض ده مش موجود.',
  decided: 'العرض ده اتحسم خلاص.',
  not_target: 'القبول/الرفض لصاحب العرض المرسل إليه بس.',
  not_proposer: 'الإلغاء لصاحب العرض بس.',
  expired: 'مهلة العرض خلصت والضمان رجع لصاحبه.',
  partnered_now: 'حد فيكم ارتبط بشريك تاني في النص.',
  not_partnered: 'إنت مش مرتبط بشريك حاليًا.',
  already_paid: 'العلاوة اليومية اتقبضت خلاص النهاردة.',
};

async function doDecide(i, proposalId, actorId, accept) {
  const r = await partner.decide(null, i.guild.id, proposalId, actorId, accept);
  if (!r.ok) return i.reply({ embeds: [err(REASON[r.reason] || 'معرفتش أحسم العرض.')], flags: EPH });
  if (r.accepted) {
    return i.reply({ embeds: [ok(`🎉 مبروك! <@${r.proposal.from_id}> و <@${r.proposal.to_id}> بقوا شريكين رسميًا 💍\nمتوسطين على علاوة يومية مشتركة من \`/partner bonus\` لما الاتنين يطالبوا.`)] });
  }
  return i.reply({ embeds: [ok('اترفض عرض الشراكة، والضمان رجع لصاحب العرض.')], flags: EPH });
}

const buttons = {
  partner_ok: (i) => doDecide(i, Number(i.customId.split(':')[1]), i.user.id, true),
  partner_no: (i) => doDecide(i, Number(i.customId.split(':')[1]), i.user.id, false),
};

const userOpt = (o) => o.setName('user').setDescription('الشريك المقترح').setRequired(true);

module.exports = [
  {
    category: cat,
    data: guildOnly(new B().setName('partner').setDescription('الشراكة الاقتصادية: شريك واحد وعلاوة يومية مشتركة')
      .addSubcommand((s) => s.setName('propose').setDescription('اعرض شراكة على عضو').addUserOption(userOpt))
      .addSubcommand((s) => s.setName('accept').setDescription('اقبل عرض الشراكة المعلّق اللي وصلك'))
      .addSubcommand((s) => s.setName('reject').setDescription('ارفض عرض الشراكة المعلّق اللي وصلك'))
      .addSubcommand((s) => s.setName('cancel').setDescription('الغِ عرض الشراكة اللي بعته واسترد الضمان'))
      .addSubcommand((s) => s.setName('divorce').setDescription('انهِ شراكتك الحالية (بيبدأ كولداون للطرفين)'))
      .addSubcommand((s) => s.setName('status').setDescription('حالة شراكتك وعروضك المعلّقة'))
      .addSubcommand((s) => s.setName('bonus').setDescription('طالب بعلاوتك اليومية المشتركة (بتتقبض لما الشريكين يطالبوا)'))),
    async execute(i) {
      const gid = i.guild.id;
      if (!(await access.ok(gid, 'economy', i.user.id))) return i.reply({ embeds: [err('خدمة الاقتصاد غير متاحة حاليًا.')], flags: EPH });
      const conf = await partner.getCfg(gid);
      const sub = i.options.getSubcommand();
      if (sub === 'propose') {
        const target = i.options.getUser('user');
        const r = await partner.propose(null, gid, i.user.id, target.id, { conf, toIsBot: !!target.bot });
        if (!r.ok) return i.reply({ embeds: [err(REASON[r.reason] || 'معرفتش أبعت العرض.')], flags: EPH });
        const costNote = Number(r.proposal.cost_coins) > 0 ? `\n💰 اتخصم ضمان الخاتم: **${Number(r.proposal.cost_coins)}** عملة (بيترد لو اترفض/اتلغى).` : '';
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`partner_ok:${r.proposal.id}`).setLabel('قبول الشراكة').setEmoji('💍').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`partner_no:${r.proposal.id}`).setLabel('رفض').setStyle(ButtonStyle.Danger));
        return i.reply({
          content: `${target}`,
          embeds: [embed(`${i.user} بيعرض عليك شراكة اقتصادية 💍${costNote}\nالمهلة: **${conf.partner_proposal_hours}** ساعة.`, '💍 عرض شراكة')],
          components: [row],
        });
      }
      if (sub === 'accept' || sub === 'reject') {
        const st = await partner.statusOf(null, gid, i.user.id);
        const pend = st.pending && st.pending.to_id === i.user.id ? st.pending : null;
        if (!pend) return i.reply({ embeds: [err('مفيش عرض شراكة معلّق واصلك.')], flags: EPH });
        return doDecide(i, pend.id, i.user.id, sub === 'accept');
      }
      if (sub === 'cancel') {
        const st = await partner.statusOf(null, gid, i.user.id);
        const pend = st.pending && st.pending.from_id === i.user.id ? st.pending : null;
        if (!pend) return i.reply({ embeds: [err('مفيش عرض معلّق منك.')], flags: EPH });
        const r = await partner.cancel(null, gid, pend.id, i.user.id);
        return i.reply({ embeds: [r.ok ? ok('اتلغى العرض والضمان رجعلك.') : err(REASON[r.reason] || 'معرفتش ألغي العرض.')], flags: EPH });
      }
      if (sub === 'divorce') {
        const r = await partner.divorce(null, gid, i.user.id);
        if (!r.ok) return i.reply({ embeds: [err(REASON[r.reason])], flags: EPH });
        return i.reply({ embeds: [ok(`انتهت شراكتك مع <@${r.other}>.\n⏳ كولداون قبل أي شراكة جديدة: **${conf.partner_divorce_cooldown_hours}** ساعة للطرفين.`)], flags: EPH });
      }
      if (sub === 'bonus') {
        const r = await partner.claimDailyBonus(null, gid, i.user.id, { conf });
        if (!r.ok) return i.reply({ embeds: [err(REASON[r.reason] || 'معرفتش أطالب بالعلاوة.')], flags: EPH });
        if (r.paid) return i.reply({ embeds: [ok(`💰 انت وشريكك <@${r.other}> قبضتوا العلاوة اليومية المشتركة: +**${r.amount}** عملة لكل واحد!`)] });
        return i.reply({ embeds: [ok(`سجّلت مطالبتك النهاردة ✅\nالعلاوة (**${conf.partner_daily_bonus}** عملة لكل واحد) هتتقبض أول ما شريكك <@${r.other}> يطالب هو كمان.`)], flags: EPH });
      }
      // status
      const st = await partner.statusOf(null, gid, i.user.id);
      if (st.partner) {
        const since = st.since ? `<t:${Math.floor(new Date(st.since).getTime() / 1000)}:R>` : '';
        return i.reply({ embeds: [embed(`💍 شريكك: <@${st.partner}> ${since}\n💰 العلاوة اليومية المشتركة: **${conf.partner_daily_bonus}** عملة — طالب بيها من \`/partner bonus\``, '💍 حالة الشراكة')], flags: EPH });
      }
      if (st.pending) {
        const mine = st.pending.from_id === i.user.id;
        return i.reply({ embeds: [embed(mine ? `⏳ عندك عرض معلّق بعتّه لـ <@${st.pending.to_id}> — استنى الرد أو الغيه من \`/partner cancel\`.` : `⏳ وصلك عرض شراكة من <@${st.pending.from_id}> — اقبله أو ارفضه من الأزرار أو \`/partner accept\`.`, '💍 حالة الشراكة')], flags: EPH });
      }
      return i.reply({ embeds: [embed('مش مرتبط بشريك حاليًا. اعرض شراكة من `/partner propose`.', '💍 حالة الشراكة')], flags: EPH });
    },
  },
];
module.exports.buttons = buttons;
module.exports._t = { REASON };
