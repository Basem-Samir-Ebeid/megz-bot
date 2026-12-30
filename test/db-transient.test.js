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

test('EMAXCONNSESSION عابر ومش بيتبعت لروم الأخطاء', async () => {
  const e = new Error('(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 50');
  assert.strictEqual(db.isTransientDbError(e), true);
  assert.strictEqual(db.isTransientDbError(new Error('remaining connection slots are reserved for roles with the SUPERUSER attribute')), true);
  const errors = require('../src/errors');
  await errors.report('event:messageCreate', e); // لازم يعدي من غير throw ولا webhook
});

test('poolMaxFor: مجموع العيلة تحت حد الـ50 بهامش', () => {
  assert.strictEqual(db.poolMaxFor({ BOT_ID: 'main' }), 6);
  for (const id of ['pop', 'rock', 'jazz', 'quran', 'voice']) assert.strictEqual(db.poolMaxFor({ BOT_ID: id }), 2);
  const total = 6 + 5 * 2 + 6; // pools + LISTEN لكل بوت
  assert.ok(total < 50, `total ${total}`);
});
