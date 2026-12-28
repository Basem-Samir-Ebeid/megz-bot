// 👑 عيلة MeGz: نفس الكود، الدور من البيئة.
// BOT_ID: main | pop | rock | jazz | quran | voice (الافتراضي main)
// BOT_ROLE: main | music | quran | voice (بيتشتق من BOT_ID لو مش مضبوط)
// كل بوت عيلة: مجلد نسخة لوحده + .env لوحده (توكنه) + نفس DATABASE_URL.
// الهدف: مفيش تعارض صوت — القرآن شغال 24/7، حارس الصوت شغال دايمًا،
// والموسيقى في 3 بوتات زيادة، وكل واحد في روم مختلفة في نفس الوقت.
const IDS = ['main', 'pop', 'rock', 'jazz', 'quran', 'voice'];
const NAMES = {
  main: 'MeGz', pop: 'MeGz Pop', rock: 'MeGz Rock',
  jazz: 'MeGz Jazz', quran: 'MeGz Islamic', voice: 'MeGz Voice',
};
function roleOfId(id) {
  if (id === 'quran') return 'quran';
  if (id === 'voice') return 'voice';
  if (['pop', 'rock', 'jazz'].includes(id)) return 'music';
  return 'main';
}
// الاسم المعروض للمستخدم: دور quran اسمه MeGz Islamic دايمًا (الاسم التقني
// للدور/الـ id يفضل quran). أي اسم قديم محفوظ (MeGz Quran في .env أو في
// bot_family_status من نبضة قديمة) بيتصلّح وقت العرض بدل ما يظهر للمستخدم.
function displayName(id, storedName) {
  if (id === 'quran') return NAMES.quran;
  return String(storedName || NAMES[id] || id || 'MeGz');
}
function identity(env = process.env) {
  let id = String(env.BOT_ID || '').trim().toLowerCase();
  const roleEnv = String(env.BOT_ROLE || '').trim().toLowerCase();
  if (!IDS.includes(id)) id = IDS.includes(roleEnv) ? roleEnv : (roleEnv === 'music' ? 'pop' : 'main');
  const role = ['main', 'music', 'quran', 'voice'].includes(roleEnv) ? roleEnv : roleOfId(id);
  const rawName = String(env.BOT_NAME || '').trim();
  const name = id === 'quran' && (!rawName || /quran/i.test(rawName)) ? NAMES.quran : (rawName || NAMES[id] || 'MeGz');
  return { id, role, name };
}
const me = identity();

// ملفات الأوامر لكل دور (null = الكل ما عدا المستبعد).
const COMMAND_FILES = {
  // كل الخدمات الإسلامية على MeGz Islamic (قرار المالك 2026-12-27)
  main: { only: null, except: ['quran.js', 'islamiclib.js', 'khatma.js', 'prayertimes.js'] },
  music: { only: ['music.js', 'playlist.js', 'soundboard.js', 'utility.js'], except: [] },
  quran: { only: ['quran.js', 'islamiclib.js', 'khatma.js', 'prayertimes.js', 'utility.js'], except: [] },
  voice: { only: ['utility.js'], except: [] },
};
// جوه utility.js العيلة بتاخد help/ping بس.
const COMMAND_NAMES = {
  main: null,
  music: ['play', 'music', 'playlist', 'soundboard', 'help', 'ping'],
  quran: ['quran', 'islamiclib', 'khatma', 'prayertimes', 'help', 'ping'],
  voice: ['help', 'ping'],
};
// ملفات الأحداث لكل دور.
const EVENT_FILES = {
  main: { only: null, except: ['voiceguard.js', 'islamiclib.js', 'khatma.js', 'occasions.js', 'prayerplus.js', 'quiz.js', 'contest.js'] }, // الحارس لـVoice والإسلامي لـMeGz Islamic
  // health.js لكل العيلة: كل بوت بيكتب صحته (أوامره/آخر خطأ) في صفّه بـ bot_family_status
  music: { only: ['interactionCreate.js', 'ready.js', 'health.js', 'zbridge.js', 'zlocalize.js'], except: [] },
  quran: { only: ['interactionCreate.js', 'ready.js', 'health.js', 'zbridge.js', 'zlocalize.js', 'islamiclib.js', 'khatma.js', 'occasions.js', 'prayerplus.js', 'quiz.js', 'contest.js'], except: [] },
  voice: { only: ['voiceguard.js', 'interactionCreate.js', 'ready.js', 'health.js', 'zbridge.js', 'zlocalize.js'], except: [] },
};
// ملفات src/features (هاندلرز الجسر): الأساسي الكل ما عدا المصحف (على MeGz Islamic)،
// وبوت MeGz Islamic المصحف بس. الموسيقى عبر musicControl.
const FEATURE_FILES = {
  main: { only: null, except: ['mushaf.js'] },
  music: { only: [], except: [] },
  quran: { only: ['mushaf.js'], except: [] },
  voice: { only: [], except: [] },
};

function fileAllowed(spec, file) {
  if (!spec) return true;
  if (spec.only) return spec.only.includes(file);
  return !(spec.except || []).includes(file);
}
function commandFileAllowed(role, file) { return fileAllowed(COMMAND_FILES[role], file); }
function eventFileAllowed(role, file) { return fileAllowed(EVENT_FILES[role], file); }
function commandNameAllowed(role, name) {
  const names = COMMAND_NAMES[role];
  return !names || names.includes(name);
}
function featureFileAllowed(role, file) { return fileAllowed(FEATURE_FILES[role], file); }

// توجيه أوامر الداشبورد (bot_commands): payload.target_bot بيحدد المستلم،
// وغيابه = main (توافق رجعي مع كل الأوامر القديمة).
function targetOf(cmd) {
  const t = String(cmd?.payload?.target_bot || cmd?.payload?.target_role || 'main').trim().toLowerCase();
  return IDS.includes(t) ? t : 'main';
}
function isMine(cmd, id = me.id) { return targetOf(cmd) === id; }

module.exports = {
  IDS, NAMES, me, identity, roleOfId, displayName,
  commandFileAllowed, eventFileAllowed, commandNameAllowed, featureFileAllowed,
  targetOf, isMine,
};
