// لهجة رسائل البوت لكل سيرفر: الإعداد بيتكتب من الداشبورد في service_config
// (service='language', config JSON) تحت مفتاح "dialect" — وده المصدر الأساسي.
// البدائل القديمة (service='settings' وبعده guild_settings) لسه شغالة كـ fallback.
// القيم: masri (الافتراضي) | khaliji | shami | fusha — أي قيمة تانية بترجع masri.
// ملحوظة: النصوص المخصصة اللي صاحب السيرفر كاتبها بنفسه (قوالب الترحيب/الترقية)
// مش بتتترجم أبدًا — اللهجة بتتطبق على رسائل البوت الافتراضية بس.
const cfg = require('./config');
const db = require('./db');

const DIALECTS = ['masri', 'khaliji', 'shami', 'fusha'];

const STRINGS = {
  masri: {
    welcomeTitle: '👋 عضو جديد',
    welcomeDesc: 'أهلاً {user} في **{serverName}**! 🎉\nإنت العضو رقم **{memberCount}**',
    leaveTitle: '👋 مغادرة',
    leaveDesc: '**{userName}** ساب السيرفر 😢',
    levelUp: '🎉 {user} وصلت للفل **{level}**!',
    voiceLevelUp: '🎙️ {user} وصلت للفل الصوتي **{level}**!',
    levelUpCardTitle: '🎉 ترقية جديدة!',
    levelUpCardSub: 'وصل للمستوى {level}',
    voiceLevelUpCardSub: 'وصل للمستوى الصوتي {level}',
    achievementTitle: '🏅 أوسمة جديدة',
    achievementCardTitle: '🏅 إنجاز جديد!',
    highlightsTitle: '🌟 نجوم الأسبوع اللي فات',
    announcementAuthor: 'إدارة M̷e̷G̷z̷ الرسمية',
    announcementFooter: 'إعلانات إدارة M̷e̷G̷z̷',
  },
  khaliji: {
    welcomeTitle: '👋 عضو جديد',
    welcomeDesc: 'هلا والله {user} في **{serverName}**! 🎉\nأنت العضو رقم **{memberCount}**',
    leaveTitle: '👋 مغادرة',
    leaveDesc: '**{userName}** غادر السيرفر 😢',
    levelUp: '🎉 {user} وصلت للمستوى **{level}**، كفو عليك!',
    voiceLevelUp: '🎙️ {user} وصلت للمستوى الصوتي **{level}**، كفو عليك!',
    levelUpCardTitle: '🎉 ترقية جديدة!',
    levelUpCardSub: 'وصل للمستوى {level}',
    voiceLevelUpCardSub: 'وصل للمستوى الصوتي {level}',
    achievementTitle: '🏅 أوسمة جديدة',
    achievementCardTitle: '🏅 إنجاز جديد!',
    highlightsTitle: '🌟 نجوم الأسبوع الماضي',
    announcementAuthor: 'إدارة M̷e̷G̷z̷ الرسمية',
    announcementFooter: 'إعلانات إدارة M̷e̷G̷z̷',
  },
  shami: {
    welcomeTitle: '👋 عضو جديد',
    welcomeDesc: 'أهلاً وسهلاً {user} بـ**{serverName}**! 🎉\nإنت العضو رقم **{memberCount}**',
    leaveTitle: '👋 مغادرة',
    leaveDesc: '**{userName}** ترك السيرفر 😢',
    levelUp: '🎉 {user} وصلت للمستوى **{level}**، يعطيك العافية!',
    voiceLevelUp: '🎙️ {user} وصلت للمستوى الصوتي **{level}**، يعطيك العافية!',
    levelUpCardTitle: '🎉 ترقية جديدة!',
    levelUpCardSub: 'وصل للمستوى {level}',
    voiceLevelUpCardSub: 'وصل للمستوى الصوتي {level}',
    achievementTitle: '🏅 أوسمة جديدة',
    achievementCardTitle: '🏅 إنجاز جديد!',
    highlightsTitle: '🌟 نجوم الأسبوع الماضي',
    announcementAuthor: 'إدارة M̷e̷G̷z̷ الرسمية',
    announcementFooter: 'إعلانات إدارة M̷e̷G̷z̷',
  },
  fusha: {
    welcomeTitle: '👋 عضو جديد',
    welcomeDesc: 'مرحباً بك {user} في **{serverName}**! 🎉\nأنت العضو رقم **{memberCount}**',
    leaveTitle: '👋 مغادرة',
    leaveDesc: 'غادر **{userName}** الخادم 😢',
    levelUp: '🎉 {user} لقد وصلت إلى المستوى **{level}**!',
    voiceLevelUp: '🎙️ {user} لقد وصلت إلى المستوى الصوتي **{level}**!',
    levelUpCardTitle: '🎉 ترقية جديدة!',
    levelUpCardSub: 'وصل إلى المستوى {level}',
    voiceLevelUpCardSub: 'وصل إلى المستوى الصوتي {level}',
    achievementTitle: '🏅 أوسمة جديدة',
    achievementCardTitle: '🏅 إنجاز جديد!',
    highlightsTitle: '🌟 نجوم الأسبوع الماضي',
    announcementAuthor: 'إدارة M̷e̷G̷z̷ الرسمية',
    announcementFooter: 'إعلانات إدارة M̷e̷G̷z̷',
  },
};

function normalize(v) {
  const d = String(v || '').trim().toLowerCase();
  return DIALECTS.includes(d) ? d : 'masri';
}

// بيقرأ لهجة السيرفر: الأول من service='language' (اللي الداشبورد بيكتب فيه
// فعليًا)، ولو مش موجودة بيبص على إعدادات settings القديمة (JSON)، وبعدها
// عمود dialect في guild_settings، وبعدين الافتراضي.
// ملحوظة: مفيش DEFAULTS.language في config.js قصدًا — لو كان فيه dialect افتراضي
// كان هيغطي على البدائل دايمًا. من غير صف language بيرجع {} فالبدائل بتشتغل.
async function forGuild(gid) {
  try {
    const l = await cfg.get(gid, 'language');
    if (l && l.dialect) return normalize(l.dialect);
  } catch { /* نكمل للبديل */ }
  try {
    const s = await cfg.get(gid, 'settings');
    if (s && s.dialect) return normalize(s.dialect);
  } catch { /* نكمل للبديل */ }
  try {
    const row = await db.getSettings(gid);
    const v = row && (row.dialect || (row.settings && row.settings.dialect));
    if (v) return normalize(v);
  } catch { /* الافتراضي تحت */ }
  return 'masri';
}

function t(dialect, key, vars = {}) {
  const table = STRINGS[normalize(dialect)] || STRINGS.masri;
  const raw = table[key] != null ? table[key] : (STRINGS.masri[key] || key);
  return String(raw).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

module.exports = { DIALECTS, STRINGS, normalize, forGuild, t };
