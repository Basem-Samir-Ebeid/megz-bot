// اختبارات أخطاء اتصال قاعدة البيانات العابرة + رجوع الإعدادات للافتراضي (من غير شبكة).
// تشغيل: node --test test/db-transient.test.js
const test = require('node:test');
const assert = require('node:assert');
const db = require('../src/db');
const cfg = require('../src/config');

test('isTransientDbError: قطعات pooler عابرة وأخطاء SQL الحقيقية لأ', () => {
  assert.strictEqual(db.isTransientDbError(new Error('Connection terminated due to connection timeout')), true);
  assert.strictEqual(db.isTransientDbError(new Error('timeout expired')), true);
  assert.strictEqual(db.isTransientDbError(Object.assign(new Error('x'), { code: '57P01' })), true);
  assert.strictEqual(db.isTransientDbError(Object.assign(new Error('x'), { code: 'ECONNRESET' })), true);
  assert.strictEqual(db.isTransientDbError(Object.assign(new Error('syntax error'), { code: '42601' })), false);
  assert.strictEqual(db.isTransientDbError(Object.assign(new Error('duplicate key'), { code: '23505' })), false);
  assert.strictEqual(db.isTransientDbError(null), false);
});

test('cfg.get: فشل قراءة القاعدة يرجع الافتراضي بدل ما يوقّع الخدمة', async () => {
  const orig = db.q;
  db.q = async () => { throw new Error('Connection terminated due to connection timeout'); };
  try {
    const v = await cfg.get('guild-test-1', 'music');
    assert.strictEqual(v.default_volume, cfg.DEFAULTS.music.default_volume);
  } finally { db.q = orig; }
});

test('cfg.get: بعد فشل عابر بيعيد المحاولة بعد 30 ثانية مش 5 دقايق', async () => {
  const orig = db.q;
  let calls = 0;
  db.q = async () => { calls++; throw new Error('Connection terminated due to connection timeout'); };
  try {
    await cfg.get('guild-test-2', 'music');
    await cfg.get('guild-test-2', 'music'); // جوه نافذة الـ30 ثانية: من الكاش
    assert.strictEqual(calls, 1);
  } finally { db.q = orig; }
});

test('getSettings: فشل القاعدة يرجع صف افتراضي بدل الاستثناء', async () => {
  const orig = db.q;
  db.q = async () => { throw new Error('Connection terminated due to connection timeout'); };
  try {
    const v = await db.getSettings('guild-test-3');
    assert.strictEqual(v.guild_id, 'guild-test-3');
  } finally { db.q = orig; }
});
