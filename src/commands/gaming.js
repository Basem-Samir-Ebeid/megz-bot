// أوامر الألعاب: /lol (League of Legends) و /tracker (Steam + CS2).
// المفاتيح في .env البوت: RIOT_API_KEY و STEAM_API_KEY — من غيرهم رد إعداد واضح، مفيش كراش.
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const api = require('../gamesApi');
const { embed, ok, err, EPH } = require('../utils');

const category = '🕹️ الألعاب';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);

let linksReady = null;
function ensureLinks() {
  if (!linksReady) {
    linksReady = db.q(`CREATE TABLE IF NOT EXISTS game_links (
      user_id TEXT PRIMARY KEY, riot_id TEXT, riot_region TEXT DEFAULT 'euw1',
      steam_id TEXT, updated_at TIMESTAMPTZ DEFAULT NOW())`)
      .catch((e) => { linksReady = null; throw e; });
  }
  return linksReady;
}
async function getLink(uid) {
  try {
    await ensureLinks();
    const { rows } = await db.q('SELECT riot_id, riot_region, steam_id FROM game_links WHERE user_id=$1', [uid]);
    return rows[0] || null;
  } catch { return null; }
}
async function setLink(uid, fields) {
  await ensureLinks();
  await db.q(`INSERT INTO game_links(user_id, riot_id, riot_region, steam_id) VALUES($1,$2,$3,$4)
    ON CONFLICT (user_id) DO UPDATE SET
      riot_id = COALESCE(EXCLUDED.riot_id, game_links.riot_id),
      riot_region = COALESCE(EXCLUDED.riot_region, game_links.riot_region),
      steam_id = COALESCE(EXCLUDED.steam_id, game_links.steam_id),
      updated_at = NOW()`,
  [uid, fields.riot_id || null, fields.riot_region || null, fields.steam_id || null]);
}

function apiErrorReply(i, e, service) {
  console.warn(`[gaming:${service}]`, e.code || '', e.message);
  const msgs = {
    nokey: service === 'lol'
      ? 'خدمة League of Legends لسه مش مفعّلة: صاحب البوت محتاج يضيف RIOT_API_KEY في ملف .env بتاع البوت.'
      : 'خدمة Steam لسه مش مفعّلة: صاحب البوت محتاج يضيف STEAM_API_KEY في ملف .env بتاع البوت.',
    badkey: 'مفتاح الـ API بتاع الخدمة مش شغال أو منتهي، صاحب البوت محتاج يجدده.',
    notfound: 'مش لاقي الحساب ده، اتأكد من الاسم والمنطقة وحاول تاني.',
    badinput: 'الصيغة غلط، جرّب زي المثال اللي في وصف الخيار.',
    ratelimit: 'الخدمة مشغولة دلوقتي (حد الطلبات)، جرّب بعد دقيقة.',
  };
  return i.editReply({ embeds: [err(msgs[e.code] || 'الخدمة مش بترد دلوقتي، جرّب بعد شوية.')] });
}

const REGION_CHOICES = [
  { name: 'EUW (أوروبا غرب)', value: 'euw1' },
  { name: 'EUNE (أوروبا شمال/شرق)', value: 'eune1' },
  { name: 'TR (تركيا)', value: 'tr1' },
  { name: 'NA (أمريكا)', value: 'na1' },
  { name: 'KR (كوريا)', value: 'kr' },
];
const riotIdOpt = (required = false) => (o) => o.setName('riot_id')
  .setDescription('Riot ID بصيغة Name#TAG (فاضي = حسابك المرتبط)').setRequired(required);
const regionOpt = (o) => o.setName('region').setDescription('المنطقة (الافتراضي EUW)').addChoices(...REGION_CHOICES);

async function resolveRiot(i) {
  const given = i.options.getString('riot_id');
  const region = i.options.getString('region');
  if (given) return { riotId: given, region: region || 'euw1' };
  const link = await getLink(i.user.id);
  if (link?.riot_id) return { riotId: link.riot_id, region: region || link.riot_region || 'euw1' };
  return null;
}
const needRiot = (i) => i.editReply({ embeds: [err('اكتب Riot ID بصيغة Name#TAG، أو اربط حسابك مرة واحدة بـ /lol link.')] });

