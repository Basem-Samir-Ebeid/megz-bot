const { Pool } = require('pg');

// حد Supabase session pooler = 50 اتصال للكل. ستة بوتات × 10 = 60 قبل اتصالات
// LISTEN (واحد لكل بوت) فكان بيطلع EMAXCONNSESSION. الأساسي 6 والعيلة 2 لكل
// بوت = 16 + 6 LISTEN = 22، ويسيب هامش للداشبورد وإعادة التشغيل المتزامنة.
function botIdFor(env = process.env) {
  return String(env.BOT_ID || env.BOT_ROLE || 'main').trim().toLowerCase();
}
function poolMaxFor(env = process.env) {
  return botIdFor(env) === 'main' ? 6 : 2;
}
// اسم مميز لكل اتصال بوت في pg_stat_activity: عدّاد الاتصالات بيعد
// megz-* بس، مش الداشبورد ولا خدمات Supabase الداخلية.
function applicationNameFor(env = process.env) {
  return `megz-${botIdFor(env)}`;
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: poolMaxFor(),
  application_name: applicationNameFor(),
  // سقوف زمنية صريحة: اتصال أو استعلام عالق على شبكة مهتزة مينفعش يعلّق اللي
  // بيناديه (أحداث الدخلة مثلًا) لحد مهلة نظام التشغيل
  connectionTimeoutMillis: 10000,
  query_timeout: 15000,
  // Supabase session pooler بيقفل الاتصالات الخاملة من ناحيته، فأول استعلام بعد
  // خمول بيقع بـ Connection terminated due to connection timeout. keepAlive
  // بيبعت نبضات TCP تمنع القفل الصامت وتكشف الاتصال الميت بدري، ومهلة الخمول
  // الأطول بتخلي الاتصالات دافية بدل فتح اتصال جديد كل شوية.
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  idleTimeoutMillis: 300000, // 5 دقايق: قفل 30 ثانية كان بيخلي أول أمر بعد خمول يدفع فتح اتصال جديد
});
pool.on('error', (e) => console.error('[pg]', e.message));

const q = (text, params) => pool.query(text, params);

