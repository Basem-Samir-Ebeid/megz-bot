require('dotenv').config();
const fs = require('fs');
const path = require('path');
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

const load = (dir, fn) => {
  for (const f of fs.readdirSync(path.join(__dirname, 'src', dir)).filter((x) => x.endsWith('.js'))) {
    for (const item of [].concat(require(`./src/${dir}/${f}`))) fn(item);
  }
};

load('commands', (c) => client.commands.set(c.data.name, c));
load('events', (e) => {
  const run = async (...args) => {
    try { await e.execute(...args); } catch (err) { console.error(`[event:${e.name}]`, err); errors.report(`event:${e.name}`, err); }
  };
  client[e.once ? 'once' : 'on'](e.name, run);
});

require('./src/music').initMusic(client).catch((e) => console.error('[music:init]', e));

process.on('unhandledRejection', (e) => { console.error('[unhandledRejection]', e); errors.report('unhandledRejection', e); });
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
