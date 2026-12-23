// أوامر النشاط العميق: /mystats (نشاطي) + /activity (توب / قناة / خريطة حرارة)
// البيانات من src/activity.js (voice_activity_hourly + message_activity_daily).
// ملحوظة: اسم /top محجوز أصلًا في economy.js، فالتوب هنا /activity top.
const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType, AttachmentBuilder } = require('discord.js');
const activity = require('../activity');
const access = require('../access');
const wrapped = require('../wrapped');
const badgeSystem = require('../badgeSystem');
const { embed, err, EPH } = require('../utils');

const category = '📊 النشاط';

const fmtHours = (sec) => {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h} ساعة و ${m} دقيقة` : `${m} دقيقة`;
};
const PERIODS = [
  { name: 'اليوم', value: 'today' },
  { name: 'آخر ٧ أيام', value: 'week' },
  { name: 'آخر ٣٠ يوم', value: 'month' },
  { name: 'كل الوقت', value: 'all' },
];
const periodLabel = (p) => activity._pure.periodRange(p).label;
const medal = (i) => ['🥇', '🥈', '🥉'][i] || `**${i + 1}.**`;

async function gate(i) {
  if (await access.ok(i.guild.id, 'activity', i.user.id)) return true;
  await i.reply({ embeds: [err('خدمة تتبّع النشاط مش مفعّلة في السيرفر ده.')], flags: EPH });
  return false;
}

async function myStats(i) {
  if (!(await gate(i))) return;
  await i.deferReply();
  const user = i.options.getUser('user') || i.user;
  const s = await activity.userSummary(i.guild.id, user.id);
  const e = embed('', `📊 نشاط ${user.username}`)
    .setThumbnail(user.displayAvatarURL())
    .addFields(
      { name: '🎙️ وقت الصوت (الكل)', value: fmtHours(s.voiceSecondsAll), inline: true },
      { name: '🎙️ وقت الصوت (٧ أيام)', value: fmtHours(s.voiceSecondsWeek), inline: true },
      { name: '💬 الرسائل (الكل)', value: `${s.messagesAll}`, inline: true },
      { name: '💬 الرسائل (٧ أيام)', value: `${s.messagesWeek}`, inline: true },
      { name: '🔊 أكتر روم صوتية', value: s.topChannelId ? `<#${s.topChannelId}> — ${fmtHours(s.topChannelSeconds)}` : '—', inline: false },
      { name: '🕐 أنشط ساعة (آخر ٢٨ يوم)', value: s.bestHour === null ? '—' : `${String(s.bestHour).padStart(2, '0')}:00`, inline: true },
    );
  return i.editReply({ embeds: [e] });
}

async function topCmd(i) {
  if (!(await gate(i))) return;
  await i.deferReply();
  const metric = i.options.getString('type') || 'voice';
  const period = i.options.getString('period') || 'week';
  const rows = await activity.topList(i.guild.id, metric, period, 10);
  if (!rows.length) return i.editReply({ embeds: [embed('لسه مفيش بيانات نشاط في الفترة دي.', '🏆 متصدرو النشاط')] });
  const lines = rows.map((r, x) => `${medal(x)} <@${r.userId}> — ${metric === 'voice' ? fmtHours(r.value) : `${r.value} رسالة`}`);
  const e = embed(lines.join('\n'), metric === 'voice' ? '🏆 متصدرو الصوت' : '🏆 متصدرو الرسائل')
    .setFooter({ text: `الفترة: ${periodLabel(period)}` });
  return i.editReply({ embeds: [e] });
}

async function channelCmd(i) {
  if (!(await gate(i))) return;
  await i.deferReply({ flags: EPH });
  const ch = i.options.getChannel('channel');
  const period = i.options.getString('period') || 'week';
  const d = await activity.channelDrilldown(i.guild.id, ch.id, period);
  const lines = d.voiceUsers.map((r, x) => `${medal(x)} <@${r.userId}> — ${fmtHours(r.value)}`);
  const e = embed('', `🔎 نشاط ${ch.name}`)
    .addFields(
      { name: '🎙️ إجمالي وقت الصوت', value: fmtHours(d.voiceSeconds), inline: true },
      { name: '💬 الرسائل (في القناة)', value: `${d.messages} من ${d.messageUsers} عضو`, inline: true },
      { name: '👑 الأنشط صوتيًا', value: lines.join('\n') || '—', inline: false },
    )
    .setFooter({ text: `الفترة: ${d.label}` });
  return i.editReply({ embeds: [e] });
}

const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const BLOCKS = ['·', '░', '▒', '▓', '█'];
function renderHeatmap(grid) {
  const max = Math.max(1, ...grid.flat());
  const header = '     ' + Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0')).join(' ');
  const rows = grid.map((row, d) => `${DAY_NAMES[d].padEnd(9, ' ')}${row.map((v) => ` ${BLOCKS[Math.min(4, Math.ceil((v / max) * 4))]} `).join('')}`);
  return '```\n' + header + '\n' + rows.join('\n') + '\n```';
}

