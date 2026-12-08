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

async function buildReport(guild) {
  const [stats, cmds] = await Promise.all([
    db.q(`SELECT COALESCE(SUM(joins),0)::int AS joins, COALESCE(SUM(leaves),0)::int AS leaves, COALESCE(SUM(messages),0)::int AS messages
          FROM daily_stats WHERE guild_id=$1 AND day >= CURRENT_DATE - 7`, [guild.id]),
    db.q(`SELECT command, SUM(uses)::int AS uses FROM command_usage WHERE guild_id=$1 AND day >= CURRENT_DATE - 7
          GROUP BY command ORDER BY uses DESC LIMIT 3`, [guild.id]),
  ]);
  const s = stats.rows[0] || {};
  const top = cmds.rows.length
    ? cmds.rows.map((r, n) => `${['🥇', '🥈', '🥉'][n]} \`/${r.command}\` — ${r.uses} مرة`).join('\n')
    : 'مفيش أوامر متسجلة الأسبوع ده.';
  return new EmbedBuilder().setColor(COLOR)
    .setTitle(`📊 التقرير الأسبوعي — ${guild.name}`)
    .setDescription('ملخص آخر 7 أيام في السيرفر')
    .addFields(
      { name: '👥 الأعضاء', value: `دلوقتي: **${guild.memberCount}**\nانضم: **${s.joins}** · ساب: **${s.leaves}**`, inline: true },
      { name: '💬 الرسايل', value: `**${s.messages}** رسالة`, inline: true },
      { name: '⌨️ أكتر الأوامر استخدامًا', value: top },
    )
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
