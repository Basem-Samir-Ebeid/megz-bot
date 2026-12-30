// تشغيل: node --test test/review-batch.test.js
const { test } = require('node:test');
const assert = require('node:assert');

const role = require('../src/botRole');
const { BOT_VERSION } = require('../src/version');
const { validateEnv, formatEnvFailure } = require('../src/envCheck');
const { gamingMessage, REDDIT_HINT, YOUTUBE_BLOCKED_HINT } = require('../src/serviceStatus');
const familyWatch = require('../src/familyWatch');
const access = require('../src/access');
const heartbeat = require('../src/heartbeat');
const bridge = require('../src/bridge');

test('MeGz Islamic: display name forced, technical id/role stay quran', () => {
  assert.equal(role.NAMES.quran, 'MeGz Islamic');
  assert.equal(role.displayName('quran', 'MeGz Quran'), 'MeGz Islamic');
  assert.equal(role.displayName('quran', null), 'MeGz Islamic');
  assert.equal(role.displayName('pop', 'MeGz Pop'), 'MeGz Pop');
  assert.deepEqual(role.identity({ BOT_ID: 'quran', BOT_NAME: 'MeGz Quran' }),
    { id: 'quran', role: 'quran', name: 'MeGz Islamic' });
  const now = Date.now();
  const st = familyWatch.statusLines([
    { bot_id: 'quran', name: 'MeGz Quran', version: BOT_VERSION, last_heartbeat: new Date(now - 30000) },
  ], now);
  const q = st.find((b) => b.id === 'quran');
  assert.equal(q.name, 'MeGz Islamic');
  assert.match(q.line, /MeGz Islamic/);
  assert.match(q.line, new RegExp(`v${BOT_VERSION.replace(/\./g, '\\.')}`));
});

test('version: heartbeat writes BOT_VERSION into bot_family_status', async () => {
  const calls = [];
  const q = async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; };
  const client = {
    guilds: { cache: new Map() }, ws: { ping: 10 },
    user: { tag: 'MeGz Islamic#0001', displayAvatarURL: () => 'https://cdn.example/a.png' },
    commands: new Map([['quran', {}]]),
  };
  await heartbeat._beat(client, { q, me: { id: 'quran', role: 'quran', name: 'MeGz Quran' }, health: {} });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /version\)/);
  assert.match(calls[0].sql, /version=\$15/);
  assert.equal(calls[0].params[2], 'MeGz Islamic'); // الاسم القديم بيتصلّح في النبضة
  assert.equal(calls[0].params[14], BOT_VERSION);
  const pkg = require('../package.json');
  assert.equal(pkg.version, BOT_VERSION);
});

test('version mismatch: only online family bots on another version', () => {
  const now = Date.now();
  const rows = [
    { bot_id: 'pop', version: BOT_VERSION, last_heartbeat: new Date(now - 30000) },
    { bot_id: 'rock', version: '1.0.0', last_heartbeat: new Date(now - 30000) },
    { bot_id: 'jazz', version: null, last_heartbeat: new Date(now - 30000) },
    { bot_id: 'voice', version: '0.9.0', last_heartbeat: new Date(now - 20 * 60000) }, // أوفلاين: ما يتحسبش
  ];
  const mism = familyWatch.versionMismatches(rows, now);
  assert.deepEqual(mism.map((b) => b.id), ['rock', 'jazz']);
});

test('env check: missing required named, values never in message, optional = warning', () => {
  const bad = validateEnv({ DISCORD_TOKEN: 'secret-value' }, { role: 'main' });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.missing, ['DATABASE_URL']);
  const msg = formatEnvFailure(bad, { name: 'MeGz' });
  assert.match(msg, /DATABASE_URL/);
  assert.ok(!msg.includes('secret-value'));
  const good = validateEnv(
    { DISCORD_TOKEN: 'x', DATABASE_URL: 'postgresql://u:p@host/db', BOT_ID: 'quran' },
    { role: 'quran' });
  assert.equal(good.ok, true);
  assert.ok(good.warnings.some((w) => w.includes('ERROR_WEBHOOK_URL')));
  const bogus = validateEnv(
    { DISCORD_TOKEN: 'x', DATABASE_URL: 'postgresql://h/db', BOT_ID: 'nope' }, { role: 'main' });
  assert.ok(bogus.warnings.some((w) => w.includes('BOT_ID')));
});

test('db connections: alert only above 40, deduped for 6h', () => {
  const now = Date.now();
  assert.equal(familyWatch.shouldAlertDbConnections(22, 0, now), false);
  assert.equal(familyWatch.shouldAlertDbConnections(40, 0, now), false);
  assert.equal(familyWatch.shouldAlertDbConnections(41, 0, now), true);
  assert.equal(familyWatch.shouldAlertDbConnections(49, now - 3600000, now), false);
  assert.equal(familyWatch.shouldAlertDbConnections(49, now - 7 * 3600000, now), true);
  assert.equal(familyWatch.DB_CONN_LIMIT, 50);
});

