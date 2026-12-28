const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const { embed, EPH } = require('../utils');
const orch = require('../orchestrator');

// 👑 الأساسي قائد العيلة: اطلب منه وهو يوزّع على البوت المختص.
module.exports = [
  {
    category: '👨‍👩‍👧 عائلة البوتات',
    data: new B().setName('family').setDescription('اطلب من الأساسي وهو يوزّع على عيلة البوتات')
      .setContexts(InteractionContextType.Guild)
      .addStringOption((o) => o.setName('طلب').setDescription('مثال: شغل أغنية كذا على روك / شغل القرآن / حالة حارس الصوت').setRequired(true).setMaxLength(300)),
    async execute(i) {
      const text = i.options.getString('طلب');
      const req = orch.parseRequest(text);
      if (!req) return i.reply({ embeds: [embed('جرّب: «شغل أغنية … على بوب/روك/جاز» · «وقف الأغنية» · «تخطي الأغنية» · «شغل القرآن» · «وقف القرآن» · «حالة حارس الصوت»', '👨‍👩‍👧 اطلب من العيلة')], flags: EPH });
      await i.deferReply();
      const r = await orch.dispatch({ guildId: i.guild.id, userId: i.user.id, userName: i.user.tag, req });
      return i.editReply({ content: r.text.slice(0, 1900), allowedMentions: { parse: [] } });
    },
  },
];
