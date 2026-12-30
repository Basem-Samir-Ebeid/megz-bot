const { PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');

// الخدمات اللي ممكن تتقفل بالاشتراك أو تتوقف من الداشبورد
const LABELS = {
  welcome: 'الترحيب والمغادرة', embeds: 'الرسائل المخصصة', autoreply: 'الرد التلقائي', customcmds: 'الأوامر المخصصة', logs: 'السجلات',
  tickets: 'التذاكر', moderation: 'الإشراف', protection: 'الحماية', backup: 'النسخة الاحتياطية',
  tempvoice: 'الرومات المؤقتة', levels: 'المستويات', reactionroles: 'ريأكشن رولز', colors: 'الألوان',
  giveaways: 'السحوبات', applications: 'التقديمات', fun: 'التسلية', economy: 'الاقتصاد', music: 'الموسيقى',
  stats: 'الإحصائيات', general: 'العامة', reports: 'نظام البلاغات', automod: 'الرقابة التلقائية', boosts: 'البوستات',
  occasions: 'المناسبات الإسلامية', mushaf: 'المصحف', voiceonline: 'فويس أونلاين', imagine: 'توليد الصور', activity: 'تتبّع النشاط', islamiclib: 'المكتبة الإسلامية', roleshop: 'متجر الرتب', aichat: 'شات الذكاء الاصطناعي', rss: 'خلاصات RSS', platformalerts: 'تنبيهات المنصات', cards: 'تجميع الكروت', events: 'الأحداث', highlights: 'الهايلايتس', reminders: 'التذكيرات', reputation: 'السمعة', quests: 'المهام', adhkar: 'الأذكار التلقائية', duas: 'الأدعية الدورية', quran: 'ريلز الآيات القرآنية', quranradio: 'إذاعة القرآن الكريم', learnverse: 'علمني آية وتفسير', prayer: 'مواقيت الصلاة والأذان', autoactions: 'الإجراءات الآلية', components: 'رسائل المكونات', appearance: 'مظهر البوت', voiceguard: 'حارس الصوت',
  // خدمات بوابة الأوامر (تدقيق 2026-12-29): كل فئة أمر مربوطة بخدمتها عشان
  // disabled_services/premium_services/service_state/disabled_commands توقف الأمر فعلًا
  afk: 'حالة AFK', birthdays: 'أعياد الميلاد', trivia: 'الأسئلة والمسابقات', chatgames: 'ألعاب الشات',
  weeklygames: 'بطولة الأسبوع', suggestions: 'الاقتراحات', polls: 'التصويتات', sticky: 'الرسائل الثابتة',
  invitetracker: 'تتبّع الدعوات', roomlock: 'قفل الرومات', achievements: 'الشارات والإنجازات',
  staffdm: 'رسائل الإدارة الخاصة', weeklyreport: 'التقرير الأسبوعي', settings: 'إعدادات السيرفر',
  family: 'عائلة البوتات', quiz: 'المسابقة الدينية', verify: 'التحقق من العضوية', soundboard: 'الساوندبورد',
};
// فئة الأمر → مفتاح الخدمة
const CATEGORY_FEATURE = {
  '🛡️ الإدارة': 'moderation', '🎵 الموسيقى': 'music', '💰 الاقتصاد': 'economy', '⭐ المستويات': 'levels',
  '🎮 ترفيه': 'fun', '🧰 أدوات': 'general', '🎫 التذاكر': 'tickets', '🎁 السحوبات': 'giveaways', '🚨 البلاغات': 'reports', '🕹️ الألعاب': 'fun', '📻 قوائم التشغيل': 'music', '🛡️ الحماية': 'protection', '🎙️ الرومات المؤقتة': 'tempvoice', '📋 التقديمات': 'applications', '🤖 الذكاء الاصطناعي': 'aichat', '🛒 متجر الرتب': 'roleshop', '📅 الأحداث': 'events', '🔔 الهايلايتس': 'highlights', '⏰ التذكيرات': 'reminders', '⭐ السمعة': 'reputation', '🗺️ المهام': 'quests',
  // تغطية الفئات الـ18 اللي كانت بره البوابة (تدقيق 2026-12-29)
  '⚙️ الإعدادات': 'settings', '🃏 الكروت': 'cards', '🎂 أعياد الميلاد': 'birthdays',
  '🎨 توليد الصور': 'imagine', '🎮 ألعاب': 'fun', '🎮 الألعاب': 'chatgames', '🎯 الأسئلة': 'trivia',
  '🏆 الأسبوع': 'weeklygames', '👨‍👩‍👧 عائلة البوتات': 'family', '💡 الاقتراحات': 'suggestions',
  '💤 AFK': 'afk', '📊 التصويتات': 'polls', '📊 النشاط': 'activity', '📌 الرسائل الثابتة': 'sticky',
  '📨 الدعوات': 'invitetracker', '🔒 قفل الرومات': 'roomlock', '🛠️ الإدارة': 'moderation',
  '🕌 الإسلامي': 'islamiclib', '🕌 إسلامي': 'prayer',
};
// أوامر بلا فئة أو فئتها عامة زيادة: ربط صريح بالخدمة الصحيحة (بيسبق الفئة).
// null = بره البوابة عمدًا (موثّق): khatma ملهاش خدمة داشبورد (قرار سابق).
const COMMAND_FEATURE = {
  badges: 'achievements', shop: 'economy', points: 'economy', staffdm: 'staffdm',
  weeklyreport: 'weeklyreport', info: 'general', family: 'family',
  quran: 'quranradio', islamiclib: 'islamiclib', prayertimes: 'prayer', khatma: null,
  contest: 'quiz', trivia: 'trivia', counting: 'chatgames', music: 'music', mod: 'moderation',
  freegames: 'fun', musicquiz: 'fun', votegrant: 'moderation',
  'verify-stats': 'verify', 'verify-web': 'verify', counters: 'stats',
  customcmd: 'customcmds', soundboard: 'soundboard',
};
// استثناءات الاشتراك الموثّقة (تدقيق 2026-12-29): دي ما تتقفلش بـpremium،
// لكن kill switch المنصة وتعطيل الخدمة/الأمر من الداشبورد يفضلوا شغالين عليها.
// - معلومات أساسية: info status/privacy/terms/support (+docs وforgetme حذف
//   بيانات المستخدم حق خصوصية ما ينفعش يبقى بفلوس).
// - family/info family: القائد بيوزّع على بوتات بواباتها شغالة أصلًا، وقفل
//   الأمر نفسه بالاشتراك بيكسر العيلة من غير مكسب.
// - settings (channels/setup): إعداد السيرفر الأساسي لازم يفضل متاح للإدارة.
// ومالك البوت نفسه (isBotOwner) ما يتقفلش بالاشتراك في أي أمر.
const PREMIUM_EXEMPT_PATHS = new Set([
  'info status', 'info privacy', 'info terms', 'info support', 'info docs', 'info forgetme', 'info family',
]);
const PREMIUM_EXEMPT_COMMANDS = new Set(['family', 'channels', 'setup']);
// path: مسار الفرع الكامل ('info status')؛ category: فئة الأمر الفعّال؛
// topName: اسم الأمر المجمّع (/info status → effName=status وtopName=info)
// الربط الصريح بالاسم الفعّال أولًا، بعده اسم المجموعة، بعده الفئة — عشان
// فروع eco تفضل بفئاتها (rank مستويات وباقيها اقتصاد) وفروع info/music
// تاخد خدمة مجموعتها حتى لو فئة الفرع مختلفة/فاضية.
function featureForCommand(name, category, path, topName) {
  let feature;
  if (name in COMMAND_FEATURE) feature = COMMAND_FEATURE[name];
  else if (topName && topName in COMMAND_FEATURE) feature = COMMAND_FEATURE[topName];
  else feature = CATEGORY_FEATURE[category] || null;
  if (!feature) return null;
  const premiumExempt = PREMIUM_EXEMPT_COMMANDS.has(name)
    || (!!topName && PREMIUM_EXEMPT_COMMANDS.has(topName))
    || (!!path && PREMIUM_EXEMPT_PATHS.has(path));
  return { feature, premiumExempt };
}

const TTL = 300000; // تخفيض Neon: كاش 5 دقايق
let pc = { t: 0, v: null };
let pcFlight = null;
async function platform() {
  if (pc.v && Date.now() - pc.t < TTL) return pc.v;
  if (pcFlight) return pcFlight;
  pcFlight = (async () => {
    const v = { all_premium: false, premium_services: [], contact_link: '', contact_text: '' };
    const { rows } = await db.q('SELECT key, value FROM platform_settings');
    for (const r of rows) v[r.key] = r.value;
    pc = { t: Date.now(), v };
    return v;
  })().finally(() => { pcFlight = null; });
  return pcFlight;
}

const subs = new Map();
const subsFlight = new Map();
async function subscription(gid) {
  const c = subs.get(gid);
  if (c && Date.now() - c.t < TTL) return c.v;
  if (subsFlight.has(gid)) return subsFlight.get(gid);
  const p = (async () => {
    const { rows } = await db.q(
      `SELECT s.expires_at, p.name, p.features FROM subscriptions s JOIN plans p ON p.id=s.plan_id
       WHERE s.guild_id=$1 AND s.expires_at > NOW()`, [gid]);
    subs.set(gid, { t: Date.now(), v: rows[0] || null });
    return rows[0] || null;
  })().finally(() => subsFlight.delete(gid));
  subsFlight.set(gid, p);
  return p;
}

const states = new Map();
const statesFlight = new Map();
async function state(gid) {
  const c = states.get(gid);
  if (c && Date.now() - c.t < TTL) return c.v;
  if (statesFlight.has(gid)) return statesFlight.get(gid);
  const p = (async () => {
    const { rows } = await db.q('SELECT service, enabled, disabled_commands FROM service_state WHERE guild_id=$1', [gid]);
    const v = Object.fromEntries(rows.map((r) => [r.service, r]));
    states.set(gid, { t: Date.now(), v });
    return v;
  })().finally(() => statesFlight.delete(gid));
  statesFlight.set(gid, p);
  return p;
}

// صلاحية خاصة لمستخدم (من لوحة المالك): allow يفتح الخدمات المدفوعة، deny يمنعها
const grants = new Map();
const grantsFlight = new Map();
async function userOverride(userId, service) {
  if (!userId) return null;
  let c = grants.get(userId);
  if (!c || Date.now() - c.t >= TTL) {
    if (grantsFlight.has(userId)) c = await grantsFlight.get(userId);
    else {
      const p = (async () => {
        let v = null;
        try {
          const { rows } = await db.q('SELECT mode, services FROM user_grants WHERE user_id=$1 AND (expires_at IS NULL OR expires_at > NOW())', [userId]);
          v = rows[0] || null;
        } catch { v = null; }
        const entry = { t: Date.now(), v };
        grants.set(userId, entry);
        return entry;
      })().finally(() => grantsFlight.delete(userId));
      grantsFlight.set(userId, p);
      c = await p;
    }
  }
  const g = c.v;
  if (!g || !(g.services || []).some((x) => x === '*' || x === service)) return null;
  return g.mode === 'deny' ? 'deny' : 'allow';
}

// Kill switch من لوحة المالك: خدمة معطّلة على المنصة كلها (disabled_services في platform_settings)
async function isGloballyDisabled(service) {
  const p = await platform();
  return Array.isArray(p.disabled_services) && p.disabled_services.includes(service);
}

// منافسة (قرار المالك): الأساسي مجاني دايمًا — لوحة تذاكر واحدة + حماية
// أساسية (مضاد تدمير/بوتات/عمر حساب) — حتى لو الخدمة متعلمة premium في
// الداشبورد. المتقدم بس (لوحات إضافية/نقل/إحصائيات تذاكر، حجر/ذعر/قفل
// شامل/بوابة دخول/مضاد هجوم) يفضل بالاشتراك عبر { advanced: true } أو
// planTier. Kill switch المنصة وdeny الخاص بالمالك يفضلوا شغالين على الكل.
const BASIC_FREE_SERVICES = ['tickets', 'protection'];
const isBasicFree = (service) => BASIC_FREE_SERVICES.includes(service);

async function hasAccess(gid, service, userId, opts = {}) {
  if (await isGloballyDisabled(service)) return false;
  if (isBasicFree(service) && !opts.advanced) {
    return (await userOverride(userId, service)) !== 'deny';
  }
  const p = await platform();
  if (!(p.all_premium || (p.premium_services || []).includes(service))) return true;
  const [ov, s] = await Promise.all([userOverride(userId, service), subscription(gid)]);
  if (ov === 'deny') return false;
  if (ov === 'allow') return true;
  return !!s && ((s.features || []).includes('*') || s.features.includes(service));
}
const isOn = async (gid, service) => (await state(gid))[service]?.enabled !== false;

// الخدمة متاحة (مش مقفولة بالاشتراك) ومش متوقفة من الداشبورد
async function ok(gid, service, userId, opts = {}) {
  return (await hasAccess(gid, service, userId, opts)) && (await isOn(gid, service));
}

// أوامر/فروع متقدمة جوه خدمات أساسها مجاني — دي بس اللي بتتطلب اشتراك.
// فك الحجر/إيقاف الذعر/فك القفل/استرجاع الرتب/حماية البوتات أساسية (فكّ
// وإصلاح ما ينفعش يتقفل بالاشتراك)، وفتح/قفل/استلام التذكرة أساسي.
const ADVANCED_COMMANDS = {
  ticketstats: true,
  ticket: ['transfer'],
  protection: ['quarantine', 'panic', 'lockdown', 'offenses'],
};
function isAdvancedCommand(name, subcommand) {
  const rule = ADVANCED_COMMANDS[name];
  if (!rule) return false;
  if (rule === true) return true;
  return !!subcommand && rule.includes(subcommand);
}


// ===== بوابة عيلة البوتات (قرار المالك 2026-12-23) =====
// Pop مجاني دايمًا (الاشتراك ما يتطلبش منه أبدًا)؛ Rock/Jazz بالاشتراك بس؛
// Quran/Voice حسب بوابة خدمتهم (premium_services/all_premium). الأساسي زي
// ما هو من غير تغيير. تعطيل الخدمة من إدارة السيرفر (service_state) أو
// المنصة (disabled_services) يسري على العيلة كلها بما فيها Pop — المجاني
// معناه بلا اشتراك، مش بلا بوابة تعطيل (إصلاح 2026-12-30).
const FAMILY_SERVICE = { pop: 'music', rock: 'music', jazz: 'music', quran: 'quranradio', voice: 'voiceguard' };
// بوابة لكل خدمة على بوت القرآن: قفل quranradio بالاشتراك ميقفلش باقي الإسلامي
// لو خدمته هو مفتوحة. khatma ملهاش خدمة داشبورد فهي حرة زي ما كانت على الأساسي.
const COMMAND_SERVICE = { quran: 'quranradio', islamiclib: 'islamiclib', prayertimes: 'prayer', khatma: null, play: 'music', music: 'music', playlist: 'music', soundboard: 'soundboard' };
function familyGateDecision(botId, { premium = false, subFeatures = null, override = null, globallyDisabled = false, serviceEnabled = true, service: serviceOverride } = {}) {
  const service = serviceOverride !== undefined ? serviceOverride : FAMILY_SERVICE[botId];
  if (!service) return { ok: true, service: null };
  if (globallyDisabled) return { ok: false, service, reason: 'disabled' };
  if (serviceEnabled === false) return { ok: false, service, reason: 'service_disabled' };
  if (botId === 'pop') return { ok: true, service, free: true };
  if (override === 'deny') return { ok: false, service, reason: 'subscription' };
  if (override === 'allow') return { ok: true, service };
  const subscribed = Array.isArray(subFeatures) && (subFeatures.includes('*') || subFeatures.includes(service));
  if (botId === 'rock' || botId === 'jazz') return { ok: subscribed, service, reason: subscribed ? null : 'subscription' };
  if (!premium) return { ok: true, service };
  return { ok: subscribed, service, reason: subscribed ? null : 'subscription' };
}
async function familyGate(botId, gid, userId, commandName) {
  const service = commandName && commandName in COMMAND_SERVICE ? COMMAND_SERVICE[commandName] : FAMILY_SERVICE[botId];
  if (!service) return { ok: true, service: null };
  if (botId === 'pop') {
    const [gd, on] = await Promise.all([
      isGloballyDisabled(service).catch(() => false),
      isOn(gid, service).catch(() => true),
    ]);
    return familyGateDecision(botId, { globallyDisabled: gd, serviceEnabled: on, service });
  }
  const [p, sub, ov, gd, on] = await Promise.all([
    platform().catch(() => ({})), subscription(gid).catch(() => null),
    userOverride(userId, service).catch(() => null), isGloballyDisabled(service).catch(() => false),
    isOn(gid, service).catch(() => true),
  ]);
  const premium = !!(p.all_premium || (p.premium_services || []).includes(service));
  return familyGateDecision(botId, { premium, subFeatures: sub ? (sub.features || []) : null, override: ov, globallyDisabled: gd, serviceEnabled: on, service });
}

// ===== فحص الرتب الخطرة وقت المنح (دفاع مزدوج ورا فحص الداشبورد) =====
const RISKY_PERMS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageWebhooks, P.MentionEveryone];
function isRiskyRole(role, guild) {
  if (!role) return false;
  try { if (role.permissions && RISKY_PERMS.some((f) => role.permissions.has(f))) return true; } catch { /* ignore */ }
  try {
    const me = guild?.members?.me || role.guild?.members?.me;
    if (me && role.position >= me.roles.highest.position) return true;
  } catch { /* ignore */ }
  return false;
}
function isRiskyRoleId(guild, roleId) {
  if (!guild || !roleId) return false;
  const role = guild.roles?.cache?.get(String(roleId));
  if (!role) return false;
  return isRiskyRole(role, guild);
}
function assertSafeRole(guild, roleId) { return !isRiskyRoleId(guild, roleId); }
// returns true if grant should proceed; logs and returns false if risky
function guardRoleGrant(guild, roleId, context = 'role-grant') {
  if (!isRiskyRoleId(guild, roleId)) return true;
  console.warn(`[access] skipped risky ${context}: role ${roleId} in guild ${guild?.id || '?'} has dangerous permissions or is above the bot`);
  return false;
}

