const { test } = require('node:test');
const assert = require('node:assert');
const fc = require('../src/familyCard');

test('family card renders PNG with all bots', async () => {
  const bots = ['main', 'pop', 'rock', 'jazz', 'quran', 'voice'].map((id, i) => ({
    id, name: 'MeGz ' + id, icon: fc.ICONS[id], online: i !== 3, guilds: 1, ping: 170,
    hb: 'دلوقتي', avatarUrl: null, error: i === 3 ? 'x · من دقيقة: boom' : null,
  }));
  const png = await fc.render(bots);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.ok(png.length > 20000);
  assert.match(fc.reportText(bots), /تقرير عيلة MeGz/);
});
