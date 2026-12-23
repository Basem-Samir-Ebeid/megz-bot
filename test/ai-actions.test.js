'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectIntent } = require('../src/aiActions');

test('family report intents (owner phrasing)', () => {
  assert.equal(detectIntent('اعمل تقرير العيله تاني دلوقتي')?.name, 'family_report');
  assert.equal(detectIntent('شيك على البوتات')?.name, 'family_report');
  assert.equal(detectIntent('حالة العيلة ايه')?.name, 'family_report');
});
test('status / stats / balance', () => {
  assert.equal(detectIntent('البوت شغال؟')?.name, 'bot_status');
  assert.equal(detectIntent('بينج كام')?.name, 'bot_status');
  assert.equal(detectIntent('احصائيات السيرفر')?.name, 'server_stats');
  assert.equal(detectIntent('كام عضو في السيرفر')?.name, 'server_stats');
  assert.equal(detectIntent('رصيدي كام')?.name, 'my_balance');
});
test('write actions parse target/duration', () => {
  const t = detectIntent('اعمل تايم اوت <@123456> 30 دقيقه');
  assert.equal(t?.name, 'timeout'); assert.equal(t.match[2], '123456'); assert.equal(t.match[3], '30');
  assert.equal(detectIntent('اطرد <@999>')?.name, 'kick');
  assert.equal(detectIntent('اعلن: الاجتماع بكرة')?.name, 'announce');
});
test('confirm/cancel + normal chat untouched', () => {
  assert.equal(detectIntent('أكد')?.name, 'confirm');
  assert.equal(detectIntent('إلغي')?.name, 'cancel');
  assert.equal(detectIntent('ازيك عامل ايه النهارده'), null);
  assert.equal(detectIntent('احكيلي نكتة'), null);
});
