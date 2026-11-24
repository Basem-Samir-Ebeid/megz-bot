const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const { embed, ok, err, EPH, parseDuration } = require('../utils');
const { endGiveaway, reroll } = require('../giveaway');
const cfg = require('../config');
const msgs = require('../message');

const idOpt = (o) => o.setName('id').setDescription('رقم السحب').setRequired(true);

module.exports = [
  {
    category: '🎁 السحوبات',
    data: new B().setName('giveaway').setDescription('إدارة السحوبات')
      .setDefaultMemberPermissions(P.ManageGuild).setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('start').setDescription('بدء سحب')
        .addStringOption((o) => o.setName('prize').setDescription('الجائزة').setRequired(true))
        .addStringOption((o) => o.setName('duration').setDescription('المدة: 30m أو 2h أو 1d').setRequired(true))
        .addIntegerOption((o) => o.setName('winners').setDescription('عدد الفائزين').setMinValue(1).setMaxValue(20)))
      .addSubcommand((s) => s.setName('end').setDescription('إنهاء سحب فورًا').addIntegerOption(idOpt))
      .addSubcommand((s) => s.setName('reroll').setDescription('اختيار فائز جديد').addIntegerOption(idOpt)),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'start') {
        const ms = parseDuration(i.options.getString('duration'));
        if (!ms || ms < 10000 || ms > 30 * 864e5) return i.reply({ embeds: [err('المدة غلط (من 10s لحد 30d). مثال: 2h')], flags: EPH });
        const prize = i.options.getString('prize'), winners = i.options.getInteger('winners') || 1;
        const ends = new Date(Date.now() + ms);
        const { rows } = await db.q(
          'INSERT INTO giveaways(guild_id,channel_id,prize,winners,ends_at) VALUES($1,$2,$3,$4,$5) RETURNING id',
          [i.guild.id, i.channel.id, prize, winners, ends]);
        const id = rows[0].id;
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`gw_join:${id}`).setLabel('دخول / انسحاب').setEmoji('🎉').setStyle(ButtonStyle.Success));
        const gc = await cfg.get(i.guild.id, 'giveaways');
        const custom = msgs.build(gc.start_msg, { prize, starEmoji: '🎉', hoster: `<@${i.user.id}>`, endsAt: `<t:${Math.floor(ends / 1000)}:R>`, winners });
        const msg = await i.channel.send({
          ...(custom || {
            embeds: [embed(`🎁 **${prize}**\n⏰ ينتهي: <t:${Math.floor(ends / 1000)}:R>\n🏆 الفائزين: ${winners}\n\nاضغط الزر عشان تشارك!`, '🎉 سحب جديد')
              .setFooter({ text: `ID: ${id}` })],
          }),
          components: [row],
        });
        await db.q('UPDATE giveaways SET message_id=$2 WHERE id=$1', [id, msg.id]);
        return i.reply({ embeds: [ok(`تم بدء السحب (ID: ${id})`)], flags: EPH });
      }
      const id = i.options.getInteger('id');
      const { rows } = await db.q('SELECT * FROM giveaways WHERE id=$1 AND guild_id=$2', [id, i.guild.id]);
      const g = rows[0];
      if (!g) return i.reply({ embeds: [err('مفيش سحب بالرقم ده.')], flags: EPH });
      if (sub === 'end') {
        if (g.ended) return i.reply({ embeds: [err('السحب ده انتهى بالفعل.')], flags: EPH });
        await endGiveaway(i.client, g);
        return i.reply({ embeds: [ok('تم إنهاء السحب.')], flags: EPH });
      }
      if (!g.ended) return i.reply({ embeds: [err('السحب لسه شغال، استخدم end الأول.')], flags: EPH });
      await reroll(i.client, g);
      return i.reply({ embeds: [ok('تم.')], flags: EPH });
    },
  },
];
