const db = require('./db');
const botRole = require('./botRole');
const healthState = require('./healthState');
const { BOT_VERSION } = require('./version');

// التقاط آخر خطأ من أول لحظة (كل بوت عيلة لوحده) — health.js كان للأساسي بس.
healthState.installConsoleCapture();

const started = new Date();

// قيم صحة هذا البوت اللي النبضة بتكتبها: عدد أوامره المحمّلة لدوره
// (main=92، music=6، quran=6، voice=2) وآخر خطأ له هو. الأوامر المسجّلة
// عند ديسكورد (cmd_global/cmd_guild/cmd_scope/cmd_checked_at) مسؤولية
// events/health.js — النبضة ما بتلمسهاش عشان ما تمسحش نتيجته بـ NULL.
function familyHealthValues(client, health = healthState.get()) {
  return {
    cmdExpected: Number.isInteger(client?.commands?.size) ? client.commands.size : null,
    cmdError: health.cmdError || null,
    lastError: health.lastError || null,
    lastErrorAt: health.lastErrorAt || null,
  };
}

const FAMILY_BEAT_SQL =
  `INSERT INTO bot_family_status(bot_id,role,name,tag,guild_count,ping,started_at,last_heartbeat,uptime_s,mem_mb,avatar_url,cmd_expected,cmd_error,last_error,last_error_at,version)
   VALUES($1,$2,$3,$4,$5,$6,$7,NOW(),$8,$9,$10,$11,$12,$13,$14,$15)
   ON CONFLICT (bot_id) DO UPDATE SET role=$2, name=$3, tag=$4, guild_count=$5, ping=$6,
     started_at=$7, last_heartbeat=NOW(), uptime_s=$8, mem_mb=$9, avatar_url=$10,
     cmd_expected=$11, cmd_error=$12, last_error=$13, last_error_at=$14, version=$15`;

let beatCount = 0;
async function beat(client, deps = {}) {
  const q = deps.q || db.q;
  const me = deps.me || botRole.me;
  // تخفيض Neon: نبضة bot_status كل دقيقة، ومزامنة bot_guilds + churn كل 5 نبضات (5 دقايق)
  const syncGuilds = beatCount++ % 5 === 0;
  const gs = [...client.guilds.cache.values()];
  // ws.ping = -1 قبل أول heartbeat ack من Discord؛ تخزينه 0 بيبان ping 0ms كذبًا.
  const rawPing = client.ws?.ping;
  const ping = Number.isFinite(rawPing) && rawPing > 0 ? Math.round(rawPing) : null;
  const uptime = Math.floor(process.uptime());
  const mem = Math.round(process.memoryUsage().rss / 1048576);
  const health = familyHealthValues(client, deps.health);
  // نبضة العيلة: كل بوت في صف لوحده (الداشبورد بيعرض العيلة كلها وصحتها).
  // last_error بتاعة التشغيل الحالي بس: أول نبضة بعد restart بتصفّر خطأ
  // التشغيل اللي قبله (نفس سلوك bot_status مع الأساسي).
  await q(FAMILY_BEAT_SQL,
    [me.id, me.role, botRole.displayName(me.id, me.name), client.user.tag, gs.length, ping, started, uptime, mem,
      client.user.displayAvatarURL({ extension: 'png', size: 256 }),
      health.cmdExpected, health.cmdError, health.lastError, health.lastErrorAt,
      deps.version || BOT_VERSION]).catch(() => {});
  if (me.id !== 'main') return; // bot_status/bot_guilds للأساسي بس
  await q(
    `INSERT INTO bot_status(id,last_heartbeat,guild_count,ping,started_at,tag,uptime_s,mem_mb) VALUES(1,NOW(),$1,$2,$3,$4,$5,$6)
     ON CONFLICT (id) DO UPDATE SET last_heartbeat=NOW(), guild_count=$1, ping=$2, started_at=$3, tag=$4, uptime_s=$5, mem_mb=$6`,
    [gs.length, ping, started, client.user.tag, uptime, mem]);
  if (!syncGuilds) return;
  // كاش فاضي (بداية تشغيل/خلل مؤقت): بنمسح من غير تسجيل churn عشان منسجّلش خروج وهمي
  if (!gs.length) return q('DELETE FROM bot_guilds');
  await q(
    `INSERT INTO bot_guilds(guild_id,name,icon,member_count,updated_at)
     SELECT a,b,c,d,NOW() FROM unnest($1::text[],$2::text[],$3::text[],$4::int[]) AS t(a,b,c,d)
     ON CONFLICT (guild_id) DO UPDATE SET name=EXCLUDED.name, icon=EXCLUDED.icon, member_count=EXCLUDED.member_count, updated_at=NOW()`,
    [gs.map((g) => g.id), gs.map((g) => g.name), gs.map((g) => g.icon), gs.map((g) => g.memberCount)]);
  // Churn: سيرفرات كانت موجودة واختفت من الكاش الحالي (حد 10 عشان الانقطاع العام ميسجّلش خروج جماعي)
  const ids = gs.map((g) => g.id);
  const { rows: missing } = await q('SELECT guild_id, name, member_count FROM bot_guilds WHERE guild_id <> ALL($1::text[])', [ids]);
  if (missing.length >= 1 && missing.length <= 10) {
    await q('INSERT INTO guild_churn(guild_id,name,member_count) SELECT guild_id,name,member_count FROM bot_guilds WHERE guild_id <> ALL($1::text[])', [ids]).catch(() => {});
  }
  await q('DELETE FROM bot_guilds WHERE guild_id <> ALL($1::text[])', [ids]);
}

