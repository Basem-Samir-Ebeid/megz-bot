const { SlashCommandBuilder: B, PermissionFlagsBits: P, ChannelType, InteractionContextType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const { embed, ok, EPH } = require('../utils');

module.exports = [
  {
    category: '🎫 التذاكر',
    data: new B().setName('ticketpanel').setDescription('إرسال لوحة فتح التذاكر في الروم الحالي')
      .setDefaultMemberPermissions(P.ManageGuild).setContexts(InteractionContextType.Guild)
      .addChannelOption((o) => o.setName('category').setDescription('كاتيجوري التذاكر')
        .addChannelTypes(ChannelType.GuildCategory).setRequired(true))
      .addRoleOption((o) => o.setName('role').setDescription('رتبة الدعم').setRequired(true)),
    async execute(i) {
      await db.setSetting(i.guild.id, 'ticket_category', i.options.getChannel('category').id);
      await db.setSetting(i.guild.id, 'ticket_role', i.options.getRole('role').id);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket_open').setLabel('فتح تذكرة').setEmoji('🎫').setStyle(ButtonStyle.Primary));
      await i.channel.send({ embeds: [embed('محتاج مساعدة؟ اضغط الزر تحت وهنفتحلك تذكرة خاصة.', '🎫 الدعم الفني')], components: [row] });
      return i.reply({ embeds: [ok('تم إرسال لوحة التذاكر.')], flags: EPH });
    },
  },
];
