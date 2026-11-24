const db = require('./db');

// الخدمات اللي ممكن تتقفل بالاشتراك أو تتوقف من الداشبورد
const LABELS = {
  welcome: 'الترحيب والمغادرة', embeds: 'الرسائل المخصصة', autoreply: 'الرد التلقائي', logs: 'السجلات',
  tickets: 'التذاكر', moderation: 'الإشراف', protection: 'الحماية', backup: 'النسخة الاحتياطية',
  tempvoice: 'الرومات المؤقتة', levels: 'المستويات', reactionroles: 'ريأكشن رولز', colors: 'الألوان',
  giveaways: 'السحوبات', applications: 'التقديمات', fun: 'التسلية', economy: 'الاقتصاد', music: 'الموسيقى',
  stats: 'الإحصائيات', general: 'العامة', reports: 'نظام البلاغات', automod: 'الرقابة التلقائية', boosts: 'البوستات',
  voiceonline: 'فويس أونلاين', adhkar: 'الأذكار التلقائية', duas: 'الأدعية الدورية', quran: 'ريلز الآيات القرآنية', learnverse: 'علمني آية وتفسير', prayer: 'مواقيت الصلاة والأذان', autoactions: 'الإجراءات الآلية', components: 'رسائل المكونات', appearance: 'مظهر البوت',
};
// فئة الأمر → مفتاح الخدمة
const CATEGORY_FEATURE = {
  '🛡️ الإدارة': 'moderation', '🎵 الموسيقى': 'music', '💰 الاقتصاد': 'economy', '⭐ المستويات': 'levels',
  '🎮 ترفيه': 'fun', '🧰 أدوات': 'general', '🎫 التذاكر': 'tickets', '🎁 السحوبات': 'giveaways', '🚨 البلاغات': 'reports', '🕹️ الألعاب': 'fun', '📻 قوائم التشغيل': 'music', '🛡️ الحماية': 'protection', '🎙️ الرومات المؤقتة': 'tempvoice', '📋 التقديمات': 'applications',
};

const TTL = 30000;
let pc = { t: 0, v: null };
async function platform() {
  if (pc.v && Date.now() - pc.t < TTL) return pc.v;
  const v = { all_premium: false, premium_services: [], contact_link: '', contact_text: '' };
  const { rows } = await db.q('SELECT key, value FROM platform_settings');
  for (const r of rows) v[r.key] = r.value;
  pc = { t: Date.now(), v };
  return v;
}

const subs = new Map();
async function subscription(gid) {
  const c = subs.get(gid);
  if (c && Date.now() - c.t < TTL) return c.v;
  const { rows } = await db.q(
    `SELECT s.expires_at, p.name, p.features FROM subscriptions s JOIN plans p ON p.id=s.plan_id
     WHERE s.guild_id=$1 AND s.expires_at > NOW()`, [gid]);
  subs.set(gid, { t: Date.now(), v: rows[0] || null });
  return rows[0] || null;
}

const states = new Map();
async function state(gid) {
  const c = states.get(gid);
  if (c && Date.now() - c.t < TTL) return c.v;
  const { rows } = await db.q('SELECT service, enabled, disabled_commands FROM service_state WHERE guild_id=$1', [gid]);
  const v = Object.fromEntries(rows.map((r) => [r.service, r]));
  states.set(gid, { t: Date.now(), v });
  return v;
}

async function hasAccess(gid, service) {
  const p = await platform();
  if (!(p.all_premium || (p.premium_services || []).includes(service))) return true;
  const s = await subscription(gid);
  return !!s && ((s.features || []).includes('*') || s.features.includes(service));
}
const isOn = async (gid, service) => (await state(gid))[service]?.enabled !== false;

// الخدمة متاحة (مش مقفولة بالاشتراك) ومش متوقفة من الداشبورد
async function ok(gid, service) {
  return (await hasAccess(gid, service)) && (await isOn(gid, service));
}

const dashboardUrl = (gid) => (process.env.DASHBOARD_URL ? `${process.env.DASHBOARD_URL.replace(/\/+$/, '')}/dashboard/${gid}/subscription` : '');

module.exports = { LABELS, CATEGORY_FEATURE, platform, subscription, state, hasAccess, isOn, ok, dashboardUrl };
