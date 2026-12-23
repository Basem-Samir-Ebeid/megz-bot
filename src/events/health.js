// MeGz: تقرير صحة البوت للداشبورد (ملف مستقل، مفيش تعديل على أي ملف تاني).
// بيسجّل في جدول bot_status: عدد الأوامر في الكود، المسجّل فعلًا عند ديسكورد، نطاق التسجيل، وآخر خطأ.
const { Events, REST, Routes } = require('discord.js');
const db = require('../db');

let lastErr = null, lastErrAt = null, cmdErr = null, dirty = false;

// بنلقط آخر رسالة console.error (من غير ما نغيّر سلوكها) عشان تظهر في الداشبورد
const orig = console.error.bind(console);
console.error = (...a) => {
  try {
    const m = a.map((x) => (x instanceof Error ? (x.message || String(x)) : typeof x === 'string' ? x : JSON.stringify(x))).join(' ').replace(/\s+/g, ' ').slice(0, 400);
    if (m.includes('فشل نشر الأوامر')) cmdErr = m;
    // تحذيرات الإهمال (DeprecationWarning) مش أخطاء تشغيل — متظهرش كـ«آخر خطأ» في الصحة
    if (!m.includes('DeprecationWarning')) { lastErr = m; lastErrAt = new Date(); dirty = true; }
  } catch { /* ignore */ }
  orig(...a);
};

async function ensureCols() {
  for (const c of ['cmd_expected INTEGER', 'cmd_global INTEGER', 'cmd_guild INTEGER', 'cmd_scope TEXT', 'cmd_error TEXT', 'cmd_checked_at TIMESTAMPTZ', 'last_error TEXT', 'last_error_at TIMESTAMPTZ']) {
    await db.q(`ALTER TABLE bot_status ADD COLUMN IF NOT EXISTS ${c}`);
  }
}

async function check(client) {
  await ensureCols();
  const rest = new REST().setToken(process.env.DISCORD_TOKEN);
  let g = null, gu = null;
  try { g = (await rest.get(Routes.applicationCommands(client.user.id))).length; } catch (e) { cmdErr = cmdErr || `تعذّر قراءة الأوامر المسجّلة: ${String(e.message).slice(0, 200)}`; }
  if (process.env.GUILD_ID) {
    try { gu = (await rest.get(Routes.applicationGuildCommands(client.user.id, process.env.GUILD_ID))).length; } catch { /* ignore */ }
  }
  await db.q(
    `UPDATE bot_status SET cmd_expected=$1, cmd_global=$2, cmd_guild=$3, cmd_scope=$4, cmd_error=$5, cmd_checked_at=NOW(), last_error=$6, last_error_at=$7 WHERE id=1`,
    [client.commands.size, g, gu, process.env.GUILD_ID ? 'guild' : 'global', cmdErr, lastErr, lastErrAt]);
  dirty = false;
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    // بنستنى ready.js يخلّص نشر الأوامر والـheartbeat الأول، وبعدها نفحص
    const run = () => check(client).catch((e) => orig('[health]', e.message));
    setTimeout(run, 25000).unref();
    setInterval(() => { if (dirty) run(); }, 60000).unref();
    setInterval(run, 15 * 60000).unref();
  },
};
