// تحميل ملفات الأوامر/الأحداث ملف-ملف: ملف بايظ (syntax أو require ناقص أو export غلط)
// بيتلوّج ويتخطّى، ومبيوقّعش البوت كله — عشان الـ watchdog ميدخلش في crash-loop
// كل ~15 ثانية بسبب ملف واحد، وباقي الأوامر والأحداث تفضل شغالة.
//
// استثناء مهم: ملفات الحماية الحرجة (critical) لو اتخطّت البوت بيكمّل إقلاع
// (حسب المطلوب: مفيش crash-loop) بس بيرجعها في criticalSkipped عشان index.js
// يبلّغ المالك فورًا — حماية واقعة بصمت أخطر من بوت واقف.
const fs = require('fs');
const path = require('path');

// التحقق من شكل الـ export قبل التسجيل: عنصر ناقص بيترمي كخطأ جوه الـ callback
// فالـ loader يلوّجه باسم الملف ويكمّل، بدل ما يبوّظ التسجيل أو النشر بعدين.
function validateCommand(c) {
  if (!c || typeof c !== 'object') throw new Error('command export is not an object');
  if (!c.data || typeof c.data.name !== 'string' || !c.data.name) throw new Error('command has no data.name');
  if (typeof c.execute !== 'function') throw new Error(`command /${c.data.name} has no execute()`);
  if (typeof c.data.toJSON !== 'function') throw new Error(`command /${c.data.name} data has no toJSON() — cannot be published`);
  c.data.toJSON(); // لازم يتسلسل للنشر من غير ما يرمي
  return c;
}
function validateEvent(e) {
  if (!e || typeof e !== 'object') throw new Error('event export is not an object');
  if (typeof e.name !== 'string' || !e.name) throw new Error('event has no name');
  if (typeof e.execute !== 'function') throw new Error(`event ${e.name} has no execute()`);
  return e;
}

// baseDir: جذر البوت (اللي فيه src/). dir: اسم المجلد تحت src/ (commands/events).
// fn(item): بتستقبل كل عنصر الملف بيصدّره (ملف ممكن يصدّر عنصر أو مصفوفة عناصر).
// opts.critical: أسماء ملفات حماية حرجة — تخطّيها بيتلوّج بصوت عالي ويرجع في النتيجة.
// بترجع { loaded, skipped: [ملفات اتخطّت], criticalSkipped: [منها الحرجة] }.
function loadDir(baseDir, dir, fn, opts = {}) {
  const logger = opts.logger || console;
  const critical = new Set(opts.critical || []);
  const ignore = new Set(opts.ignore || []); // ملفات معروفة مش أوامر/أحداث (نسخة شاردة في المجلد الغلط) — تتخطى بصمت
  const skipped = [];
  let loaded = 0;
  // فلترة دور العيلة (src/botRole.js): opts.fileAllowed(file) — الملفات بره الدور
  // بتتخطى بصمت ومش بتتحسب skipped (مش خطأ، ده تصميم العيلة).
  const files = fs.readdirSync(path.join(baseDir, 'src', dir))
    .filter((x) => x.endsWith('.js') && !ignore.has(x) && (!opts.fileAllowed || opts.fileAllowed(x))).sort();
  for (const f of files) {
    let items;
    try {
      items = [].concat(require(path.join(baseDir, 'src', dir, f)));
    } catch (err) {
      skipped.push(f);
      logger.error(`[loader] تخطّي ${dir}/${f} — فشل التحميل:`, err);
      continue;
    }
    for (const item of items) {
      try {
        fn(item);
        loaded += 1;
      } catch (err) {
        // عنصر واحد بايظ جوه ملف سليم (زي أمر من غير data) مبيوقّعش باقي عناصر الملف.
        if (!skipped.includes(f)) skipped.push(f);
        logger.error(`[loader] تخطّي عنصر من ${dir}/${f} — فشل التسجيل:`, err);
      }
    }
  }
  const criticalSkipped = skipped.filter((f) => critical.has(f));
  if (criticalSkipped.length) {
    logger.error(`[loader] 🚨 ملفات حماية حرجة اتخطّت في ${dir}: ${criticalSkipped.join(', ')} — الحماية دي مش شغالة لحد ما الملف يتصلّح والبوت يتعمله restart`);
  }
  if (skipped.length) logger.error(`[loader] ${dir}: اتخطّى ${skipped.length} ملف (${skipped.join(', ')}) والبوت كمّل إقلاع عادي`);
  return { loaded, skipped, criticalSkipped };
}

module.exports = { loadDir, validateCommand, validateEvent };
