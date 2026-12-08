// /prestige — صفّر لفلك مقابل نقطة برستيج + مضاعف XP دائم (المحرك: src/prestige.js)
const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } = require('discord.js');
const cfg = require('../config');
const P = require('../prestige');
const { embed, ok, err, EPH } = require('../utils');

module.exports = {
  category: '⭐ المستويات',
  data: new B().setName('prestige').setDescription('برستيج: صفّر لفلك واكسب مضاعف XP دائم')
    .setContexts(InteractionContextType.Guild),
  async execute(i) {
    const lv = await cfg.get(i.guild.id, 'levels');
    const c = P.prestigeCfg(lv);
    const u = await P.getPrestige(i.guild.id, i.user.id);
    const count = Number(u.prestige) || 0;
    const mult = P.multiplierFor(count, lv);
    const check = P.canPrestige(u, lv);

    if (!check.ok && check.reason === 'disabled') {
      return i.reply({ embeds: [err('البرستيج مش مفعّل في السيرفر ده لسه.')], flags: EPH });
    }
    const info = embed(
      `لفلك الحالي: **${u.level}** · برستيج: **${count}**${count ? ` (${P.badgeText(count)})` : ''}\n`
      + `مضاعف XP الحالي: **×${mult}**\n`
      + (check.ok
        ? `لو عملت برستيج دلوقتي: الليفل وإجمالي XP هيتصفّروا، وبرستيجك هيبقى **${count + 1}** والمضاعف **×${P.multiplierFor(count + 1, lv)}** — دائم. العملات واللفل الصوتي مش بيتمسّوا.`
        : check.reason === 'maxed' ? 'وصلت لأقصى عدد برستيج مسموح. 👑'
          : `محتاج توصل لفل **${check.need}** عشان تعمل برستيج (إنت دلوقتي ${u.level}).`),
      '✦ البرستيج');
    if (!check.ok) return i.reply({ embeds: [info], flags: EPH });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('prestige_yes').setLabel('أيوه، اعمل برستيج ✦').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('prestige_no').setLabel('لأ، خليني').setStyle(ButtonStyle.Secondary));
    const msg = await i.reply({ embeds: [info], components: [row], flags: EPH });
    const btn = await msg.awaitMessageComponent({ componentType: ComponentType.Button, filter: (b) => b.user.id === i.user.id, time: 30000 }).catch(() => null);
    if (!btn || btn.customId !== 'prestige_yes') {
      if (btn) await btn.update({ embeds: [embed('اتلغى — مفيش حاجة اتغيرت.', '✦ البرستيج')], components: [] }).catch(() => {});
      return;
    }
    const r = await P.doPrestige(i.guild.id, i.user.id);
    if (!r.ok) return btn.update({ embeds: [err('معرفتش أكمل البرستيج — حالتك اتغيرت من لحظة العرض. جرّب تاني.')], components: [] }).catch(() => {});
    return btn.update({ embeds: [ok(`مبروك ${i.user}! بقيت **${P.badgeText(r.prestige)}** ومضاعف XP بتاعك بقى **×${r.multiplier}** دائمًا. بالتوفيق في الصعود من جديد 🚀`)], components: [] }).catch(() => {});
  },
};
