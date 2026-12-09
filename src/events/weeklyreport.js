// التقرير الأسبوعي: ملخص تلقائي (أعضاء جدد، رسايل، أكتر الأوامر استخدامًا) بيتبعت كل أسبوع
// في روم أو في خاص صاحب السيرفر، في اليوم والساعة المحددين من الداشبورد (خدمة weeklyreport، بتوقيت مصر).
// + أمر /weeklyreport للمعاينة الفورية. ملف جديد مستقل، مفيش تعديل على أي ملف موجود.
const { Events, SlashCommandBuilder: B, EmbedBuilder, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { err, EPH, COLOR } = require('../utils');

let ready = null;
function init() {
  if (!ready) {
    ready = db.q('CREATE TABLE IF NOT EXISTS weekly_reports (guild_id TEXT PRIMARY KEY, last_sent TIMESTAMPTZ)').catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// اليوم والساعة دلوقتي بتوقيت مصر
function cairoNow() {
  const o = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(new Date())) o[p.type] = p.value;
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday), hour: Number(o.hour) % 24 };
}

// بعد دمج «الملخص الأسبوعي» (weeklydigest) في التقرير: نفس أرقام الملخص الغنية — مقارنة
// بالأسبوع اللي قبله، دقايق صوت، تحذيرات، أنشط الرومات والأعضاء، وأعلى المستويات.
// أي جدول لسه مش موجود بيتخطى بصمت (نفس أسلوب الملخص القديم) عشان التقرير ميقعش.
const arrow = (cur, prev) => { if (!prev) return cur ? ' 🆕' : ''; const d = Math.round(((cur - prev) / prev) * 100); return d === 0 ? ' (=)' : ` (${d > 0 ? '▲' : '▼'} ${Math.abs(d)}%)`; };

async function buildReport(guild) {
  const [cur, prev, cmds] = await Promise.all([
    db.q(`SELECT COALESCE(SUM(joins),0)::int AS joins, COALESCE(SUM(leaves),0)::int AS leaves, COALESCE(SUM(messages),0)::int AS messages, COALESCE(SUM(voice_minutes),0)::int AS voice
          FROM daily_stats WHERE guild_id=$1 AND day >= CURRENT_DATE - 7 AND day < CURRENT_DATE`, [guild.id]),
    db.q(`SELECT COALESCE(SUM(joins),0)::int AS joins, COALESCE(SUM(leaves),0)::int AS leaves, COALESCE(SUM(messages),0)::int AS messages, COALESCE(SUM(voice_minutes),0)::int AS voice
          FROM daily_stats WHERE guild_id=$1 AND day >= CURRENT_DATE - 14 AND day < CURRENT_DATE - 7`, [guild.id]),
    db.q(`SELECT command, SUM(uses)::int AS uses FROM command_usage WHERE guild_id=$1 AND day >= CURRENT_DATE - 7 AND day < CURRENT_DATE
          GROUP BY command ORDER BY uses DESC LIMIT 3`, [guild.id]),
  ]);
  const s = cur.rows[0] || {};
  const p = prev.rows[0] || {};
  const fields = [
    { name: '👥 الأعضاء', value: `دلوقتي: **${guild.memberCount}**\nانضم: **${s.joins}**${arrow(s.joins, p.joins)} · ساب: **${s.leaves}**${arrow(s.leaves, p.leaves)}`, inline: true },
    { name: '💬 النشاط', value: `رسائل: **${s.messages}**${arrow(s.messages, p.messages)}\nدقايق صوت: **${s.voice}**${arrow(s.voice, p.voice)}`, inline: true },
  ];
  try {
    const { rows: [w] } = await db.q(`SELECT COUNT(*)::int AS c FROM warnings WHERE guild_id=$1 AND created_at >= NOW() - interval '7 days'`, [guild.id]);
    fields.push({ name: '⚠️ الإدارة', value: `تحذيرات الأسبوع: **${w.c}**`, inline: true });
  } catch { /* جدول التحذيرات مش موجود — تخطي */ }
  const top = cmds.rows.length
    ? cmds.rows.map((r, n) => `${['🥇', '🥈', '🥉'][n]} \`/${r.command}\` — ${r.uses} مرة`).join('\n')
    : 'مفيش أوامر متسجلة الأسبوع ده.';
  fields.push({ name: '⌨️ أكتر الأوامر استخدامًا', value: top });
  try {
    const { rows: chans } = await db.q(`SELECT channel_id, SUM(messages)::int AS m FROM channel_stats WHERE guild_id=$1 AND day >= CURRENT_DATE - 7 AND day < CURRENT_DATE GROUP BY channel_id ORDER BY m DESC LIMIT 3`, [guild.id]);
    if (chans.length) fields.push({ name: '🔥 أنشط الرومات', value: chans.map((c, i) => `${i + 1}. <#${c.channel_id}> (${c.m})`).join('\n') });
  } catch { /* تخطي */ }
  try {
    const { rows: act } = await db.q(`SELECT user_id, SUM(messages)::int AS m FROM member_daily_stats WHERE guild_id=$1 AND day >= CURRENT_DATE - 7 AND day < CURRENT_DATE GROUP BY user_id ORDER BY m DESC LIMIT 3`, [guild.id]);
    if (act.length) fields.push({ name: '🗣️ الأكثر نشاطًا', value: act.map((u, i) => `${i + 1}. <@${u.user_id}> — ${u.m} رسالة`).join('\n') });
  } catch { /* تخطي */ }
  try {
    const { rows: top } = await db.q(`SELECT user_id, level FROM users WHERE guild_id=$1 ORDER BY level DESC, xp DESC LIMIT 3`, [guild.id]);
    if (top.length) fields.push({ name: '🏆 أعلى المستويات حاليًا', value: top.map((u, i) => `${i + 1}. <@${u.user_id}> - لفل ${u.level}`).join('\n') });
  } catch { /* تخطي */ }
  return new EmbedBuilder().setColor(COLOR)
    .setTitle(`📊 التقرير الأسبوعي — ${guild.name}`)
    .setDescription('ملخص آخر 7 أيام في السيرفر')
    .addFields(fields)
    .setTimestamp();
}

