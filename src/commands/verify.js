// أمر إدارة: إحصائيات بوابة التحقق (بدأ/اكتمل/فشل/انتهت مهلته) من جدول verify_events.
const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType } = require('discord.js');
const db = require('../db');
const { embed, err, EPH } = require('../utils');

async function stats(gid, days) {
  await db.q(`CREATE TABLE IF NOT EXISTS verify_events (
    id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, event TEXT, mode TEXT,
    duration_ms BIGINT, created_at TIMESTAMPTZ DEFAULT NOW())`);
  const { rows } = await db.q(
    `SELECT event, COUNT(*)::int AS n, AVG(duration_ms) FILTER (WHERE event='completed') AS avg_ms
     FROM verify_events WHERE guild_id=$1 AND created_at >= NOW() - ($2 || ' days')::interval
     GROUP BY event`, [gid, String(days)]);
  const by = Object.fromEntries(rows.map((r) => [r.event, r]));
  const started = by.started?.n || 0, completed = by.completed?.n || 0;
  const failed = by.failed?.n || 0, expired = by.expired?.n || 0;
  const rate = started ? Math.round((completed / started) * 1000) / 10 : 0;
  const avgS = by.completed?.avg_ms ? Math.round(by.completed.avg_ms / 100) / 10 : null;
  return { started, completed, failed, expired, rate, avgS };
}

module.exports = [
  {
    category: '🛡️ الحماية',
    data: new B().setName('verify-stats').setDescription('إحصائيات بوابة التحقق في السيرفر')
      .setDefaultMemberPermissions(P.ManageGuild).setContexts(InteractionContextType.Guild)
      .addIntegerOption((o) => o.setName('days').setDescription('عدد الأيام اللي تتحسب (افتراضي 30)').setMinValue(1).setMaxValue(365)),
    async execute(i) {
      const days = i.options.getInteger('days') || 30;
      let s;
      try { s = await stats(i.guild.id, days); }
      catch (e) { console.error('[verify-stats]', e.message); return i.reply({ embeds: [err('مقدرتش أقرأ إحصائيات التحقق دلوقتي.')], flags: EPH }); }
      const text = [
        `📊 إحصائيات التحقق — آخر **${days}** يوم:`,
        `• بدأ التحقق: **${s.started}**`,
        `• اكتمل بنجاح: **${s.completed}** (معدل الإكمال: **${s.rate}%**)`,
        `• محاولات فاشلة: **${s.failed}**`,
        `• انتهت مهلتهم (اتطردوا/اتحظروا): **${s.expired}**`,
        s.avgS != null ? `• متوسط وقت إكمال التحقق: **${s.avgS} ثانية**` : '• متوسط وقت الإكمال: — (مفيش عمليات مكتملة لسه)',
      ].join('\n');
      return i.reply({ embeds: [embed(text, '🛡️ إحصائيات التحقق')], flags: EPH });
    },
    _stats: stats,
  },
];
