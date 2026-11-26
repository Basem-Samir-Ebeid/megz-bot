// /request-access: طلب دخول شانل مقفول (بيشتغل في أي روم، من غير لوحة)
const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { embed, err, EPH } = require('../utils');

module.exports = [
  {
    category: '🔒 قفل الرومات',
    data: new B().setName('request-access').setDescription('اطلب دخول شانل مقفول (الطلب بيروح لمالك السيرفر)').setContexts(InteractionContextType.Guild),
    async execute(i) {
      const ids = await require('../events/roomlock').lockedTextChannels(i.guild);
      const list = ids.filter((id) => i.guild.channels.cache.has(id));
      if (!list.length) return i.reply({ embeds: [err('مفيش شانالات مقفولة دلوقتي.')], flags: EPH });
      const btns = list.slice(0, 25).map((id) => new ButtonBuilder().setCustomId(`rlk:req:${id}`).setLabel(`طلب دخول: ${i.guild.channels.cache.get(id).name}`.slice(0, 80)).setEmoji('🔑').setStyle(ButtonStyle.Primary));
      const rows = []; for (let k = 0; k < btns.length; k += 5) rows.push(new ActionRowBuilder().addComponents(btns.slice(k, k + 5)));
      return i.reply({ embeds: [embed('اختار الشانل اللي عايز تدخله، وطلبك هيوصل لمالك السيرفر.', '🔒 طلب دخول')], components: rows, flags: EPH });
    },
  },
];
