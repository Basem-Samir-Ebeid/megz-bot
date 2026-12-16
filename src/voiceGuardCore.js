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
  mode: 'single',            // single = روم واحدة محددة | all = كل الرومات (تنقّل للأكثر نشاطًا)
  exempt_channels: [],       // رومات صوتية مستثناة من وضع «كل الرومات»
  min_dwell_seconds: 120,    // مهلة بقاء دنيا في الروم قبل التنقل (ضد التنقل العصبي)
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

// اختيار روم المراقبة في وضع «كل الرومات».
// حقيقة Discord: اتصال صوتي واحد فقط لكل سيرفر، فالمراقبة متنقّلة لا متزامنة:
// البوت يقعد في روم واحدة في كل لحظة ويتنقل للأكثر نشاطًا.
// rooms: [{ id, members, lastActivity }] — members = أعضاء غير بوتات،
// lastActivity = آخر نشاط صوتي معروف (ms epoch) أو 0.
// currentId/joinedAt: الروم الحالية ووقت دخولها. يرجع id الروم المطلوبة أو null (اخرج/استنى).
function pickRoom(rooms, cfg, currentId, joinedAt, now) {
  const c = { ...DEFAULTS, ...(cfg || {}) };
  const exempt = new Set((c.exempt_channels || []).map(String));
  const candidates = (rooms || [])
    .filter((r) => r && r.id && !exempt.has(String(r.id)) && (r.members || 0) > 0)
    .sort((a, b) => (b.members - a.members) || ((b.lastActivity || 0) - (a.lastActivity || 0)));
  if (!candidates.length) return null;
  const best = candidates[0];
  const current = candidates.find((r) => String(r.id) === String(currentId));
  if (!current) return best.id; // مش قاعد في روم صالحة (فاضية/مستثناة/مش موجودة): روح للأفضل فورًا
  if (String(best.id) === String(current.id)) return current.id;
  // مهلة البقاء الدنيا: ما نتنقلش قبل ما تعدي، عشان ما نبقاش بنتنطط بين الرومات.
  const dwellMs = Math.max(0, Number(c.min_dwell_seconds) || 0) * 1000;
  if (joinedAt && now - joinedAt < dwellMs) return current.id;
  // بعد المهلة: نتنقل بس لو الروم التانية أنشط فعلًا (أعضاء أكتر، أو نفس العدد ونشاط أحدث بفرق واضح).
  if (best.members > current.members) return best.id;
  if (best.members === current.members && (best.lastActivity || 0) > (current.lastActivity || 0) + 60000) return best.id;
  return current.id;
}

module.exports = { DEFAULTS, DEFAULT_WORDS, SEVERE_WORDS, wordList, detect, isExempt, decide, pcmToWav, pickRoom };
