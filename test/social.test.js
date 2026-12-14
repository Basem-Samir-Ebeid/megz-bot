// اختبارات نقية: فلتر عربي ذكي + استيراد + ship/توافق + أسعار بورصة (من غير ديسكورد/DB)
const test = require('node:test');
const assert = require('node:assert');
const filter = require('../src/arabicFilter');
const { mapImport } = require('../src/importer');
const social = require('../src/social');
const stocks = require('../src/stocks');

test('arabic smart filter catches evasion, spares innocent text', () => {
  const B = ['كلب', 'free nitro'];
  for (const t of ['انت كلب', 'كلـــب', 'كَلْب', 'ya kalb', 'k4lb', 'ك ل ب', 'k.l.b', 'الكلب', 'كلبه', 'fr33 n1tro']) {
    assert.ok(filter.findBanned(t, B), t);
  }
  for (const t of ['أكل بالهنا والشفا', 'سلام عليكم يا جماعة', 'كل سنة وانت طيب']) {
    assert.strictEqual(filter.findBanned(t, B), null, t);
  }
});

test('import maps known shapes and reports honest skips', () => {
  const m = mapImport({
    customCommands: [{ trigger: '!سلام', reply: 'وعليكم السلام' }, { name: 'bad name!', response: 'x' }],
    welcome: { message: 'أهلاً {user}', channel: '999' },
    levels: { minXp: 10, maxXp: 30, roleRewards: [1] },
    automod: { bannedWords: ['كلب', 'كلب'] },
    members: [{ xp: 5 }],
  });
  assert.deepStrictEqual(m.customcmds, [{ name: 'سلام', response: 'وعليكم السلام' }]);
  assert.strictEqual(m.welcome.welcome_msg, 'أهلاً {user}');
  assert.deepStrictEqual(m.levels, { xp_min: 10, xp_max: 30 });
  assert.deepStrictEqual(m.bannedWords, ['كلب']);
  assert.ok(m.skipped.length >= 3);
  assert.ok(mapImport({ foo: 1 }).error);
  assert.ok(mapImport(null).error);
});

test('ship/compat are pair-stable and order-independent', () => {
  assert.deepStrictEqual(social.ship('111', '222'), social.ship('222', '111'));
  assert.strictEqual(social.ship('111', '111').percent, 100);
  const c = social.compat('111', '222');
  assert.strictEqual(c.rows.length, 5);
  assert.ok(c.avg >= 0 && c.avg <= 100);
});

test('stock prices are deterministic and bounded', () => {
  for (const t of stocks.TICKERS) {
    const p = stocks.priceAt(t.symbol, 500000);
    assert.strictEqual(p, stocks.priceAt(t.symbol, 500000));
    assert.ok(p > t.base * 0.2 && p < t.base * 5, `${t.symbol} ${p}`);
  }
  assert.strictEqual(stocks.priceAt('NOPE', 1), null);
});
