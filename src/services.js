const db = require('./db');

// الخدمات اللي ينفع تتفعّل/تتعطّل لكل قناة
const SERVICES = [
  { key: 'music', label: '🎵 الموسيقى' },
  { key: 'economy', label: '💰 الاقتصاد' },
  { key: 'levels', label: '⭐ المستويات' },
  { key: 'fun', label: '🎮 الترفيه' },
  { key: 'utility', label: '🧰 الأدوات' },
  { key: 'automod', label: '🤖 الحماية التلقائية' },
];
const ALL = SERVICES.map((s) => s.key);
const LABEL = Object.fromEntries(SERVICES.map((s) => [s.key, s.label]));

// أي فئة أوامر تتبع أنهي خدمة (الإدارة والإعدادات والتذاكر والسحوبات مش بتتقفل)
const CATEGORY_SERVICE = {
  '🎵 الموسيقى': 'music', '💰 الاقتصاد': 'economy', '⭐ المستويات': 'levels',
  '🎮 ترفيه': 'fun', '🧰 أدوات': 'utility',
};
const ALWAYS_ALLOWED = new Set(['help', 'ping']);

const cache = new Map();
const loadFlight = new Map();
// TTL زي باقي كاشات البوابة (5 دقايق): حفظ الداشبورد بيبعت pg_notify
// megz_config وbridge بيبطل الكاش ده فورًا، فمفيش داعي لضريبة 30 ثانية.
async function load(gid) {
  const c = cache.get(gid);
  if (c && Date.now() - c.t < 300000) return c;
  if (loadFlight.has(gid)) return loadFlight.get(gid);
  const p = (async () => {
    const [{ rows }, s] = await Promise.all([
      db.q('SELECT channel_id, services FROM channel_rules WHERE guild_id=$1', [gid]),
      db.getSettings(gid),
    ]);
    const v = { t: Date.now(), rules: new Map(rows.map((r) => [r.channel_id, new Set(r.services || [])])), defOff: !!s.channels_default_off };
    cache.set(gid, v);
    return v;
  })().finally(() => loadFlight.delete(gid));
  loadFlight.set(gid, p);
  return p;
}
const invalidate = (gid) => { if (gid) cache.delete(String(gid)); else cache.clear(); };

// الثريد بياخد قواعد القناة الأم
const chanId = (channel, fallback) => (channel?.isThread?.() ? channel.parentId : channel?.id) || fallback;

async function enabledSet(gid, cid) {
  const v = await load(gid);
  return v.rules.get(cid) ?? new Set(v.defOff ? [] : ALL);
}
async function isEnabled(gid, cid, service) {
  if (!service) return true;
  return (await enabledSet(gid, cid)).has(service);
}

const isText = (c) => c.type === 0 || c.type === 5;
async function enabledChannels(guild, service) {
  const out = [];
  for (const c of guild.channels.cache.values()) if (isText(c) && (await enabledSet(guild.id, c.id)).has(service)) out.push(c);
  return out;
}

async function setRules(gid, entries) {
  if (!entries.length) return;
  await db.q(
    `INSERT INTO channel_rules(guild_id,channel_id,services)
     SELECT $1::text, a, string_to_array(b, ',') FROM unnest($2::text[], $3::text[]) AS t(a,b)
     ON CONFLICT (guild_id,channel_id) DO UPDATE SET services=EXCLUDED.services`,
    [gid, entries.map((e) => e.channelId), entries.map((e) => e.services.join(','))]);
  invalidate(gid);
}

module.exports = { SERVICES, ALL, LABEL, CATEGORY_SERVICE, ALWAYS_ALLOWED, chanId, enabledSet, isEnabled, enabledChannels, setRules, invalidate, isText };
