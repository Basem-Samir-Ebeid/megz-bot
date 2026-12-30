// حالة صحة البوت الحالي (كل عملية = بوت عيلة واحد): آخر خطأ وخطأ نشر الأوامر.
// مصدر واحد مشترك: heartbeat بيكتبها في bot_family_status كل دقيقة، و
// events/health.js بيكتبها مع عدد الأوامر المسجّلة عند ديسكورد. قبل كده
// الالتقاط كان جوه health.js اللي بيتحمّل للأساسي بس، فصفحة الصحة كانت
// بتعرض أخطاء وعدد أوامر الأساسي مهما كان البوت المختار في الداشبورد.

// أعمدة الصحة — نفس أسماء وأنواع أعمدة bot_status بالظبط عشان الداشبورد
// يقرأ صف bot_family_status بنفس منطق قراءة bot_status.
const HEALTH_COLUMNS = [
  'cmd_expected INTEGER', // أوامر محمّلة في الكود لهذا البوت (client.commands.size)
  'cmd_global INTEGER', // مسجّلة عند ديسكورد (نطاق عام)
  'cmd_guild INTEGER', // مسجّلة عند ديسكورد (نطاق سيرفر GUILD_ID)
  'cmd_scope TEXT', // global | guild
  'cmd_error TEXT', // آخر خطأ نشر/قراءة أوامر
  'cmd_checked_at TIMESTAMPTZ', // آخر فحص للأوامر المسجّلة
  'last_error TEXT', // آخر خطأ لهذا البوت في التشغيل الحالي
  'last_error_at TIMESTAMPTZ',
];

// DDL idempotent لأي جدول صحة (bot_family_status / bot_status).
function healthColumnDdl(table) {
  return HEALTH_COLUMNS.map((c) => `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${c}`);
}

let lastError = null;
let lastErrorAt = null;
let cmdError = null;
let dirty = false;

function formatArgs(args) {
  return args
    .map((x) => (x instanceof Error ? (x.message || String(x)) : typeof x === 'string' ? x : JSON.stringify(x)))
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 400);
}

function note(message) {
  const m = String(message || '').replace(/\s+/g, ' ').slice(0, 400);
  if (!m) return;
  // فشل/توقّف نشر الأوامر (ready.js) يظهر كخطأ أوامر صريح في صفحة الصحة
  if (m.includes('فشل نشر الأوامر') || m.includes('نشر الأوامر متوقف')) cmdError = m;
  // تحذيرات الإهمال (DeprecationWarning) مش أخطاء تشغيل
  if (m.includes('DeprecationWarning')) return;
  lastError = m;
  lastErrorAt = new Date();
  dirty = true;
}

function noteConsoleError(...args) {
  try { note(formatArgs(args)); } catch { /* الالتقاط ما يوقعش اللي بينادي */ }
}

// أخطاء errors.report (فيه مسارات بتبلّغ من غير console.error زي loader).
// أخطاء قاعدة البيانات العابرة بتتفلتر في errors.js قبل ما توصل هنا.
function noteReportedError(where, error) {
  try { note(`${where}: ${error?.message || error}`); } catch { /* */ }
}

function setCmdError(message) {
  if (!cmdError && message) cmdError = String(message).slice(0, 400);
}

// بنلقط آخر console.error (من غير ما نغيّر سلوكها) عشان تظهر في الداشبورد.
// idempotent: تركيبها مرتين (errors + heartbeat) ما يكررش الالتقاط.
let rawConsoleError = null;
function installConsoleCapture() {
  if (console.error.__megzHealthCapture) return;
  const orig = console.error.bind(console);
  rawConsoleError = orig;
  const wrapped = (...a) => { noteConsoleError(...a); orig(...a); };
  wrapped.__megzHealthCapture = true;
  console.error = wrapped;
}
// لوج من غير التقاط (فشل فحص الصحة نفسه ما يبقاش «آخر خطأ» ويعمل حلقة إعادة فحص)
function rawError(...args) {
  (rawConsoleError || console.error)(...args);
}

function get() {
  return { lastError, lastErrorAt, cmdError, dirty };
}
function markClean() { dirty = false; }
function _resetForTest() {
  lastError = null; lastErrorAt = null; cmdError = null; dirty = false;
}

module.exports = {
  HEALTH_COLUMNS, healthColumnDdl,
  noteConsoleError, noteReportedError, setCmdError,
  installConsoleCapture, rawError, get, markClean, _resetForTest,
};
