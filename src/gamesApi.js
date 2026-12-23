// واجهات ألعاب خارجية: Riot (League of Legends) + Steam/CS2 + ويكيبيديا.
// مفاتيح من .env: RIOT_API_KEY و STEAM_API_KEY — من غيرهم الأوامر بترد برسالة إعداد واضحة.
// كاش ذاكرة + طابور طلبات متسلسل عشان حدود Riot Personal (20/ثانية، 100/دقيقتين لكل منطقة).
let fetchImpl = (...a) => fetch(...a);

class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const cache = new Map(); // url -> {until, data}
function cacheGet(url) {
  const c = cache.get(url);
  if (c && c.until > Date.now()) return c.data;
  if (c) cache.delete(url);
  return undefined;
}
function cacheSet(url, data, ttlMs) {
  if (cache.size > 500) cache.clear();
  cache.set(url, { until: Date.now() + ttlMs, data });
}

// طابور متسلسل بفاصل أدنى بين الطلبات الخارجية (الكاش بيعدّي الطابور)
let chain = Promise.resolve();
let lastAt = 0;
function throttled(fn) {
  const run = async () => {
    const wait = Math.max(0, lastAt + 60 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
    return fn();
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

async function getJson(url, { headers = {}, ttl = 60000, allow404 = false } = {}) {
  const hit = cacheGet(url);
  if (hit !== undefined) return hit;
  return throttled(async () => {
    const hit2 = cacheGet(url);
    if (hit2 !== undefined) return hit2;
    let r;
    try {
      r = await fetchImpl(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(10000) });
    } catch (e) {
      throw new ApiError('network', `network: ${e.message}`);
    }
    if (r.status === 404 && allow404) { cacheSet(url, null, Math.min(ttl, 60000)); return null; }
    if (r.status === 404) throw new ApiError('notfound', 'not found');
    if (r.status === 429) throw new ApiError('ratelimit', 'rate limited');
    if (r.status === 401 || r.status === 403) throw new ApiError('badkey', `auth ${r.status}`);
    if (!r.ok) throw new ApiError('http', `http ${r.status}`);
    const data = await r.json().catch(() => { throw new ApiError('http', 'bad json'); });
    cacheSet(url, data, ttl);
    return data;
  });
}

// ---------- Riot / League of Legends ----------
const RIOT_REGIONS = {
  euw1: 'europe', eune1: 'europe', tr1: 'europe', ru: 'europe',
  na1: 'americas', br1: 'americas', la1: 'americas', la2: 'americas',
  kr: 'asia', jp1: 'asia',
  oc1: 'sea', ph2: 'sea', sg2: 'sea', th2: 'sea', tw2: 'sea', vn2: 'sea',
};
const REGION_LABELS = { euw1: 'EUW', eune1: 'EUNE', tr1: 'TR', na1: 'NA', kr: 'KR' };

function parseRiotId(s) {
  const m = /^(.{3,16})#([A-Za-z0-9]{3,5})$/.exec(String(s || '').trim());
  return m ? { gameName: m[1].trim(), tagLine: m[2] } : null;
}

function riotKey() { return process.env.RIOT_API_KEY || ''; }
function steamKey() { return process.env.STEAM_API_KEY || ''; }

async function riotGet(host, path, ttl) {
  const key = riotKey();
  if (!key) throw new ApiError('nokey', 'RIOT_API_KEY missing');
  return getJson(`https://${host}.api.riotgames.com${path}`, { headers: { 'X-Riot-Token': key }, ttl });
}

let champMap = null;
async function championNames() {
  if (champMap) return champMap;
  try {
    const versions = await getJson('https://ddragon.leagueoflegends.com/api/versions.json', { ttl: 86400000 });
    const v = versions[0];
    const data = await getJson(`https://ddragon.leagueoflegends.com/cdn/${v}/data/en_US/champion.json`, { ttl: 86400000 });
    champMap = {};
    for (const c of Object.values(data.data || {})) champMap[c.key] = c.name;
  } catch { champMap = {}; }
  return champMap;
}
const champName = (map, id) => (map && map[String(id)]) || `بطل #${id}`;

async function lolAccount(riotId, region = 'euw1') {
  const parsed = parseRiotId(riotId);
  if (!parsed) throw new ApiError('badinput', 'bad riot id');
  const regional = RIOT_REGIONS[region] || 'europe';
  const acc = await riotGet(regional,
    `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(parsed.gameName)}/${encodeURIComponent(parsed.tagLine)}`, 3600000);
  return { ...acc, region, regional };
}

async function lolSummoner(riotId, region = 'euw1') {
  const acc = await lolAccount(riotId, region);
  const [summoner, league, mastery, active, names] = await Promise.all([
    riotGet(region, `/lol/summoner/v4/summoners/by-puuid/${acc.puuid}`, 300000),
    riotGet(region, `/lol/league/v4/entries/by-puuid/${acc.puuid}`, 300000).catch(() => []),
    riotGet(region, `/lol/champion-mastery/v4/champion-masteries/by-puuid/${acc.puuid}/top?count=3`, 600000).catch(() => []),
    getJson(`https://${region}.api.riotgames.com/lol/spectator/v5/active-games/by-summoner/${acc.puuid}`,
      { headers: { 'X-Riot-Token': riotKey() }, ttl: 60000, allow404: true }).catch(() => null),
    championNames(),
  ]);
  return { acc, summoner, league: league || [], mastery: mastery || [], active, names };
}

async function lolRotation(region = 'euw1') {
  const [rot, names] = await Promise.all([
    riotGet(region, '/lol/platform/v3/champion-rotations', 3600000),
    championNames(),
  ]);
  return {
    free: (rot.freeChampionIds || []).map((id) => champName(names, id)),
    freeNew: (rot.freeChampionIdsForNewPlayers || []).map((id) => champName(names, id)),
    maxNewLevel: rot.maxNewPlayerLevel,
  };
}

async function lolMatches(riotId, region = 'euw1', count = 3) {
  const acc = await lolAccount(riotId, region);
  const ids = await riotGet(acc.regional,
    `/lol/match/v5/matches/by-puuid/${acc.puuid}/ids?start=0&count=${count}`, 120000);
  const [matches, names] = await Promise.all([
    Promise.all((ids || []).map((id) => riotGet(acc.regional, `/lol/match/v5/matches/${id}`, 86400000).catch(() => null))),
    championNames(),
  ]);
  return { acc, matches: matches.filter(Boolean), names };
}

// ---------- تنسيق LoL (نقي) ----------
function fmtRank(entries) {
  const pick = (q) => (entries || []).find((e) => e.queueType === q);
  const line = (label, e) => e
    ? `${label}: **${e.tier} ${e.rank}** · ${e.leaguePoints} LP (${e.wins} فوز / ${e.losses} خسارة)`
    : `${label}: غير مصنّف`;
  return [line('Solo/Duo', pick('RANKED_SOLO_5x5')), line('Flex', pick('RANKED_FLEX_SR'))];
}

const QUEUES = { 420: 'Solo/Duo', 440: 'Flex', 400: 'Normal Draft', 430: 'Normal Blind', 450: 'ARAM', 490: 'Quickplay', 1700: 'Arena' };
function fmtMatch(match, puuid, names) {
  const info = match?.info || {};
  const p = (info.participants || []).find((x) => x.puuid === puuid);
  if (!p) return null;
  const mins = Math.round((info.gameDuration || 0) / 60);
  const kda = `${p.kills}/${p.deaths}/${p.assists}`;
  const cs = (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0);
  return `${p.win ? '✅ فوز' : '❌ خسارة'} · ${QUEUES[info.queueId] || info.gameMode || 'مباراة'} · ${champName(names, p.championId)} · KDA ${kda} · CS ${cs} · ${mins} دقيقة`;
}

// ---------- Steam / CS2 ----------
function parseSteamInput(s) {
  const t = String(s || '').trim();
  if (/^\d{17}$/.test(t)) return { steamId: t };
  const m = /steamcommunity\.com\/(?:profiles\/(\d{17})|id\/([A-Za-z0-9_-]+))/.exec(t);
  if (m) return m[1] ? { steamId: m[1] } : { vanity: m[2] };
  if (/^[A-Za-z0-9_-]{2,32}$/.test(t)) return { vanity: t };
  return null;
}

async function steamGet(path) {
  const key = steamKey();
  if (!key) throw new ApiError('nokey', 'STEAM_API_KEY missing');
  const sep = path.includes('?') ? '&' : '?';
  return getJson(`https://api.steampowered.com${path}${sep}key=${encodeURIComponent(key)}`, { ttl: 300000 });
}

async function resolveSteamId(input) {
  const parsed = parseSteamInput(input);
  if (!parsed) throw new ApiError('badinput', 'bad steam input');
  if (parsed.steamId) return parsed.steamId;
  const r = await steamGet(`/ISteamUser/ResolveVanityURL/v1/?vanityurl=${encodeURIComponent(parsed.vanity)}`);
  if (r?.response?.success !== 1 || !r.response.steamid) throw new ApiError('notfound', 'vanity not found');
  return r.response.steamid;
}

async function steamProfile(input) {
  const steamId = await resolveSteamId(input);
  const [summary, owned, recent] = await Promise.all([
    steamGet(`/ISteamUser/GetPlayerSummaries/v2/?steamids=${steamId}`),
    steamGet(`/IPlayerService/GetOwnedGames/v1/?steamid=${steamId}&include_appinfo=1&include_played_free_games=1`).catch(() => null),
    steamGet(`/IPlayerService/GetRecentlyPlayedGames/v1/?steamid=${steamId}&count=3`).catch(() => null),
  ]);
  const player = summary?.response?.players?.[0];
  if (!player) throw new ApiError('notfound', 'profile not found');
  return { steamId, player, owned: owned?.response || null, recent: recent?.response?.games || [] };
}

async function csStats(input) {
  const steamId = await resolveSteamId(input);
  const [summary, stats] = await Promise.all([
    steamGet(`/ISteamUser/GetPlayerSummaries/v2/?steamids=${steamId}`),
    steamGet(`/ISteamUserStats/GetUserStatsForGame/v2/?steamid=${steamId}&appid=730`),
  ]);
  const player = summary?.response?.players?.[0] || null;
  const list = stats?.playerstats?.stats;
  if (!Array.isArray(list) || !list.length) throw new ApiError('notfound', 'no cs stats (private profile?)');
  return { steamId, player, stats: Object.fromEntries(list.map((s) => [s.name, s.value])) };
}

const PERSONA = ['أوفلاين', 'أونلاين', 'مشغول', 'بعيد', 'نايم', 'بيبدّل', 'بيلعب'];
function fmtSteamProfile({ player, owned, recent }) {
  const lines = [];
  lines.push(`الحالة: **${PERSONA[player.personastate] || 'غير معروف'}**${player.gameextrainfo ? ` · بيلعب **${player.gameextrainfo}**` : ''}`);
  if (owned) {
    lines.push(`ألعاب مملوكة: **${owned.game_count ?? (owned.games || []).length}**`);
    const top = [...(owned.games || [])].sort((a, b) => (b.playtime_forever || 0) - (a.playtime_forever || 0)).slice(0, 3);
    if (top.length) lines.push('الأكتر لعبًا: ' + top.map((g) => `${g.name} (${Math.round((g.playtime_forever || 0) / 60)} ساعة)`).join(' · '));
  } else lines.push('قائمة الألعاب خاصة أو غير متاحة.');
  if (recent?.length) lines.push('آخر أسبوعين: ' + recent.map((g) => `${g.name} (${Math.round((g.playtime_2weeks || 0) / 60)} ساعة)`).join(' · '));
  return lines;
}

function fmtCsStats(stats) {
  const n = (k) => Number(stats[k]) || 0;
  const kills = n('total_kills'), deaths = n('total_deaths');
  const lines = [
    `القتلات: **${kills.toLocaleString()}** · الموتات: **${deaths.toLocaleString()}** · K/D: **${deaths ? (kills / deaths).toFixed(2) : kills}**`,
    `الفوز: **${n('total_wins').toLocaleString()}** · MVP: **${n('total_mvps').toLocaleString()}** · هيدشوت: **${n('total_kills_headshot').toLocaleString()}**`,
    `وقت اللعب: **${Math.round(n('total_time_played') / 3600).toLocaleString()} ساعة**`,
  ];
  const acc = n('total_shots_fired') ? Math.round((n('total_shots_hit') / n('total_shots_fired')) * 100) : null;
  if (acc !== null) lines.push(`دقة التصويب: **${acc}%**`);
  return lines;
}

// ---------- ويكيبيديا ----------
async function wikiLookup(query) {
  const q = String(query || '').trim();
  if (!q) throw new ApiError('badinput', 'empty query');
  for (const lang of ['ar', 'en']) {
    const base = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=extracts|pageimages|info&exintro=1&explaintext=1&exchars=900&piprop=thumbnail&pithumbsize=300&inprop=url&redirects=1`;
    let data = await getJson(`${base}&titles=${encodeURIComponent(q)}`, { ttl: 3600000 }).catch(() => null);
    let page = data?.query?.pages?.[0];
    if (!page || page.missing || !page.extract) {
      data = await getJson(`${base}&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=1`, { ttl: 3600000 }).catch(() => null);
      page = data?.query?.pages?.[0];
    }
    if (page && !page.missing && page.extract) {
      return {
        lang, title: page.title,
        extract: page.extract.replace(/\s+/g, ' ').trim().slice(0, 900),
        url: page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
        thumb: page.thumbnail?.source || null,
      };
    }
  }
  throw new ApiError('notfound', 'wiki not found');
}

module.exports = {
  ApiError, parseRiotId, RIOT_REGIONS, REGION_LABELS,
  lolSummoner, lolRotation, lolMatches, fmtRank, fmtMatch, champName,
  parseSteamInput, steamProfile, csStats, fmtSteamProfile, fmtCsStats,
  wikiLookup,
  _setFetch(fn) { fetchImpl = fn; cache.clear(); champMap = null; },
  _clearCache() { cache.clear(); champMap = null; },
};
