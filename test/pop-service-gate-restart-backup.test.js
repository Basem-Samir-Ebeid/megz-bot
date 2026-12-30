// إصلاحات 2026-12-30: تعطيل خدمة الموسيقى يسري على Pop (من غير اشتراك)،
// إشعار megz_config بعد استعادة الباك أب، وRestart الأدمن يعيد العيلة الستة.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://u:p@127.0.0.1:1/db';
const { familyGateDecision, COMMAND_SERVICE } = require('../src/access');

test('Pop: service disabled in guild blocks music, subscription never required', () => {
  // تعطيل الخدمة من إدارة السيرفر يوقف Pop
  assert.deepStrictEqual(
    familyGateDecision('pop', { serviceEnabled: false }),
    { ok: false, service: 'music', reason: 'service_disabled' });
  // حتى لو الخدمة premium ومفيش اشتراك: Pop شغال طول ما الخدمة مفعّلة
  assert.equal(familyGateDecision('pop', { premium: true, serviceEnabled: true }).ok, true);
  assert.equal(familyGateDecision('pop', { premium: true, override: 'deny' }).ok, true);
  // تعطيل المنصة يفضل يوقفه
  assert.equal(familyGateDecision('pop', { globallyDisabled: true }).ok, false);
});

test('family: service_disabled beats subscription for Rock/Jazz/Quran/Voice', () => {
  for (const id of ['rock', 'jazz', 'quran', 'voice']) {
    const g = familyGateDecision(id, { serviceEnabled: false, subFeatures: ['*'] });
    assert.equal(g.ok, false, id);
    assert.equal(g.reason, 'service_disabled', id);
  }
  // مفعّلة + مشترك = شغال زي ما هو
  assert.equal(familyGateDecision('rock', { serviceEnabled: true, subFeatures: ['music'] }).ok, true);
});

test('Pop command mapping: music commands gate on music, soundboard on its own service', () => {
  assert.equal(COMMAND_SERVICE.play, 'music');
  assert.equal(COMMAND_SERVICE.playlist, 'music');
  assert.equal(COMMAND_SERVICE.soundboard, 'soundboard');
  // تعطيل الموسيقى ما يوقفش الساوندبورد لو خدمته مفعّلة
  assert.equal(familyGateDecision('pop', { service: 'soundboard', serviceEnabled: true }).ok, true);
  assert.equal(familyGateDecision('pop', { service: 'soundboard', serviceEnabled: false }).ok, false);
});

test('interactionCreate: Pop exempt from premium only, not from disable gate', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'events', 'interactionCreate.js'), 'utf8');
  assert.ok(!src.includes("botRole.me.id !== 'pop'"), 'pop must enter the disable gate');
  assert.ok(src.includes("botRole.me.id === 'pop'"), 'pop premium-exempt');
});

test('backup restore: notifyConfigRestored sends pg_notify megz_config for the guild', async () => {
  const b = require('../src/features/backupRestore');
  const calls = [];
  await b.notifyConfigRestored('123', async (sql, params) => { calls.push([sql, params]); return { rows: [] }; });
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /pg_notify\('megz_config'/);
  assert.deepStrictEqual(JSON.parse(calls[0][1][0]), { guild_id: '123' });
  // applySettings (مسار الاستعادة والتراجع) بينادي الإشعار بعد الكتابة
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'features', 'backupRestore.js'), 'utf8');
  assert.match(src, /await notifyConfigRestored\(guild\.id\);\s*\n\s*return n;/);
});

test('restart: admin button (no target) fans out to the other five, targeted stays single', async () => {
  const bridge = require('../src/bridge');
  assert.deepStrictEqual(bridge.restartTargets({ payload: {} }, 'main'),
    ['pop', 'rock', 'jazz', 'quran', 'voice']);
  assert.deepStrictEqual(bridge.restartTargets({ payload: { scope: 'family' } }, 'main'),
    ['pop', 'rock', 'jazz', 'quran', 'voice']);
  assert.deepStrictEqual(bridge.restartTargets({ payload: { target_bot: 'main' } }, 'main'), []);
  assert.deepStrictEqual(bridge.restartTargets({ payload: { target_bot: 'pop', scope: 'self' } }, 'pop'), []);
  assert.deepStrictEqual(bridge.restartTargets({ payload: {} }, 'pop'), []);

  const calls = [];
  const targets = await bridge.fanOutFamilyRestart(
    { id: 7, guild_id: 'g1', payload: {}, created_by: 'owner1' },
    async (sql, params) => { calls.push([sql, params]); return { rows: [] }; });
  assert.deepStrictEqual(targets, ['pop', 'rock', 'jazz', 'quran', 'voice']);
  const inserts = calls.filter(([sql]) => sql.includes('INSERT INTO bot_commands'));
  assert.equal(inserts.length, 5);
  assert.deepStrictEqual(inserts.map(([, p]) => JSON.parse(p[1]).target_bot),
    ['pop', 'rock', 'jazz', 'quran', 'voice']);
  assert.ok(inserts.every(([, p]) => JSON.parse(p[1]).scope === 'self'));
  const notify = calls.filter(([sql]) => sql.includes("pg_notify('megz_bot_commands'"));
  assert.equal(notify.length, 1);
});
