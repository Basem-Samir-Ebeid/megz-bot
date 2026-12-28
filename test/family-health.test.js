// تشغيل: node --test test/family-health.test.js
const { test } = require('node:test');
const assert = require('node:assert');

const healthState = require('../src/healthState');
const role = require('../src/botRole');
const heartbeat = require('../src/heartbeat');
const health = require('../src/events/health');

function fakeClient(cmdNames) {
  return {
    guilds: { cache: new Map() },
    ws: { ping: 42 },
    user: { id: '123', tag: 'MeGz Quran#0001', displayAvatarURL: () => 'https://cdn.example/avatar.png' },
    commands: new Map(cmdNames.map((n) => [n, { data: { name: n } }])),
  };
}
function captureQ() {
  const calls = [];
  const q = async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; };
  return { calls, q };
}

test('healthState: console + reported errors, deprecation ignored, deploy error flagged', () => {
  healthState._resetForTest();
  healthState.noteConsoleError('(node:1) DeprecationWarning: something');
  assert.equal(healthState.get().lastError, null);
  healthState.noteConsoleError('[quran]', new Error('stream died'));
  assert.equal(healthState.get().lastError, '[quran] stream died');
  assert.ok(healthState.get().lastErrorAt instanceof Date);
  healthState.noteConsoleError('❌ فشل نشر الأوامر:', 'Missing Access');
  assert.match(healthState.get().cmdError, /فشل نشر الأوامر/);
  healthState.noteReportedError('loader', new Error('file skipped'));
  assert.equal(healthState.get().lastError, 'loader: file skipped');
  healthState._resetForTest();
});

test('errors.report notes own last error (no db/webhook in test)', async () => {
  healthState._resetForTest();
  const savedDb = process.env.DATABASE_URL;
  const savedHook = process.env.ERROR_WEBHOOK_URL;
  delete process.env.DATABASE_URL;
  delete process.env.ERROR_WEBHOOK_URL;
  try {
    const errors = require('../src/errors');
    await errors.report('family-health-test', new Error('boom-own-error'));
    assert.equal(healthState.get().lastError, 'family-health-test: boom-own-error');
  } finally {
    if (savedDb !== undefined) process.env.DATABASE_URL = savedDb;
    if (savedHook !== undefined) process.env.ERROR_WEBHOOK_URL = savedHook;
    healthState._resetForTest();
  }
});

test('health migration DDL is idempotent for both tables', () => {
  for (const table of ['bot_family_status', 'bot_status']) {
    const ddl = healthState.healthColumnDdl(table);
    assert.equal(ddl.length, 8);
    for (const s of ddl) assert.match(s, new RegExp(`^ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS `));
    assert.ok(ddl.some((s) => s.includes('cmd_expected INTEGER')));
    assert.ok(ddl.some((s) => s.includes('cmd_global INTEGER')));
    assert.ok(ddl.some((s) => s.includes('last_error TEXT')));
    assert.ok(ddl.some((s) => s.includes('last_error_at TIMESTAMPTZ')));
  }
});

test('heartbeat beat: quran writes own cmd count + own last error, never bot_status', async () => {
  const { calls, q } = captureQ();
  const at = new Date();
  await heartbeat._beat(fakeClient(['quran', 'help', 'ping']), {
    q,
    me: { id: 'quran', role: 'quran', name: 'MeGz Quran' },
    health: { cmdError: null, lastError: '[quran] stream died', lastErrorAt: at },
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /INSERT INTO bot_family_status/);
  assert.match(calls[0].sql, /cmd_expected=\$11, cmd_error=\$12, last_error=\$13, last_error_at=\$14/);
  // النبضة ما بتمسحش الأوامر المسجّلة اللي health.js كتبها
  assert.ok(!calls[0].sql.includes('cmd_global'));
  assert.ok(!calls[0].sql.includes('bot_status'));
  assert.equal(calls[0].params[0], 'quran');
  assert.equal(calls[0].params[4], 0); // guild_count
  assert.equal(calls[0].params[5], 42); // ping
  assert.equal(calls[0].params[9], 'https://cdn.example/avatar.png');
  assert.equal(calls[0].params[10], 3); // cmd_expected بتاع القرآن مش 95 بتاعة الأساسي
  assert.equal(calls[0].params[12], '[quran] stream died');
  assert.equal(calls[0].params[13], at);
});

test('heartbeat beat: main writes family row (95-style count) + bot_status', async () => {
  const { calls, q } = captureQ();
  await heartbeat._beat(fakeClient(['a', 'b']), {
    q,
    me: { id: 'main', role: 'main', name: 'MeGz' },
    health: { cmdError: null, lastError: null, lastErrorAt: null },
  });
  assert.match(calls[0].sql, /bot_family_status/);
  assert.equal(calls[0].params[10], 2);
  assert.ok(calls.some((c) => /INSERT INTO bot_status/.test(c.sql)));
});

test('familyHealthValues tolerates missing commands collection', () => {
  const v = heartbeat._familyHealthValues({}, { cmdError: null, lastError: null, lastErrorAt: null });
  assert.equal(v.cmdExpected, null);
});

test('health check: family bot writes only its family row with registered count', async () => {
  const { calls, q } = captureQ();
  await health._check(fakeClient(['quran', 'help', 'ping']), {
    q,
    me: { id: 'quran', role: 'quran', name: 'MeGz Quran' },
    env: {},
    registered: { global: 3, guild: null },
    health: { cmdError: null, lastError: 'own quran error', lastErrorAt: null },
  });
  const writes = calls.filter((c) => !c.sql.startsWith('ALTER TABLE'));
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /INSERT INTO bot_family_status/);
  assert.match(writes[0].sql, /cmd_global=\$2/);
  assert.match(writes[0].sql, /cmd_checked_at=NOW\(\)/);
  assert.ok(!writes[0].sql.includes('bot_status'));
  assert.deepEqual(writes[0].params.slice(0, 4), [3, 3, null, 'global']);
  assert.equal(writes[0].params[5], 'own quran error');
  assert.deepEqual(writes[0].params.slice(7, 10), ['quran', 'quran', 'MeGz Islamic']);
  assert.equal(writes[0].params[10], require('../src/version').BOT_VERSION);
  // migration اتعملت للجدولين قبل الكتابة
  assert.ok(calls.some((c) => c.sql.startsWith('ALTER TABLE bot_family_status ADD COLUMN IF NOT EXISTS cmd_expected')));
  assert.ok(calls.some((c) => c.sql.startsWith('ALTER TABLE bot_status ADD COLUMN IF NOT EXISTS cmd_expected')));
});

test('health check: main also updates bot_status id=1', async () => {
  const { calls, q } = captureQ();
  await health._check(fakeClient(['a', 'b', 'c', 'd']), {
    q,
    me: { id: 'main', role: 'main', name: 'MeGz' },
    env: { GUILD_ID: '999' },
    registered: { global: 4, guild: 4 },
    health: { cmdError: 'deploy failed', lastError: null, lastErrorAt: null },
  });
  const writes = calls.filter((c) => !c.sql.startsWith('ALTER TABLE'));
  assert.equal(writes.length, 2);
  assert.match(writes[0].sql, /bot_family_status/);
  assert.match(writes[1].sql, /UPDATE bot_status .* WHERE id=1/);
  assert.deepEqual(writes[1].params.slice(0, 5), [4, 4, 4, 'guild', 'deploy failed']);
});

test('health event loads for every family role', () => {
  for (const r of ['main', 'music', 'quran', 'voice']) {
    assert.equal(role.eventFileAllowed(r, 'health.js'), true, r);
  }
});
