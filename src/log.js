const db = require('./db');
const cfg = require('./config');
const access = require('./access');

// kind: نوع الحدث | meta: { actor, target, summary } بتتسجل في صفحة سجل الأحداث
async function log(guild, embed, kind, meta) {
  try {
    if (!(await access.ok(guild.id, 'logs'))) return;
    const s = await db.getSettings(guild.id);
    const l = kind ? await cfg.get(guild.id, 'logs') : { events: {} };
    const ev = l.events?.[kind];
    if (ev ? ev.on === false : (kind && l[kind] === false)) return;
    if (kind) {
      db.q('INSERT INTO event_log(guild_id,kind,actor_id,target_id,summary) VALUES($1,$2,$3,$4,$5)',
        [guild.id, kind, meta?.actor || null, meta?.target || null, String(meta?.summary || embed.data?.title || '').slice(0, 400)]).catch(() => {});
    }
    const channelId = ev?.channel || s.log_channel;
    if (!channelId) return;
    if (ev?.color && /^#[0-9a-f]{6}$/i.test(ev.color)) embed.setColor(parseInt(ev.color.slice(1), 16));
    const ch = guild.channels.cache.get(channelId);
    if (ch) await ch.send({ embeds: [embed.setTimestamp()] });
  } catch (e) { /* ignore */ }
}

// مين نفّذ الإجراء (من الـ Audit Log)
async function actorOf(guild, type, targetId) {
  try {
    const logs = await guild.fetchAuditLogs({ type, limit: 6 });
    const e = logs.entries.find((x) => (!targetId || x.targetId === targetId) && Date.now() - x.createdTimestamp < 10000);
    return e ? { id: e.executorId, reason: e.reason || null } : null;
  } catch { return null; }
}

module.exports = { log, actorOf };