// خطأ اتصال عابر (pooler قفل اتصال خامل / شبكة اهتزت لحظة) — الخدمات المفروض
// تتخطاه بهدوء وتكمل في الجولة الجاية، مش يطلع كخطأ بوت في روم الأخطاء أو
// صفحة الصحة. أخطاء SQL الحقيقية (syntax/constraint) مش عابرة وبتفضل تظهر.
const TRANSIENT_CODES = new Set(['57P01', '57P02', '57P03', '08000', '08001', '08003', '08004', '08006', '08007', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN']);
const TRANSIENT_MSG = /connection terminated|connection timeout|timeout expired|server closed the connection|terminating connection|connection ended unexpectedly|client has encountered a connection error|connection reset|socket hang up|EMAXCONNSESSION|max clients reached|remaining connection slots are reserved/i;
function isTransientDbError(e) {
  if (!e) return false;
  if (e.code && TRANSIENT_CODES.has(String(e.code))) return true;
  return TRANSIENT_MSG.test(String(e.message || e));
}

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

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
  await q(`CREATE TABLE IF NOT EXISTS service_config (
    guild_id TEXT, service TEXT, config JSONB DEFAULT '{}', PRIMARY KEY (guild_id, service)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS temp_voice (channel_id TEXT PRIMARY KEY, guild_id TEXT, owner_id TEXT)`);
  await q(`CREATE TABLE IF NOT EXISTS backups (
    id SERIAL PRIMARY KEY, guild_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), kind TEXT, data JSONB
  )`);
  await q(`CREATE TABLE IF NOT EXISTS payment_requests (
    id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, user_name TEXT, plan_id INTEGER, days INTEGER,
    amount_text TEXT DEFAULT '', reference TEXT DEFAULT '', status TEXT DEFAULT 'pending', note TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(), decided_at TIMESTAMPTZ, decided_by TEXT
  )`);
  await q(`ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS notified BOOLEAN DEFAULT FALSE`);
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
  await q(`CREATE TABLE IF NOT EXISTS user_grants (
    user_id TEXT PRIMARY KEY, mode TEXT DEFAULT 'allow', services TEXT[] DEFAULT '{*}', expires_at TIMESTAMPTZ,
    note TEXT DEFAULT '', granted_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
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
  await q(`CREATE TABLE IF NOT EXISTS member_daily_stats (
    guild_id TEXT, user_id TEXT, day DATE, messages INTEGER DEFAULT 0, PRIMARY KEY (guild_id, user_id, day)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS balance_watch (
    guild_id TEXT, user_id TEXT, balance BIGINT DEFAULT 0, checked_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS guild_churn (
    id SERIAL PRIMARY KEY, guild_id TEXT, name TEXT, member_count INTEGER, left_at TIMESTAMPTZ DEFAULT NOW()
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
  await q(`CREATE TABLE IF NOT EXISTS rr_requests (
    id SERIAL PRIMARY KEY, guild_id TEXT, panel_id TEXT, user_id TEXT, role_id TEXT,
    status TEXT DEFAULT 'pending', channel_id TEXT, message_id TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(), decided_by TEXT, decided_at TIMESTAMPTZ
  )`);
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
  await q(`ALTER TABLE bot_guilds ADD COLUMN IF NOT EXISTS first_seen TIMESTAMPTZ DEFAULT NOW()`);
  // Indexes matching real query patterns (only for tables created above); each guarded so a missing table cannot crash boot
  await q(`CREATE INDEX IF NOT EXISTS tickets_guild_id_idx ON tickets (guild_id, id DESC)`).catch(() => {});
  await q(`CREATE INDEX IF NOT EXISTS warnings_guild_user_idx ON warnings (guild_id, user_id)`).catch(() => {});
  await q(`CREATE INDEX IF NOT EXISTS reports_guild_status_idx ON reports (guild_id, status)`).catch(() => {});
  await q(`CREATE INDEX IF NOT EXISTS applications_guild_status_idx ON applications (guild_id, status)`).catch(() => {});
  await q(`CREATE INDEX IF NOT EXISTS rr_requests_guild_status_idx ON rr_requests (guild_id, status)`).catch(() => {});
  await q(`CREATE INDEX IF NOT EXISTS audit_log_guild_id_idx ON audit_log (guild_id, id DESC)`).catch(() => {});
  await q(`CREATE INDEX IF NOT EXISTS backups_guild_id_idx ON backups (guild_id, id DESC)`).catch(() => {});
  await q(`CREATE INDEX IF NOT EXISTS payment_requests_status_id_idx ON payment_requests (status, id DESC)`).catch(() => {});
  await q(`CREATE TABLE IF NOT EXISTS guild_coin_ledger (
    id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, delta BIGINT, reason TEXT, ref TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await q(`CREATE INDEX IF NOT EXISTS guild_coin_ledger_guild_id_idx ON guild_coin_ledger (guild_id, id DESC)`).catch(() => {});
  await q(`CREATE TABLE IF NOT EXISTS ticket_counters (
    guild_id TEXT PRIMARY KEY, last_number INT DEFAULT 0
  )`);
  await q(`CREATE TABLE IF NOT EXISTS antinuke_actions (
    id BIGSERIAL PRIMARY KEY, guild_id TEXT, executor_id TEXT, action TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await q(`CREATE INDEX IF NOT EXISTS antinuke_actions_lookup_idx ON antinuke_actions (guild_id, executor_id, created_at)`).catch(() => {});
  await q(`CREATE TABLE IF NOT EXISTS bot_meta (
    key TEXT PRIMARY KEY, value JSONB, updated_at TIMESTAMPTZ DEFAULT now()
  )`);
}

const cache = new Map();
const settingsFlight = new Map();
async function getSettings(gid) {
  const c = cache.get(gid);
  if (c && Date.now() - c.t < 300000) return c.v; // تخفيض Neon: كاش 5 دقايق
  if (settingsFlight.has(gid)) return settingsFlight.get(gid);
  const p = (async () => {
  try {
    // استعلام واحد بدل INSERT ثم SELECT: upsert بيرجع الصف جاهز
    const { rows } = await q(
      'INSERT INTO guild_settings(guild_id) VALUES($1) ON CONFLICT (guild_id) DO UPDATE SET guild_id=EXCLUDED.guild_id RETURNING *', [gid]);
    cache.set(gid, { v: rows[0], t: Date.now() });
    return rows[0];
  } catch (e) {
    // قطعة اتصال لحظية مينفعش توقّع الحدث اللي بينادي: نرجع آخر نسخة معروفة
    // أو صف افتراضي فاضي، ونعيد المحاولة بعد 30 ثانية بدل 5 دقايق.
    console.warn('[db] getSettings fallback:', e.message);
    const v = c?.v || { guild_id: gid };
    cache.set(gid, { v, t: Date.now() - 300000 + 30000 });
    return v;
  }
  })().finally(() => settingsFlight.delete(gid));
  settingsFlight.set(gid, p);
  return p;
}

const KEYS = ['welcome_channel', 'welcome_message', 'leave_channel', 'autorole', 'log_channel',
  'ticket_category', 'ticket_role', 'automod_links', 'automod_spam', 'automod_words', 'channels_default_off'];
async function setSetting(gid, key, value) {
  if (!KEYS.includes(key)) throw new Error('invalid setting key');
  await getSettings(gid);
  await q(`UPDATE guild_settings SET ${key}=$2 WHERE guild_id=$1`, [gid, value]);
  cache.delete(gid);
  q("SELECT pg_notify('megz_config', $1)", [JSON.stringify({ guild_id: String(gid), service: 'guild_settings' })]).catch(() => {});
}

// إبطال كاش guild_settings عند وصول megz_config من الداشبورد
function invalidateSettings(gid) {
  if (gid) cache.delete(String(gid));
  else cache.clear();
}

async function getUser(g, u) {
  await q('INSERT INTO users(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [g, u]);
  const { rows } = await q('SELECT * FROM users WHERE guild_id=$1 AND user_id=$2', [g, u]);
  return rows[0];
}

module.exports = { q, init, getSettings, setSetting, getUser, pool, withTransaction, isTransientDbError, poolMaxFor, applicationNameFor, invalidateSettings };
