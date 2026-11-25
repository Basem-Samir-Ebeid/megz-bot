const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // التحقق من شهادة SSL مفعّل افتراضيًا. لو الاتصال فشل عندك، اضبط DATABASE_SSL_INSECURE=1 (مش مفضّل).
  ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: process.env.DATABASE_SSL_INSECURE !== '1' },
  max: 5,
});
pool.on('error', (e) => console.error('[pg]', e.message));

const q = (text, params) => pool.query(text, params);

async function baseSchema() {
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
  await q(`CREATE TABLE IF NOT EXISTS service_config (
    guild_id TEXT, service TEXT, config JSONB DEFAULT '{}', PRIMARY KEY (guild_id, service)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS temp_voice (channel_id TEXT PRIMARY KEY, guild_id TEXT, owner_id TEXT)`);
  await q(`CREATE TABLE IF NOT EXISTS backups (
    id SERIAL PRIMARY KEY, guild_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), kind TEXT, data JSONB
  )`);
  await q(`CREATE TABLE IF NOT EXISTS plans (
    id SERIAL PRIMARY KEY, name TEXT, description TEXT DEFAULT '', price TEXT DEFAULT '',
    duration_days INTEGER DEFAULT 30, features TEXT[] DEFAULT '{}', sort INTEGER DEFAULT 0, active BOOLEAN DEFAULT TRUE
  )`);
  await q(`CREATE TABLE IF NOT EXISTS subscriptions (
    guild_id TEXT PRIMARY KEY, plan_id INTEGER, expires_at TIMESTAMPTZ, granted_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS platform_settings (key TEXT PRIMARY KEY, value JSONB)`);
  await q(`CREATE TABLE IF NOT EXISTS service_state (
    guild_id TEXT, service TEXT, enabled BOOLEAN DEFAULT TRUE, disabled_commands TEXT[] DEFAULT '{}',
    PRIMARY KEY (guild_id, service)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS codes (
    code TEXT PRIMARY KEY, plan_id INTEGER, days INTEGER, used_by_guild TEXT, used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS audit_log (
    id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, user_name TEXT, service TEXT, action TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`INSERT INTO plans(name,description,duration_days,features)
           SELECT 'Premium','كل الخدمات المدفوعة',30,ARRAY['*'] WHERE NOT EXISTS (SELECT 1 FROM plans)`);
  await q(`ALTER TABLE users ADD COLUMN IF NOT EXISTS vxp INTEGER DEFAULT 0`);
  await q(`ALTER TABLE users ADD COLUMN IF NOT EXISTS vlevel INTEGER DEFAULT 0`);
  await q(`CREATE TABLE IF NOT EXISTS reports (
    id SERIAL PRIMARY KEY, guild_id TEXT, reporter_id TEXT, target_id TEXT, answers JSONB,
    status TEXT DEFAULT 'pending', message_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS daily_stats (
    guild_id TEXT, day DATE, messages INTEGER DEFAULT 0, joins INTEGER DEFAULT 0, leaves INTEGER DEFAULT 0,
    voice_minutes INTEGER DEFAULT 0, PRIMARY KEY (guild_id, day)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS channel_stats (
    guild_id TEXT, channel_id TEXT, day DATE, messages INTEGER DEFAULT 0, PRIMARY KEY (guild_id, channel_id, day)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS tickets (
    id SERIAL PRIMARY KEY, guild_id TEXT, panel_id TEXT, channel_id TEXT, owner_id TEXT, number INTEGER,
    claimed_by TEXT, status TEXT DEFAULT 'open', reason TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), closed_at TIMESTAMPTZ
  )`);
  await q(`ALTER TABLE temp_voice ADD COLUMN IF NOT EXISTS delay INTEGER DEFAULT 0`);
  await q(`CREATE TABLE IF NOT EXISTS applications (
    id SERIAL PRIMARY KEY, guild_id TEXT, app_id TEXT, user_id TEXT, answers JSONB, status TEXT DEFAULT 'pending',
    message_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS app_points (guild_id TEXT, user_id TEXT, points INTEGER DEFAULT 0, PRIMARY KEY (guild_id, user_id))`);
  await q(`CREATE TABLE IF NOT EXISTS protection_removed (id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, roles TEXT[], created_at TIMESTAMPTZ DEFAULT NOW())`);
  await q(`CREATE TABLE IF NOT EXISTS invite_stats (guild_id TEXT, inviter_id TEXT, joins INTEGER DEFAULT 0, leaves INTEGER DEFAULT 0, PRIMARY KEY (guild_id, inviter_id))`);
  await q(`CREATE TABLE IF NOT EXISTS playlists (id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, name TEXT, tracks JSONB DEFAULT '[]')`);
  await q(`CREATE TABLE IF NOT EXISTS game_points (guild_id TEXT, user_id TEXT, points INTEGER DEFAULT 0, PRIMARY KEY (guild_id, user_id))`);
  await q(`CREATE TABLE IF NOT EXISTS event_log (
    id SERIAL PRIMARY KEY, guild_id TEXT, kind TEXT, actor_id TEXT, target_id TEXT, summary TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE INDEX IF NOT EXISTS event_log_guild_idx ON event_log (guild_id, id DESC)`);
  await q(`CREATE TABLE IF NOT EXISTS bot_status (
    id INTEGER PRIMARY KEY, last_heartbeat TIMESTAMPTZ, guild_count INTEGER,
    ping INTEGER, started_at TIMESTAMPTZ, tag TEXT
  )`);
  await q(`CREATE TABLE IF NOT EXISTS bot_guilds (
    guild_id TEXT PRIMARY KEY, name TEXT, icon TEXT, member_count INTEGER,
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )`);
}

// Migrations مرقّمة: كل واحدة بتتنفذ مرة واحدة وبتتسجل في schema_migrations.
// ضيف migration جديدة في آخر القائمة ومتعدّلش اللي اتنفذت قبل كده.
// الجداول القديمة (baseSchema) بتتنفذ كـ migration رقم 1 وهي آمنة لإعادة التشغيل.
const MIGRATIONS = [
  { id: 2, name: 'indexes', sql: [
    'CREATE INDEX IF NOT EXISTS idx_warnings_guild_user ON warnings(guild_id, user_id)',
    'CREATE INDEX IF NOT EXISTS idx_users_guild_level ON users(guild_id, level DESC, xp DESC)',
    'CREATE INDEX IF NOT EXISTS idx_users_guild_balance ON users(guild_id, balance DESC)',
    'CREATE INDEX IF NOT EXISTS idx_giveaways_open ON giveaways(ends_at) WHERE ended = FALSE',
    'CREATE INDEX IF NOT EXISTS idx_tickets_channel ON tickets(channel_id)',
    'CREATE INDEX IF NOT EXISTS idx_tickets_owner ON tickets(guild_id, owner_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_audit_guild ON audit_log(guild_id, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_backups_guild ON backups(guild_id, kind, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_event_log_created ON event_log(created_at)',
  ] },
  { id: 3, name: 'mod_cases', sql: [
    `CREATE TABLE IF NOT EXISTS mod_cases (
      guild_id TEXT NOT NULL, case_no INTEGER NOT NULL, user_id TEXT NOT NULL, mod_id TEXT,
      action TEXT NOT NULL, reason TEXT, created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (guild_id, case_no)
    )`,
    'CREATE INDEX IF NOT EXISTS idx_mod_cases_user ON mod_cases(guild_id, user_id)',
  ] },
  { id: 4, name: 'tempbans', sql: [
    `CREATE TABLE IF NOT EXISTS tempbans (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    )`,
    'CREATE INDEX IF NOT EXISTS idx_tempbans_expires ON tempbans(expires_at)',
  ] },
  { id: 5, name: 'ticket_rating_and_job_state', sql: [
    'ALTER TABLE tickets ADD COLUMN IF NOT EXISTS rating INTEGER',
    'ALTER TABLE tickets ADD COLUMN IF NOT EXISTS rating_comment TEXT',
    // حالة المؤقتات الدورية (أذكار، قرآن...) عشان الريستارت ميصفّرهاش
    'CREATE TABLE IF NOT EXISTS job_state (key TEXT PRIMARY KEY, last_run TIMESTAMPTZ NOT NULL)',
    // كاش للآيات من الـ API
    'CREATE TABLE IF NOT EXISTS ayah_cache (cache_key TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())',
  ] },
  { id: 6, name: 'subscription_payments_and_user_grants', sql: [
    `CREATE TABLE IF NOT EXISTS payment_requests (
      id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, user_name TEXT, plan_id INTEGER, days INTEGER,
      amount_text TEXT DEFAULT '', reference TEXT DEFAULT '', status TEXT DEFAULT 'pending', note TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW(), decided_at TIMESTAMPTZ, decided_by TEXT
    )`,
    'ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS notified BOOLEAN DEFAULT FALSE',
    `CREATE TABLE IF NOT EXISTS user_grants (
      user_id TEXT PRIMARY KEY, mode TEXT DEFAULT 'allow', services TEXT[] DEFAULT '{*}', expires_at TIMESTAMPTZ,
      note TEXT DEFAULT '', granted_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
    )`,
  ] },
];

async function init() {
  await q('CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT, applied_at TIMESTAMPTZ DEFAULT NOW())');
  const { rows } = await q('SELECT id FROM schema_migrations');
  const done = new Set(rows.map((r) => r.id));
  if (!done.has(1)) {
    await baseSchema();
    await q("INSERT INTO schema_migrations(id,name) VALUES(1,'base') ON CONFLICT DO NOTHING");
  }
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      for (const stmt of m.sql) await c.query(stmt);
      await c.query('INSERT INTO schema_migrations(id,name) VALUES($1,$2)', [m.id, m.name]);
      await c.query('COMMIT');
      console.log(`[db] migration ${m.id} (${m.name}) applied`);
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { c.release(); }
  }
}

// بيسجّل عقوبة برقم case متسلسل لكل سيرفر
async function createCase(guildId, userId, modId, action, reason) {
  for (let n = 0; n < 5; n++) {
    try {
      const { rows } = await q(
        `INSERT INTO mod_cases(guild_id,case_no,user_id,mod_id,action,reason)
         SELECT $1, COALESCE(MAX(case_no),0)+1, $2, $3, $4, $5 FROM mod_cases WHERE guild_id=$1
         RETURNING case_no`, [guildId, userId, modId, action, reason]);
      return rows[0].case_no;
    } catch (e) { if (e.code !== '23505') throw e; }
  }
  return null;
}

const end = () => pool.end();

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

module.exports = { q, init, createCase, end, getSettings, setSetting, getUser };
