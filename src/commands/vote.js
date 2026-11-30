// /vote: لينك التصويت للبوت على top.gg، والتصويت بيدّي عملات MeGz (بيتسجّل من الداشبورد). ملف جديد مستقل.
const { SlashCommandBuilder: B, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');

module.exports = {
  data: new B().setName('vote').setDescription('صوّت للبوت واكسب عملات | Vote for the bot and earn coins'),
  async execute(i) {
    const url = `https://top.gg/bot/${i.client.user.id}/vote`;
    const e = new EmbedBuilder().setColor(0x7c5cff).setTitle('🗳️ صوّت لـ MeGz | Vote for MeGz')
      .setDescription('كل تصويت (مرة كل 12 ساعة) بيدّيك **50 عملة** MeGz، وفي الويكند **100**.\nEach vote (every 12h) gives you **50 coins**, **100** on weekends.');
    return i.reply({ embeds: [e], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('صوّت | Vote').setStyle(ButtonStyle.Link).setURL(url))], flags: 64 });
  },
};
