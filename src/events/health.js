// MeGz: تقرير صحة البوت للداشبورد — بيشتغل لكل بوتات العيلة (botRole EVENT_FILES).
// كل بوت بيكتب صفّه هو في bot_family_status: عدد أوامره في الكود، المسجّل فعلًا
// عند ديسكورد، نطاق التسجيل، وآخر خطأ له. bot_status (id=1) للأساسي بس —
// لو بوت عيلة كتبه كانت صفحة الصحة هتعرض أرقامه مكان الأساسي والعكس.
const { Events, REST, Routes } = require('discord.js');
const db = require('../db');
const botRole = require('../botRole');
const healthState = require('../healthState');
const { BOT_VERSION } = require('../version');

healthState.installConsoleCapture();

async function ensureCols(q = db.q) {
  for (const table of ['bot_family_status', 'bot_status']) {
    for (const ddl of healthState.healthColumnDdl(table)) await q(ddl);
  }
  await q('ALTER TABLE bot_family_status ADD COLUMN IF NOT EXISTS version TEXT').catch(() => {});
}

async function fetchRegistered(client, env = process.env) {
  const rest = new REST().setToken(env.DISCORD_TOKEN);
  let global = null, guild = null;
  try { global = (await rest.get(Routes.applicationCommands(client.user.id))).length; } catch (e) { healthState.setCmdError(`تعذّر قراءة الأوامر المسجّلة: ${String(e.message).slice(0, 200)}`); }
  if (env.GUILD_ID) {
    try { guild = (await rest.get(Routes.applicationGuildCommands(client.user.id, env.GUILD_ID))).length; } catch { /* ignore */ }
  }
  return { global, guild };
}

async function check(client, deps = {}) {
  const q = deps.q || db.q;
  const me = deps.me || botRole.me;
  const env = deps.env || process.env;
  await ensureCols(q);
  const { global: g, guild: gu } = deps.registered || await fetchRegistered(client, env);
  const health = deps.health || healthState.get();
  const values = [
    client.commands.size, g, gu, env.GUILD_ID ? 'guild' : 'global',
    health.cmdError || null, health.lastError || null, health.lastErrorAt || null,
  ];
  // صف العيلة: upsert عشان يشتغل حتى لو أول نبضة heartbeat لسه ما وصلتش
  await q(
    `INSERT INTO bot_family_status(bot_id,role,name,cmd_expected,cmd_global,cmd_guild,cmd_scope,cmd_error,cmd_checked_at,last_error,last_error_at,version)
     VALUES($8,$9,$10,$1,$2,$3,$4,$5,NOW(),$6,$7,$11)
     ON CONFLICT (bot_id) DO UPDATE SET name=$10, cmd_expected=$1, cmd_global=$2, cmd_guild=$3, cmd_scope=$4,
       cmd_error=$5, cmd_checked_at=NOW(), last_error=$6, last_error_at=$7, version=$11`,
    [...values, me.id, me.role, botRole.displayName(me.id, me.name), deps.version || BOT_VERSION]);
  if (me.id === 'main') {
    await q(
      `UPDATE bot_status SET cmd_expected=$1, cmd_global=$2, cmd_guild=$3, cmd_scope=$4, cmd_error=$5, cmd_checked_at=NOW(), last_error=$6, last_error_at=$7 WHERE id=1`,
      values);
  }
  healthState.markClean();
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  _check: check,
  _ensureCols: ensureCols,
  async execute(client) {
    // بنستنى ready.js يخلّص نشر الأوامر والـheartbeat الأول، وبعدها نفحص
    const run = () => check(client).catch((e) => healthState.rawError('[health]', e.message));
    setTimeout(run, 25000).unref();
    setInterval(() => { if (healthState.get().dirty) run(); }, 60000).unref();
    setInterval(run, 15 * 60000).unref();
  },
};
