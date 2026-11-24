const { Events } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const msgs = require('../message');
const { embed } = require('../utils');

module.exports = {
  name: Events.GuildMemberUpdate,
  async execute(o, n) {
    if (o.partial || o.premiumSince || !n.premiumSince) return;
    if (!(await access.ok(n.guild.id, 'boosts'))) return;
    const b = await cfg.get(n.guild.id, 'boosts');
    const vars = { ...msgs.memberVars(n), boostCount: n.guild.premiumSubscriptionCount || 0 };
    if (b.role) n.roles.add(b.role).catch(() => {});
    const ch = b.channel && n.guild.channels.cache.get(b.channel);
    const payload = msgs.build(b.message, vars) || { content: `💎 شكرًا ${n} على بوست السيرفر!`, allowedMentions: { parse: ['users'] } };
    if (ch) ch.send(payload).catch(() => {});
    if (b.dm_enabled) { const dm = msgs.build(b.dm_msg, vars); if (dm) n.send(dm).catch(() => {}); }
    const lc = b.log_channel && n.guild.channels.cache.get(b.log_channel);
    if (lc) lc.send({ embeds: [embed(`**العضو:** ${n}\n**إجمالي البوستات:** ${vars.totalBoosts}`, '💎 بوست جديد').setColor(msgs.colorOf(b.log_color)).setTimestamp()] }).catch(() => {});
  },
};
