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
test('missing permission: self-heal adds bit48 to bot role and retries', async () => {
  const calls = [];
  let perms = 0n;
  const role = { managed: true, permissions: { get bitfield() { return perms; } },
    setPermissions: async (v) => { perms = BigInt(v); } };
  const guild = { id: 'g2', members: { me: { voice: { channelId: 'c9' }, roles: { botRole: role, cache: new Map() } } } };
  const client = { user: { id: 'b1' }, guilds: { cache: new Map([['g2', guild]]) },
    rest: { put: async (url, opts) => { calls.push(opts.body.status);
      if (!(perms & (1n << 48n))) { const e = new Error('Missing Permissions'); e.code = 50013; throw e; } } } };
  await vt._tick(client, 2_000_000);
  assert.ok(perms & (1n << 48n));
  assert.match(calls.at(-1), /^⏱️ 00:00:00 • /);
});
test('permission granted later: next tick retries and succeeds without restart', async () => {
  let allowed = false; const calls = [];
  const guild = { id: 'g3', members: { me: { voice: { channelId: 'c7' }, roles: { cache: new Map() } } } };
  const client = { user: { id: 'b2' }, guilds: { cache: new Map([['g3', guild]]) },
    rest: { put: async (url, opts) => { if (!allowed) { const e = new Error('Missing Permissions'); e.code = 50013; throw e; } calls.push(opts.body.status); } } };
  await vt._tick(client, 3_000_000);
  assert.equal(calls.length, 0);
  allowed = true; // owner grants Administrator after the failure
  await vt._tick(client, 3_060_000);
  assert.match(calls.at(-1), /^⏱️ 00:01:00 • /);
});