// ===== مستويات الخطط: 0 مجاني، 1 Go، 2 Prime، 3 MêGz =====
// مضاد التدمير مجاني؛ مضاد الهجوم الجماعي Go+؛ النسخ العميق Prime+.
const TIER_BY_PLAN = { go: 1, prime: 2, 'mêgz': 3, megz: 3 };
async function planTier(gid, service) {
  const p = await platform();
  if (p.all_premium) return 3;
  void service; // محجوز لتمييز الخدمة مستقبلًا
  const s = await subscription(gid).catch(() => null);
  if (!s) return 0;
  return TIER_BY_PLAN[String(s.name || '').trim().toLowerCase()] ?? 1; // خطة مدفوعة غير معروفة = Go على الأقل
}
const tierName = (t) => ['المجانية', 'Go', 'Prime', 'MêGz'][t] || 'المجانية';

const dashboardUrl = (gid) => (process.env.DASHBOARD_URL ? `${process.env.DASHBOARD_URL.replace(/\/+$/, '')}/dashboard/${gid}/subscription` : '');

// إبطال الكاش فوريًا عند وصول pg_notify على قناة megz_config (الداشبورد
// بيبعتها عند كل حفظ): من غيرها التعديل بيظهر خلال حتى 5 دقايق (TTL).
// gid معروف = نمسح اشتراك/حالة السيرفر ده + إعدادات المنصة؛ grants بتتمسح
// كلها (مفتاحها مستخدم مش سيرفر، وإعادة قراءتها رخيصة).
function invalidate(gid) {
  pc = { t: 0, v: null };
  grants.clear();
  if (gid) { subs.delete(String(gid)); states.delete(String(gid)); }
  else { subs.clear(); states.clear(); }
}

