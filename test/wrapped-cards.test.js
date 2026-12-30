// اختبارات كروت Wrapped والشارات متعددة الصفحات — رسم PNG فعلي من غير DB/شبكة.
const test = require('node:test');
const assert = require('node:assert');
const wrappedCards = require('../src/wrappedCards');
const badgeCards = require('../src/badgeCards');
const badgeSystem = require('../src/badgeSystem');
const pager = require('../src/cardPager');

const isPng = (buf) => Buffer.isBuffer(buf) && buf.length > 1000
  && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;

const recap = {
  messages: 2110, voiceSeconds: 256 * 3600 + 1800, gameWins: 1055,
  peakHour: 23, topGame: { game: 'missing', wins: 300 },
  voiceHours: Array.from({ length: 24 }, (_, h) => (h === 23 ? 90000 : h * 900)),
  gamesTried: 19, winRank: 2, voiceRank: 3,
  level: 66, xp: 6746, coins: 17060, badgesCount: 12, badgePoints: 420,
  sinceLast: { messages: 3, voiceSeconds: 225 * 60, gameWins: 0, winRankFrom: 2, winRankTo: 2 },
};
const wrappedData = {
  username: 'Basem', avatarUrl: 'not-a-url', guildName: 'MeGz', year: 2026,
  recap, reward: { badgeNew: true, themeNew: true },
};

test('wrapped: all 7 pages render PNG', async () => {
  assert.strictEqual(wrappedCards.TOTAL, 7);
  for (let p = 0; p < wrappedCards.TOTAL; p++) {
    assert.ok(isPng(await wrappedCards.renderWrappedPage(wrappedData, p)), `page ${p}`);
  }
});

test('wrapped: first-visit sinceLast=null and empty recap render', async () => {
  const d = { ...wrappedData, recap: { ...recap, sinceLast: null, topGame: null, voiceHours: [] } };
  assert.ok(isPng(await wrappedCards.renderWrappedPage(d, 5)));
  assert.ok(isPng(await wrappedCards.renderWrappedPage({ username: 'X', year: 2026, recap: {} }, 0)));
  assert.strictEqual(wrappedCards.clampPage(-3), 0);
  assert.strictEqual(wrappedCards.clampPage(99), wrappedCards.TOTAL - 1);
});

const badgeData = {
  username: 'Basem', avatarUrl: '', guildName: 'MeGz', targetId: '111',
  totalBadges: badgeSystem.BADGES.length, totalPoints: 420, collectorRank: 1,
  owned: badgeSystem.BADGES.slice(0, 8).map((badge, idx) => ({ badge, rarityPct: 100 - idx * 11 })),
  missing: badgeSystem.BADGES.slice(8).map((badge) => ({
    badge, secret: !!badge.secret, current: 3, target: badge.target, ratio: 0.4,
  })),
  collectors: [
    { userId: '111', name: 'Basem', count: 12, points: 420 },
    { userId: '222', name: 'Omar', count: 9, points: 300 },
  ],
};

test('badges: overview/missing/collectors pages render PNG', async () => {
  const total = badgeCards.totalPages(badgeData);
  assert.strictEqual(total, 1 + Math.ceil(badgeData.missing.length / badgeCards.PER_MISSING) + 1);
  for (let p = 0; p < total; p++) {
    assert.ok(isPng(await badgeCards.renderBadgePage(badgeData, p)), `page ${p}`);
  }
  // مفيش شارات ومفيش جامعين — برضه بيرسم
  const empty = { ...badgeData, owned: [], missing: [], collectors: [], collectorRank: null };
  for (let p = 0; p < badgeCards.totalPages(empty); p++) {
    assert.ok(isPng(await badgeCards.renderBadgePage(empty, p)), `empty page ${p}`);
  }
});

test('pager: session payload has buttons, share only for wrapped', async () => {
  const wp = await pager.start('wrp', '111', wrappedData, 0);
  assert.ok(isPng(wp.files[0].attachment));
  const wIds = wp.components[0].components.map((b) => b.data.custom_id);
  assert.ok(wIds.some((id) => id.endsWith(':prev')));
  assert.ok(wIds.some((id) => id.endsWith(':next')));
  assert.ok(wIds.some((id) => id.endsWith(':share')));
  assert.strictEqual(wp.components[0].components[0].data.disabled, true); // prev مقفول أول صفحة

  const bp = await pager.start('bdg', '111', badgeData, 1);
  const bIds = bp.components[0].components.map((b) => b.data.custom_id);
  assert.strictEqual(bIds.length, 2); // من غير share
  assert.ok(bIds.every((id) => id.startsWith('bdg:')));
});

test('pager: non-owner and expired session are rejected', async () => {
  const payload = await pager.start('wrp', '111', wrappedData, 0);
  const nextId = payload.components[0].components[1].data.custom_id;
  let replied = null;
  await pager.onButton({
    customId: nextId, user: { id: '999' },
    reply: async (x) => { replied = x; },
  });
  assert.ok(replied?.embeds?.length, 'non-owner must get rejection embed');

  replied = null;
  await pager.onButton({
    customId: 'wrp:deadbeef:next', user: { id: '111' },
    reply: async (x) => { replied = x; },
  });
  assert.ok(replied?.embeds?.length, 'unknown session must get expiry embed');
});
