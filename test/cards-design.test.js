// توحيد كروت الخدمات على cardKit + مفاتيح الداشبورد — رسم PNG فعلي من غير DB/شبكة.
const test = require('node:test');
const assert = require('node:assert');
const kit = require('../src/cardKit');
const { DEFAULTS } = require('../src/config');

const isPng = (buf) => Buffer.isBuffer(buf) && buf.length > 1000
  && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;

test('cardKit serviceCard: stats/rows/progress render PNG', async () => {
  assert.ok(isPng(await kit.serviceCard({
    kicker: 'MEGZ | TEST', en: 'Test', ar: 'اختبار', username: 'Basem', guildName: 'MeGz',
    stats: [{ ar: 'أ', en: 'A', value: '1' }, { ar: 'ب', en: 'B', value: '2', accent: kit.GREEN }],
    progress: { labelAr: 'تقدم', labelEn: 'PROGRESS', ratio: 0.5 },
  })));
  const rows = Array.from({ length: 10 }, (_, i) => ({ icon: `#${i + 1}`, label: `User${i}`, value: `${i} XP` }));
  assert.ok(isPng(await kit.serviceCard({ en: 'Board', ar: 'لوحة', rows })));
  assert.ok(isPng(await kit.serviceCard({ en: 'Empty', ar: 'فاضي' })));
});

test('unified cards render PNG (rank/profile/achievement/welcome/prayer/win/wrapped)', async () => {
  assert.ok(isPng(await require('../src/rankCard').rankCard({
    username: 'Basem', level: 66, xp: 4000, need: 6746, rank: 2, vlevel: 30,
    coins: 17060, weeklyPoints: 320, badges: ['🏆'], badgePoints: 420,
  })));
  assert.ok(isPng(await require('../src/rankCard').rankCard({ username: 'X', level: 1, xp: 0, need: 100, rank: 9 })));
  assert.ok(isPng(await require('../src/profileCard').renderProfileCard({
    username: 'Basem', level: 66, balance: 17060, rep: 42, repGlobal: 100, streak: 12,
    partnerName: 'Omar', badges: ['🏆'], prefs: { bio: 'نبذة' },
  })));
  assert.ok(isPng(await require('../src/achievementCard').achievementCard({
    username: 'Basem', title: 'إنجاز جديد', enTitle: 'Achievement unlocked', subtitle: '🏆 البطل', guildName: 'MeGz',
  })));
  const w = require('../src/welcomeImage');
  assert.ok(isPng(await w.renderWelcome(
    { title: 'أهلاً بك في {serverName}', subtitle: 'أنت العضو رقم {memberCount}' },
    { username: 'Basem', serverName: 'MeGz', memberCount: 30 })));
  const { normalizeFreeConfig } = require('../src/welcomeConfig');
  assert.ok(isPng(await w.renderFree(normalizeFreeConfig({}),
    { username: 'Basem', serverName: 'MeGz', memberCount: 30, memberNumber: 31 })));
  assert.ok(isPng(require('../src/prayerPlus').renderCard(
    [{ city: 'القاهرة', timings: { Fajr: '05:10', Dhuhr: '11:45', Asr: '14:50', Maghrib: '17:05', Isha: '18:30' } }],
    'الأربعاء')));
  assert.ok(isPng(await require('../src/winCard').winCard('', { username: 'Basem' }, true, 'سباق')));
  assert.ok(isPng(await require('../src/wrapped').wrappedCard({
    username: 'Basem', year: 2026, guildName: 'MeGz',
    recap: { messages: 10, voiceSeconds: 3600, gameWins: 2, peakHour: 23 },
  })));
});

test('dashboard toggles: achievements defaults include new keys', () => {
  const a = DEFAULTS.achievements;
  assert.strictEqual(a.announce_enabled, true);
  assert.strictEqual(a.membership_enabled, true);
  assert.strictEqual(a.membership_channel, null);
  assert.strictEqual(a.wrapped_enabled, true);
  assert.strictEqual(a.card_enabled, true);
});

test('عائلة موف MeGz في قوالب الكروت: 8 أشكال مجانية + نسخ معلومات العضو', () => {
  const WT = require('../src/welcomeTemplates');
  assert.equal(WT.MG.length, 8);
  assert.equal(WT.COUNT, WT.NB0 + 2);
  assert.equal(WT.tierOf(WT.NB0), 'free');
  assert.equal(WT.tierOf(WT.NB0 + 1), 'free');
  assert.equal(WT.info(WT.NB0).palette, 'أسود ليلي');
  assert.equal(WT.spec(WT.NB0).info, false);
  assert.equal(WT.spec(WT.NB0 + 1).info, true);
  for (let v = 0; v < 8; v++) {
    assert.equal(WT.tierOf(WT.MG0 + v), 'free');
    assert.equal(WT.tierOf(WT.MG0 + 8 + v), 'free');
    assert.ok(WT.info(WT.MG0 + v).palette.includes('موف'));
    assert.equal(WT.spec(WT.MG0 + v).info, false);
    assert.equal(WT.spec(WT.MG0 + 8 + v).info, true);
  }
  const { RANK_PRESETS } = require('../src/rankCard');
  for (const k of ['megz_purple', 'megz_orbital', 'megz_glow', 'megz_deep']) assert.ok(RANK_PRESETS[k], k);
});
