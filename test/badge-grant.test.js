const { test } = require('node:test');
const assert = require('node:assert');
const { announcePlan } = require('../src/features/badgeGrant');

test('badge announce: regular badge follows announce toggle/channel', () => {
  assert.deepStrictEqual(
    announcePlan({ announce_enabled: true, announce_channel: '111' }, 'level5'),
    { celebrate: false, channelId: '111' });
  assert.strictEqual(announcePlan({ announce_enabled: false, announce_channel: '111' }, 'level5'), null);
  assert.strictEqual(announcePlan({ announce_enabled: true, announce_channel: null }, 'level5'), null);
});

test('badge announce: membership badge follows membership toggle/channel', () => {
  assert.deepStrictEqual(
    announcePlan({ announce_enabled: false, announce_channel: '111', membership_enabled: true, membership_channel: '222' }, 'loyal6'),
    { celebrate: true, channelId: '222' });
  // من غير روم احتفالات بيقع على روم الإعلان، وقفل الإعلان العادي ما يقفلوش
  assert.deepStrictEqual(
    announcePlan({ announce_enabled: false, announce_channel: '111', membership_enabled: true, membership_channel: null }, 'loyal6'),
    { celebrate: true, channelId: '111' });
  assert.strictEqual(
    announcePlan({ announce_channel: '111', membership_enabled: false, membership_channel: '222' }, 'loyal6'), null);
});

test('badge announce: unknown badge or missing config is silent', () => {
  assert.strictEqual(announcePlan({ announce_channel: '111' }, 'nope'), null);
  assert.strictEqual(announcePlan(null, 'level5'), null);
});