function startHeartbeat(client) {
  db.q(`CREATE TABLE IF NOT EXISTS guild_churn (
    id SERIAL PRIMARY KEY, guild_id TEXT, name TEXT, member_count INTEGER, left_at TIMESTAMPTZ DEFAULT NOW())`).catch(() => {});
  // أعمدة مدة التشغيل والذاكرة والصحة لقسم «تشغيل البوت» في لوحة الأدمن — بتتضاف قبل أول نبضة
  const ready = (async () => {
    await db.q(`CREATE TABLE IF NOT EXISTS bot_family_status (
      bot_id TEXT PRIMARY KEY, role TEXT, name TEXT, tag TEXT, guild_count INTEGER,
      ping INTEGER, started_at TIMESTAMPTZ, last_heartbeat TIMESTAMPTZ,
      uptime_s INTEGER, mem_mb INTEGER, avatar_url TEXT,
      cmd_expected INTEGER, cmd_global INTEGER, cmd_guild INTEGER, cmd_scope TEXT, version TEXT,
      cmd_error TEXT, cmd_checked_at TIMESTAMPTZ, last_error TEXT, last_error_at TIMESTAMPTZ)`).catch(() => {});
    await db.q('ALTER TABLE bot_family_status ADD COLUMN IF NOT EXISTS avatar_url TEXT').catch(() => {});
    // إصدار الكود لكل بوت عيلة (تنبيه عدم تطابق النسخ) — idempotent ومتسامح
    await db.q('ALTER TABLE bot_family_status ADD COLUMN IF NOT EXISTS version TEXT').catch(() => {});
    // قواعد موجودة أصلًا: أعمدة الصحة بتتضاف idempotent قبل أول نبضة تكتبها
    for (const ddl of healthState.healthColumnDdl('bot_family_status')) {
      await db.q(ddl).catch(() => {});
    }
    await db.q('ALTER TABLE bot_status ADD COLUMN IF NOT EXISTS uptime_s INTEGER').catch(() => {});
    await db.q('ALTER TABLE bot_status ADD COLUMN IF NOT EXISTS mem_mb INTEGER').catch(() => {});
  })();
  const run = () => { ready.then(() => beat(client)).catch((e) => console.error('[heartbeat]', e.message)); };
  run();
  setInterval(run, 60000);
}

module.exports = { startHeartbeat, _pingOrNull: (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : null), _beat: beat, _familyHealthValues: familyHealthValues, _familyBeatSql: FAMILY_BEAT_SQL };