async function lolSummonerCmd(i) {
  await i.deferReply();
  const r = await resolveRiot(i);
  if (!r) return needRiot(i);
  try {
    const { acc, summoner, league, mastery, active, names } = await api.lolSummoner(r.riotId, r.region);
    const lines = [
      `المستوى: **${summoner.summonerLevel}** · المنطقة: **${api.REGION_LABELS[r.region] || r.region.toUpperCase()}**`,
      ...api.fmtRank(league),
    ];
    if (mastery.length) {
      lines.push('أعلى أبطال: ' + mastery.map((m) => `${api.champName(names, m.championId)} (ماستري ${m.championLevel} · ${Number(m.championPoints).toLocaleString()} نقطة)`).join(' · '));
    }
    lines.push(active ? '🎮 بيلعب مباراة دلوقتي!' : 'مش في مباراة حاليًا.');
    const e = embed(lines.join('\n'), `🎮 ${acc.gameName}#${acc.tagLine}`);
    if (summoner.profileIconId) {
      const v = '14.24.1';
      e.setThumbnail(`https://ddragon.leagueoflegends.com/cdn/${v}/img/profileicon/${summoner.profileIconId}.png`);
    }
    return i.editReply({ embeds: [e] });
  } catch (e) { return apiErrorReply(i, e, 'lol'); }
}

async function lolRotationCmd(i) {
  await i.deferReply();
  const region = i.options.getString('region') || 'euw1';
  try {
    const rot = await api.lolRotation(region);
    const lines = [`الأبطال المجانيين الأسبوع ده (${rot.free.length}):`, rot.free.join(' · ') || '—'];
    if (rot.freeNew.length) lines.push(`للاعبين الجداد (لحد مستوى ${rot.maxNewLevel}):`, rot.freeNew.join(' · '));
    return i.editReply({ embeds: [embed(lines.join('\n'), '🔄 روتيشن الأبطال المجاني')] });
  } catch (e) { return apiErrorReply(i, e, 'lol'); }
}

async function lolMatchesCmd(i, count) {
  await i.deferReply();
  const r = await resolveRiot(i);
  if (!r) return needRiot(i);
  try {
    const { acc, matches, names } = await api.lolMatches(r.riotId, r.region, count);
    const lines = matches.map((m) => api.fmtMatch(m, acc.puuid, names)).filter(Boolean);
    if (!lines.length) return i.editReply({ embeds: [embed('مفيش مباريات حديثة ظاهرة للحساب ده.')] });
    const wins = lines.filter((l) => l.startsWith('✅')).length;
    return i.editReply({ embeds: [embed(lines.join('\n'), `🎮 آخر ${lines.length} مباراة — ${acc.gameName}#${acc.tagLine} (${wins} فوز)`)] });
  } catch (e) { return apiErrorReply(i, e, 'lol'); }
}

async function lolLinkCmd(i) {
  await i.deferReply({ flags: EPH });
  const riotId = i.options.getString('riot_id');
  const region = i.options.getString('region') || 'euw1';
  if (!api.parseRiotId(riotId)) return i.editReply({ embeds: [err('الصيغة غلط، اكتب Riot ID بصيغة Name#TAG.')] });
  try {
    await setLink(i.user.id, { riot_id: riotId, riot_region: region });
    return i.editReply({ embeds: [ok(`اتربط حسابك **${riotId}** (${api.REGION_LABELS[region] || region})، أوامر /lol هتستخدمه تلقائيًا.`)] });
  } catch (e) {
    console.warn('[gaming:link]', e.message);
    return i.editReply({ embeds: [err('معرفتش أحفظ الربط دلوقتي، جرّب تاني.')] });
  }
}

async function resolveSteam(i) {
  const given = i.options.getString('account');
  if (given) return given;
  const link = await getLink(i.user.id);
  return link?.steam_id || null;
}
const needSteam = (i) => i.editReply({ embeds: [err('اكتب SteamID64 أو اسم الحساب أو رابط البروفايل، أو اربط حسابك بـ /tracker link.')] });
const steamOpt = (o) => o.setName('account').setDescription('SteamID64 أو اسم الحساب أو رابط البروفايل (فاضي = المرتبط)');

