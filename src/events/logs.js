const { Events } = require('discord.js');
const { embed } = require('../utils');
const { log } = require('../log');

const clip = (t) => (t.length > 900 ? `${t.slice(0, 900)}…` : t);

module.exports = [
  {
    name: Events.MessageDelete,
    async execute(m) {
      if (!m.guild || m.author?.bot || !m.content) return;
      log(m.guild, embed(`**الكاتب:** ${m.author}\n**الروم:** ${m.channel}\n**المحتوى:** ${clip(m.content)}`, '🗑️ رسالة اتمسحت'));
    },
  },
  {
    name: Events.MessageUpdate,
    async execute(o, n) {
      if (!n.guild || n.author?.bot || !o.content || !n.content || o.content === n.content) return;
      log(n.guild, embed(`**الكاتب:** ${n.author}\n**الروم:** ${n.channel}\n**قبل:** ${clip(o.content)}\n**بعد:** ${clip(n.content)}`, '✏️ رسالة اتعدلت'));
    },
  },
  {
    name: Events.GuildBanAdd,
    async execute(b) { log(b.guild, embed(`**العضو:** ${b.user.tag} (${b.user.id})`, '🔨 حظر')); },
  },
  {
    name: Events.GuildMemberAdd,
    async execute(m) { log(m.guild, embed(`${m.user.tag} (${m.id})`, '📥 دخول عضو')); },
  },
  {
    name: Events.GuildMemberRemove,
    async execute(m) { log(m.guild, embed(`${m.user.tag} (${m.id})`, '📤 خروج عضو')); },
  },
];
