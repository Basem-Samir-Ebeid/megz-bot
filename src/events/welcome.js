const { Events } = require('discord.js');
const db = require('../db');
const { embed } = require('../utils');

const fill = (t, m) => t
  .replaceAll('{user}', `<@${m.id}>`).replaceAll('{server}', m.guild.name).replaceAll('{count}', m.guild.memberCount);

module.exports = [
  {
    name: Events.GuildMemberAdd,
    async execute(m) {
      const s = await db.getSettings(m.guild.id);
      if (s.autorole) m.roles.add(s.autorole).catch(() => {});
      if (!s.welcome_channel) return;
      const ch = m.guild.channels.cache.get(s.welcome_channel);
      const text = fill(s.welcome_message || 'أهلاً {user} في **{server}**! 🎉\nأنت العضو رقم **{count}**', m);
      ch?.send({ embeds: [embed(text, '👋 عضو جديد').setThumbnail(m.displayAvatarURL())] }).catch(() => {});
    },
  },
  {
    name: Events.GuildMemberRemove,
    async execute(m) {
      const s = await db.getSettings(m.guild.id);
      if (!s.leave_channel) return;
      const ch = m.guild.channels.cache.get(s.leave_channel);
      ch?.send({ embeds: [embed(`**${m.user.tag}** غادر السيرفر 😢`, '👋 مغادرة')] }).catch(() => {});
    },
  },
];
