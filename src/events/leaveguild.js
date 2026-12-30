// خروج البوت من سيرفر بأمر من لوحة المالك. الداشبورد بيسجّل طلب في guild_leave_requests والبوت بينفّذه.
// جدول منفصل عن bot_commands عشان ما يتعارضش مع أي جسر تاني.
const { Events } = require('discord.js');
const db = require('../db');

let started = false;
async function tick(client) {
  const { rows } = await db.q(
    `UPDATE guild_leave_requests SET status='running' WHERE id IN (
       SELECT id FROM guild_leave_requests WHERE status='pending' ORDER BY id LIMIT 3 FOR UPDATE SKIP LOCKED) RETURNING *`);
  for (const r of rows) {
    let status = 'done', result = '';
    try {
      const g = client.guilds.cache.get(r.guild_id);
      if (!g) throw new Error('البوت مش في السيرفر ده');
      const name = g.name;
      await g.leave();
      await db.q('DELETE FROM bot_guilds WHERE guild_id=$1', [r.guild_id]).catch(() => {});
      result = `خرج من ${name}`;
      console.log('[leaveguild]', result, r.guild_id);
    } catch (e) { status = 'error'; result = String(e.message || e).slice(0, 300); console.error('[leaveguild]', r.guild_id, e.message); }
    await db.q('UPDATE guild_leave_requests SET status=$2, result=$3, done_at=NOW() WHERE id=$1', [r.id, status, result]);
  }
}

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: async (client) => {
    if (started) return; started = true;
    await db.q(`CREATE TABLE IF NOT EXISTS guild_leave_requests (
      id SERIAL PRIMARY KEY, guild_id TEXT, guild_name TEXT, requested_by TEXT, status TEXT DEFAULT 'pending',
      result TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW(), done_at TIMESTAMPTZ)`).catch((e) => console.error('[leaveguild] schema', e.message));
    // طلبات قديمة فضلت معلّقة (البوت كان واقف)
    await db.q("UPDATE guild_leave_requests SET status='error', result='انتهت المهلة', done_at=NOW() WHERE status IN ('pending','running') AND created_at < NOW() - interval '10 minutes'").catch(() => {});
    let busy = false;
    setInterval(async () => {
      if (busy) return; busy = true;
      try { await tick(client); } catch (e) { console.error('[leaveguild]', e.message); }
      busy = false;
    }, 60000).unref(); // تخفيض Neon: طلب خروج نادر، دقيقة كفاية
  },
}];
