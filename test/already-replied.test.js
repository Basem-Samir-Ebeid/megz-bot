const { test } = require('node:test');
const assert = require('node:assert');
const guard = require('../src/interactionGuard');
const fc = require('../src/familyCard');

test('reply after auto-defer becomes editReply (no AlreadyReplied)', async () => {
  const calls = [];
  const i = {
    deferred: true, replied: false,
    deferReply: async () => { throw new Error('already been acknowledged'); },
    reply: async () => { const e = new Error('The reply to this interaction has already been sent or deferred.'); e.code = 'InteractionAlreadyReplied'; throw e; },
    editReply: async (o) => { calls.push(o); return o; },
    followUp: async (o) => o,
  };
  guard.makeInteractionIdempotent(i);
  await i.deferReply();
  const r = await i.reply({ content: 'تمام', flags: 64 });
  assert.equal(r.content, 'تمام');
  assert.equal(calls[0].flags, undefined);
});

test('editReply before any reply becomes reply; transient errors detected', async () => {
  const i = {
    deferred: false, replied: false,
    deferReply: async () => null,
    reply: async (o) => { i.replied = true; return o; },
    editReply: async () => { throw new Error('not deferred'); },
    followUp: async (o) => o,
  };
  guard.makeInteractionIdempotent(i);
  assert.equal((await i.editReply({ content: 'x' })).content, 'x');
  const e = new Error('The reply to this interaction has already been sent or deferred.');
  e.code = 'InteractionAlreadyReplied';
  assert.equal(guard.isTransientInteractionError(e), true);
});

test('family report hides errors older than 24h, keeps fresh ones', () => {
  const now = Date.now();
  assert.equal(fc.isFreshError(new Date(now - 40 * 60000), now), true);
  assert.equal(fc.isFreshError(new Date(now - 26 * 3600000), now), false);
  assert.equal(fc.isFreshError(new Date(now - 68 * 3600000), now), false);
  assert.equal(fc.isFreshError(null, now), false);
});
