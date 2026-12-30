const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('/info family bypasses DB gates (diagnostic, owner/admin checked in command)', () => {
  const s = read('src/events/interactionCreate.js');
  assert.match(s, /const diagnosticFamily = cmd\.data\.name === 'info' && effPath === 'family'/);
  assert.match(s, /const allowedAlways = diagnosticFamily \|\|/);
  assert.match(s, /!allowedAlways && !diagnosticFamily\) \{ \/\/ Pop مجاني من الاشتراك بس/);
});

test('/info family failure replies with text fallback, not generic error', () => {
  const s = read('src/events/interactionCreate.js');
  const idx = s.indexOf("i.commandName === 'info' && sub === 'family'");
  const generic = s.indexOf("err('حصل خطأ غير متوقع.')");
  assert.ok(idx > -1 && generic > idx, 'family fallback must run before generic payload');
  assert.match(s, /تعذّر عمل تقرير العيلة دلوقتي/);
  assert.match(s, /i\.editReply\(\{ content: text, embeds: \[\], files: \[\] \}\)/);
});

test('family card text covers offline/stale bots (partial failure)', () => {
  const fc = require('../src/familyCard');
  const bots = ['main', 'pop', 'rock', 'jazz', 'quran', 'voice'].map((id, i) => ({
    id, name: 'MeGz ' + id, icon: fc.ICONS[id], online: i !== 3, version: '1.1.0',
    guilds: 1, ping: i === 3 ? '—' : 170, hb: i === 3 ? 'من 65 ساعة و13 دقيقة' : 'دلوقتي',
    avatarUrl: null, error: i === 3 ? 'uncaughtException · من ساعة: handshake' : null,
  }));
  const text = fc.reportText(bots);
  assert.match(text, /🔴 \*\*MeGz jazz\*\* — أوفلاين/);
  assert.match(text, /آخر نبضة: من 65 ساعة/);
});
