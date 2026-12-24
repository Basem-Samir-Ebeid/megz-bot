const { test } = require('node:test');
const assert = require('node:assert');
const vt = require('../src/voiceTimer');

test('fmtElapsed HH:MM:SS incl >24h', () => {
  assert.equal(vt.fmtElapsed(0), '00:00:00');
  assert.equal(vt.fmtElapsed(65_000), '00:01:05');
  assert.equal(vt.fmtElapsed((119 * 3600 + 13 * 60 + 49) * 1000), '119:13:49');
});
test('statusText', () => {
  assert.equal(vt.statusText('MeGz Pop', 0, 3_661_000), '⏱️ 01:01:01 • MeGz Pop');
});
test('service per role', () => {
  assert.equal(vt.SERVICE_BY_ROLE.main, 'music');
  assert.equal(vt.SERVICE_BY_ROLE.quran, 'quranradio');
  assert.equal(vt.SERVICE_BY_ROLE.voice, 'voiceguard');
});
test('tick sets status, clears on leave', async () => {
  const calls = [];
  const guild = { id: 'g1', members: { me: { voice: { channelId: 'c1' } } } };
  const client = { guilds: { cache: new Map([['g1', guild]]) },
    rest: { put: async (url, opts) => { calls.push([url, opts.body.status]); } } };
  await vt._tick(client, 1_000_000);
  assert.match(calls.at(-1)[1], /^⏱️ 00:00:00 • /);
  await vt._tick(client, 1_000_000 + 3_600_000);
  assert.match(calls.at(-1)[1], /^⏱️ 01:00:00 • /);
  guild.members.me.voice.channelId = null;
  await vt._tick(client, 1_000_000 + 3_660_000);
  assert.equal(calls.at(-1)[1], null);
});
