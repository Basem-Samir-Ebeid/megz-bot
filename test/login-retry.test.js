const test = require('node:test');
const assert = require('node:assert');
const { isTransientNetworkError, isFatalLoginError, backoffMs, startDelayMs } = require('../src/loginRetry');

test('handshake timeout is transient, not fatal', () => {
  const e = new Error('Opening handshake has timed out');
  assert.equal(isTransientNetworkError(e), true);
  assert.equal(isFatalLoginError(e), false);
});
test('network codes transient; invalid token fatal', () => {
  assert.equal(isTransientNetworkError(Object.assign(new Error('x'), { code: 'ECONNRESET' })), true);
  assert.equal(isTransientNetworkError(Object.assign(new Error('x'), { code: 'EAI_AGAIN' })), true);
  assert.equal(isFatalLoginError(new Error('An invalid token was provided.')), true);
  assert.equal(isTransientNetworkError(new Error('boom')), false);
});
test('backoff grows and caps at ~60s', () => {
  const noJitter = () => 0;
  assert.equal(backoffMs(0, noJitter), 5000);
  assert.equal(backoffMs(1, noJitter), 10000);
  assert.equal(backoffMs(10, noJitter), 60000);
});
test('family startup is staggered, main first', () => {
  assert.equal(startDelayMs('main', {}), 0);
  assert.ok(startDelayMs('jazz', {}) > startDelayMs('pop', {}));
  assert.equal(startDelayMs('jazz', { BOT_START_DELAY_MS: '0' }), 0);
});
