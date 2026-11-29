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
    try { await e.execute(...args); } catch (err) { console.error(`[event:${e.name}]`, err); }
  };
  client[e.once ? 'once' : 'on'](e.name, run);
});

require('./src/music').initMusic(client).catch((e) => console.error('[music:init]', e));

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
process.on('uncaughtException', (e) => console.error('[uncaughtException]', e));

client.login(process.env.DISCORD_TOKEN);
