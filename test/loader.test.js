// اختبار الـ loader من غير أي dependencies: ملف بايظ يتخطّى والباقي يتحمّل.
// تشغيل: node --test test/loader.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadDir, validateCommand, validateEvent } = require('../src/loader');

function fixture(files) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'megz-loader-'));
  fs.mkdirSync(path.join(base, 'src', 'commands'), { recursive: true });
  for (const [name, src] of Object.entries(files)) {
    fs.writeFileSync(path.join(base, 'src', 'commands', name), src);
  }
  return base;
}
const quiet = { error() {} };

test('bad files are logged and skipped, good ones still load', () => {
  const base = fixture({
    'good.js': "module.exports = { name: 'good' };",
    'array.js': "module.exports = [{ name: 'a' }, { name: 'b' }];",
    'syntax.js': 'module.exports = { name: ;',
    'throws.js': "throw new Error('boom');",
    'missing.js': "require('./does-not-exist');",
    'note.txt': 'not js, ignored',
  });
  const got = [];
  const logs = [];
  const res = loadDir(base, 'commands', (c) => got.push(c.name), { logger: { error: (...a) => logs.push(a.join(' ')) } });
  assert.deepStrictEqual(got.sort(), ['a', 'b', 'good']);
  assert.strictEqual(res.loaded, 3);
  assert.deepStrictEqual(res.skipped.sort(), ['missing.js', 'syntax.js', 'throws.js']);
  assert.ok(logs.some((l) => l.includes('syntax.js')), 'skip is logged with the file name');
});

test('one bad item does not drop the rest of its file', () => {
  const base = fixture({
    'mixed.js': "module.exports = [{ name: 'ok1' }, { nope: true }, { name: 'ok2' }];",
  });
  const got = [];
  const res = loadDir(base, 'commands', (c) => {
    if (!c.name) throw new Error('no name');
    got.push(c.name);
  }, { logger: quiet });
  assert.deepStrictEqual(got, ['ok1', 'ok2']);
  assert.strictEqual(res.loaded, 2);
  assert.deepStrictEqual(res.skipped, ['mixed.js']);
});

test('critical skipped files are reported separately', () => {
  const base = fixture({
    'antinuke.js': "throw new Error('boom');",
    'fun.js': "module.exports = { name: 'fun' };",
  });
  const res = loadDir(base, 'commands', () => {}, { logger: quiet, critical: ['antinuke.js'] });
  assert.deepStrictEqual(res.skipped, ['antinuke.js']);
  assert.deepStrictEqual(res.criticalSkipped, ['antinuke.js']);
  assert.strictEqual(res.loaded, 1);
});

test('validators reject malformed exports, accept good ones', () => {
  assert.throws(() => validateCommand({ execute() {} }), /data\.name/);
  assert.throws(() => validateCommand({ data: { name: 'x' } }), /execute/);
  assert.throws(() => validateCommand({ data: { name: 'x' }, execute() {} }), /toJSON/);
  assert.throws(() => validateCommand({ data: { name: 'x', toJSON() { throw new Error('bad json'); } }, execute() {} }), /bad json/);
  assert.strictEqual(validateCommand({ data: { name: 'x', toJSON: () => ({}) }, execute() {} }).data.name, 'x');
  assert.throws(() => validateEvent({ execute() {} }), /no name/);
  assert.throws(() => validateEvent({ name: 'ready' }), /execute/);
  assert.strictEqual(validateEvent({ name: 'ready', execute() {} }).name, 'ready');
});