async function sendReport(guild) {
  const c = await cfg.get(guild.id, 'weeklyreport');
  const e = await buildReport(guild);
  const ch = c.channel && guild.channels.cache.get(c.channel);
  if (ch) { await ch.send({ embeds: [e] }).catch(() => {}); return true; }
  const owner = await guild.fetchOwner().catch(() => null);
  if (owner) { await owner.send({ embeds: [e] }).catch(() => {}); return true; }
  return false;
}

async function tick(client) {
  await init();
  const { day, hour } = cairoNow();
  for (const g of client.guilds.cache.values()) {
    try {
      if (!(await access.ok(g.id, 'weeklyreport').catch(() => false))) continue;
      const c = await cfg.get(g.id, 'weeklyreport');
      if (Number(c.day ?? 5) !== day || Number(c.hour ?? 18) !== hour) continue;
      const { rows: [prev] } = await db.q('SELECT last_sent FROM weekly_reports WHERE guild_id=$1', [g.id]);
      if (prev && Date.now() - new Date(prev.last_sent).getTime() < 5 * 864e5) continue;
      if (await sendReport(g)) {
        await db.q('INSERT INTO weekly_reports(guild_id,last_sent) VALUES($1,NOW()) ON CONFLICT (guild_id) DO UPDATE SET last_sent=NOW()', [g.id]);
      }
    } catch (e) { console.error('[weeklyreport]', g.id, e.message); }
  }
}

const cmds = [{
  data: new B().setName('weeklyreport').setDescription('معاينة التقرير الأسبوعي فورًا | Preview the weekly report')
    .setDefaultMemberPermissions(P.ManageGuild),
  async execute(i) {
    if (!i.guild) return i.reply({ embeds: [err('الأمر ده جوه السيرفر بس.')], flags: EPH });
    if (!(await access.ok(i.guild.id, 'weeklyreport').catch(() => false))) {
      return i.reply({ embeds: [err('خدمة التقرير الأسبوعي مش متفعّلة. فعّلها من الداشبورد الأول.')], flags: EPH });
    }
    await init();
    return i.reply({ embeds: [await buildReport(i.guild)] });
  },
}];

module.exports = [{
  name: Events.ClientReady, once: true,
  execute(client) { setTimeout(() => tick(client).catch((e) => console.error('[weeklyreport]', e.message)), 120000); setInterval(() => tick(client).catch((e) => console.error('[weeklyreport]', e.message)), 3600000); },
}];
module.exports.cmds = cmds;
