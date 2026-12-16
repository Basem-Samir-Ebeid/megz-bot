// 🎙️ حارس الصوت — منطق نقي: كشف ألفاظ + درجات إجراء + استثناءات.
// بلا Discord وبلا شبكة، عشان يتختبر محليًا. التنفيذ الفعلي في events/voiceguard.js.
const { findBanned } = require('./arabicFilter');

// ألفاظ افتراضية (عربي/إنجليزي) — الأدمن يضيف/يعدّل من الداشبورد (extra_words).
const DEFAULT_WORDS = [
  'كلب', 'حمار', 'غبي', 'وسخ', 'قذر', 'حقير', 'خنزير', 'ابن الكلب', 'ابن وسخه',
  'يلعن', 'لعنك', 'تفو عليك', 'اخرس', 'اسكت يا', 'يا حيوان', 'يا بهيمه',
  'fuck you', 'fuck off', 'bitch', 'asshole', 'bastard', 'idiot', 'stupid',
  'shut up', 'son of a bitch', 'motherfucker', 'dickhead',
];
// إهانات شديدة: طرد فوري لو الأدمن مفعّل severe_kick.
const SEVERE_WORDS = ['ابن الكلب', 'ابن وسخه', 'يلعن ابوك', 'يلعن امك', 'motherfucker', 'son of a bitch', 'fuck you'];

const DEFAULTS = {
  enabled: false, channel: null, log_channel: null,
  warn_first: true,          // تحذير قبل الطرد (افتراضي آمن ضد خطأ النسخ)
  strikes_to_kick: 2,        // عدد المخالفات قبل الطرد
  severe_kick: false,        // طرد فوري للإهانة الشديدة
  exempt_roles: [], exempt_admins: true,
  extra_words: '',           // ألفاظ إضافية مفصولة بفواصل/أسطر
  notice: true,              // تنبيه الأعضاء أن الروم مراقب
};

function wordList(cfg) {
  const extra = String(cfg?.extra_words || '').split(/[\n,،]/).map((s) => s.trim()).filter(Boolean);
  return [...DEFAULT_WORDS, ...extra];
}

// كشف: يرجع { word, severe } أو null.
function detect(text, cfg) {
  if (!text || String(text).trim().length < 2) return null;
  const severe = findBanned(text, SEVERE_WORDS);
  if (severe) return { word: severe, severe: true };
  const word = findBanned(text, wordList(cfg));
  return word ? { word, severe: false } : null;
}

// هل العضو مستثنى؟ member: { id, bot, isOwner, isAdmin, roleIds }
function isExempt(member, cfg) {
  if (!member || member.bot) return true;
  if (member.isOwner) return true;
  if (cfg?.exempt_admins !== false && member.isAdmin) return true;
  const exempt = new Set((cfg?.exempt_roles || []).map(String));
  return (member.roleIds || []).some((r) => exempt.has(String(r)));
}

// قرار الإجراء: strikes = مخالفات سابقة للعضو (في النافذة). يرجع 'warn'|'kick'|'none'.
function decide({ detection, strikes = 0, cfg }) {
  if (!detection) return 'none';
  const c = { ...DEFAULTS, ...(cfg || {}) };
  if (detection.severe && c.severe_kick) return 'kick';
  if (!c.warn_first) return 'kick';
  return strikes + 1 >= Math.max(1, c.strikes_to_kick) ? 'kick' : 'warn';
}

// WAV من PCM 16-bit (لإرسال المقطع لـ Gemini) — بلا تسجيل دائم، ذاكرة فقط.
function pcmToWav(pcm, sampleRate = 48000, channels = 2) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8); header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

module.exports = { DEFAULTS, DEFAULT_WORDS, SEVERE_WORDS, wordList, detect, isExempt, decide, pcmToWav };
