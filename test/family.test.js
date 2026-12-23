const { test } = require('node:test');
const assert = require('node:assert');
const role = require('../src/botRole');
const { loadDir } = require('../src/loader');
const path = require('path');

test('identity: defaults main, derives role from id', () => {
  assert.deepEqual(role.identity({}), { id: 'main', role: 'main', name: 'MeGz' });
  assert.equal(role.identity({ BOT_ID: 'music2' }).role, 'music');
  assert.equal(role.identity({ BOT_ROLE: 'quran' }).id, 'quran');
  assert.equal(role.identity({ BOT_ID: 'bogus' }).id, 'main');
});
test('main excludes quran command + voiceguard event', () => {
  assert.equal(role.commandFileAllowed('main', 'quran.js'), false);
  assert.equal(role.eventFileAllowed('main', 'voiceguard.js'), false);
  assert.equal(role.commandFileAllowed('main', 'music.js'), true);
});
test('family roles are narrow', () => {
  assert.equal(role.commandFileAllowed('music', 'moderation.js'), false);
  assert.equal(role.commandNameAllowed('music', 'say'), false);
  assert.equal(role.commandNameAllowed('quran', 'quran'), true);
  assert.equal(role.commandNameAllowed('voice', 'ping'), true);
  assert.equal(role.eventFileAllowed('voice', 'voiceguard.js'), true);
  assert.equal(role.eventFileAllowed('music', 'voiceguard.js'), false);
  assert.equal(role.featureFileAllowed('music', 'giveawayDash.js'), false);
  assert.equal(role.featureFileAllowed('main', 'giveawayDash.js'), true);
});
test('bridge target routing defaults to main', () => {
  assert.equal(role.targetOf({ payload: {} }), 'main');
  assert.equal(role.targetOf({ payload: { target_bot: 'music3' } }), 'music3');
  assert.equal(role.targetOf({ payload: { target_bot: 'nope' } }), 'main');
  assert.equal(role.isMine({ payload: { target_bot: 'quran' } }, 'quran'), true);
  assert.equal(role.isMine({ payload: {} }, 'music'), false);
});
test('loader per role registers expected command sets', () => {
  const counts = {};
  for (const r of ['main', 'music', 'quran', 'voice']) {
    const names = [];
    const res = loadDir(path.join(__dirname, '..'), 'commands', (c) => {
      if (role.commandNameAllowed(r, c.data.name)) names.push(c.data.name);
    }, { ignore: ['badgeGrant.js'], fileAllowed: (f) => role.commandFileAllowed(r, f), logger: { error() {} } });
    assert.deepEqual(res.skipped, [], `${r} skipped: ${res.skipped}`);
    counts[r] = names;
  }
  assert.equal(counts.main.length, 95);
  assert.ok(!counts.main.includes('quran'));
  assert.deepEqual(counts.music.sort(), ['help', 'music', 'ping', 'play', 'playlist', 'soundboard']);
  assert.deepEqual(counts.quran.sort(), ['help', 'ping', 'quran']);
  assert.deepEqual(counts.voice.sort(), ['help', 'ping']);
});
