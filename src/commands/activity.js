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
  // i.guild ممكن يبقى null (تفاعل من DM أو سيرفر مش في الكاش) — من غير
  // الحماية دي كان بيقع TypeError: Cannot read properties of null (reading 'id')
  if (!i.guild) {
    await i.reply({ embeds: [err('أوامر النشاط بتشتغل جوه السيرفرات بس.')], flags: EPH }).catch(() => {});
    return false;
  }
  if (await access.ok(i.guild.id, 'activity', i.user.id)) return true;
  await i.reply({ embeds: [err('خدمة تتبّع النشاط مش مفعّلة في السيرفر ده.')], flags: EPH });
  return false;
}

async function myStats(i) {
  if (!(await gate(i))) return;
  await i.deferReply();
  const user = i.options.getUser('user') || i.user;
  const s = await activity.userSummary(i.guild.id, user.id);
  const topCh = s.topChannelId ? i.guild.channels.cache.get(s.topChannelId) : null;
  try {
    const buf = await require('../cardKit').serviceCard({
      kicker: 'MEGZ | MY STATS', en: 'My activity', ar: 'نشاطي',
      username: user.username,
      avatarUrl: user.displayAvatarURL({ extension: 'png', size: 256 }),
      guildName: i.guild.name,
      bigText: topCh ? `أكتر روم صوتية: ${topCh.name} — ${fmtHours(s.topChannelSeconds)}` : 'لسه مفيش روم صوتية مفضلة',
      stats: [
        { ar: 'وقت الصوت (الكل)', en: 'Voice · all time', value: fmtHours(s.voiceSecondsAll) },
        { ar: 'وقت الصوت (٧ أيام)', en: 'Voice · 7 days', value: fmtHours(s.voiceSecondsWeek), accent: '#c4b5fd' },
        { ar: 'الرسائل (الكل)', en: 'Messages · all time', value: `${s.messagesAll}` },
        { ar: 'الرسائل (٧ أيام)', en: 'Messages · 7 days', value: `${s.messagesWeek}`, accent: '#c4b5fd' },
        { ar: 'أنشط ساعة (٢٨ يوم)', en: 'Best hour · 28d', value: s.bestHour === null ? '—' : `${String(s.bestHour).padStart(2, '0')}:00` },
        { ar: 'أكتر روم صوتية', en: 'Top voice room', value: topCh ? topCh.name : '—', accent: '#c4b5fd' },
      ],
    });
    return i.editReply({ files: [new AttachmentBuilder(buf, { name: 'mystats.png' })] });
  } catch (e) {
    console.error('[activity:mystats-card]', e.message);
    const e2 = embed('', `📊 نشاط ${user.username}`)
      .setThumbnail(user.displayAvatarURL())
      .addFields(
        { name: '🎙️ وقت الصوت (الكل)', value: fmtHours(s.voiceSecondsAll), inline: true },
        { name: '🎙️ وقت الصوت (٧ أيام)', value: fmtHours(s.voiceSecondsWeek), inline: true },
        { name: '💬 الرسائل (الكل)', value: `${s.messagesAll}`, inline: true },
        { name: '💬 الرسائل (٧ أيام)', value: `${s.messagesWeek}`, inline: true },
        { name: '🔊 أكتر روم صوتية', value: s.topChannelId ? `<#${s.topChannelId}> — ${fmtHours(s.topChannelSeconds)}` : '—', inline: false },
        { name: '🕐 أنشط ساعة (آخر ٢٨ يوم)', value: s.bestHour === null ? '—' : `${String(s.bestHour).padStart(2, '0')}:00`, inline: true },
      );
    return i.editReply({ embeds: [e2] });
  }
}

