// اختبارات الجزء B من فجوات Rotti: متجر ثيمات بطاقة الرانك + دابل XP + الشارات على البطاقة.
// من غير داتابيز ولا شبكة — كتالوج/قوائم نقية + رسم بطاقة + حجم حمولة /eco.
const test = require('node:test');
const assert = require('node:assert');
const rt = require('../src/rankThemes');
const { rankCard, RANK_PRESETS } = require('../src/rankCard');

test('theme catalog: unique keys, sane prices, presets exist', () => {
  const keys = rt.THEMES.map((t) => t.key);
  assert.strictEqual(new Set(keys).size, keys.length, 'duplicate theme key');
  for (const t of rt.THEMES) {
    assert.ok(t.nameAr, `${t.key} missing nameAr`);
    assert.ok(Number.isInteger(t.price) && t.price >= 0, `${t.key} bad price`);
    assert.ok(RANK_PRESETS[t.key], `${t.key} has no rankCard preset`);
    assert.strictEqual(RANK_PRESETS[t.key].length, 3);
    for (const c of RANK_PRESETS[t.key]) assert.match(c, /^#[0-9a-f]{6}$/i);
  }
  const royal = rt.themeByKey('royal_gold');
  assert.strictEqual(royal.ownerOnly, true);
  assert.strictEqual(royal.price, 0);
  assert.strictEqual(rt.THEMES.filter((t) => t.ownerOnly).length, 1);
  assert.ok(rt.THEMES.filter((t) => !t.ownerOnly && !t.rewardOnly).every((t) => t.price > 0));
  assert.strictEqual(rt.themeByKey('wrapped_gold').rewardOnly, true);
  assert.strictEqual(rt.DOUBLE_XP.hours, 24);
  assert.ok(rt.DOUBLE_XP.price > 0);
  assert.strictEqual(rt.MAX_SELECTED_BADGES, 6);
});

test('themeByKey / parseList / formatList', () => {
  assert.strictEqual(rt.themeByKey('NEBULA').key, 'nebula');
  assert.strictEqual(rt.themeByKey(' nebula ').key, 'nebula');
  assert.strictEqual(rt.themeByKey('nope'), null);
  assert.strictEqual(rt.themeByKey(null), null);
  assert.deepStrictEqual(rt.parseList('a, B ,a,,c'), ['a', 'b', 'c']);
  assert.deepStrictEqual(rt.parseList(''), []);
  assert.deepStrictEqual(rt.parseList(null), []);
  assert.deepStrictEqual(rt.parseList(['X', 'x', ' y ']), ['x', 'y']);
  assert.strictEqual(rt.formatList(['Nebula', 'ice', 'nebula']), 'nebula,ice');
  assert.strictEqual(rt.formatList([]), '');
  assert.deepStrictEqual(rt.parseList(rt.formatList(['a', 'b'])), ['a', 'b']);
});

test('rankCard renders PNG with new params (invalid avatar falls back)', async () => {
  const buf = await rankCard({
    username: 'MeGz', avatarUrl: 'not-a-url', level: 12, xp: 340, need: 970,
    rank: 3, vlevel: 5, preset: 'royal_gold', prestige: 1,
    coins: 12345, weeklyPoints: 56, badges: ['🏆', '⭐', '🔥', '💎', '🎯', '👑', '➕'], badgePoints: 420,
  });
  assert.ok(Buffer.isBuffer(buf) && buf.length > 1000);
  assert.deepStrictEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]); // PNG magic
});

test('rankCard backward compatible without new params', async () => {
  const buf = await rankCard({
    username: 'Old', avatarUrl: '', level: 1, xp: 10, need: 100, rank: 9, vlevel: 0, preset: 'violet',
  });
  assert.ok(Buffer.isBuffer(buf) && buf.length > 1000);
  assert.deepStrictEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  // كل الثيمات الجديدة بترسم من غير ما تقع
  for (const t of rt.THEMES) {
    const b = await rankCard({ username: 'T', avatarUrl: '', level: 2, xp: 5, need: 155, rank: 1, preset: t.key, coins: 0, weeklyPoints: 0 });
    assert.ok(b.length > 1000, t.key);
  }
});

test('levels exports xp boost helpers', () => {
  const levels = require('../src/levels');
  assert.strictEqual(typeof levels.xpBoostMult, 'function');
  assert.strictEqual(typeof levels.clearXpBoostCache, 'function');
  levels.clearXpBoostCache('g', 'u'); // مبيقعش على مفتاح مش موجود
});

test('economy payload sizes stay under Discord 8000 limit', () => {
  const items = require('../src/commands/groups/economy_items');
  const rank = items.find((c) => c.data.name === 'rank');
  assert.ok(rank, 'rank item exists');
  const rankJson = rank.data.toJSON();
  const optNames = (rankJson.options || []).map((o) => o.name);
  for (const n of ['preset', 'bg', 'color', 'reset', 'shop', 'buy', 'badges']) assert.ok(optNames.includes(n), `rank option ${n}`);
  assert.ok(JSON.stringify(rankJson).length < 8000);

  const { makeGroup } = require('../src/commandGroup');
  const group = makeGroup({ name: 'eco', description: 'أوامر الاقتصاد', items });
  const groupSize = JSON.stringify(group.data.toJSON()).length;
  assert.ok(groupSize < 8000, `economy_items group payload ${groupSize}`);

  // مجموعة /eco الحقيقية كاملة (مع econplus) — الحد الفعلي عند النشر
  const eco = require('../src/commands/economy');
  for (const cmd of eco) {
    const size = JSON.stringify(cmd.data.toJSON()).length;
    assert.ok(size < 8000, `/${cmd.data.name} payload ${size} >= 8000`);
  }
});
