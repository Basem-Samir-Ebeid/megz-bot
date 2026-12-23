// أوامر المستويات الإضافية: /xp (إدارة XP — ManageGuild بس) و /leaderboard (لوحات أسبوعية/شهرية/الكل).
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const levels = require('../levels');
const { embed, ok, err, EPH, memberLabels } = require('../utils');
const { log } = require('../log');

const lvl = '⭐ المستويات';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);
const TRACKS = [{ name: 'كتابي', value: 'text' }, { name: 'صوتي', value: 'voice' }];

async function xpView(i) {
  const target = i.options.getUser('user') || i.user;
  const lv = await cfg.get(i.guild.id, 'levels');
  await levels.ensureSchema();
  const fresh = await db.getUser(i.guild.id, target.id);
  const { rows } = await db.q('SELECT COUNT(*)::int+1 AS r FROM users WHERE guild_id=$1 AND (level>$2 OR (level=$2 AND xp>$3))', [i.guild.id, fresh.level, fresh.xp]);
  const need = levels.needFor(lv, fresh.level);
  let voiceLine = '';
  try {
    const s2 = await require('../activity').userSummary(i.guild.id, target.id);
    const fmt = (sec) => { const h = Math.floor(sec / 3600); const m = Math.round((sec % 3600) / 60); return h > 0 ? `${h} ساعة و ${m} دقيقة` : `${m} دقيقة`; };
    voiceLine = `\n🎧 وقت الصوت: **${fmt(s2.voiceSecondsAll)}** (آخر ٧ أيام: ${fmt(s2.voiceSecondsWeek)})`;
  } catch { /* خدمة النشاط مش جاهزة */ }
  const total = fresh.total_xp != null ? Number(fresh.total_xp) : levels.totalForLevel(lv, fresh.level) + fresh.xp;
  return i.reply({
    embeds: [embed(
      `المستوى: **${fresh.level}** (الترتيب #${rows[0].r})\nXP: **${fresh.xp}/${need}** · الإجمالي: **${total.toLocaleString()}**\n🎙️ المستوى الصوتي: **${fresh.vlevel || 0}** (XP صوتي: ${fresh.vxp || 0})${voiceLine}`,
      `⭐ ${target.username}`)],
  });
}

async function xpChange(i, mode) {
  const target = i.options.getUser('user');
  const track = i.options.getString('track') || 'text';
  if (target.bot) return i.reply({ embeds: [err('مينفعش تعدّل XP لبوت.')], flags: EPH });
  const amount = mode === 'setlevel' ? i.options.getInteger('level') : i.options.getInteger('amount');
  const r = await levels.adminAdjust(i.guild.id, target.id, { mode, amount, track });
  const label = track === 'voice' ? 'الصوتي' : 'الكتابي';
  const desc = mode === 'add' ? `زودت **${amount}** XP ${label} لـ ${target}`
    : mode === 'remove' ? `نقصت **${amount}** XP ${label} من ${target}`
      : mode === 'setlevel' ? `ظبطت لفل ${target} ${label} على **${r.newLevel}**`
        : `ظبطت إجمالي XP ${label} لـ ${target} على **${r.newTotal}**`;
  log(i.guild, embed(`**العضو:** ${target.tag} (${target.id})\n**بواسطة:** ${i.user}\n${desc}\nالليفل: ${r.oldLevel} ← ${r.newLevel} · الإجمالي: ${r.oldTotal} ← ${r.newTotal}`, '⭐ تعديل XP'), 'moderation',
    { actor: i.user.id, target: target.id, summary: `تعديل XP (${mode}/${track}) ${r.oldTotal} ← ${r.newTotal}` }).catch(() => {});
  return i.reply({ embeds: [ok(`${desc}\nالليفل دلوقتي: **${r.newLevel}** · إجمالي XP: **${r.newTotal.toLocaleString()}**`)], flags: EPH });
}

const userOpt = (o) => o.setName('user').setDescription('العضو').setRequired(true);
const trackOpt = (o) => o.setName('track').setDescription('المسار').addChoices(...TRACKS);


// كارت متصدرين موحّد (cardKit) مع رجوع للإمبد لو الرسم وقع.
async function leaderboardReply(i, { en, ar, rows, footer }) {
  try {
    const buf = await require('../cardKit').serviceCard({
      kicker: 'MEGZ | LEADERBOARD', en, ar, guildName: i.guild.name, footer,
      rows: rows.map((r, n) => ({
        icon: ['🥇', '🥈', '🥉'][n] || `#${n + 1}`,
        label: r.name, value: r.value,
        highlight: String(r.userId) === String(i.user.id),
      })),
    });
    return i.reply({ files: [new AttachmentBuilder(buf, { name: 'leaderboard.png' })], allowedMentions: { parse: [] } });
  } catch (e) {
    console.error('[levels:leaderboard-card]', e.message);
    return null;
  }
}
const plainName = (label, id) => String(label || '').replace(/\*\*/g, '').replace(/\s*\(<@\d+>\)\s*$/, '') || String(id);

