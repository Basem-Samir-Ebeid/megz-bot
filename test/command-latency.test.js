const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('services channel cache TTL matches gate caches (5min, pg_notify invalidates)', () => {
  const s = read('src/services.js');
  assert.match(s, /Date\.now\(\) - c\.t < 300000/);
  assert.match(s, /loadFlight/);
});

test('access caches dedupe in-flight queries', () => {
  const s = read('src/access.js');
  for (const name of ['pcFlight', 'subsFlight', 'statesFlight', 'grantsFlight']) assert.match(s, new RegExp(name));
});

test('hasAccess reads override and subscription in parallel', () => {
  assert.match(read('src/access.js'), /Promise\.all\(\[userOverride\(userId, service\), subscription\(gid\)\]\)/);
});

test('familyGate pop exits before subscription/override reads', () => {
  const s = read('src/access.js');
  const popIdx = s.indexOf("if (botId === 'pop')");
  const allIdx = s.indexOf('const [p, sub, ov, gd, on] = await Promise.all');
  assert.ok(popIdx > -1 && popIdx < allIdx);
});

test('getSettings is one upsert roundtrip with dedupe', () => {
  const s = read('src/db.js');
  assert.match(s, /ON CONFLICT \(guild_id\) DO UPDATE SET guild_id=EXCLUDED\.guild_id RETURNING \*/);
  assert.match(s, /settingsFlight/);
  assert.match(s, /idleTimeoutMillis: 300000/);
});

test('interaction gate prefetches platform/state/channel in parallel', () => {
  const s = read('src/events/interactionCreate.js');
  assert.match(s, /const platformP =/);
  assert.match(s, /const stateP = access\.state/);
  assert.match(s, /const chanP =/);
});
