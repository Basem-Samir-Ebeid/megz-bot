const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 5,
});
pool.on('error', (e) => console.error('[pg]', e.message));

const q = (text, params) => pool.query(text, params);

async function init() {
  await q(`CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id TEXT PRIMARY KEY,
    welcome_channel TEXT, welcome_message TEXT,
    leave_channel TEXT, autorole TEXT, log_channel TEXT,
    ticket_category TEXT, ticket_role TEXT,
    automod_links BOOLEAN DEFAULT FALSE,
    automod_spam BOOLEAN DEFAULT FALSE,
    automod_words TEXT DEFAULT ''
  )`);
  await q(`CREATE TABLE IF NOT EXISTS warnings (
    id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, mod_id TEXT,
    reason TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS users (
    guild_id TEXT, user_id TEXT,
    xp INTEGER DEFAULT 0, level INTEGER DEFAULT 0,
    balance BIGINT DEFAULT 0,
    last_daily TIMESTAMPTZ, last_work TIMESTAMPTZ,
    PRIMARY KEY (guild_id, user_id)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS giveaways (
    id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT,
    prize TEXT, winners INTEGER DEFAULT 1, ends_at TIMESTAMPTZ,
    ended BOOLEAN DEFAULT FALSE
  )`);
  await q(`CREATE TABLE IF NOT EXISTS giveaway_entries (
    giveaway_id INTEGER, user_id TEXT, PRIMARY KEY (giveaway_id, user_id)
  )`);
  await q(`ALTER TABLE guild_settings ADD COLUMN IF NOT EXISTS channels_default_off BOOLEAN DEFAULT FALSE`);
  await q(`CREATE TABLE IF NOT EXISTS channel_rules (
    guild_id TEXT, channel_id TEXT, services TEXT[] DEFAULT '{}',
    PRIMARY KEY (guild_id, channel_id)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS bot_status (
    id INTEGER PRIMARY KEY, last_heartbeat TIMESTAMPTZ, guild_count INTEGER,
    ping INTEGER, started_at TIMESTAMPTZ, tag TEXT
  )`);
  await q(`CREATE TABLE IF NOT EXISTS bot_guilds (
    guild_id TEXT PRIMARY KEY, name TEXT, icon TEXT, member_count INTEGER,
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )`);
}

const cache = new Map();
async function getSettings(gid) {
  const c = cache.get(gid);
  if (c && Date.now() - c.t < 30000) return c.v;
  await q('INSERT INTO guild_settings(guild_id) VALUES($1) ON CONFLICT DO NOTHING', [gid]);
  const { rows } = await q('SELECT * FROM guild_settings WHERE guild_id=$1', [gid]);
  cache.set(gid, { v: rows[0], t: Date.now() });
  return rows[0];
}

const KEYS = ['welcome_channel', 'welcome_message', 'leave_channel', 'autorole', 'log_channel',
  'ticket_category', 'ticket_role', 'automod_links', 'automod_spam', 'automod_words', 'channels_default_off'];
async function setSetting(gid, key, value) {
  if (!KEYS.includes(key)) throw new Error('invalid setting key');
  await getSettings(gid);
  await q(`UPDATE guild_settings SET ${key}=$2 WHERE guild_id=$1`, [gid, value]);
  cache.delete(gid);
}

async function getUser(g, u) {
  await q('INSERT INTO users(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [g, u]);
  const { rows } = await q('SELECT * FROM users WHERE guild_id=$1 AND user_id=$2', [g, u]);
  return rows[0];
}

module.exports = { q, init, getSettings, setSetting, getUser };
