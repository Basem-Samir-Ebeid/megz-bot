// /freegames — الألعاب المجانية دلوقتي على Epic و Steam (عند الطلب، من مصادر مجانية موثّقة)
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const FG = require('../freegames');
const { embed, err, EPH } = require('../utils');

const endTxt = (ms) => (ms > Date.now() ? ` · لحد <t:${Math.floor(ms / 1000)}:R>` : '');

module.exports = {
  category: '🎮 ألعاب',
  data: new B().setName('freegames').setDescription('الألعاب المجانية دلوقتي على Epic و Steam')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('source').setDescription('المصدر').addChoices(
      { name: 'الكل', value: 'all' }, { name: 'Epic Games', value: 'epic' }, { name: 'Steam', value: 'steam' })),
  async execute(i) {
    await i.deferReply();
    const which = i.options.getString('source') || 'all';
    const r = await FG.fetchFreeGames(which).catch((e) => ({ epic: [], steam: [], errors: [e.message] }));
    const e = embed('', '🎁 ألعاب مجانية دلوقتي');
    if (r.epic.length) e.addFields({ name: '🟣 Epic Games', value: r.epic.slice(0, 10).map((g) => `• **[${g.title}](${g.url})**${endTxt(g.endMs)}`).join('\n').slice(0, 1024) });
    if (r.steam.length) e.addFields({ name: '🔵 Steam', value: r.steam.slice(0, 10).map((g) => `• **[${g.title}](${g.url})**${g.worth && g.worth !== 'N/A' ? ` (كانت ${g.worth})` : ''}${endTxt(g.endMs)}`).join('\n').slice(0, 1024) });
    if (!r.epic.length && !r.steam.length) e.setDescription('مفيش ألعاب مجانية ظاهرة دلوقتي من المصادر دي. جرّب كمان شوية 🎁');
    if (r.errors.length) e.setFooter({ text: 'مصدر وقع وقت الجلب: ' + r.errors.join(' · ').slice(0, 200) });
    return i.editReply({ embeds: [e] });
  },
};
