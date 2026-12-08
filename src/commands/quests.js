// أوامر المهام: /quests (عرض يومي/أسبوعي مع أزرار ادعاء) — الأزرار بتتوصل من buttons.js
// بسطر واحد موثّق في INTEGRATION.md (module.exports.buttons تحت زي commands/cards.js).
const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const quests = require('../quests');
const levels = require('../levels');
const econ = require('../features/econitems');
const { embed, ok, err, EPH } = require('../utils');

const cat = '🗺️ المهام';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);

function setEmbed(rows, period, streak) {
  const title = period === 'weekly' ? '🗺️ مهام الأسبوع' : '🗺️ مهام اليوم';
  const lines = rows.map((r) => {
    const done = r.progress >= r.target;
    const head = r.claimed ? `✅ ~~${r.label}~~ — **اتدّعت**` : `${done ? '🎯' : '▫️'} ${r.label}`;
    return `${head}\n${quests._pure.progressBar(r.progress, r.target)} **${Math.min(r.progress, r.target)}/${r.target}** · 🎁 ${r.reward_coins} عملة + ${r.reward_xp} XP`;
  });
  if (period === 'daily' && streak > 0) lines.push(`\n🔥 سلسلة إكمال المهام اليومية: **${streak}** يوم`);
  return embed(lines.join('\n') || 'لسه مفيش مهام.', title);
}
function claimRows(rows, uid) {
  const btns = rows.filter((r) => !r.claimed && r.progress >= r.target)
    .map((r) => new ButtonBuilder().setCustomId(`qclaim:${r.quest_uid}:${uid}`).setLabel(`ادّعي: ${r.reward_coins} عملة + ${r.reward_xp} XP`).setEmoji('🎁').setStyle(ButtonStyle.Success));
  return btns.length ? [new ActionRowBuilder().addComponents(btns.slice(0, 5))] : [];
}

async function view(i, period) {
  const conf = await quests.getCfg(i.guild.id);
  const rows = await quests.getSet(null, i.guild.id, i.user.id, period, { conf });
  const streak = period === 'daily' ? await quests.getStreak(null, i.guild.id, i.user.id) : 0;
  return { embeds: [setEmbed(rows, period, streak)], components: claimRows(rows, i.user.id) };
}

// تنفيذ الادعاء الكامل: flip ذرّي في quests.claim → منح عملات (econitems.credit) + XP (levels.applyGain)
async function doClaim(interaction, questUid, ownerId) {
  if (interaction.user.id !== ownerId) return interaction.reply({ embeds: [err('الزرار ده لصاحب المهام بس.')], flags: EPH });
  const gid = interaction.guild.id;
  const conf = await quests.getCfg(gid);
  const r = await quests.claim(null, gid, ownerId, questUid, { conf });
  if (!r.ok) {
    const msg = r.reason === 'claimed' ? 'المهمة دي اتدّعت خلاص.' : r.reason === 'incomplete' ? `لسه مخلصتش: **${r.progress}/${r.target}**.` : 'المهمة دي مش موجودة.';
    return interaction.reply({ embeds: [err(msg)], flags: EPH });
  }
  const totalCoins = r.rewardCoins + (r.streakBonus || 0);
  if (totalCoins > 0) {
    await econ.credit(gid, ownerId, totalCoins, 'quest_reward', questUid).catch((e) => console.error('[quests:credit]', e.message));
  }
  let lvlNote = '';
  if (r.rewardXp > 0 && interaction.member) {
    const lv = await cfg.get(gid, 'levels');
    const g = await levels.applyGain(gid, interaction.member, { amount: r.rewardXp, kind: 'quest', lv, channel: interaction.channel, track: 'text' }).catch(() => null);
    if (g && g.level > g.oldLevel) lvlNote = `\n⭐ مبروك! وصلت لفل **${g.level}**`;
  }
  const streakNote = r.streakBonus > 0 ? `\n🔥 علاوة سلسلة **${r.streak}** يوم: +**${r.streakBonus}** عملة` : '';
  return interaction.reply({ embeds: [ok(`ادّعيت مكافأة «${r.quest.label}»\n💰 +**${totalCoins}** عملة · ⭐ +**${r.rewardXp}** XP${streakNote}${lvlNote}`)], flags: EPH });
}

const buttons = {
  qclaim: (i) => doClaim(i, i.customId.split(':')[1] + ':' + i.customId.split(':')[2] + ':' + i.customId.split(':')[3], i.customId.split(':')[4]),
};

module.exports = [
  {
    category: cat,
    data: guildOnly(new B().setName('quests').setDescription('مهامك اليومية والأسبوعية ومكافآتها')
      .addStringOption((o) => o.setName('period').setDescription('الفترة').addChoices({ name: 'يومية', value: 'daily' }, { name: 'أسبوعية', value: 'weekly' }))),
    async execute(i) {
      if (!(await access.ok(i.guild.id, 'quests', i.user.id))) return i.reply({ embeds: [err('خدمة المهام غير متاحة حاليًا.')], flags: EPH });
      const period = i.options.getString('period') || 'daily';
      const payload = await view(i, period);
      return i.reply({ ...payload, flags: EPH });
    },
  },
];
module.exports.buttons = buttons;
module.exports._t = { setEmbed, claimRows, doClaim };
