const test = require('node:test');
const assert = require('node:assert');
const { statusLines, fmtAgo } = require('../src/familyWatch');
test('family status lines online/offline', () => {
  const now = Date.now();
  const st = statusLines([
    { bot_id: 'pop', name: 'MeGz Pop', last_heartbeat: new Date(now - 30000) },
    { bot_id: 'quran', name: 'MeGz Quran', last_heartbeat: new Date(now - 20 * 60000) },
  ], now);
  assert.equal(st.find((b) => b.id === 'pop').online, true);
  assert.equal(st.find((b) => b.id === 'quran').online, false);
  assert.equal(st.find((b) => b.id === 'voice').hb, undefined);
  assert.match(fmtAgo(new Date(now - 20 * 60000), now), /20/);
});

test('family report hourly, offline alert stays 15m', () => {
  const { REPORT_MS, OFFLINE_MS } = require('../src/familyWatch');
  assert.equal(REPORT_MS, 60 * 60 * 1000);
  assert.equal(OFFLINE_MS, 15 * 60 * 1000);
});
