const { test } = require('node:test');
const assert = require('node:assert');
// access.js بيطلب db/discord.js — القرار نفسه نقي وبيتختبر من غير قاعدة
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://x:x@localhost:5432/x';
const { familyGateDecision } = require('../src/access');

test('Pop free always (even if music premium, no sub)', () => {
  assert.equal(familyGateDecision('pop', { premium: true }).ok, true);
  assert.equal(familyGateDecision('pop', {}).ok, true);
});
test('Rock/Jazz subscription-only', () => {
  assert.equal(familyGateDecision('rock', {}).ok, false);
  assert.equal(familyGateDecision('jazz', { premium: false }).ok, false);
  assert.equal(familyGateDecision('rock', { subFeatures: ['music'] }).ok, true);
  assert.equal(familyGateDecision('jazz', { subFeatures: ['*'] }).ok, true);
  assert.equal(familyGateDecision('rock', { subFeatures: ['tickets'] }).ok, false);
  assert.equal(familyGateDecision('rock', { override: 'allow' }).ok, true);
  assert.equal(familyGateDecision('rock', { override: 'deny', subFeatures: ['*'] }).ok, false);
});
test('Quran/Voice follow service premium gate', () => {
  assert.equal(familyGateDecision('quran', { premium: false }).ok, true);
  assert.equal(familyGateDecision('quran', { premium: true }).ok, false);
  assert.equal(familyGateDecision('quran', { premium: true, subFeatures: ['quranradio'] }).ok, true);
  assert.equal(familyGateDecision('voice', { premium: true }).ok, false);
  assert.equal(familyGateDecision('voice', { premium: true, subFeatures: ['voiceguard'] }).ok, true);
});
test('main untouched, global disable blocks family', () => {
  assert.equal(familyGateDecision('main', { premium: true }).ok, true);
  assert.equal(familyGateDecision('pop', { globallyDisabled: true }).ok, false);
});
