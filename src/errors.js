// بيبعت الأخطاء المهمة لروم خطأ في ديسكورد عن طريق Webhook (اختياري) وبيسجلها
// في جدول error_log المشترك عشان تظهر في لوحة الأدمن (التنبيهات وتشغيل البوت).
// اضبط ERROR_WEBHOOK_URL في Environment Variables للويب هوك؛ التسجيل في القاعدة
// شغال بـ DATABASE_URL اللي البوت بيستخدمه أصلًا.
const healthState = require('./healthState');
// التقاط console.error من بدري (errors بيتحمّل قبل أي حدث) عشان آخر خطأ
// لكل بوت عيلة يوصل bot_family_status عن طريق heartbeat/health.
healthState.installConsoleCapture();
const recent = new Map();
let botTag = 'main';
try { botTag = require('./botRole').me.id; } catch { /* */ }
let pool = null;

function logToDb(where, msg) {
  try {
    if (!process.env.DATABASE_URL) return Promise.resolve();
    // نفس Pool البوت بدل Pool منفصل: اتصال إضافي لكل بوت من الستة كان بياكل
    // من حد الـ50 بتاع Supabase session pooler من غير لازمة.
    if (!pool) pool = require('./db').pool;
    return pool.query(`CREATE TABLE IF NOT EXISTS error_log (
        id BIGSERIAL PRIMARY KEY, source TEXT NOT NULL, where_at TEXT, message TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW())`)
      .then(() => pool.query('INSERT INTO error_log(source,where_at,message) VALUES($1,$2,$3)', ['bot:' + botTag, where, msg]))
      .then(() => pool.query('DELETE FROM error_log WHERE id IN (SELECT id FROM error_log ORDER BY id DESC OFFSET 500)').catch(() => {}))
      .catch(() => {});
  } catch { return Promise.resolve(); }
}

function report(where, error) {
  try { if (require('./interactionGuard').isTransientInteractionError(error)) { console.warn(`[errors] interaction transient (${where}):`, error?.message || error); return Promise.resolve(); } } catch { /* */ }
  // أخطاء اتصال القاعدة العابرة (EMAXCONNSESSION وقطعات pooler) مش أخطاء بوت:
  // تتسجل في اللوج المحلي بس، من غير سبام في روم الأخطاء ولا كتابة في القاعدة
  // اللي هي أصلًا مضغوطة.
  // AlreadyReplied وأشباهه أخطاء تفاعل عابرة: لوج محلي بس، مش آخر خطأ عائلة
  try { if (require('./interactionGuard').isTransientInteractionError(error)) { console.warn(`[errors] interaction transient (${where}):`, error?.message || error); return Promise.resolve(); } } catch { /* */ }
  try { if (require('./db').isTransientDbError(error)) { console.warn(`[errors] db transient (${where}):`, error?.message || error); return Promise.resolve(); } } catch { /* */ }
  // آخر خطأ هذا البوت لصفحة الصحة (فيه مسارات بتبلّغ هنا من غير console.error)
  healthState.noteReportedError(where, error);
  const msg = String(error?.stack || error?.message || error).slice(0, 1500);
  const key = `${where}:${msg.slice(0, 200)}`;
  const now = Date.now();
  if ((recent.get(key) || 0) > now - 60000) return Promise.resolve(); // نفس الخطأ مرة في الدقيقة بس
  recent.set(key, now);
  if (recent.size > 100) recent.delete(recent.keys().next().value);
  const jobs = [logToDb(where, msg)];
  const url = process.env.ERROR_WEBHOOK_URL;
  if (url) {
    jobs.push(fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: `M̷e̷G̷z̷ errors (${botTag})`, content: `🚨 **${where}**\n\`\`\`\n${msg.replace(/```/g, "'''")}\n\`\`\`` }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {}));
  }
  return Promise.all(jobs).then(() => {});
}

// زي report بس بيستنى الإرسال يخلص (بحد أقصى timeoutMs) — مفيد قبل الخروج من العملية زي uncaughtException.
async function reportAndWait(where, error, timeoutMs = 3000) {
  let timer;
  try {
    await Promise.race([
      report(where, error),
      new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); timer.unref?.(); }),
    ]);
  } catch { /* الإبلاغ اختياري — منوقفش الخروج عشانه */ } finally { clearTimeout(timer); }
}

module.exports = { report, reportAndWait, isTransientInteractionError: (e) => require('./interactionGuard').isTransientInteractionError(e) };
