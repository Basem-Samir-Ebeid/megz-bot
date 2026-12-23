// اختبارات واجهات الألعاب (Riot/Steam/ويكيبيديا) بـ fetch وهمي — من غير شبكة ولا مفاتيح حقيقية.
const test = require('node:test');
const assert = require('node:assert');
const api = require('../src/gamesApi');

const jsonRes = (data, status = 200) => ({ ok: status < 300, status, json: async () => data });

test('parseRiotId / parseSteamInput', () => {
  assert.deepStrictEqual(api.parseRiotId('Faker#KR1'), { gameName: 'Faker', tagLine: 'KR1' });
  assert.strictEqual(api.parseRiotId('Faker'), null);
  assert.strictEqual(api.parseRiotId('#TAG'), null);
  assert.deepStrictEqual(api.parseSteamInput('76561198000000000'), { steamId: '76561198000000000' });
  assert.deepStrictEqual(api.parseSteamInput('https://steamcommunity.com/id/gabelogannewell'), { vanity: 'gabelogannewell' });
  assert.deepStrictEqual(api.parseSteamInput('https://steamcommunity.com/profiles/76561197960287930'), { steamId: '76561197960287930' });
  assert.strictEqual(api.parseSteamInput('!!'), null);
});

test('fmtRank / fmtMatch', () => {
  const lines = api.fmtRank([
    { queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', leaguePoints: 57, wins: 40, losses: 35 },
  ]);
  assert.match(lines[0], /GOLD II/);
  assert.match(lines[1], /غير مصنّف/);
  const match = { info: { queueId: 420, gameDuration: 1800, participants: [
    { puuid: 'p1', win: true, championId: 103, kills: 8, deaths: 2, assists: 11, totalMinionsKilled: 210, neutralMinionsKilled: 12 },
  ] } };
  const s = api.fmtMatch(match, 'p1', { 103: 'Ahri' });
  assert.match(s, /فوز/); assert.match(s, /Ahri/); assert.match(s, /8\/2\/11/); assert.match(s, /CS 222/);
  assert.strictEqual(api.fmtMatch(match, 'nope', {}), null);
});

test('fmtSteamProfile / fmtCsStats', () => {
  const lines = api.fmtSteamProfile({
    player: { personastate: 1, gameextrainfo: 'CS2' },
    owned: { game_count: 2, games: [{ name: 'CS2', playtime_forever: 60000 }, { name: 'Dota', playtime_forever: 600 }] },
    recent: [{ name: 'CS2', playtime_2weeks: 1200 }],
  });
  assert.match(lines.join('\n'), /أونلاين/);
  assert.match(lines.join('\n'), /CS2 \(1000 ساعة\)/);
  const cs = api.fmtCsStats({ total_kills: 1000, total_deaths: 800, total_wins: 50, total_mvps: 90, total_kills_headshot: 400, total_time_played: 360000, total_shots_fired: 10000, total_shots_hit: 3000 });
  assert.match(cs.join('\n'), /K\/D: \*\*1.25\*\*/);
  assert.match(cs.join('\n'), /30%/);
});

test('missing keys degrade with nokey, never crash', async () => {
  delete process.env.RIOT_API_KEY; delete process.env.STEAM_API_KEY;
  api._clearCache();
  await assert.rejects(() => api.lolRotation('euw1'), (e) => e.code === 'nokey');
  await assert.rejects(() => api.steamProfile('76561198000000000'), (e) => e.code === 'nokey');
});

test('lolSummoner with mocked fetch + cache', async () => {
  process.env.RIOT_API_KEY = 'test-key';
  let calls = 0;
  api._setFetch(async (url) => {
    calls++;
    if (url.includes('by-riot-id')) return jsonRes({ puuid: 'p1', gameName: 'Faker', tagLine: 'KR1' });
    if (url.includes('summoners/by-puuid')) return jsonRes({ summonerLevel: 500, profileIconId: 1 });
    if (url.includes('entries/by-puuid')) return jsonRes([{ queueType: 'RANKED_SOLO_5x5', tier: 'CHALLENGER', rank: 'I', leaguePoints: 900, wins: 100, losses: 80 }]);
    if (url.includes('champion-masteries')) return jsonRes([{ championId: 103, championLevel: 10, championPoints: 500000 }]);
    if (url.includes('active-games')) return jsonRes({}, 404);
    if (url.includes('versions.json')) return jsonRes(['14.24.1']);
    if (url.includes('champion.json')) return jsonRes({ data: { Ahri: { key: '103', name: 'Ahri' } } });
    return jsonRes({}, 404);
  });
  const r = await api.lolSummoner('Faker#KR1', 'kr');
  assert.strictEqual(r.summoner.summonerLevel, 500);
  assert.strictEqual(r.active, null);
  assert.match(api.fmtRank(r.league)[0], /CHALLENGER/);
  const before = calls;
  await api.lolSummoner('Faker#KR1', 'kr');
  assert.strictEqual(calls, before); // كله من الكاش
  delete process.env.RIOT_API_KEY;
});

test('wikiLookup arabic first, english fallback, notfound', async () => {
  api._setFetch(async (url) => {
    if (url.includes('ar.wikipedia')) return jsonRes({ query: { pages: [{ missing: true }] } });
    if (url.includes('en.wikipedia')) return jsonRes({ query: { pages: [{ title: 'Cairo', extract: 'Cairo is the capital of Egypt.', fullurl: 'https://en.wikipedia.org/wiki/Cairo' }] } });
    return jsonRes({}, 404);
  });
  const r = await api.wikiLookup('القاهرة');
  assert.strictEqual(r.lang, 'en');
  assert.match(r.extract, /capital/);
  api._setFetch(async () => jsonRes({ query: { pages: [{ missing: true }] } }));
  await assert.rejects(() => api.wikiLookup('xyzzy'), (e) => e.code === 'notfound');
});

test('gaming commands shape + payload sizes', () => {
  const cmds = require('../src/commands/gaming');
  assert.deepStrictEqual(cmds.map((c) => c.data.name), ['lol', 'tracker']);
  for (const c of cmds) {
    const j = c.data.toJSON();
    assert.ok(JSON.stringify(j).length < 8000, `${j.name} too big`);
    assert.ok((j.options || []).length <= 25);
  }
  const lolSubs = cmds[0].data.toJSON().options.map((o) => o.name);
  assert.deepStrictEqual(lolSubs, ['summoner', 'rotation', 'lastmatch', 'matches', 'link']);
});