async function steamCmd(i) {
  await i.deferReply();
  const input = await resolveSteam(i);
  if (!input) return needSteam(i);
  try {
    const res = await api.steamProfile(input);
    const e = embed(api.fmtSteamProfile(res).join('\n'), `🎮 ${res.player.personaname}`)
      .setURL(res.player.profileurl || null);
    if (res.player.avatarfull) e.setThumbnail(res.player.avatarfull);
    return i.editReply({ embeds: [e] });
  } catch (e) { return apiErrorReply(i, e, 'steam'); }
}

async function csCmd(i) {
  await i.deferReply();
  const input = await resolveSteam(i);
  if (!input) return needSteam(i);
  try {
    const res = await api.csStats(input);
    const e = embed(api.fmtCsStats(res.stats).join('\n'), `🔫 إحصائيات CS2 — ${res.player?.personaname || res.steamId}`);
    if (res.player?.avatarfull) e.setThumbnail(res.player.avatarfull);
    return i.editReply({ embeds: [e] });
  } catch (e) {
    if (e.code === 'notfound') {
      return i.editReply({ embeds: [err('مش لاقي إحصائيات CS2 للحساب ده، غالبًا البروفايل أو تفاصيل الألعاب خاصة.')] });
    }
    return apiErrorReply(i, e, 'steam');
  }
}

async function steamLinkCmd(i) {
  await i.deferReply({ flags: EPH });
  const input = i.options.getString('account');
  try {
    const res = await api.steamProfile(input);
    await setLink(i.user.id, { steam_id: res.steamId });
    return i.editReply({ embeds: [ok(`اتربط حساب Steam بتاعك **${res.player.personaname}**، أوامر /tracker هتستخدمه تلقائيًا.`)] });
  } catch (e) { return apiErrorReply(i, e, 'steam'); }
}

module.exports = [
  {
    category,
    data: guildOnly(new B().setName('lol').setDescription('League of Legends: بروفايل ورانك ومباريات وروتيشن')
      .addSubcommand((s) => s.setName('summoner').setDescription('بروفايل لاعب: مستوى ورانك وأعلى أبطال')
        .addStringOption(riotIdOpt()).addStringOption(regionOpt))
      .addSubcommand((s) => s.setName('rotation').setDescription('الأبطال المجانيين الأسبوع ده')
        .addStringOption(regionOpt))
      .addSubcommand((s) => s.setName('lastmatch').setDescription('آخر مباراة لعبها')
        .addStringOption(riotIdOpt()).addStringOption(regionOpt))
      .addSubcommand((s) => s.setName('matches').setDescription('آخر ٣ مباريات')
        .addStringOption(riotIdOpt()).addStringOption(regionOpt))
      .addSubcommand((s) => s.setName('link').setDescription('اربط حساب Riot بتاعك عشان الأوامر تستخدمه تلقائيًا')
        .addStringOption(riotIdOpt(true)).addStringOption(regionOpt))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'summoner') return lolSummonerCmd(i);
      if (sub === 'rotation') return lolRotationCmd(i);
      if (sub === 'lastmatch') return lolMatchesCmd(i, 1);
      if (sub === 'matches') return lolMatchesCmd(i, 3);
      if (sub === 'link') return lolLinkCmd(i);
    },
  },
  {
    category,
    data: guildOnly(new B().setName('tracker').setDescription('تتبع حسابات Steam و CS2')
      .addSubcommand((s) => s.setName('steam').setDescription('بروفايل Steam وأكتر ألعاب لعبها')
        .addStringOption(steamOpt))
      .addSubcommand((s) => s.setName('cs').setDescription('إحصائيات Counter-Strike 2')
        .addStringOption(steamOpt))
      .addSubcommand((s) => s.setName('link').setDescription('اربط حساب Steam بتاعك')
        .addStringOption((o) => o.setName('account').setDescription('SteamID64 أو اسم الحساب أو رابط البروفايل').setRequired(true)))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'steam') return steamCmd(i);
      if (sub === 'cs') return csCmd(i);
      if (sub === 'link') return steamLinkCmd(i);
    },
  },
];
