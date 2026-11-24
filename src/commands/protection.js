const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const { ok, err, EPH } = require('../utils');

module.exports = [{
  category: '🛡️ الحماية',
  data: new B().setName('protection').setDescription('أوامر الحماية').setDefaultMemberPermissions(P.Administrator).setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('restore').setDescription('استرجاع رتب الإدارة اللي الحماية شالتها من عضو')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('bots').setDescription('تشغيل أو إيقاف حماية دخول البوتات')
      .addBooleanOption((o) => o.setName('enabled').setDescription('true = طرد أي بوت جديد').setRequired(true))),
  async execute(i) {
    if (i.options.getSubcommand() === 'bots') {
      const on = i.options.getBoolean('enabled');
      await cfg.set(i.guild.id, 'protection', { block_bots: on });
      return i.reply({ embeds: [ok(on ? 'حماية البوتات شغّالة.' : 'حماية البوتات اتقفلت.')], flags: EPH });
    }
    const user = i.options.getUser('user');
    const { rows } = await db.q('SELECT * FROM protection_removed WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 1', [i.guild.id, user.id]);
    if (!rows[0]) return i.reply({ embeds: [err('مفيش رتب اتشالت من العضو ده.')], flags: EPH });
    const m = await i.guild.members.fetch(user.id).catch(() => null);
    if (!m) return i.reply({ embeds: [err('العضو مش في السيرفر.')], flags: EPH });
    await m.roles.add(rows[0].roles.filter((r) => i.guild.roles.cache.has(r))).catch(() => {});
    await db.q('DELETE FROM protection_removed WHERE id=$1', [rows[0].id]);
    return i.reply({ embeds: [ok(`تم استرجاع ${rows[0].roles.length} رتبة لـ ${user}`)], flags: EPH });
  },
}];