async function heatmapCmd(i) {
  if (!(await gate(i))) return;
  await i.deferReply();
  const user = i.options.getUser('user');
  const grid = await activity.heatmap(i.guild.id, user?.id || null, 28);
  const total = grid.flat().reduce((a, b) => a + b, 0);
  if (!total) return i.editReply({ embeds: [embed('لسه مفيش بيانات صوت كفاية لرسم الخريطة (آخر ٢٨ يوم).', '🌡️ خريطة حرارة النشاط')] });
  const e = embed(
    renderHeatmap(grid) + '\nالكثافة من الأقل (·) للأعلى (█) — الوقت المحلي للسيرفر.',
    user ? `🌡️ خريطة نشاط ${user.username} (آخر ٢٨ يوم)` : '🌡️ خريطة نشاط السيرفر (آخر ٢٨ يوم)',
  );
  return i.editReply({ embeds: [e] });
}

// ملخص السنة (Wrapped): رد عام قابل للمشاركة + كارت صورة.
// اللي بيشوف الملخص بياخد شارة wrapped_fan السرية (مرة واحدة).
async function wrappedCmd(i) {
  if (!(await gate(i))) return;
  await i.deferReply();
  const user = i.options.getUser('user') || i.user;
  const nowYear = new Date().getFullYear();
  const year = Math.min(nowYear, Math.max(2020, i.options.getInteger('year') || nowYear));
  const recap = await wrapped.getRecap(i.guild.id, user.id, year);
  // شارة سرية للي شاف الملخص — فشلها ما يوقّعش الرد
  await badgeSystem.awardBadge(i.guild.id, i.user.id, 'wrapped_fan').catch(() => {});
  const e = embed(
    `${wrapped.titleFor(recap)}\n`
    + `💬 **${recap.messages.toLocaleString('en-US')}** رسالة · `
    + `🎙️ **${fmtHours(recap.voiceSeconds)}** صوت · `
    + `🏆 **${recap.gameWins}** فوز في الألعاب\n`
    + `🕐 أنشط ساعة: **${wrapped.hourLabel(recap.peakHour)}**`
    + (recap.topGame ? ` · 🎮 أكتر لعبة كسب فيها: **${recap.topGame.game}** (${recap.topGame.wins} فوز)` : ''),
    `🎁 ملخص ${year} — ${user.username} | ${year} Wrapped`,
  ).setThumbnail(user.displayAvatarURL());
  if (recap.sinceLast && (recap.sinceLast.messages || recap.sinceLast.voiceSeconds || recap.sinceLast.gameWins)) {
    e.addFields({
      name: '📈 من آخر مرة شفت الملخص',
      value: `+${recap.sinceLast.messages.toLocaleString('en-US')} رسالة · +${fmtHours(recap.sinceLast.voiceSeconds)} صوت · +${recap.sinceLast.gameWins} فوز`,
      inline: false,
    });
  }
  const files = [];
  try {
    const buf = await wrapped.wrappedCard({
      username: user.username,
      avatarUrl: user.displayAvatarURL({ extension: 'png', size: 256 }),
      year,
      recap,
      guildName: i.guild.name,
    });
    files.push(new AttachmentBuilder(buf, { name: `wrapped-${year}.png` }));
    e.setImage(`attachment://wrapped-${year}.png`);
  } catch (err2) { console.error('[activity:wrapped-card]', err2.message); }
  return i.editReply({ embeds: [e], files });
}

module.exports = [
  {
    category,
    data: new B().setName('mystats').setDescription('نشاطك: وقت الصوت والرسائل وأكتر روم وأنشط ساعة')
      .setContexts(InteractionContextType.Guild)
      .addUserOption((o) => o.setName('user').setDescription('عضو تاني (اختياري)')),
    execute: myStats,
  },
  {
    category,
    data: new B().setName('activity').setDescription('تقارير النشاط العميق: توب، تفاصيل قناة، خريطة حرارة')
      .setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('top').setDescription('المتصدرون في النشاط')
        .addStringOption((o) => o.setName('type').setDescription('نوع النشاط').addChoices(
          { name: '🎙️ الصوت', value: 'voice' }, { name: '💬 الرسائل', value: 'messages' }))
        .addStringOption((o) => o.setName('period').setDescription('الفترة').addChoices(...PERIODS)))
      .addSubcommand((s) => s.setName('channel').setDescription('تفاصيل نشاط قناة (للإدارة)')
        .addChannelOption((o) => o.setName('channel').setDescription('القناة').setRequired(true))
        .addStringOption((o) => o.setName('period').setDescription('الفترة').addChoices(...PERIODS)))
      .addSubcommand((s) => s.setName('heatmap').setDescription('خريطة حرارة النشاط (ساعات × أيام)')
        .addUserOption((o) => o.setName('user').setDescription('عضو معيّن (اختياري — الافتراضي السيرفر كله)')))
      .addSubcommand((s) => s.setName('wrapped').setDescription('🎁 ملخص السنة: رسائلك وصوتك وانتصاراتك')
        .addUserOption((o) => o.setName('user').setDescription('عضو تاني (اختياري)'))
        .addIntegerOption((o) => o.setName('year').setDescription('السنة (اختياري — الافتراضي السنة الحالية)')
          .setMinValue(2020).setMaxValue(2100))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'wrapped') return wrappedCmd(i);
      if (sub === 'top') return topCmd(i);
      if (sub === 'heatmap') return heatmapCmd(i);
      if (sub === 'channel') {
        if (!i.memberPermissions?.has(P.ManageGuild)) return i.reply({ embeds: [err('تفاصيل القنوات للإدارة بس (صلاحية إدارة السيرفر).')], flags: EPH });
        return channelCmd(i);
      }
    },
  },
];
