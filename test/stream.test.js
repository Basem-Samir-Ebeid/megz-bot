// اختبارات منطق الستريم النقي: ليفل/نقاط، توزيع التوقعات، أوامر، روابط، TTS.
// تشغيل: node --test test/stream.test.js
const test = require('node:test');
const assert = require('node:assert');
const core = require('../src/streamCore');

test('levelForPoints: منحنى sqrt', () => {
  assert.equal(core.levelForPoints(0), 1);
  assert.equal(core.levelForPoints(99), 1);
  assert.equal(core.levelForPoints(100), 2);
  assert.equal(core.levelForPoints(399), 2);
  assert.equal(core.levelForPoints(400), 3);
  assert.equal(core.levelForPoints(900), 4);
  assert.equal(core.levelForPoints(-50), 1);
  assert.equal(core.pointsForLevel(1), 0);
  assert.equal(core.pointsForLevel(5), 1600);
});

test('payoutShares: الفايزين يقسموا الـ pool بنسبة الرهان', () => {
  const bets = [
    { discord_id: 'a', option_idx: 0, points: 100 },
    { discord_id: 'b', option_idx: 0, points: 300 },
    { discord_id: 'c', option_idx: 1, points: 200 },
  ];
  const out = core.payoutShares(bets, 0); // pool=600, a=150, b=450
  assert.equal(out.get('a'), 150);
  assert.equal(out.get('b'), 450);
  assert.equal(out.has('c'), false);
});

test('payoutShares: الكسور متضيعش — المجموع = الـ pool بالظبط', () => {
  const bets = [
    { discord_id: 'a', option_idx: 0, points: 1 },
    { discord_id: 'b', option_idx: 0, points: 1 },
    { discord_id: 'c', option_idx: 0, points: 1 },
    { discord_id: 'd', option_idx: 1, points: 7 },
  ];
  const out = core.payoutShares(bets, 0); // pool=10 على 3 فايزين
  assert.equal([...out.values()].reduce((s, v) => s + v, 0), 10);
});

test('payoutShares: مفيش فايز/محدش كسب = استرداد كامل', () => {
  const bets = [
    { discord_id: 'a', option_idx: 0, points: 50 },
    { discord_id: 'b', option_idx: 1, points: 70 },
  ];
  assert.equal(core.payoutShares(bets, null).get('a'), 50);
  assert.equal(core.payoutShares(bets, 5).get('b'), 70); // اختيار محدش راهن عليه
  assert.equal(core.payoutShares([], 0).size, 0);
});

test('parseStreamCommand: إنجليزي + عربي، وبيتجاهل غير المعروف', () => {
  assert.deepEqual(core.parseStreamCommand('!points'), { cmd: 'points', args: '' });
  assert.equal(core.parseStreamCommand('!نقاطي').cmd, 'points');
  assert.deepEqual(core.parseStreamCommand('!predict 2 100'), { cmd: 'predict', args: '2 100' });
  assert.equal(core.parseStreamCommand('!توقع 1 50').cmd, 'predict');
  assert.equal(core.parseStreamCommand('!song https://youtu.be/x').cmd, 'song');
  assert.equal(core.parseStreamCommand('hello'), null);
  assert.equal(core.parseStreamCommand('!unknowncmd'), null);
});

test('checkSongUrl: SSRF شكلي', () => {
  assert.equal(core.checkSongUrl('https://www.youtube.com/watch?v=x').ok, true);
  assert.equal(core.checkSongUrl('http://127.0.0.1/admin').ok, false);
  assert.equal(core.checkSongUrl('http://192.168.1.1/').ok, false);
  assert.equal(core.checkSongUrl('http://169.254.169.254/latest').ok, false);
  assert.equal(core.checkSongUrl('file:///etc/passwd').ok, false);
  assert.equal(core.checkSongUrl('https://user:pass@example.com/').ok, false);
  assert.equal(core.checkSongUrl('مش لينك').ok, false);
});

test('ttsTextOk: طول/لينكات/ألفاظ', () => {
  assert.equal(core.ttsTextOk('أهلا بالشات').ok, true);
  assert.equal(core.ttsTextOk('x'.repeat(201)).ok, false);
  assert.equal(core.ttsTextOk('شوف https://example.com').ok, false);
  assert.equal(core.ttsTextOk('').ok, false);
});
