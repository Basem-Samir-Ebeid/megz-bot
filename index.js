require('dotenv').config();
const { Client, GatewayIntentBits, Partials, Collection } = require('discord.js');
const botRoleEarly = require('./src/botRole');
const { validateEnv, formatEnvFailure } = require('./src/envCheck');
const { BOT_VERSION } = require('./src/version');

const envCheck = validateEnv(process.env, botRoleEarly.me);
for (const w of envCheck.warnings) console.warn(`[env] ⚠️ ${w}`);
if (!envCheck.ok) {
  console.error(formatEnvFailure(envCheck, botRoleEarly.me));
  // خروج مؤجل 60 ثانية: رسالة واضحة في اللوج بدل crash-loop سريع صامت
  setTimeout(() => process.exit(1), 60000);
  return;
}
console.log(`[version] ${botRoleEarly.me.name} v${BOT_VERSION} (id=${botRoleEarly.me.id} role=${botRoleEarly.me.role})`);

// تشغيل بالشاردات (اختياري): SHARDING=1 بيحوّل الإقلاع لـ ShardingManager في shard.js بدل الدخول المباشر.
// shard.js بيحذف SHARDING من بيئة العمليات الفرعية، فكل شارد بيدخل هنا وبيكمل الإقلاع العادي من غير تكرار.
// من غير SHARDING السلوك الافتراضي زي ما هو: عملية واحدة `node index.js`.
if (process.env.SHARDING === '1' && !process.env.SHARDING_MANAGER) {
  require('./shard');
  return;
}

const errors = require('./src/errors');
const { isTransientDbError } = require('./src/db');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildEmojisAndStickers,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildWebhooks,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
  // شبكة بطيئة: مهلة handshake أطول من الافتراضي (30s) عشان ما يقطعش وهو بيفتح
  ws: { handshakeTimeout: 60000 },
});

client.commands = new Collection();

// تحميل ملف-ملف مع تخطّي البايظ (src/loader.js): ملف واحد بايظ مبيوقّعش الإقلاع كله
// ولا يدخّل الـ watchdog في crash-loop. كل export بيتحقق من شكله قبل التسجيل،
// والعنصر البايظ بيتلوّج باسم ملفه ويتخطّى.
const { loadDir, validateCommand, validateEvent } = require('./src/loader');
const botRole = require('./src/botRole');
console.log(`[family] ${botRole.me.name} (id=${botRole.me.id} role=${botRole.me.role})`);
// ملفات حماية/تشغيل حرجة: لو أي واحد اتخطّى، البوت بيكمّل (مفيش crash-loop)
// وبيتسجل تنبيه في error_log (بيظهر في لوحة الأدمن) وبيتبعت للمالك فورًا لو
// ERROR_WEBHOOK_URL مضبوط — الحماية دي واقعة لحد الإصلاح والـ restart.
const CRITICAL_EVENTS = ['antinuke.js', 'cmdperms.js', 'protection.js', 'interactionCreate.js', 'ready.js', 'zbridge.js'];

const cmdLoad = loadDir(__dirname, 'commands', (c) => {
  validateCommand(c);
  if (!botRole.commandNameAllowed(botRole.me.role, c.data.name)) return; // بره دور العيلة
  client.commands.set(c.data.name, c);
}, { ignore: ['badgeGrant.js'], fileAllowed: (f) => botRole.commandFileAllowed(botRole.me.role, f) }); // badgeGrant مكانه src/features — نسخة شاردة هنا تتجاهل بصمت بدل سبام أخطاء الإقلاع
const evtLoad = loadDir(__dirname, 'events', (e) => {
  validateEvent(e);
  const run = async (...args) => {
    try { await e.execute(...args); } catch (err) { if (isTransientDbError(err)) console.warn(`[event:${e.name}] db transient:`, err.message); else { console.error(`[event:${e.name}]`, err); errors.report(`event:${e.name}`, err); } }
  };
  client[e.once ? 'once' : 'on'](e.name, run);
}, { critical: CRITICAL_EVENTS.filter((f) => botRole.eventFileAllowed(botRole.me.role, f)), fileAllowed: (f) => botRole.eventFileAllowed(botRole.me.role, f) });

// حالة التحميل مكشوفة لباقي البوت (نشر الأوامر/اللوحة) ومبلّغة للمالك لو فيه تخطّي.
client.loadReport = { commands: cmdLoad, events: evtLoad };
if (evtLoad.criticalSkipped.length) {
  errors.report('loader:critical', new Error(
    `ملفات حماية حرجة اتخطّت وقت الإقلاع: ${evtLoad.criticalSkipped.join(', ')} — الحماية دي مش شغالة لحد ما تتصلّح ويتعمل restart`));
}
if (cmdLoad.skipped.length || evtLoad.skipped.length) {
  errors.report('loader', new Error(
    `ملفات اتخطّت وقت الإقلاع — commands: [${cmdLoad.skipped.join(', ')}] events: [${evtLoad.skipped.join(', ')}]`));
}

