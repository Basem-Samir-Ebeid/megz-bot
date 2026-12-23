// اختبارات Part A من Rotti gaps: نظام الشارات + Wrapped (منطق نقي بس،
// من غير DB ولا ديسكورد) + حدود JSON أوامر /badges و /activity.
const test = require('node:test');
const assert = require('node:assert');

const badgeSystem = require('../src/badgeSystem');
const wrapped = require('../src/wrapped');
const { BADGES, byKey, progressFor, earnedKeys, badgePoints } = badgeSystem;

test('badge defs: unique keys, original 8 kept, full shape', () => {
  const keys = BADGES.map((b) => b.key);
  assert.strictEqual(new Set(keys).size, keys.length, 'duplicate badge key');
  for (const k of ['first_daily', 'level5', 'level10', 'level25', 'rich', 'recruiter', 'gamer', 'veteran']) {
    assert.ok(byKey[k], `original badge ${k} missing`);
  }
  for (const b of BADGES) {
    assert.ok(b.icon && b.name && b.desc, `${b.key} missing icon/name/desc`);
    assert.ok(Number.isInteger(b.points) && b.points > 0, `${b.key} bad points`);
    assert.ok(b.target > 0 && b.metric, `${b.key} bad target/metric`);
  }
  // محطات العضوية والألعاب والسرية
  assert.strictEqual(byKey.loyal3.target, 90);
  assert.strictEqual(byKey.loyal6.target, 180);
  assert.strictEqual(byKey.loyal12.target, 365);
  assert.strictEqual(byKey.veteran.target, 90);
  assert.strictEqual(byKey.emoji_master.game, 'emoji');
  assert.strictEqual(byKey.pubg_expert.game, 'pubg');
  assert.strictEqual(byKey.word_chain_master.game, 'chain');
  assert.strictEqual(byKey.place_explorer.game, 'guessplace');
  assert.strictEqual(byKey.clue_master.game, 'oneclue');
  assert.strictEqual(byKey.grandmaster.target, 100);
  assert.strictEqual(byKey.night_owl.secret, true);
  assert.strictEqual(byKey.night_owl.target, 3600);
  assert.strictEqual(byKey.wrapped_fan.secret, true);
});

test('progressFor: thresholds, capping, game wins, secrets', () => {
  assert.deepStrictEqual(progressFor('level10', { level: 7 }),
    { current: 7, target: 10, earned: false, ratio: 0.7 });
  assert.strictEqual(progressFor('level10', { level: 42 }).current, 10); // مقصوص
  assert.strictEqual(progressFor('level10', { level: 42 }).earned, true);
  assert.strictEqual(progressFor('first_daily', { lastDaily: null }).earned, false);
  assert.strictEqual(progressFor('first_daily', { lastDaily: new Date() }).earned, true);
  assert.strictEqual(progressFor('emoji_master', { gameWins: { emoji: 25 } }).earned, true);
  assert.strictEqual(progressFor('emoji_master', { gameWins: { pubg: 99 } }).earned, false);
  // grandmaster بيجمع من gameWins لو totalWins مش موجود
  assert.strictEqual(progressFor('grandmaster', { gameWins: { emoji: 60, chain: 40 } }).earned, true);
  assert.strictEqual(progressFor('grandmaster', { totalWins: 100, gameWins: {} }).earned, true);
  assert.strictEqual(progressFor('night_owl', { nightVoiceSeconds: 3599 }).earned, false);
  assert.strictEqual(progressFor('night_owl', { nightVoiceSeconds: 3600 }).earned, true);
  assert.strictEqual(progressFor('wrapped_fan', { wrappedViewed: true }).earned, true);
  assert.strictEqual(progressFor('loyal12', { joinedDays: 364 }).earned, false);
  assert.strictEqual(progressFor('loyal12', { joinedDays: 365 }).earned, true);
  assert.deepStrictEqual(progressFor('nope', {}), { current: 0, target: 0, earned: false, ratio: 0 });
  assert.deepStrictEqual(progressFor(byKey.rich, {}).current, 0); // metrics فاضية ما توقّعش
});

test('earnedKeys + badgePoints', () => {
  const earned = earnedKeys({
    level: 10, balance: 20000, lastDaily: '2026-01-01', invites: 5,
    gamePoints: 50, joinedDays: 200, gameWins: { emoji: 25 }, totalWins: 25,
    nightVoiceSeconds: 0, wrappedViewed: false,
  });
  for (const k of ['first_daily', 'level5', 'level10', 'rich', 'recruiter', 'gamer',
    'veteran', 'loyal3', 'loyal6', 'emoji_master']) {
    assert.ok(earned.includes(k), `${k} should be earned`);
  }
  for (const k of ['level25', 'loyal12', 'grandmaster', 'night_owl', 'wrapped_fan']) {
    assert.ok(!earned.includes(k), `${k} should not be earned`);
  }
  assert.strictEqual(badgePoints(['level5', 'level10', 'unknown-key']), byKey.level5.points + byKey.level10.points);
  assert.strictEqual(badgePoints([]), 0);
  assert.strictEqual(badgePoints(), 0);
});

test('wrapped pure helpers: titleFor / fmtDuration / hourLabel / scoreFor', () => {
  assert.match(wrapped.titleFor({ gameWins: 100 }), /بطل الألعاب/);
  assert.match(wrapped.titleFor({ voiceSeconds: 100 * 3600 }), /صوت السيرفر/);
  assert.match(wrapped.titleFor({ messages: 5000 }), /ماكينة الكلام/);
  assert.match(wrapped.titleFor({}), /بداية الحكاية/);
  assert.match(wrapped.titleFor({ messages: 10 }), /بداية الحكاية/);
  assert.strictEqual(wrapped.fmtDuration(3661), '1 ساعة و 1 دقيقة');
  assert.strictEqual(wrapped.fmtDuration(120), '2 دقيقة');
  assert.strictEqual(wrapped.fmtDuration(0), '0 ثانية');
  assert.strictEqual(wrapped.hourLabel(0), '00:00');
  assert.strictEqual(wrapped.hourLabel(23), '23:00');
  assert.strictEqual(wrapped.hourLabel(null), '—');
  assert.ok(wrapped.scoreFor({ messages: 100, voiceSeconds: 3600, gameWins: 2 }) > 100);
});

test('/badges and /activity JSON within Discord limits', () => {
  const badgesCmd = require('../src/events/achievements').cmds[0];
  const activityCmds = require('../src/commands/activity');
  const activityCmd = activityCmds.find((c) => c.data.name === 'activity');
  assert.ok(activityCmd, '/activity missing');
  for (const cmd of [badgesCmd, activityCmd]) {
    const json = cmd.data.toJSON();
    assert.ok((json.options || []).length <= 25, `/${json.name} too many options`);
    for (const sub of json.options || []) {
      assert.ok((sub.options || []).length <= 25, `/${json.name} ${sub.name} too many options`);
    }
    const payload = Buffer.byteLength(JSON.stringify(json), 'utf8');
    assert.ok(payload < 8000, `/${json.name} payload ${payload} >= 8000`);
  }
  const badgesSubs = badgesCmd.data.toJSON().options.map((o) => o.name);
  assert.deepStrictEqual(badgesSubs, ['view', 'missing', 'collectors']);
  const activitySubs = activityCmd.data.toJSON().options.map((o) => o.name);
  assert.ok(activitySubs.includes('wrapped'), '/activity wrapped missing');
});
