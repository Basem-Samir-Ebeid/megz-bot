// فروع اقتصاد إضافية تحت /eco (من غير أوامر سلاش جديدة): حيوانات + دخل الرتب.
// المنطق في src/features/econplus2.js — هنا العرض العربي بس.
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const cfg = require('../../config');
const { embed, ok, err, EPH, fmtMs } = require('../../utils');
const plus = require('../../features/econplus2');

const eco = '💰 الاقتصاد';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);
const num = (n) => Number(n).toLocaleString();

function petCard(pet, ec) {
  const sp = plus.SPECIES[pet.species] || plus.SPECIES.cat;
  const hungerBar = '🟩'.repeat(Math.round(pet.hunger / 10)) + '⬜'.repeat(10 - Math.round(pet.hunger / 10));
  return `${sp.emoji} **${pet.name}** (${sp.label}) — مستوى **${pet.level}** · XP ${pet.xp}/${plus.petXpNeed(pet.level)}\n`
    + `🍖 الشبع: ${hungerBar} ${pet.hunger}%\n`
    + `🏁 سباقات: **${pet.races}** · 🏆 فوز: **${pet.wins}**\n`
    + `✨ مزايا: +${plus.petBonusPct(pet)}% عملات (شات/دخل رتب) وXP إضافي صغير مع فلوس الشات${pet.hunger <= 0 ? '\n⚠️ جعان على الآخر — المزايا واقفة لحد ما ياكل.' : ''}\n`
    + `أكّله بـ \`/eco pet feed\` (${num(ec.pet_feed_cost)} عملة) · درّبه بـ \`/eco pet train\` (${num(ec.pet_train_cost)}) · سبّق بـ \`/eco pet race\` (${num(ec.pet_race_entry)})`;
}

