// إعدادات محرر كارت الترحيب الحر (ITEM 11) — وحدة نقية: تنضيف/تطبيع الإعدادات + اختيار وضع الرسم + تعبئة القوالب.
// الحقول الجديدة بتتضاف على config خدمة welcome بنفس أسلوب الـ schema الحالي (مفاتيح مسطحة).
// أي قيمة غلط بتترجع لافتراضي آمن، والرسم الحر نفسه لو مش مفعّل أو ناقص بنرجع للقوالب (fallback في welcomeRender).

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (c, d) => (HEX.test(c || '') ? c : d);
const POSITIONS = ['center', 'top', 'bottom', 'left', 'right'];
const SHAPES = ['circle', 'square'];
const BG_MODES = ['gradient', 'color', 'image']; // image = image_bg/image_bg_file الحالية

const clampMin = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.floor(n))) : d;
};

// بيبني كائن الإعدادات الحر المطبّع من config الترحيب الخام (w).
// enabled=false معناها: المحرر الحر مش مفعّل → استخدم القوالب/الكلاسيك زي ما هي.
function normalizeFreeConfig(w = {}) {
  const enabled = w.card_free_enabled === true;
  const bgMode = BG_MODES.includes(w.card_bg_mode) ? w.card_bg_mode : 'gradient';
  return {
    enabled,
    bg_mode: bgMode,
    bg_color: hex(w.card_bg_color, '#12082e'),
    bg_color2: hex(w.card_bg_color2, '#2a1470'),
    title: String(w.card_title ?? w.image_title ?? 'أهلاً بك في {serverName}').slice(0, 120),
    subtitle: String(w.card_subtitle ?? w.image_subtitle ?? 'أنت العضو رقم {memberNumber}').slice(0, 200),
    avatar_shape: SHAPES.includes(w.card_avatar_shape) ? w.card_avatar_shape : (SHAPES.includes(w.image_shape) ? w.image_shape : 'circle'),
    accent_color: hex(w.card_accent_color, hex(w.image_accent, '#7c5cff')),
    text_color: hex(w.card_text_color, hex(w.image_text_color, '#ffffff')),
    border: w.card_border !== false, // افتراضي: فيه إطار
    text_position: POSITIONS.includes(w.card_text_position) ? w.card_text_position : 'center',
    show_avatar: w.card_show_avatar !== undefined ? w.card_show_avatar !== false : w.image_avatar !== false,
  };
}

// اختيار وضع الرسم: 'free' لو المحرر الحر مفعّل، وإلا 'template' لو فيه قالب صالح، وإلا 'classic'.
// isTemplateFn بتتحق من رقم القالب (من welcomeRender) عشان الوحدة دي تفضل نقية.
function pickRenderMode(w = {}, isTemplateFn) {
  if (normalizeFreeConfig(w).enabled) return 'free';
  if (typeof isTemplateFn === 'function' && isTemplateFn(w.image_template)) return 'template';
  return 'classic';
}

// تعبئة قوالب نص الكارت: {memberNumber} هو عدّاد الانضمام التراكمي (ما بينقصش أبدًا)،
// وبقية المتغيرات نفس متغيرات رسائل الترحيب ({userName} {serverName} {memberCount} …).
// بيدعم {name} و [name] زي src/message.js بالظبط.
function fillCardText(text, vars = {}) {
  return String(text ?? '').replace(/\[(\w+)\]|\{(\w+)\}/g, (m, a, b) => {
    const k = a || b;
    return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m;
  });
}

// مدة الحذف التلقائي بالدقائق (0 = مقفول). سقف 7 أيام عشان مؤقّت واحد ما يعيشش للأبد.
const autoDeleteMinutes = (v) => clampMin(v, 0, 10080, 0);

// بيجدول حذف رسالة بعد X دقيقة. بيرجع true لو اتجدول. timerFn قابل للحقن للتجربة.
function scheduleAutoDelete(msg, minutes, timerFn = setTimeout) {
  const mins = autoDeleteMinutes(minutes);
  if (!mins || !msg || typeof msg.delete !== 'function') return false;
  const t = timerFn(() => { msg.delete().catch(() => {}); }, mins * 60000);
  if (t && typeof t.unref === 'function') t.unref();
  return true;
}

module.exports = { normalizeFreeConfig, pickRenderMode, fillCardText, autoDeleteMinutes, scheduleAutoDelete, POSITIONS, SHAPES, BG_MODES };
