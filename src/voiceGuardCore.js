// 🎙️ حارس الصوت — منطق نقي: كشف ألفاظ + درجات إجراء + استثناءات.
// بلا Discord وبلا شبكة، عشان يتختبر محليًا. التنفيذ الفعلي في events/voiceguard.js.
const { findBanned } = require('./arabicFilter');

// ألفاظ افتراضية (عربي/إنجليزي) — الأدمن يضيف/يعدّل من الداشبورد (extra_words).
const DEFAULT_WORDS = [
  'كلب', 'حمار', 'غبي', 'وسخ', 'قذر', 'حقير', 'خنزير', 'ابن الكلب', 'ابن وسخه',
  'يلعن', 'لعنك', 'تفو عليك', 'اخرس', 'اسكت يا', 'يا حيوان', 'يا بهيمه',
  // شتائم مصرية صريحة كلمات مفردة (كانت بتتفوت لو اتقالت لوحدها بره عبارة إضافية)
  'كسمك', 'متناك', 'شرموط', 'خول', 'ابن المتناكه', 'كس امك',
  'fuck you', 'fuck off', 'bitch', 'asshole', 'bastard', 'idiot', 'stupid',
  'shut up', 'son of a bitch', 'motherfucker', 'dickhead',
];
// إهانات شديدة: عقوبة فورية لو الأدمن مفعّل severe_kick.
const SEVERE_WORDS = ['ابن الكلب', 'ابن وسخه', 'يلعن ابوك', 'يلعن امك', 'كسمك', 'كس امك', 'ابن المتناكه', 'متناك', 'شرموط', 'motherfucker', 'son of a bitch', 'fuck you'];

const DEFAULTS = {
  enabled: false, channel: null, log_channel: null,
  mode: 'single',            // single = روم واحدة محددة | all = كل الرومات (تنقّل للأكثر نشاطًا)
  exempt_channels: [],       // رومات صوتية مستثناة من وضع «كل الرومات»
  min_dwell_seconds: 120,    // مهلة بقاء دنيا في الروم قبل التنقل (ضد التنقل العصبي)
  warn_first: true,          // تحذير قبل العقوبة (افتراضي آمن ضد خطأ النسخ)
  strikes_to_kick: 2,        // عدد المخالفات قبل العقوبة
  severe_kick: false,        // عقوبة فورية للإهانة الشديدة (نفس نوع العقوبة المختار)
  punishment: 'kick',        // kick = طرد (الافتراضي كما كان) | timeout = كتم مؤقت | voice_mute = كتم صوتي في الروم
  timeout_minutes: 60,       // مدة الكتم بالدقائق (timeout وكتم صوتي) — حد ديسكورد للـtimeout: 28 يومًا
  fallback_to_kick: false,   // لو العقوبة المختارة تعذرت (صلاحيات/رولات): اطرد بدلها — اختيار صريح فقط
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

// نوع العقوبة المختار — أي قيمة غير معروفة ترجع للطرد (السلوك القديم).
const PUNISHMENTS = ['kick', 'timeout', 'voice_mute'];
function punishmentAction(cfg) {
  const p = String(cfg?.punishment || 'kick');
  return PUNISHMENTS.includes(p) ? p : 'kick';
}

// مدة الكتم بالدقائق محصورة في حدود ديسكورد: من دقيقة حتى 28 يومًا (40320 دقيقة).
const MAX_TIMEOUT_MINUTES = 28 * 24 * 60;
function clampTimeoutMinutes(cfg) {
  const n = Math.round(Number(cfg?.timeout_minutes));
  if (!Number.isFinite(n)) return DEFAULTS.timeout_minutes;
  return Math.min(MAX_TIMEOUT_MINUTES, Math.max(1, n));
}

// وصف عربي للمدة: «60 دقيقة» / «ساعتين» / «3 أيام» بشكل تقريبي مقروء.
function formatDuration(minutes) {
  const m = clampTimeoutMinutes({ timeout_minutes: minutes });
  if (m < 60) return `${m} دقيقة`;
  if (m < 60 * 24) { const h = m / 60; return `${Number.isInteger(h) ? h : h.toFixed(1)} ساعة`; }
  const d = m / (60 * 24); return `${Number.isInteger(d) ? d : d.toFixed(1)} يوم`;
}

// قرار الإجراء: strikes = مخالفات سابقة للعضو (في النافذة).
// يرجع 'warn'|'kick'|'timeout'|'voice_mute'|'none'.
function decide({ detection, strikes = 0, cfg }) {
  if (!detection) return 'none';
  const c = { ...DEFAULTS, ...(cfg || {}) };
  const punish = punishmentAction(c);
  if (detection.severe && c.severe_kick) return punish;
  if (!c.warn_first) return punish;
  return strikes + 1 >= Math.max(1, c.strikes_to_kick) ? punish : 'warn';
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

// تصغير PCM ستيريو 48kHz إلى مونو 16kHz قبل الإرسال لـ Gemini:
// مقطع 15 ثانية ستيريو = ~2.9MB ‏(base64 ~3.8MB) وجسم ضخم كهذا على شبكة عمل
// قد يُقطع في الطريق (fetch failed)؛ المونو 16k يكفي تمامًا للنسخ ويساوي سدس الحجم.
function downmixMono16k(pcm) {
  const frameBytes = 4; // عينة ستيريو 16-bit = 2 قناة × 2 بايت
  const frames = Math.floor(pcm.length / frameBytes);
  const outFrames = Math.floor(frames / 3); // 48k -> 16k
  const out = Buffer.alloc(outFrames * 2);
  for (let i = 0; i < outFrames; i++) {
    // متوسط 3 إطارات ستيريو (6 عينات) = عينة مونو واحدة عند 16kHz.
    let sum = 0;
    for (let j = 0; j < 3; j++) {
      const off = (i * 3 + j) * frameBytes;
      sum += pcm.readInt16LE(off) + pcm.readInt16LE(off + 2);
    }
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sum / 6))), i * 2);
  }
  return out;
}

// قصّ الصمت من أول/آخر PCM مونو 16-bit قبل النسخ: النوافذ المتداخلة فيها
// صمت انتظار، وحذفه يصغّر الطلب ويسرّع Gemini من غير ما يمس الكلام نفسه.
// threshold محافظ (ضوضاء خفيفة)، مع إبقاء هامش صغير حول الكلام عشان أول/آخر حرف ما يتقصش.
function trimSilenceMono(pcm, sampleRate = 16000, threshold = 350, padMs = 120) {
  if (!pcm || pcm.length < 2) return pcm || Buffer.alloc(0);
  const samples = Math.floor(pcm.length / 2);
  let first = -1; let last = -1;
  for (let i = 0; i < samples; i++) {
    if (Math.abs(pcm.readInt16LE(i * 2)) >= threshold) { if (first < 0) first = i; last = i; }
  }
  if (first < 0) return Buffer.alloc(0); // صمت كامل: لا طلب نسخ أصلًا
  const pad = Math.round(sampleRate * padMs / 1000);
  const start = Math.max(0, first - pad);
  const end = Math.min(samples, last + 1 + pad);
  return pcm.subarray(start * 2, end * 2);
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

module.exports = { DEFAULTS, DEFAULT_WORDS, SEVERE_WORDS, PUNISHMENTS, MAX_TIMEOUT_MINUTES, wordList, detect, isExempt, decide, punishmentAction, clampTimeoutMinutes, formatDuration, pcmToWav, downmixMono16k, trimSilenceMono, pickRoom };