async function topCmd(i) {
  if (!(await gate(i))) return;
  await i.deferReply();
  const metric = i.options.getString('type') || 'voice';
  const period = i.options.getString('period') || 'week';
  const rows = await activity.topList(i.guild.id, metric, period, 10);
  if (!rows.length) return i.editReply({ embeds: [embed('لسه مفيش بيانات نشاط في الفترة دي.', '🏆 متصدرو النشاط')] });
  const names = await Promise.all(rows.map(async (r) => {
    const m = i.guild.members.cache.get(String(r.userId))
      || await i.guild.members.fetch(String(r.userId)).catch(() => null);
    return m?.displayName || String(r.userId);
  }));
  try {
    const buf = await require('../cardKit').serviceCard({
      kicker: 'MEGZ | ACTIVITY TOP',
      en: metric === 'voice' ? 'Voice leaders' : 'Message leaders',
      ar: metric === 'voice' ? 'متصدرو الصوت' : 'متصدرو الرسائل',
      guildName: i.guild.name, footer: `الفترة: ${periodLabel(period)} · ${i.guild.name}`,
      rows: rows.map((r, x) => ({
        icon: ['🥇', '🥈', '🥉'][x] || `#${x + 1}`,
        label: names[x],
        value: metric === 'voice' ? fmtHours(r.value) : `${r.value} رسالة`,
        highlight: String(r.userId) === String(i.user.id),
      })),
    });
    return i.editReply({ files: [new AttachmentBuilder(buf, { name: 'activity-top.png' })], allowedMentions: { parse: [] } });
  } catch (e) {
    console.error('[activity:top-card]', e.message);
    const lines = rows.map((r, x) => `${medal(x)} <@${r.userId}> — ${metric === 'voice' ? fmtHours(r.value) : `${r.value} رسالة`}`);
    const e2 = embed(lines.join('\n'), metric === 'voice' ? '🏆 متصدرو الصوت' : '🏆 متصدرو الرسائل')
      .setFooter({ text: `الفترة: ${periodLabel(period)}` });
    return i.editReply({ embeds: [e2] });
  }
}

async function channelCmd(i) {
  if (!(await gate(i))) return;
  await i.deferReply({ flags: EPH });
  const ch = i.options.getChannel('channel');
  if (!ch) return i.editReply({ embeds: [err('القناة دي مش موجودة أو اتحذفت.')] });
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

// ملخص السنة (Wrapped): كروت متعددة الصفحات خاصة (ephemeral) بأزرار
// تنقّل ومشاركة. أول مشاهدة لملخصك بتديك شارة wrapped_fan السرية
// وثيم كارت الرانك wrapped_gold. لو الرسم وقع، إمبد نصي بديل.
async function wrappedCmd(i) {
  if (!(await gate(i))) return;
  if (!(await wrapped.wrappedEnabled(i.guild.id))) {
    return i.reply({ embeds: [err('ملخص السنة (Wrapped) مقفول في السيرفر ده من الداشبورد.')], flags: EPH });
  }
  await i.deferReply({ flags: EPH });
  const user = i.options.getUser('user') || i.user;
  const nowYear = new Date().getFullYear();
  const year = Math.min(nowYear, Math.max(2020, i.options.getInteger('year') || nowYear));
  const recap = await wrapped.getRecap(i.guild.id, user.id, year);
  const reward = { badgeNew: false, themeNew: false };
  if (user.id === i.user.id) {
    reward.badgeNew = await badgeSystem.awardBadge(i.guild.id, i.user.id, 'wrapped_fan').catch(() => false);
    reward.themeNew = await require('../rankThemes').grantTheme(i.guild.id, i.user.id, 'wrapped_gold').catch(() => false);
    if (reward.badgeNew) { recap.badgesCount += 1; recap.badgePoints += badgeSystem.byKey.wrapped_fan.points; }
  }
  const data = {
    username: user.username,
    avatarUrl: user.displayAvatarURL({ extension: 'png', size: 256 }),
    guildName: i.guild.name,
    year,
    recap,
    reward,
  };
  try {
    const payload = await require('../cardPager').start('wrp', i.user.id, data, 0);
    return i.editReply(payload);
  } catch (err2) {
    console.error('[activity:wrapped-cards]', err2.message);
    const e = embed(
      `${wrapped.titleFor(recap)}\n`
      + `💬 **${recap.messages.toLocaleString('en-US')}** رسالة · `
      + `🎙️ **${fmtHours(recap.voiceSeconds)}** صوت · `
      + `🏆 **${recap.gameWins}** فوز في الألعاب\n`
      + `🕐 أنشط ساعة: **${wrapped.hourLabel(recap.peakHour)}**`
      + (recap.topGame ? ` · 🎮 أكتر لعبة كسب فيها: **${recap.topGame.game}** (${recap.topGame.wins} فوز)` : ''),
      `🎁 ملخص ${year} — ${user.username} | ${year} Wrapped`,
    ).setThumbnail(user.displayAvatarURL());
    return i.editReply({ embeds: [e] });
  }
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
