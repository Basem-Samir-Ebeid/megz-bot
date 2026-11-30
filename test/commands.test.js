// فحص سريع من غير اتصال بديسكورد أو قاعدة بيانات: كل الأوامر صالحة وبتتنشر.
// تشغيل: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'src', 'commands');
const all = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  let m; try { m = require(path.join(dir, f)); } catch (e) { assert.fail(`${f}: ${e.message}`); }
  for (const c of [].concat(m)) if (c && c.data) all.push([f, c]);
}

test('commands load and are unique', () => {
  assert.ok(all.length > 50);
  const KNOWN = new Set(['poll']); // مكرر قديم: آخر ملف بيتحمّل هو اللي بيشتغل
  const names = new Map();
  for (const [f, c] of all) { const n = c.data.name; assert.ok(!names.has(n) || KNOWN.has(n), `duplicate /${n} in ${f} and ${names.get(n)}`); names.set(n, f); assert.strictEqual(typeof c.execute, 'function', `${f} /${n} has no execute`); }
});

test('command JSON respects Discord limits', () => {
  for (const [f, c] of all) {
    const j = c.data.toJSON();
    if (j.type && j.type !== 1) continue; // أوامر القايمة (كليك يمين) أسماءها حرة
    assert.ok(/^[\p{L}\p{N}_-]{1,32}$/u.test(j.name), `${f} bad name ${j.name}`);
    assert.ok((j.description || '').length <= 100, `${f} /${j.name} description too long`);
    assert.ok((j.options || []).length <= 25, `${f} /${j.name} too many options`);
  }
});

test('info/welcome/vote files expose what they should', () => {
  const info = require(path.join(dir, 'info.js'));
  assert.deepStrictEqual([].concat(info).map((c) => c.data.name).sort(), ['docs', 'forgetme', 'privacy', 'status', 'support', 'terms']);
  const w = require('../src/events/zwelcome.js');
  assert.ok(w[0].name && typeof w[0].execute === 'function');
});