// مالك البوت: notify_user_id من لوحة المالك أو مالك تطبيق ديسكورد نفسه
// (نفس مصدرين zownerentrance). أوامره ما تتقفلش بالاشتراك.
let appOwners = null;
async function isBotOwner(client, userId) {
  if (!userId) return false;
  try {
    const p = await platform();
    if (p.notify_user_id && String(p.notify_user_id) === String(userId)) return true;
  } catch { /* تجاهل */ }
  try {
    if (client && appOwners === null) {
      const app = client.application?.owner ? client.application : await client.application?.fetch?.();
      const o = app?.owner;
      const set = new Set();
      if (o?.members) for (const m of o.members.values()) set.add(String(m.user ? m.user.id : m.id));
      else if (o?.id) set.add(String(o.id));
      if (set.size) appOwners = set;
    }
    return !!appOwners?.has(String(userId));
  } catch { return false; }
}

module.exports = { BASIC_FREE_SERVICES, isBasicFree, ADVANCED_COMMANDS, isAdvancedCommand, FAMILY_SERVICE, COMMAND_SERVICE, familyGateDecision, familyGate, planTier, tierName, userOverride, LABELS, CATEGORY_FEATURE, COMMAND_FEATURE, PREMIUM_EXEMPT_PATHS, PREMIUM_EXEMPT_COMMANDS, featureForCommand, platform, subscription, state, hasAccess, isOn, ok, dashboardUrl, isGloballyDisabled, isRiskyRole, isRiskyRoleId, assertSafeRole, guardRoleGrant, invalidate, isBotOwner };
