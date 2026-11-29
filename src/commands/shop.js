const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const { embed, err, EPH } = require('../utils');
const shop = require('../features/shop');

module.exports = [
  {
    data: new B().setName('shop').setDescription('متجر النقاط')
      .setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('list').setDescription('عرض العروض'))
      .addSubcommand((s) => s.setName('buy').setDescription('شراء عرض')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم العرض (من /shop list)').setRequired(true))),
    async execute(i) {
      await shop.ensure();
      if (i.options.getSubcommand() === 'list') {
        const { rows } = await db.q('SELECT * FROM shop_items WHERE guild_id=$1 AND active ORDER BY sort, id LIMIT 25', [i.guild.id]);
        if (!rows.length) return i.reply({ embeds: [err('المتجر فاضي دلوقتي.')], flags: EPH });
        const b = await shop.balance(i.guild.id, i.user.id);
        const lines = rows.map((r) => `**#${r.id}** ${r.name} — **${r.price.toLocaleString()}** نقطة${r.stock >= 0 ? ` · متبقي ${r.stock}` : ''}${r.duration_days ? ` · ${r.duration_days} يوم` : ''}${r.description ? `\n> ${r.description}` : ''}`);
        return i.reply({ embeds: [embed(`رصيدك: **${b.points.toLocaleString()}** نقطة\n\n${lines.join('\n')}\n\nللشراء: \`/shop buy id:رقم\``, '🛒 متجر النقاط')], flags: EPH });
      }
      await i.deferReply({ flags: EPH });
      try {
        const msg = await shop.buy(i.client, i.guild.id, i.user.id, i.options.getInteger('id'), 'discord');
        return i.editReply({ embeds: [embed(msg, '🛒 متجر النقاط')] });
      } catch (e) { return i.editReply({ embeds: [err(e.message)] }); }
    },
  },
  {
    data: new B().setName('points').setDescription('رصيد نقاطك في المتجر').setContexts(InteractionContextType.Guild),
    async execute(i) {
      await shop.ensure();
      const b = await shop.balance(i.guild.id, i.user.id);
      return i.reply({ embeds: [embed(`المتاح: **${b.points.toLocaleString()}** نقطة\nإجمالي اللي كسبته: ${Math.round(b.earned).toLocaleString()} · صرفت: ${b.spent.toLocaleString()}\n(النقاط = XP الكتابة والصوت، وصرفها ما بيقلل مستواك)`, '⭐ نقاطك')], flags: EPH });
    },
  },
];
