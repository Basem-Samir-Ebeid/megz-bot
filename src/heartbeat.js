const db = require('./db');
const botRole = require('./botRole');

const started = new Date();

let beatCount = 0;
async function beat(client) {
  // تخفيض Neon: نبضة bot_status كل دقيقة، ومزامنة bot_guilds + churn كل 5 نبضات (5 دقايق)
  const syncGuilds = beatCount++ % 5 === 0;
  const gs = [...client.guilds.cache.values()];
  const ping = Math.max(0, Math.round(client.ws.ping));
  const uptime = Math.floor(process.uptime());
  const mem = Math.round(process.memoryUsage().rss / 1048576);
  // نبضة العيلة: كل بوت في صف لوحده (الداشبورد بيعرض العيلة كلها).
  await db.q(
    `INSERT INTO bot_family_status(bot_id,role,name,tag,guild_count,ping,started_at,last_heartbeat,uptime_s,mem_mb,avatar_url)
     VALUES($1,$2,$3,$4,$5,$6,$7,NOW(),$8,$9,$10)
     ON CONFLICT (bot_id) DO UPDATE SET role=$2, name=$3, tag=$4, guild_count=$5, ping=$6,
       started_at=$7, last_heartbeat=NOW(), uptime_s=$8, mem_mb=$9, avatar_url=$10`,
    [botRole.me.id, botRole.me.role, botRole.me.name, client.user.tag, gs.length, ping, started, uptime, mem, client.user.displayAvatarURL({ extension: 'png', size: 256 })]).catch(() => {});
  if (botRole.me.id !== 'main') return; // bot_status/bot_guilds للأساسي بس
  await db.q(
    `INSERT INTO bot_status(id,last_heartbeat,guild_count,ping,started_at,tag,uptime_s,mem_mb) VALUES(1,NOW(),$1,$2,$3,$4,$5,$6)
     ON CONFLICT (id) DO UPDATE SET last_heartbeat=NOW(), guild_count=$1, ping=$2, started_at=$3, tag=$4, uptime_s=$5, mem_mb=$6`,
    [gs.length, ping, started, client.user.tag, uptime, mem]);
  if (!syncGuilds) return;
  // كاش فاضي (بداية تشغيل/خلل مؤقت): بنمسح من غير تسجيل churn عشان منسجّلش خروج وهمي
  if (!gs.length) return db.q('DELETE FROM bot_guilds');
  await db.q(
    `INSERT INTO bot_guilds(guild_id,name,icon,member_count,updated_at)
     SELECT a,b,c,d,NOW() FROM unnest($1::text[],$2::text[],$3::text[],$4::int[]) AS t(a,b,c,d)
     ON CONFLICT (guild_id) DO UPDATE SET name=EXCLUDED.name, icon=EXCLUDED.icon, member_count=EXCLUDED.member_count, updated_at=NOW()`,
    [gs.map((g) => g.id), gs.map((g) => g.name), gs.map((g) => g.icon), gs.map((g) => g.memberCount)]);
  // Churn: سيرفرات كانت موجودة واختفت من الكاش الحالي (حد 10 عشان الانقطاع العام ميسجّلش خروج جماعي)
  const ids = gs.map((g) => g.id);
  const { rows: missing } = await db.q('SELECT guild_id, name, member_count FROM bot_guilds WHERE guild_id <> ALL($1::text[])', [ids]);
  if (missing.length >= 1 && missing.length <= 10) {
    await db.q('INSERT INTO guild_churn(guild_id,name,member_count) SELECT guild_id,name,member_count FROM bot_guilds WHERE guild_id <> ALL($1::text[])', [ids]).catch(() => {});
  }
  await db.q('DELETE FROM bot_guilds WHERE guild_id <> ALL($1::text[])', [ids]);
}

function startHeartbeat(client) {
  db.q(`CREATE TABLE IF NOT EXISTS guild_churn (
    id SERIAL PRIMARY KEY, guild_id TEXT, name TEXT, member_count INTEGER, left_at TIMESTAMPTZ DEFAULT NOW())`).catch(() => {});
  // أعمدة مدة التشغيل والذاكرة لقسم «تشغيل البوت» في لوحة الأدمن — بتتضاف قبل أول نبضة
  const ready = (async () => {
    await db.q(`CREATE TABLE IF NOT EXISTS bot_family_status (
      bot_id TEXT PRIMARY KEY, role TEXT, name TEXT, tag TEXT, guild_count INTEGER,
      ping INTEGER, started_at TIMESTAMPTZ, last_heartbeat TIMESTAMPTZ,
      uptime_s INTEGER, mem_mb INTEGER)`).catch(() => {});
    await db.q('ALTER TABLE bot_family_status ADD COLUMN IF NOT EXISTS avatar_url TEXT').catch(() => {});
    await db.q('ALTER TABLE bot_status ADD COLUMN IF NOT EXISTS uptime_s INTEGER').catch(() => {});
    await db.q('ALTER TABLE bot_status ADD COLUMN IF NOT EXISTS mem_mb INTEGER').catch(() => {});
  })();
  const run = () => { ready.then(() => beat(client)).catch((e) => console.error('[heartbeat]', e.message)); };
  run();
  setInterval(run, 60000);
}

module.exports = { startHeartbeat };
