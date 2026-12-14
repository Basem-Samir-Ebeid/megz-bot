// تحميل ملفات الأوامر/الأحداث ملف-ملف: ملف بايظ (syntax أو require ناقص أو export غلط)
// بيتلوّج ويتخطّى، ومبيوقّعش البوت كله — عشان الـ watchdog ميدخلش في crash-loop
// كل ~15 ثانية بسبب ملف واحد، وباقي الأوامر والأحداث تفضل شغالة.
const fs = require('fs');
const path = require('path');

// baseDir: جذر البوت (اللي فيه src/). dir: اسم المجلد تحت src/ (commands/events).
// fn(item): بتستقبل كل عنصر الملف بيصدّره (ملف ممكن يصدّر عنصر أو مصفوفة عناصر).
// بترجع { loaded: عدد العناصر اللي اتسجلت, skipped: أسماء الملفات اللي اتخطّت }.
function loadDir(baseDir, dir, fn, logger = console) {
  const skipped = [];
  let loaded = 0;
  const files = fs.readdirSync(path.join(baseDir, 'src', dir)).filter((x) => x.endsWith('.js')).sort();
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
  if (skipped.length) logger.error(`[loader] ${dir}: اتخطّى ${skipped.length} ملف (${skipped.join(', ')}) والبوت كمّل إقلاع عادي`);
  return { loaded, skipped };
}

module.exports = { loadDir };
