const test = require('node:test');
const assert = require('node:assert');
const g = require('../src/interactionGuard');
test('10062/10008/40060 transient', () => {
  for (const code of [10062, 10008, 40060]) assert.equal(g.isTransientInteractionError({ code, message: 'x' }), true);
  assert.equal(g.isTransientInteractionError({ code: 50013, message: 'Missing Permissions' }), false);
  assert.equal(g.isTransientInteractionError(new Error('Unknown interaction')), true);
});
test('defer-first flags for slow commands', () => {
  const mk = (commandName, sub) => ({ commandName, options: { getSubcommand: () => sub } });
  assert.equal(g.deferFlagsFor(mk('info', 'family')), 64);
  assert.equal(g.deferFlagsFor(mk('info', 'wiki')), 0);
  assert.equal(g.deferFlagsFor(mk('family', null)), 0);
  assert.equal(g.deferFlagsFor(mk('ping', null)), null);
});
test('defer idempotent + swallows 10062', async () => {
  let calls = 0;
  const i = { deferred: false, replied: false, deferReply: async () => { calls++; i.deferred = true; } };
  g.makeDeferIdempotent(i);
  await i.deferReply(); await i.deferReply();
  assert.equal(calls, 1);
  const j = { deferred: false, replied: false, deferReply: async () => { const e = new Error('Unknown interaction'); e.code = 10062; throw e; } };
  g.makeDeferIdempotent(j);
  await j.deferReply(); // no throw
});
test('errors.report swallows transient without webhook/db', async () => {
  process.env.ERROR_WEBHOOK_URL = 'https://invalid.example/hook';
  const { report } = require('../src/errors');
  const e = new Error('Unknown interaction'); e.code = 10062;
  await report('interactionCreate', e); // resolves, no fetch attempted (would still resolve, but must not throw)
  delete process.env.ERROR_WEBHOOK_URL;
});
