require('dotenv').config();
const { Client, GatewayIntentBits, Partials, Collection } = require('discord.js');

if (!process.env.DISCORD_TOKEN || !process.env.DATABASE_URL) {
  console.error('❌ لازم تضبط DISCORD_TOKEN و DATABASE_URL في Environment Variables');
  process.exit(1);
}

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

process.on('unhandledRejection', (e) => { if (isTransientDbError(e)) { console.warn('[unhandledRejection] db transient:', e.message); return; } console.error('[unhandledRejection]', e); errors.report('unhandledRejection', e); });
process.on('uncaughtException', async (e) => {
  console.error('[uncaughtException]', e);
  // الحالة الداخلية ممكن تكون فاسدة بعد خطأ غير ملتقط: بنبلّغ ونخرج، والـ service wrapper هيعيد التشغيل.
  await errors.reportAndWait('uncaughtException', e);
  process.exit(1);
});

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

client.login(process.env.DISCORD_TOKEN);