module.exports = [
  {
    category: lvl,
    data: guildOnly(new B().setName('xp').setDescription('إدارة XP الأعضاء (للإدارة)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addSubcommand((s) => s.setName('view').setDescription('عرض مستوى عضو و XP بتاعه')
        .addUserOption((o) => o.setName('user').setDescription('العضو')))
      .addSubcommand((s) => s.setName('add').setDescription('زود XP لعضو')
        .addUserOption(userOpt).addIntegerOption((o) => o.setName('amount').setDescription('الكمية').setMinValue(1).setRequired(true)).addStringOption(trackOpt))
      .addSubcommand((s) => s.setName('remove').setDescription('نقص XP من عضو')
        .addUserOption(userOpt).addIntegerOption((o) => o.setName('amount').setDescription('الكمية').setMinValue(1).setRequired(true)).addStringOption(trackOpt))
      .addSubcommand((s) => s.setName('set').setDescription('اظبط إجمالي XP عضو على قيمة معينة')
        .addUserOption(userOpt).addIntegerOption((o) => o.setName('amount').setDescription('إجمالي XP الجديد').setMinValue(0).setRequired(true)).addStringOption(trackOpt))
      .addSubcommand((s) => s.setName('setlevel').setDescription('اظبط لفل عضو مباشرة')
        .addUserOption(userOpt).addIntegerOption((o) => o.setName('level').setDescription('الليفل الجديد').setMinValue(0).setMaxValue(1000).setRequired(true)).addStringOption(trackOpt))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'view') return xpView(i);
      return xpChange(i, sub);
    },
  },
  {
    category: lvl,
    data: guildOnly(new B().setName('leaderboard').setDescription('لوحة المتصدرين حسب الفترة')
      .addStringOption((o) => o.setName('period').setDescription('الفترة').setRequired(true)
        .addChoices({ name: 'الأسبوع ده', value: 'week' }, { name: 'الشهر ده', value: 'month' }, { name: 'الكل', value: 'all' }))
      .addStringOption((o) => o.setName('type').setDescription('النوع').addChoices({ name: 'المستويات', value: 'text' }, { name: 'الصوت', value: 'voice' }, { name: 'وقت الصوت', value: 'voicetime' }))),
    async execute(i) {
      const period = i.options.getString('period');
      const track = i.options.getString('type') || 'text';
      if (track === 'voicetime') {
        const p2 = period === 'week' ? 'week' : period === 'month' ? 'month' : 'all';
        let vrows = [];
        try { vrows = await require('../activity').topList(i.guild.id, 'voice', p2, 10); } catch { vrows = []; }
        if (!vrows.length) return i.reply({ embeds: [embed('لسه مفيش بيانات وقت صوت في الفترة دي.')], flags: EPH });
        const fmt = (sec) => { const h = Math.floor(sec / 3600); const m = Math.round((sec % 3600) / 60); return h > 0 ? `${h} ساعة و ${m} دقيقة` : `${m} دقيقة`; };
        const medals2 = ['🥇', '🥈', '🥉'];
        const labels2 = await memberLabels(i.guild, vrows.map((r) => r.userId));
        const periodAr = period === 'week' ? 'الأسبوع ده' : period === 'month' ? 'الشهر ده' : 'الكل';
        const card = await leaderboardReply(i, {
          en: 'Voice time leaders', ar: 'متصدرو وقت الصوت',
          footer: `الفترة: ${periodAr} · ${i.guild.name}`,
          rows: vrows.map((r) => ({ userId: r.userId, name: plainName(labels2.get(String(r.userId)), r.userId), value: fmt(r.value) })),
        });
        if (card) return card;
        const lines2 = vrows.map((r, n) => `${medals2[n] || `**${n + 1}.**`} ${labels2.get(String(r.userId))} — 🎧 **${fmt(r.value)}**`);
        return i.reply({ embeds: [embed(lines2.join('\n'), `🎧 متصدرو وقت الصوت — ${periodAr}`)], allowedMentions: { parse: [] } });
      }
      const rows = await levels.periodTop(i.guild.id, period, track, 10);
      if (!rows.length) return i.reply({ embeds: [embed('لسه مفيش بيانات في الفترة دي.')], flags: EPH });
      const lv = await cfg.get(i.guild.id, 'levels');
      const medals = ['🥇', '🥈', '🥉'];
      const labels = await memberLabels(i.guild, rows.map((r) => r.user_id));
      const lines = rows.map((r, n) => {
        const right = period === 'all'
          ? `لفل **${r.level}** (${r.xp}/${levels.needFor(lv, r.level)} XP)`
          : `**${(r.gained || 0).toLocaleString()}** XP`;
        return `${medals[n] || `**${n + 1}.**`} ${labels.get(String(r.user_id))} — ${right}`;
      });
      const periodAr = period === 'week' ? 'الأسبوع ده' : period === 'month' ? 'الشهر ده' : 'الكل';
      const card = await leaderboardReply(i, {
        en: track === 'voice' ? 'Voice leaderboard' : 'Leaderboard',
        ar: track === 'voice' ? 'المتصدرين (صوتي)' : 'المتصدرين',
        footer: `الفترة: ${periodAr} · ${i.guild.name}`,
        rows: rows.map((r) => ({
          userId: r.user_id,
          name: plainName(labels.get(String(r.user_id)), r.user_id),
          value: period === 'all' ? `لفل ${r.level} · ${r.xp}/${levels.needFor(lv, r.level)} XP` : `${(r.gained || 0).toLocaleString()} XP`,
        })),
      });
      if (card) return card;
      const title = `${track === 'voice' ? '🎙️' : '🏆'} المتصدرين — ${periodAr}${track === 'voice' ? ' (صوتي)' : ''}`;
      return i.reply({ embeds: [embed(lines.join('\n'), title)], allowedMentions: { parse: [] } });
    },
  },
];
