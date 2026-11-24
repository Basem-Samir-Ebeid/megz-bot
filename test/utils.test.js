const test = require('node:test');
const assert = require('node:assert');
const { parseDuration, fmtMs } = require('../src/utils');

test('parseDuration parses valid units', () => {
  assert.strictEqual(parseDuration('10m'), 600000);
  assert.strictEqual(parseDuration('2h'), 7200000);
  assert.strictEqual(parseDuration('1d'), 86400000);
  assert.strictEqual(parseDuration('30 s'), 30000);
});

test('parseDuration rejects bad input', () => {
  assert.strictEqual(parseDuration('abc'), null);
  assert.strictEqual(parseDuration(''), null);
  assert.strictEqual(parseDuration(undefined), null);
  assert.strictEqual(parseDuration('5x'), null);
});

test('fmtMs formats durations', () => {
  assert.ok(fmtMs(3600000).includes('1'));
  assert.ok(typeof fmtMs(0) === 'string');
});
