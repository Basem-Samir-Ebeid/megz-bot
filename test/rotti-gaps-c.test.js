// اختبارات ألعاب Rotti-gap (جزء C): بنوك المحتوى الجديدة، أدوات المطابقة،
// وحجم أوامر /arcade و /party بعد الإضافات — من غير ديسكورد ولا قاعدة بيانات.
const test = require('node:test');
const assert = require('node:assert');
const ng = require('../src/newGames');

const uniqueNorm = (arr) => new Set(arr.map((x) => ng.norm(x))).size;

test('content banks have 50+ unique entries each', () => {
  assert.ok(ng.GUESSPLACE.length >= 50, `GUESSPLACE ${ng.GUESSPLACE.length}`);
  assert.ok(ng.ONECLUE.length >= 50, `ONECLUE ${ng.ONECLUE.length}`);
  assert.ok(ng.MISSING.length >= 50, `MISSING ${ng.MISSING.length}`);
  assert.ok(ng.PUBG.length >= 50, `PUBG ${ng.PUBG.length}`);
  assert.strictEqual(uniqueNorm(ng.GUESSPLACE.map((x) => x.answer)), ng.GUESSPLACE.length, 'guessplace answers unique');
  assert.strictEqual(uniqueNorm(ng.ONECLUE.map((x) => x.answer)), ng.ONECLUE.length, 'oneclue answers unique');
  assert.strictEqual(uniqueNorm(ng.MISSING.map((x) => x.word)), ng.MISSING.length, 'missing words unique');
  assert.strictEqual(uniqueNorm(ng.PUBG.map((x) => x.q)), ng.PUBG.length, 'pubg questions unique');
});

test('guessplace / oneclue / missing entry shapes', () => {
  for (const x of ng.GUESSPLACE) {
    assert.ok(x.answer && x.clue && x.region, `guessplace shape: ${x.answer}`);
    assert.ok(Array.isArray(x.aliases), `aliases array: ${x.answer}`);
    assert.ok(!ng.norm(x.clue).includes(ng.norm(x.answer)), `clue must not contain answer: ${x.answer}`);
  }
  assert.ok(ng.GUESSPLACE.some((x) => x.region === 'مصر'), 'has Egypt landmarks');
  assert.ok(ng.GUESSPLACE.some((x) => x.region !== 'مصر'), 'has world landmarks');
  for (const x of ng.ONECLUE) {
    assert.strictEqual(x.clues.length, 3, `oneclue clues: ${x.answer}`);
    assert.ok(x.clues.every((c) => typeof c === 'string' && c.length > 5), `oneclue clue text: ${x.answer}`);
    assert.ok(Array.isArray(x.aliases), `aliases array: ${x.answer}`);
  }
  for (const x of ng.MISSING) {
    assert.ok([...x.word].length >= 4, `missing word length: ${x.word}`);
    assert.ok(!/\s/.test(x.word), `missing word is one word: ${x.word}`);
  }
});

test('pubg questions have 4 unique choices and a valid answer index', () => {
  for (const x of ng.PUBG) {
    assert.strictEqual(x.choices.length, 4, `choices: ${x.q}`);
    assert.strictEqual(new Set(x.choices.map((c) => ng.norm(c))).size, 4, `unique choices: ${x.q}`);
    assert.ok(Number.isInteger(x.answer) && x.answer >= 0 && x.answer < 4, `answer index: ${x.q}`);
    assert.ok(x.choices.every((c) => c.length <= 80), `button label length: ${x.q}`);
  }
});

test('norm / matches / blankWord', () => {
  assert.strictEqual(ng.norm('  الأَهْرَامَات!! '), 'الاهرامات');
  assert.strictEqual(ng.norm('مكتبةٌ'), 'مكتبه');
  assert.strictEqual(ng.norm('أبو   الهول'), 'ابو الهول');
  const place = ng.GUESSPLACE.find((x) => x.answer === 'أبو الهول');
  assert.ok(ng.matches('ابو الهول', place));
  assert.ok(ng.matches('ابوالهول', place));
  assert.ok(ng.matches('أبو الهول!', place));
  assert.ok(!ng.matches('برج القاهرة', place));
  assert.ok(!ng.matches('', place));
  assert.ok(ng.matches('مكتبه', { word: 'مكتبة' }));
  assert.ok(ng.matches('الموبايل', ng.ONECLUE.find((x) => x.answer === 'الهاتف')));
  assert.strictEqual(ng.blankWord('مكتبة', 2), 'مك⬜بة');
  assert.strictEqual([...ng.blankWord('مكتبة', 0)].filter((c) => c === '⬜').length, 1);
  assert.strictEqual(ng.blankWord('مكتبة', 99), 'مكتب⬜');
  assert.strictEqual(ng.blankWord('', 0), '');
});

test('play functions are exported', () => {
  for (const f of ['playGuessplace', 'playOneClue', 'playMissing', 'playPubg']) {
    assert.strictEqual(typeof ng[f], 'function', f);
  }
});

test('/arcade payload < 8000 with 21 subcommands incl. the new games', () => {
  const arcade = require('../src/commands/games2').find((c) => c.data.name === 'arcade');
  const j = arcade.data.toJSON();
  assert.ok(JSON.stringify(j).length < 8000, `arcade payload ${JSON.stringify(j).length}`);
  assert.ok(j.options.length <= 25, 'subcommands <= 25');
  assert.strictEqual(j.options.length, 21);
  const names = j.options.map((o) => o.name);
  for (const n of ['guessplace', 'oneclue', 'missing', 'pubg']) assert.ok(names.includes(n), `arcade has ${n}`);
});

test('/party payload < 8000, impostor proverbs mode + 30 proverbs', () => {
  const party = require('../src/commands/games3');
  const cmd = party.find((c) => c.data.name === 'party');
  const j = cmd.data.toJSON();
  assert.ok(JSON.stringify(j).length < 8000, `party payload ${JSON.stringify(j).length}`);
  assert.ok(j.options.length <= 25, 'subcommands <= 25');
  const imp = j.options.find((o) => o.name === 'impostor');
  const mode = (imp.options || []).find((o) => o.name === 'mode');
  assert.ok(mode, 'impostor has mode option');
  assert.deepStrictEqual(mode.choices.map((c) => c.value).sort(), ['normal', 'proverbs']);
  const proverbs = party._t.IMPOSTOR_PROVERBS;
  assert.strictEqual(proverbs.length, 30);
  assert.ok(proverbs.every(([cat, p]) => cat === 'أمثال مصرية' && p.length > 5));
  assert.strictEqual(uniqueNorm(proverbs.map(([, p]) => p)), 30, 'proverbs unique');
});
