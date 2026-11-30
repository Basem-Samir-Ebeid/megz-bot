// فحص قبل التشغيل: بيدوّر على ملفات ناقصة (require لملف مش موجود) ويطبع تحذير في اللوج. مبيوقّفش البوت ومبيقراش .env.
const fs = require('fs');
const path = require('path');
const root = __dirname;
const bad = new Map();
function walk(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { if (f.name !== 'node_modules') walk(p); } else if (f.name.endsWith('.js')) check(p);
  }
}
function check(file) {
  let src; try { src = fs.readFileSync(file, 'utf8'); } catch { return; }
  const re = /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g; let m;
  while ((m = re.exec(src))) {
    const t = path.resolve(path.dirname(file), m[1]);
    const ok = [t, t + '.js', t + '.json', path.join(t, 'index.js')].some((x) => { try { return fs.statSync(x).isFile(); } catch { return false; } });
    if (!ok) { const k = path.relative(root, t); bad.set(k, (bad.get(k) || 0) + 1); }
  }
}
walk(path.join(root, 'src')); check(path.join(root, 'index.js'));
if (bad.size) { console.error(`[selfcheck] ملفات ناقصة (${bad.size}):`); for (const [k, n] of bad) console.error(`  - ${k} (مستخدم في ${n} ملف)`); } else console.log('[selfcheck] ok');
