const db = require('./db');

const started = new Date();

async function beat(client) {
  const gs = [...client.guilds.cache.values()];
  await db.q(
    `INSERT INTO bot_status(id,last_heartbeat,guild_count,ping,started_at,tag) VALUES(1,NOW(),$1,$2,$3,$4)
     ON CONFLICT (id) DO UPDATE SET last_heartbeat=NOW(), guild_count=$1, ping=$2, started_at=$3, tag=$4`,
    [gs.length, Math.max(0, Math.round(client.ws.ping)), started, client.user.tag]);
  if (!gs.length) return db.q('DELETE FROM bot_guilds');
  await db.q(
    `INSERT INTO bot_guilds(guild_id,name,icon,member_count,updated_at)
     SELECT a,b,c,d,NOW() FROM unnest($1::text[],$2::text[],$3::text[],$4::int[]) AS t(a,b,c,d)
     ON CONFLICT (guild_id) DO UPDATE SET name=EXCLUDED.name, icon=EXCLUDED.icon, member_count=EXCLUDED.member_count, updated_at=NOW()`,
    [gs.map((g) => g.id), gs.map((g) => g.name), gs.map((g) => g.icon), gs.map((g) => g.memberCount)]);
  await db.q('DELETE FROM bot_guilds WHERE guild_id <> ALL($1::text[])', [gs.map((g) => g.id)]);
}

function startHeartbeat(client) {
  const run = () => beat(client).catch((e) => console.error('[heartbeat]', e.message));
  run();
  setInterval(run, 30000);
}

module.exports = { startHeartbeat };