test('concurrent task claims: atomic SKIP LOCKED claim, no double execution', async () => {
  // محاكاة دلالة Postgres: الاستلام بيقفل الصفوف ذرّيًا، والمنافس بيتخطاها.
  // (الضمان الحقيقي في SQL نفسه: UPDATE ... FOR UPDATE SKIP LOCKED)
  assert.match(bridge.CLAIM_SQL, /FOR UPDATE SKIP LOCKED/);
  assert.match(bridge.CLAIM_SQL, /status='pending'/);
  const pending = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, status: 'pending' }));
  let lock = Promise.resolve();
  const fakeQ = (sql, [botId]) => {
    assert.equal(sql, bridge.CLAIM_SQL);
    const run = lock.then(async () => {
      await new Promise((r) => setTimeout(r, 1)); // سباق حقيقي بين المستلمين
      const taken = pending.filter((c) => c.status === 'pending').slice(0, 5);
      for (const c of taken) c.status = `running:${botId}`;
      return { rows: taken };
    });
    lock = run.catch(() => {});
    return run;
  };
  const results = await Promise.all([
    bridge.claimCommands(fakeQ, 'main'),
    bridge.claimCommands(fakeQ, 'main'),
    bridge.claimCommands(fakeQ, 'main'),
    bridge.claimCommands(fakeQ, 'main'),
  ]);
  const claimed = results.flat().map((c) => c.id);
  assert.equal(claimed.length, 12);
  assert.equal(new Set(claimed).size, 12); // مفيش مهمة اتاخدت مرتين
});

test('service status: clear Arabic for riot/steam/reddit/youtube failures', () => {
  assert.match(gamingMessage('lol', 'nokey'), /RIOT_API_KEY/);
  assert.match(gamingMessage('lol', 'badkey'), /24 ساعة/);
  assert.match(gamingMessage('steam', 'nokey'), /STEAM_API_KEY/);
  assert.match(gamingMessage('steam', 'network'), /الشبكة/);
  assert.match(gamingMessage('lol', 'http'), /Riot/);
  assert.match(REDDIT_HINT, /REDDIT_CLIENT_ID/);
  assert.match(YOUTUBE_BLOCKED_HINT, /يوتيوب/);
});

test('competition: basic tickets/protection free, advanced gated', () => {
  assert.equal(access.isBasicFree('tickets'), true);
  assert.equal(access.isBasicFree('protection'), true);
  assert.equal(access.isBasicFree('music'), false);
  // أساسي مجاني: فتح/قفل تذكرة، حماية بوتات، فك حجر/ذعر/قفل
  assert.equal(access.isAdvancedCommand('ticket', 'close'), false);
  assert.equal(access.isAdvancedCommand('ticketpanel', null), false);
  assert.equal(access.isAdvancedCommand('protection', 'bots'), false);
  assert.equal(access.isAdvancedCommand('protection', 'release'), false);
  assert.equal(access.isAdvancedCommand('protection', 'panic-off'), false);
  assert.equal(access.isAdvancedCommand('protection', 'unlock'), false);
  assert.equal(access.isAdvancedCommand('protection', 'restore'), false);
  // متقدم بالاشتراك
  assert.equal(access.isAdvancedCommand('ticketstats', null), true);
  assert.equal(access.isAdvancedCommand('ticket', 'transfer'), true);
  assert.equal(access.isAdvancedCommand('protection', 'quarantine'), true);
  assert.equal(access.isAdvancedCommand('protection', 'panic'), true);
  assert.equal(access.isAdvancedCommand('protection', 'lockdown'), true);
  assert.equal(access.isAdvancedCommand('protection', 'offenses'), true);
});

test('db conn count only megz bots + ping -1 not stored as 0', async () => {
  const db = require('../src/db');
  assert.equal(db.applicationNameFor({ BOT_ID: 'pop' }), 'megz-pop');
  assert.equal(db.applicationNameFor({}), 'megz-main');
  const hb = require('../src/heartbeat');
  assert.equal(hb._pingOrNull(-1), null);
  assert.equal(hb._pingOrNull(0), null);
  assert.equal(hb._pingOrNull(163.4), 163);
  let sql = '';
  const alerted = await familyWatch._checkDbConnections({}, {
    now: Date.now() + 7 * 3600000,
    q: async (t) => { sql = t; return { rows: [{ n: 22, total: 59 }] }; },
    notify: async () => { throw new Error('must not alert at 22 megz / 59 total'); },
  });
  assert.equal(alerted, false);
  assert.match(sql, /application_name LIKE 'megz-%'/);
});
