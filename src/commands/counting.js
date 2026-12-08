const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const modes = require('../countingModes');
const { embed, err, EPH } = require('../utils');

const category = '🎮 الألعاب';

// /counting top — متصدرين نقاط العدّ (all-time أو الشهر الحالي)
// /counting status — حالة روم العدّ الحالي: العدّ الحالي واللي بعده بالنظام المضبوط للروم
const b = new B().setName('counting').setDescription('نقاط وحالة لعبة العدّ').setContexts(InteractionContextType.Guild)
  .addSubcommand((s) => s.setName('top').setDescription('متصدرين نقاط العدّ')
    .addStringOption((o) => o.setName('period').setDescription('الفترة').addChoices(
      { name: 'كل الوقت', value: 'all' }, { name: 'الشهر ده', value: 'month' })))
  .addSubcommand((s) => s.setName('status').setDescription('حالة العدّ في الروم ده'));

const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

module.exports = [{
  category, data: b,
  async execute(i) {
    const sub = i.options.getSubcommand();
    const g = await cfg.get(i.guild.id, 'chatgames');
    await require('../events/chatgames')._t.init().catch(() => {});
    if (sub === 'top') {
      const period = i.options.getString('period') || 'all';
      let rows;
      if (period === 'month') {
        rows = (await db.q('SELECT user_id, points FROM counting_monthly WHERE guild_id=$1 AND month=$2 ORDER BY points DESC, user_id ASC LIMIT 10', [i.guild.id, monthKey()])).rows;
      } else {
        rows = (await db.q('SELECT user_id, points FROM counting_points WHERE guild_id=$1 ORDER BY points DESC, user_id ASC LIMIT 10', [i.guild.id])).rows;
      }
      if (!rows.length) return i.reply({ embeds: [embed('لسه مفيش نقاط عدّ. عدّ صح في روم العدّ عشان تكسب نقاط.')], flags: EPH });
      const medals = ['🥇', '🥈', '🥉'];
      const lines = rows.map((r, n) => `${medals[n] || `**${n + 1}.**`} <@${r.user_id}> — **${Number(r.points).toLocaleString()}** نقطة`);
      const champ = (await db.q('SELECT user_id, month FROM counting_champion WHERE guild_id=$1', [i.guild.id]).catch(() => ({ rows: [] }))).rows[0];
      if (champ && period === 'all') lines.push('', `👑 بطل العدّ الحالي: <@${champ.user_id}> (شهر ${champ.month})`);
      return i.reply({ embeds: [embed(lines.join('\n'), period === 'month' ? '🔢 متصدرو العدّ — الشهر ده' : '🔢 متصدرو العدّ')], allowedMentions: { parse: [] } });
    }
    // status
    const entry = require('../events/chatgames')._t.countingChannels(g).find((e) => e.channel === i.channelId);
    if (!entry) return i.reply({ embeds: [err('الروم ده مش روم عدّ. نفّذ الأمر جوه روم عدّ مضبوط من الداشبورد.')], flags: EPH });
    const st = (await db.q('SELECT * FROM counting_state WHERE guild_id=$1 AND channel_id=$2', [i.guild.id, i.channelId])).rows[0]
      || { count: 0, best: 0, last_user: null };
    const modeName = { decimal: 'عشري', binary: 'ثنائي', roman: 'روماني', hex: 'ست عشري' }[entry.mode];
    const lines = [
      `🔢 **العدّ الحالي:** ${modes.formatCount(st.count, entry.mode)}`,
      `➡️ **اللي بعده:** ${modes.formatNext(st.count, entry.mode)}`,
      `🏆 **الأعلى:** ${modes.formatCount(st.best, entry.mode)}`,
      `⚙️ **النظام:** ${modeName}`,
      st.last_user ? `👤 **آخر عدّ:** <@${st.last_user}>` : '👤 **آخر عدّ:** لسه محدش بدأ',
    ];
    return i.reply({ embeds: [embed(lines.join('\n'), '🔢 حالة العدّ')], allowedMentions: { parse: [] } });
  },
}];
