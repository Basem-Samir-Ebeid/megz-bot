const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType } = require('discord.js');
const db = require('../db');
const { embed, ok, err, EPH } = require('../utils');

const category = '📋 التقديمات';
module.exports = [{
  category,
  data: new B().setName('applications').setDescription('إدارة التقديمات').setDefaultMemberPermissions(P.ManageGuild).setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('pending').setDescription('عرض التقديمات قيد الانتظار'))
    .addSubcommandGroup((g) => g.setName('points').setDescription('نقاط الإدارة في معالجة التقديمات')
      .addSubcommand((s) => s.setName('list').setDescription('عرض النقاط').addUserOption((o) => o.setName('user').setDescription('عضو (اختياري)')))
      .addSubcommand((s) => s.setName('set').setDescription('تعيين نقاط عضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addIntegerOption((o) => o.setName('points').setDescription('النقاط').setMinValue(0).setRequired(true)))
      .addSubcommand((s) => s.setName('reset').setDescription('تصفير النقاط').addUserOption((o) => o.setName('user').setDescription('عضو (فاضي = السيرفر كله)')))),
  async execute(i) {
    const gid = i.guild.id;
    if (i.options.getSubcommand() === 'pending') {
      const { rows } = await db.q("SELECT id, user_id, created_at FROM applications WHERE guild_id=$1 AND status='pending' ORDER BY id DESC LIMIT 15", [gid]);
      return i.reply({ embeds: [embed(rows.length ? rows.map((r) => `**#${r.id}** — <@${r.user_id}> (<t:${Math.floor(new Date(r.created_at) / 1000)}:R>)`).join('\n') : 'مفيش تقديمات معلّقة 🎉', '📋 التقديمات المعلّقة')], flags: EPH });
    }
    const sub = i.options.getSubcommand(), user = i.options.getUser('user');
    if (sub === 'list') {
      if (user) { const { rows } = await db.q('SELECT points FROM app_points WHERE guild_id=$1 AND user_id=$2', [gid, user.id]); return i.reply({ embeds: [embed(`${user}: **${rows[0]?.points || 0}** نقطة`)], flags: EPH }); }
      const { rows } = await db.q('SELECT user_id, points FROM app_points WHERE guild_id=$1 ORDER BY points DESC LIMIT 15', [gid]);
      return i.reply({ embeds: [embed(rows.length ? rows.map((r, n) => `**${n + 1}.** <@${r.user_id}> — ${r.points}`).join('\n') : 'مفيش نقاط لسه.', '🏅 نقاط الإدارة')], flags: EPH });
    }
    if (sub === 'set') {
      await db.q(`INSERT INTO app_points(guild_id,user_id,points) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET points=EXCLUDED.points`, [gid, user.id, i.options.getInteger('points')]);
      return i.reply({ embeds: [ok('تم.')], flags: EPH });
    }
    await db.q(user ? 'DELETE FROM app_points WHERE guild_id=$1 AND user_id=$2' : 'DELETE FROM app_points WHERE guild_id=$1', user ? [gid, user.id] : [gid]);
    return i.reply({ embeds: [ok('تم التصفير.')], flags: EPH });
  },
}];
