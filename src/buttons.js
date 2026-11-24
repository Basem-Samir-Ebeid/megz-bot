const { ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./db');
const { embed, ok, err, EPH } = require('./utils');

const buttons = {
  async ticket_open(i) {
    const s = await db.getSettings(i.guild.id);
    const existing = i.guild.channels.cache.find((c) => c.topic === `ticket:${i.user.id}`);
    if (existing) return i.reply({ embeds: [err(`عندك تذكرة مفتوحة بالفعل: ${existing}`)], flags: EPH });

    const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
    const overwrites = [
      { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: i.user.id, allow },
      { id: i.client.user.id, allow: [...allow, P.ManageChannels] },
    ];
    if (s.ticket_role) overwrites.push({ id: s.ticket_role, allow });

    const ch = await i.guild.channels.create({
      name: `ticket-${i.user.username}`.slice(0, 90),
      type: ChannelType.GuildText,
      parent: s.ticket_category || null,
      topic: `ticket:${i.user.id}`,
      permissionOverwrites: overwrites,
    });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_close').setLabel('إغلاق التذكرة').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    );
    await ch.send({
      content: `${i.user}${s.ticket_role ? ` <@&${s.ticket_role}>` : ''}`,
      embeds: [embed('اكتب مشكلتك أو طلبك وفريق الدعم هيرد عليك قريب.', '🎫 تذكرة جديدة')],
      components: [row],
    });
    return i.reply({ embeds: [ok(`تم فتح تذكرتك: ${ch}`)], flags: EPH });
  },

  async ticket_close(i) {
    const topic = i.channel.topic || '';
    if (!topic.startsWith('ticket:')) return;
    const s = await db.getSettings(i.guild.id);
    const allowed = topic === `ticket:${i.user.id}`
      || i.member.permissions.has(P.ManageChannels)
      || (s.ticket_role && i.member.roles.cache.has(s.ticket_role));
    if (!allowed) return i.reply({ embeds: [err('مش مسموحلك تقفل التذكرة دي.')], flags: EPH });
    await i.reply({ embeds: [embed('🔒 هيتم حذف التذكرة بعد 5 ثواني...')] });
    setTimeout(() => i.channel.delete().catch(() => {}), 5000);
  },

  async gw_join(i) {
    const id = Number(i.customId.split(':')[1]);
    const { rows } = await db.q('SELECT * FROM giveaways WHERE id=$1', [id]);
    if (!rows[0] || rows[0].ended) return i.reply({ embeds: [err('السحب ده انتهى.')], flags: EPH });
    const del = await db.q('DELETE FROM giveaway_entries WHERE giveaway_id=$1 AND user_id=$2', [id, i.user.id]);
    if (del.rowCount) return i.reply({ embeds: [ok('اتشال اشتراكك من السحب.')], flags: EPH });
    await db.q('INSERT INTO giveaway_entries(giveaway_id,user_id) VALUES($1,$2)', [id, i.user.id]);
    return i.reply({ embeds: [ok('اتسجل اشتراكك في السحب 🎉 بالتوفيق!')], flags: EPH });
  },
};

module.exports = buttons;
