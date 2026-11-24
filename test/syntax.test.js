// بيتأكد إن كل ملفات src بتتحمّل من غير أخطاء syntax
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []);
}

test('all source files pass node --check', () => {
  const root = path.join(__dirname, '..');
  for (const f of [path.join(root, 'index.js'), ...walk(path.join(root, 'src'))]) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `${f}\n${r.stderr}`);
  }
});