if (botRole.me.role === 'main' || botRole.me.role === 'music') require('./src/music').initMusic(client).catch((e) => console.error('[music:init]', e));

const { isTransientNetworkError, isFatalLoginError, backoffMs, startDelayMs } = require('./src/loginRetry');
process.on('unhandledRejection', (e) => { if (isTransientDbError(e)) { console.warn('[unhandledRejection] db transient:', e.message); return; } if (isTransientNetworkError(e)) { console.warn('[unhandledRejection] network transient:', e.message); scheduleRelogin(); return; } console.error('[unhandledRejection]', e); errors.report('unhandledRejection', e); });
process.on('uncaughtException', async (e) => {
  // خطأ شبكة مؤقت (handshake timeout وقت الدخول مثلًا) ما يوقعش العملية:
  // بنلوّج ونعيد محاولة الدخول بـ backoff بدل exit اللي كان سايب العيلة واقعة.
  if (isTransientNetworkError(e)) {
    console.warn('[uncaughtException] network transient — مش هنخرج:', e.message);
    scheduleRelogin();
    return;
  }
  console.error('[uncaughtException]', e);
  // الحالة الداخلية ممكن تكون فاسدة بعد خطأ غير ملتقط: بنبلّغ ونخرج، والـ service wrapper هيعيد التشغيل.
  await errors.reportAndWait('uncaughtException', e);
  process.exit(1);
});
// قطع الـ gateway بعد الدخول: discord.js بيعيد الاتصال لوحده، بنلوّج بس من غير سبام تنبيهات.
client.on('shardDisconnect', (ev, id) => console.warn(`[gateway] shard ${id} disconnected (${ev?.code}) — إعادة اتصال تلقائية`));
client.on('shardReconnecting', (id) => console.log(`[gateway] shard ${id} reconnecting...`));
client.on('shardError', (e, id) => console.warn(`[gateway] shard ${id} error:`, e?.message || e));

// إيقاف منظم: نقفل عميل ديسكورد وPool قاعدة البيانات (لو متصدّر من src/db.js) قبل الخروج.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[${signal}] إيقاف M̷e̷G̷z̷...`);
  try { await client.destroy(); } catch { /* */ }
  try {
    const db = require('./src/db');
    if (db.pool && typeof db.pool.end === 'function') await db.pool.end();
    else if (typeof db.end === 'function') await db.end();
  } catch { /* */ }
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// تسجيل دخول صامد: إعادة محاولة بـ backoff لحد ما الشبكة تسمح، وخروج بس لو التوكن بايظ فعلًا.
// الإقلاع متدرج بين العيلة (main → quran → voice → pop → rock → jazz) عشان الستة
// ما يفتحوش handshake في نفس اللحظة على شبكة الشغل.
let loginAttempt = 0;
let loginInFlight = false;
let reloginTimer = null;
async function loginWithRetry() {
  if (loginInFlight || client.isReady()) return;
  loginInFlight = true;
  try {
    await client.login(process.env.DISCORD_TOKEN);
    loginAttempt = 0;
  } catch (e) {
    if (isFatalLoginError(e)) {
      console.error('[login] خطأ قاتل (توكن/صلاحيات) — خروج:', e.message);
      await errors.reportAndWait('login:fatal', e);
      process.exit(1);
    }
    const wait = backoffMs(loginAttempt++);
    console.warn(`[login] فشل مؤقت (${e.message}) — إعادة بعد ${Math.round(wait / 1000)}s (محاولة ${loginAttempt})`);
    reloginTimer = setTimeout(() => { reloginTimer = null; loginWithRetry(); }, wait);
  } finally {
    loginInFlight = false;
  }
}
function scheduleRelogin() {
  if (client.isReady() || loginInFlight || reloginTimer) return; // جاهز = discord.js بيعيد الاتصال لوحده
  const wait = backoffMs(loginAttempt++);
  console.warn(`[login] إعادة دخول مجدولة بعد ${Math.round(wait / 1000)}s`);
  reloginTimer = setTimeout(() => { reloginTimer = null; loginWithRetry(); }, wait);
}
const startDelay = startDelayMs(botRole.me.id);
if (startDelay > 0) console.log(`[family] إقلاع متدرج: ${botRole.me.name} هيبدأ الدخول بعد ${startDelay / 1000}s`);
setTimeout(loginWithRetry, startDelay);
