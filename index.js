require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client, GatewayIntentBits, Partials, Collection } = require('discord.js');

if (!process.env.DISCORD_TOKEN || !process.env.DATABASE_URL) {
  console.error('❌ لازم تضبط DISCORD_TOKEN و DATABASE_URL في Environment Variables');
  process.exit(1);
}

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
    GatewayIntentBits.GuildMessageReactions,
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
    try { await e.execute(...args); } catch (err) { console.error(`[event:${e.name}]`, err); require('./src/errors').report(`event:${e.name}`, err); }
  };
  client[e.once ? 'once' : 'on'](e.name, run);
});

require('./src/music').initMusic(client).catch((e) => console.error('[music:init]', e));

const { report } = require('./src/errors');
process.on('unhandledRejection', (e) => { console.error('[unhandledRejection]', e); report('unhandledRejection', e); });
process.on('uncaughtException', (e) => { console.error('[uncaughtException]', e); report('uncaughtException', e); });
client.on('error', (e) => report('client', e));
client.on('shardError', (e) => report('shard', e));

// إغلاق نظيف: يقفل اتصال ديسكورد والداتابيز قبل ما العملية تقف
let closing = false;
async function shutdown(sig) {
  if (closing) return;
  closing = true;
  console.log(`[shutdown] ${sig}`);
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
  try { await client.destroy(); } catch { /* ignore */ }
  try { await require('./src/db').end(); } catch { /* ignore */ }
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

client.login(process.env.DISCORD_TOKEN);
