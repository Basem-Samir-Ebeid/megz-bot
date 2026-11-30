// بديل src/heartbeat.js لوضع الشاردات فقط. نفس الواجهة (startHeartbeat). لا تستخدمه والبوت شغال بعملية واحدة.
const db = require('../src/db');
const started = new Date();
let ddl = null;
const prep = () => (ddl ||= db.q('ALTER TABLE bot_guilds ADD COLUMN IF NOT EXISTS shard_id INT').catch((e) => { ddl = null; throw e; }));

async function beat(client) {
  await prep();
  const sid = client.shard?.ids?.[0] ?? 0;
  const gs = [...client.guilds.cache.values()];
  if (gs.length) {
    await db.q(
      `INSERT INTO bot_guilds(guild_id,name,icon,member_count,updated_at,shard_id)
       SELECT a,b,c,d,NOW(),$5 FROM unnest($1::text[],$2::text[],$3::text[],$4::int[]) AS t(a,b,c,d)
       ON CONFLICT (guild_id) DO UPDATE SET name=EXCLUDED.name, icon=EXCLUDED.icon, member_count=EXCLUDED.member_count, updated_at=NOW(), shard_id=EXCLUDED.shard_id`,
      [gs.map((g) => g.id), gs.map((g) => g.name), gs.map((g) => g.icon), gs.map((g) => g.memberCount), sid]);
  }
  // كل شارد بيمسح بس سيرفراته هو اللي مبقاش فيها
  await db.q('DELETE FROM bot_guilds WHERE shard_id=$1 AND guild_id <> ALL($2::text[])', [sid, gs.map((g) => g.id)]);
  if (sid !== (client.shard?.ids?.[0] ?? 0) || sid !== 0) return; // صف الحالة العام بيكتبه الشارد 0 بس
  let count = gs.length, ping = Math.round(client.ws.ping);
  try {
    const counts = await client.shard.fetchClientValues('guilds.cache.size');
    count = counts.reduce((a, b) => a + b, 0);
    const pings = await client.shard.fetchClientValues('ws.ping');
    ping = Math.round(pings.reduce((a, b) => a + b, 0) / pings.length);
  } catch { /* شارد لسه بيشتغل */ }
  await db.q(
    `INSERT INTO bot_status(id,last_heartbeat,guild_count,ping,started_at,tag) VALUES(1,NOW(),$1,$2,$3,$4)
     ON CONFLICT (id) DO UPDATE SET last_heartbeat=NOW(), guild_count=$1, ping=$2, started_at=$3, tag=$4`,
    [count, Math.max(0, ping), started, client.user.tag]);
}

function startHeartbeat(client) {
  const run = () => beat(client).catch((e) => console.error('[heartbeat]', e.message));
  run();
  setInterval(run, 30000);
}
module.exports = { startHeartbeat };