module.exports = [
  {
    category: eco,
    data: guildOnly(new B().setName('pet').setDescription('حيوانك الأليف: تبنّي وإطعام وتدريب وسباقات')
      .addSubcommand((s) => s.setName('adopt').setDescription('تبنّي حيوان أليف')
        .addStringOption((o) => o.setName('name').setDescription('اسم الحيوان').setMaxLength(24).setRequired(true))
        .addStringOption((o) => o.setName('species').setDescription('النوع').setRequired(true)
          .addChoices(...Object.entries(plus.SPECIES).map(([k, v]) => ({ name: `${v.emoji} ${v.label}`, value: k })))))
      .addSubcommand((s) => s.setName('status').setDescription('حالة حيوانك أو حيوان عضو')
        .addUserOption((o) => o.setName('user').setDescription('العضو')))
      .addSubcommand((s) => s.setName('feed').setDescription('إطعام حيوانك'))
      .addSubcommand((s) => s.setName('train').setDescription('تدريب حيوانك (مرة كل ساعة)'))
      .addSubcommand((s) => s.setName('race').setDescription('سباق حيوانك ضد عضو أو منافسين')
        .addUserOption((o) => o.setName('opponent').setDescription('المنافس (اختياري)')))
      .addSubcommand((s) => s.setName('release').setDescription('إطلاق حيوانك (نهائي)'))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      const ec = await cfg.get(i.guild.id, 'economy');
      if (ec.pets_enabled === false) return i.reply({ embeds: [err('الحيوانات مقفولة في السيرفر ده.')], flags: EPH });
      try {
        if (sub === 'adopt') {
          const { pet, cost } = await plus.adoptPet(i.guild.id, i.user.id, i.options.getString('name'), i.options.getString('species'));
          return i.reply({ embeds: [ok(`مبروك! تبنّيت ${plus.SPECIES[pet.species].emoji} **${pet.name}**${cost ? ` بـ **${num(cost)}** عملة` : ''}.\n${petCard(pet, ec)}`)] });
        }
        if (sub === 'status') {
          const u = i.options.getUser('user') || i.user;
          const pet = await plus.getPet(i.guild.id, u.id);
          if (!pet) return i.reply({ embeds: [embed(u.id === i.user.id ? `معندكش حيوان لسه. التبني بـ **${num(ec.pet_adopt_cost)}** عملة: \`/eco pet adopt\`` : 'العضو ده معندوش حيوان.', '🐾 الحيوانات')], flags: EPH });
          return i.reply({ embeds: [embed(petCard(pet, ec), `🐾 حيوان ${u.username}`)], flags: EPH });
        }
        if (sub === 'feed') {
          const { pet, cost } = await plus.feedPet(i.guild.id, i.user.id);
          return i.reply({ embeds: [ok(`أكّلت **${pet.name}** 🍖 الشبع بقى **${pet.hunger}%**${cost ? ` (−${num(cost)} عملة)` : ''}`)], flags: EPH });
        }
        if (sub === 'train') {
          const { pet, leveled } = await plus.trainPet(i.guild.id, i.user.id);
          return i.reply({ embeds: [ok(`درّبت **${pet.name}** 💪 XP بقى **${pet.xp}/${plus.petXpNeed(pet.level)}**${leveled ? `\n🎉 طلع للمستوى **${pet.level}**!` : ''}`)], flags: EPH });
        }
        if (sub === 'race') {
          const opp = i.options.getUser('opponent');
          if (opp?.bot) return i.reply({ embeds: [err('مينفعش تسبّق بوت.')], flags: EPH });
          const r = await plus.racePet(i.guild.id, i.user.id, opp?.id || null);
          if (!r.ok) return i.reply({ embeds: [err(`حيوانك بيستريح — السباق الجاي بعد ${fmtMs(r.wait)}`)], flags: EPH });
          const rivalName = r.rival ? `${plus.SPECIES[r.rival.species]?.emoji || '🐾'} **${r.rival.name}**` : '🐶 منافس من الحي';
          return i.reply({ embeds: [r.won
            ? ok(`🏁 **${r.pet.name}** كسب السباق ضد ${rivalName}! (${r.myScore} مقابل ${r.rivalScore})\n🎁 الجائزة: **${num(r.prize)}** عملة (رسم الدخول ${num(r.entry)})`)
            : err(`🏁 **${r.pet.name}** خسر السباق ضد ${rivalName} (${r.myScore} مقابل ${r.rivalScore}).\nرسم الدخول راح: ${num(r.entry)} عملة. درّبه وأكّله وجرّب تاني!`)] });
        }
        const pet = await plus.releasePet(i.guild.id, i.user.id);
        return i.reply({ embeds: [ok(`أطلقت **${pet.name}** في البرية 🕊️ تقدر تتبنى حيوان جديد أي وقت.`)], flags: EPH });
      } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('income').setDescription('دخل رتبك الدوري ومضاعف فلوسك')
      .addSubcommand((s) => s.setName('status').setDescription('دخلك الجاي ومضاعفك'))),
    async execute(i) {
      const { rules, mine, mult, ec } = await plus.incomeStatus(i.guild.id, i.member);
      const lines = [];
      if (mult > 1) lines.push(`⚡ مضاعف فلوسك من رتبك: **×${mult}** (بيتطبق على فلوس الشات ودخل الرتب)`);
      if (ec.chat_money_enabled) lines.push(`💬 فلوس الشات مفعّلة: **${num(ec.chat_money_min)}–${num(ec.chat_money_max)}** عملة لكل رسالة (كولداون ${num(ec.chat_money_cooldown_seconds)} ثانية، سقف يومي ${num(ec.chat_money_daily_cap)})`);
      if (!rules.length) lines.push('دخل الرتب مش مضبوط في السيرفر ده لسه (الإدارة بتضبطه من الداشبورد).');
      else if (!mine.length) lines.push(`في دخل رتب مضبوط لـ ${rules.length} رتبة، بس رتبك الحالية مش منهم.`);
      for (const m of mine) lines.push(`<@&${m.role}> — **${num(m.amount)}** عملة كل **${num(m.period_hours)}** ساعة · الدفعة الجاية <t:${Math.floor(m.nextAt / 1000)}:R>`);
      return i.reply({ embeds: [embed(lines.join('\n'), '💼 دخلك')], flags: EPH, allowedMentions: { parse: [] } });
    },
  },
];
