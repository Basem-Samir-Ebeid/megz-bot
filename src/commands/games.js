const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const db = require('../db');
const deck = require('../gameDeck');
const cfg = require('../config');
const social = require('../social');
const { embed, ok, err, EPH } = require('../utils');
require('../welcomeImage'); // تسجيل الخط

const category = '🕹️ الألعاب';
const cmd = (n, d) => new B().setName(n).setDescription(d).setContexts(InteractionContextType.Guild);
const rnd = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const norm = (s) => String(s).toLowerCase().trim().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ');

const SENTENCES = [
"الصبر مفتاح الفرج",
"العلم نور والجهل ظلام",
"من جد وجد ومن زرع حصد",
"خير الكلام ما قل ودل",
"the quick brown fox jumps over the lazy dog",
"discord bots are awesome",
"الوقت كالسيف ان لم تقطعه قطعك",
"العقل زينة الانسان",
"خير رفيق في الزمان كتاب",
"الصديق وقت الضيق",
"من حفر حفرة لاخيه وقع فيها",
"العلم في الصغر كالنقش على الحجر",
"اتق شر من احسنت اليه",
"الجار قبل الدار",
"في التاني السلامة وفي العجلة الندامة",
"يد واحدة لا تصفق",
"practice makes perfect",
"actions speak louder than words",
"better late than never",
"knowledge is power",
"time is money",
"every cloud has a silver lining",
"الدنيا دولاب يوم لك ويوم عليك",
"حب الوطن من الايمان"
];
const WORDS = [
"مدرسة",
"سيارة",
"طائرة",
"حاسوب",
"مكتبة",
"شجرة",
"فنجان",
"برمجة",
"مطار",
"سفينة",
"كرسي",
"طاولة",
"نافذة",
"هاتف",
"ساعة",
"قمر",
"نجمة",
"بحر",
"جبل",
"وردة",
"كتاب",
"قلم",
"مفتاح",
"حديقة",
"مطبخ",
"غرفة",
"سرير",
"مرآة",
"حقيبة",
"نظارة",
"قبعة",
"حذاء",
"قميص",
"تفاحة",
"برتقالة",
"موزة",
"عنب",
"فراولة",
"بطيخ",
"جزر"
];
const FLAGS = [
["🇪🇬","مصر","egypt"],
["🇸🇦","السعودية","saudi arabia"],
["🇦🇪","الامارات","uae"],
["🇲🇦","المغرب","morocco"],
["🇯🇴","الاردن","jordan"],
["🇰🇼","الكويت","kuwait"],
["🇶🇦","قطر","qatar"],
["🇱🇧","لبنان","lebanon"],
["🇹🇷","تركيا","turkey"],
["🇫🇷","فرنسا","france"],
["🇩🇪","المانيا","germany"],
["🇯🇵","اليابان","japan"],
["🇧🇷","البرازيل","brazil"],
["🇮🇹","ايطاليا","italy"],
["🇪🇸","اسبانيا","spain"],
["🇵🇸","فلسطين","palestine"],
["🇮🇶","العراق","iraq"],
["🇸🇾","سوريا","syria"],
["🇾🇪","اليمن","yemen"],
["🇱🇾","ليبيا","libya"],
["🇹🇳","تونس","tunisia"],
["🇩🇿","الجزائر","algeria"],
["🇸🇩","السودان","sudan"],
["🇴🇲","عمان","oman"],
["🇧🇭","البحرين","bahrain"],
["🇺🇸","امريكا","usa"],
["🇬🇧","بريطانيا","uk"],
["🇨🇳","الصين","china"],
["🇮🇳","الهند","india"],
["🇷🇺","روسيا","russia"],
["🇰🇷","كوريا الجنوبية","south korea"],
["🇲🇽","المكسيك","mexico"],
["🇦🇷","الارجنتين","argentina"],
["🇵🇹","البرتغال","portugal"],
["🇳🇱","هولندا","netherlands"],
["🇸🇪","السويد","sweden"],
["🇨🇭","سويسرا","switzerland"],
["🇬🇷","اليونان","greece"],
["🇦🇹","النمسا","austria"],
["🇵🇱","بولندا","poland"],
["🇺🇦","اوكرانيا","ukraine"],
["🇿🇦","جنوب افريقيا","south africa"]
];
const EMOJI_PAIRS = [
["😀","😃"],
["🙂","🙃"],
["🍎","🍏"],
["🐶","🐕"],
["🌕","🌖"],
["⭐","🌟"],
["🔴","🟠"],
["🐱","🐈"],
["😊","😌"],
["🤔","🤨"],
["😴","🥱"],
["🌞","🌝"],
["🦁","🐯"],
["🐴","🦄"],
["🌹","🌷"],
["😂","🤣"],
["🥺","😢"],
["🍓","🍒"],
["🐝","🐞"],
["🚗","🚕"],
["✈️","🛩️"],
["🍕","🥧"],
["🐢","🐌"],
["🌵","🌴"]
];

// تسجيل الفوز في نظام الشارات (بيتبني بالتوازي) — اختياري، ولو مش جاهز اللعبة تكمل عادي.
function recordWin(guildId, userId, game) {
  try {
    const badges = require('../badgeSystem');
    if (typeof badges?.recordGameWin === 'function') Promise.resolve(badges.recordGameWin(guildId, userId, game, 1)).catch(() => {});
  } catch { /* نظام الشارات لسه مش جاهز */ }
}

async function award(guild, user, game = 'race') {
  const c = await cfg.get(guild.id, 'fun');
  const pts = Number(c.points_per_win) || 1;
  await db.q(`INSERT INTO game_points(guild_id,user_id,points) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET points=game_points.points+EXCLUDED.points`, [guild.id, user.id, pts]);
  recordWin(guild.id, user.id, game);
  return { c, pts };
}

async function winCard(bg, user, showName) {
  const W = 800, H = 450, cv = createCanvas(W, H), ctx = cv.getContext('2d');
  try { const img = await loadImage(bg); const r = Math.max(W / img.width, H / img.height); ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r); }
  catch { ctx.fillStyle = '#2a1470'; ctx.fillRect(0, 0, W, H); }
  try { ctx.save(); ctx.beginPath(); ctx.arc(W / 2, 170, 70, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(await loadImage(user.displayAvatarURL({ extension: 'png', size: 256 })), W / 2 - 70, 100, 140, 140); ctx.restore(); } catch { /* */ }
  if (showName) { ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.shadowColor = '#000'; ctx.shadowBlur = 8; ctx.font = '700 40px MegzCairo'; ctx.fillText(user.username, W / 2, 300); }
  return cv.toBuffer('image/png');
}

async function announce(channel, guild, user, title, game = 'race') {
  const { c, pts } = await award(guild, user, game);
  const payload = { embeds: [embed(`🏆 ${user} كسب! (+${pts} نقطة)`, title)] };
  if (c.win_bg && /^https?:/.test(c.win_bg)) {
    try { payload.files = [{ attachment: await winCard(c.win_bg, user, c.show_username !== false), name: 'win.png' }]; payload.embeds[0].setImage('attachment://win.png'); } catch { /* */ }
  }
  return channel.send({ ...payload, allowedMentions: { parse: [] } });
}

const RACES = {
  'fast-type': async (gid) => { const s = await deck.draw(gid, 'race-type', SENTENCES); return { title: '⌨️ اكتب بسرعة', text: `اكتب الجملة دي بالظبط:\n**${s}**`, check: (m) => norm(m.content) === norm(s) }; },
  'split-text': async (gid) => { const w = await deck.draw(gid, 'race-words', WORDS); return { title: '🔤 جمّع الكلمة', text: `الحروف متفرقة، اكتب الكلمة:\n**${[...w].join(' . ')}**`, check: (m) => norm(m.content) === norm(w) }; },
  'merge-text': async (gid) => { const w = await deck.draw(gid, 'race-words', WORDS); let s = w; for (let k = 0; k < 5 && s === w; k++) s = shuffle([...w]).join(''); return { title: '🧩 رتّب الحروف', text: `رتّب الحروف لتكوين كلمة:\n**${[...s].join(' ')}**`, check: (m) => norm(m.content) === norm(w) }; },
  'guess-flag': async (gid) => { const fk = await deck.draw(gid, 'race-flags', FLAGS.map((x) => x[0])); const f = FLAGS.find((x) => x[0] === fk); return { title: '🚩 خمّن العلم', text: `دي علم أنهي دولة؟\n# ${f[0]}`, check: (m) => [norm(f[1]), norm(f[2])].includes(norm(m.content)) }; },
  'sort-numbers': async () => { const n = shuffle([...Array(30).keys()].map((x) => x + 1)).slice(0, 6); const sorted = [...n].sort((a, b) => a - b).join(' '); return { title: '🔢 رتّب الأرقام', text: `رتّبها من الأصغر للأكبر (بينهم مسافة):\n**${n.join('  ')}**`, check: (m) => m.content.trim().replace(/[\s,،]+/g, ' ') === sorted }; },
  'find-emoji': async (gid) => { const pk = await deck.draw(gid, 'race-emoji', EMOJI_PAIRS.map((p) => p.join('|'))); const [a, b] = pk.split('|'); const odd = Math.floor(Math.random() * 16); const grid = Array.from({ length: 16 }, (_, k) => (k === odd ? b : a)); const rows = [0, 4, 8, 12].map((r) => grid.slice(r, r + 4).join(' ')).join('\n'); return { title: '🔍 لاقي المختلف', text: `اكتب الإيموجي المختلف:\n${rows}`, check: (m) => m.content.trim() === b }; },
};

async function playRace(channel, guild, kind, reply) {
  const g = await RACES[kind](guild.id);
  const e = embed(`${g.text}\n\n⏱️ عندك 30 ثانية`, g.title);
  await (reply ? reply(e) : channel.send({ embeds: [e] }));
  const col = await channel.awaitMessages({ filter: (m) => !m.author.bot && g.check(m), max: 1, time: 30000 }).catch(() => null);
  const w = col?.first();
  if (!w) return channel.send({ embeds: [embed('⌛ انتهى الوقت ومحدش كسب.', g.title)] });
  w.react('🏆').catch(() => {});
  return announce(channel, guild, w.author, g.title, kind);
}

// ===== ضغطة سريعة =====
const clicks = new Map();
async function fastClick(i) {
  const id = i.id;
  await i.reply({ embeds: [embed('🖱️ استعد... اضغط على الزر أول ما يظهر!', 'أسرع ضغطة')] });
  setTimeout(async () => {
    clicks.set(id, { done: false, guild: i.guild, channel: i.channel });
    await i.editReply({ embeds: [embed('اضغط الآن!! 👇', 'أسرع ضغطة')], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`gfc:${id}`).setLabel('اضغط!').setStyle(ButtonStyle.Success))] }).catch(() => {});
    setTimeout(() => { const c = clicks.get(id); if (c && !c.done) { c.done = true; i.editReply({ components: [] }).catch(() => {}); } }, 15000);
  }, 3000 + Math.random() * 5000);
}

// ===== الروليت والكراسي =====
const lobbies = new Map();
async function lobby(i, kind, title, minPlayers) {
  const id = i.id;
  const st = { players: new Set([i.user.id]), kind };
  lobbies.set(id, st);
  const join = () => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`gl:${id}`).setLabel('انضمام').setEmoji('🎮').setStyle(ButtonStyle.Primary));
  const render = (extra = '') => embed(`اضغط **انضمام** للمشاركة (20 ثانية).\n👥 اللاعبين: ${[...st.players].map((p) => `<@${p}>`).join(' ')}${extra}`, title);
  await i.reply({ embeds: [render()], components: [join()] });
  st.refresh = () => i.editReply({ embeds: [render()] }).catch(() => {});
  await new Promise((r) => setTimeout(r, 20000));
  lobbies.delete(id);
  await i.editReply({ components: [] }).catch(() => {});
  if (st.players.size < minPlayers) return i.followUp({ embeds: [embed(`محتاج ${minPlayers} لاعبين على الأقل.`, title)] });
  return [...st.players];
}

async function roulette(i) {
  let players = await lobby(i, 'roulette', '🔫 الروليت', 2);
  if (!players) return;
  const msg = await i.followUp({ embeds: [embed('بدأت اللعبة... 🎲', '🔫 الروليت')] });
  while (players.length > 1) {
    await new Promise((r) => setTimeout(r, 3500));
    const out = rnd(players); players = players.filter((p) => p !== out);
    await msg.edit({ embeds: [embed(`💥 اتشال <@${out}>\n👥 المتبقي: ${players.map((p) => `<@${p}>`).join(' ')}`, '🔫 الروليت')] }).catch(() => {});
  }
  const w = await i.client.users.fetch(players[0]);
  return announce(i.channel, i.guild, w, '🔫 الروليت', 'roulette');
}

const chairGames = new Map();
async function chairs(i) {
  let players = await lobby(i, 'chairs', '🪑 الكراسي', 3);
  if (!players) return;
  players = players.slice(0, 20);
  while (players.length > 1) {
    const n = players.length - 1;
    const id = `${i.id}-${players.length}`;
    const st = { taken: new Map(), players: new Set(players) };
    chairGames.set(id, st);
    const rowsOf = () => Array.from({ length: Math.ceil(n / 5) }, (_, r) => new ActionRowBuilder().addComponents(
      Array.from({ length: Math.min(5, n - r * 5) }, (_, k) => { const idx = r * 5 + k; return new ButtonBuilder().setCustomId(`gcs:${id}:${idx}`).setLabel(st.taken.has(idx) ? '❌' : '🪑').setStyle(st.taken.has(idx) ? ButtonStyle.Secondary : ButtonStyle.Success).setDisabled(st.taken.has(idx)); })));
    st.render = () => rowsOf();
    st.msg = await i.channel.send({ embeds: [embed(`🪑 فيه ${n} كراسي لـ ${players.length} لاعبين! اجري واقعد بسرعة (15 ثانية).\n👥 ${players.map((p) => `<@${p}>`).join(' ')}`, '🪑 الكراسي')], components: rowsOf() });
    await new Promise((r) => { st.done = r; setTimeout(r, 15000); });
    chairGames.delete(id);
    const seated = new Set(st.taken.values());
    const out = players.filter((p) => !seated.has(p));
    players = players.filter((p) => seated.has(p));
    await st.msg.edit({ embeds: [embed(`💺 اتشالوا: ${out.map((p) => `<@${p}>`).join(' ') || 'محدش'}\n👥 المتبقي: ${players.map((p) => `<@${p}>`).join(' ') || '—'}`, '🪑 الكراسي')], components: [] }).catch(() => {});
    if (!players.length) return i.channel.send({ embeds: [embed('محدش لحق يقعد! انتهت اللعبة.', '🪑 الكراسي')] });
    await new Promise((r) => setTimeout(r, 2500));
  }
  const w = await i.client.users.fetch(players[0]);
  return announce(i.channel, i.guild, w, '🪑 الكراسي', 'chairs');
}

// ===== XO =====
const xos = new Map();
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const xoRows = (id, board, over) => [0, 1, 2].map((r) => new ActionRowBuilder().addComponents([0, 1, 2].map((c) => {
  const k = r * 3 + c;
  return new ButtonBuilder().setCustomId(`xo:${id}:${k}`).setLabel(board[k] || '‎').setStyle(board[k] === 'X' ? ButtonStyle.Danger : board[k] === 'O' ? ButtonStyle.Primary : ButtonStyle.Secondary).setDisabled(!!board[k] || over);
})));
async function xo(i) {
  const opp = i.options.getUser('user');
  if (opp.bot || opp.id === i.user.id) return i.reply({ embeds: [err('اختار لاعب تاني حقيقي.')], flags: EPH });
  const id = i.id, board = Array(9).fill('');
  xos.set(id, { board, players: [i.user.id, opp.id], turn: 0 });
  return i.reply({ content: `❌ ${i.user} ضد ⭕ ${opp}\nالدور على ${i.user}`, components: xoRows(id, board, false), allowedMentions: { parse: ['users'] } });
}

const buttons = {
  async gfc(i) {
    const c = clicks.get(i.customId.split(':')[1]);
    if (!c || c.done) return i.reply({ embeds: [err('اللعبة خلصت.')], flags: EPH });
    c.done = true;
    await i.update({ components: [] });
    return announce(c.channel, c.guild, i.user, '🖱️ أسرع ضغطة', 'fastclick');
  },
  async gl(i) {
    const st = lobbies.get(i.customId.split(':')[1]);
    if (!st) return i.reply({ embeds: [err('انتهى وقت الانضمام.')], flags: EPH });
    st.players.add(i.user.id);
    await i.deferUpdate();
    st.refresh?.();
  },
  async gcs(i) {
    const [, id, idx] = i.customId.split(':');
    const st = chairGames.get(id);
    if (!st) return i.reply({ embeds: [err('الجولة خلصت.')], flags: EPH });
    if (!st.players.has(i.user.id)) return i.reply({ embeds: [err('إنت مش في اللعبة.')], flags: EPH });
    if ([...st.taken.values()].includes(i.user.id)) return i.reply({ embeds: [err('إنت قاعد بالفعل!')], flags: EPH });
    st.taken.set(Number(idx), i.user.id);
    await i.update({ components: st.render() });
    if (st.taken.size >= st.players.size - 1) st.done?.();
  },
  async xo(i) {
    const [, id, k] = i.customId.split(':');
    const g = xos.get(id);
    if (!g) return i.reply({ embeds: [err('اللعبة انتهت.')], flags: EPH });
    if (i.user.id !== g.players[g.turn]) return i.reply({ embeds: [err('مش دورك.')], flags: EPH });
    g.board[Number(k)] = g.turn === 0 ? 'X' : 'O';
    const win = LINES.find((l) => l.every((x) => g.board[x] === g.board[l[0]] && g.board[l[0]]));
    if (win || g.board.every(Boolean)) {
      xos.delete(id);
      await i.update({ content: win ? `🏆 الفايز <@${i.user.id}>!` : '🤝 تعادل!', components: xoRows(id, g.board, true), allowedMentions: { parse: [] } });
      if (win) award(i.guild, i.user, 'xo');
      return;
    }
    g.turn = 1 - g.turn;
    return i.update({ content: `الدور على <@${g.players[g.turn]}> ${g.turn === 0 ? '❌' : '⭕'}`, components: xoRows(id, g.board, false), allowedMentions: { parse: ['users'] } });
  },
};


// ===== لعبة مستمرة (continuous) =====
// الداشبورد (التسلية والألعاب) بيحدد الرومات. اللعبة بتشتغل لوحدها جولة ورا جولة وما بتقف غير بـ /game-stop.
const contRunning = new Set();
const contStopped = new Set(); // guild:channel
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function contInit() {
  await db.q('CREATE TABLE IF NOT EXISTS game_cont_stop (guild_id TEXT, channel_id TEXT, PRIMARY KEY (guild_id, channel_id))');
  const { rows } = await db.q('SELECT guild_id, channel_id FROM game_cont_stop');
  for (const r of rows) contStopped.add(`${r.guild_id}:${r.channel_id}`);
}
async function contRound(channel, guild, secs, n) {
  const kind = rnd(Object.keys(RACES));
  const g = await RACES[kind](guild.id);
  await channel.send({ embeds: [embed(`${g.text}\n\n⏱️ عندك ${secs} ثانية\n🛑 للإيقاف: \`/game-stop\``, `${g.title} • جولة ${n}`)] });
  const col = await channel.awaitMessages({ filter: (m) => !m.author.bot && g.check(m), max: 1, time: secs * 1000 }).catch(() => null);
  const w = col?.first();
  if (!w) { await channel.send({ embeds: [embed('⌛ انتهى الوقت ومحدش كسب. الجولة الجاية قريب...', g.title)] }); return; }
  w.react('🏆').catch(() => {});
  await announce(channel, guild, w.author, g.title, kind);
}
async function contLoop(client, gid, cid) {
  const key = `${gid}:${cid}`;
  if (contRunning.has(key)) return;
  contRunning.add(key);
  let n = 0;
  try {
    for (;;) {
      const ch = client.channels.cache.get(cid), guild = client.guilds.cache.get(gid);
      const c = await cfg.get(gid, 'fun');
      if (!ch || !guild || contStopped.has(key) || !(c.continuous_channels || []).includes(cid)) break;
      const secs = Math.min(120, Math.max(10, Number(c.continuous_time) || 30));
      const delay = Math.min(300, Math.max(3, Number(c.continuous_delay) || 8));
      try { n++; await contRound(ch, guild, secs, n); await sleep(delay * 1000); }
      catch (e) { console.error('[contgame]', e.message); await sleep(30000); }
    }
  } finally { contRunning.delete(key); }
}
async function contTick(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      const c = await cfg.get(guild.id, 'fun');
      for (const cid of c.continuous_channels || []) {
        if (contRunning.has(`${guild.id}:${cid}`) || contStopped.has(`${guild.id}:${cid}`)) continue;
        try { const access = require('../access'); if (!(await access.hasAccess(guild.id, 'fun'))) continue; } catch { /* */ }
        contLoop(client, guild.id, cid).catch((e) => console.error('[contgame]', e.message));
      }
    } catch (e) { console.error('[contgame-tick]', e.message); }
  }
}
function startContinuous(client) {
  contInit().catch((e) => console.error('[contgame-init]', e.message)).finally(() => {
    contTick(client);
    setInterval(() => contTick(client), 20000).unref();
  });
}

// ===== حدث ألعاب تلقائي =====
const events = new Map();

module.exports = [
  {
    category,
    data: (() => {
      let b = cmd('minigame', 'ألعاب سريعة — أول واحد يجاوب يكسب');
      for (const [n, d] of [['fast-type', 'اكتب الجملة بسرعة'], ['split-text', 'جمّع الكلمة من حروف متفرقة'], ['merge-text', 'رتّب الحروف'], ['guess-flag', 'خمّن العلم'], ['sort-numbers', 'رتّب الأرقام'], ['find-emoji', 'لاقي الإيموجي المختلف']]) b = b.addSubcommand((s) => s.setName(n).setDescription(d));
      return b.addSubcommand((s) => s.setName('fast-click').setDescription('أسرع ضغطة على الزر'));
    })(),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'fast-click') return fastClick(i);
      return playRace(i.channel, i.guild, sub, (e) => i.reply({ embeds: [e] }));
    },
  },
  {
    category,
    data: cmd('game', 'ألعاب جماعية ونقاط الألعاب')
      .addSubcommand((s) => s.setName('roulette').setDescription('روليت الإقصاء'))
      .addSubcommand((s) => s.setName('chairs').setDescription('لعبة الكراسي'))
      .addSubcommand((s) => s.setName('xo').setDescription('إكس أو ضد عضو').addUserOption((o) => o.setName('user').setDescription('الخصم').setRequired(true)))
      .addSubcommand((s) => s.setName('ship').setDescription('نسبة الحب بين عضوين 💘')
        .addUserOption((o) => o.setName('user').setDescription('العضو الأول').setRequired(true))
        .addUserOption((o) => o.setName('user2').setDescription('العضو التاني (فاضي = إنت)')))
      .addSubcommand((s) => s.setName('compat').setDescription('توافق عضوين بالتفصيل 🧩')
        .addUserOption((o) => o.setName('user').setDescription('العضو الأول').setRequired(true))
        .addUserOption((o) => o.setName('user2').setDescription('العضو التاني (فاضي = إنت)')))
      .addSubcommand((s) => s.setName('meme').setDescription('ميم مصري عشوائي 😂'))
      .addSubcommandGroup((g) => g.setName('points').setDescription('نقاط الألعاب')
        .addSubcommand((s) => s.setName('list').setDescription('لوحة النقاط').addUserOption((o) => o.setName('user').setDescription('عضو (اختياري)')))
        .addSubcommand((s) => s.setName('set').setDescription('تعيين نقاط عضو').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)).addIntegerOption((o) => o.setName('points').setDescription('النقاط').setMinValue(0).setRequired(true)))
        .addSubcommand((s) => s.setName('reset').setDescription('تصفير النقاط (عضو أو الكل)').addUserOption((o) => o.setName('user').setDescription('عضو (فاضي = الكل)')))),
    async execute(i) {
      if (i.options.getSubcommandGroup() === 'points') {
        const sub = i.options.getSubcommand(), user = i.options.getUser('user');
        const admin = i.member.permissions.has(P.ManageGuild);
        if (sub === 'list') {
          if (user) { const { rows } = await db.q('SELECT points FROM game_points WHERE guild_id=$1 AND user_id=$2', [i.guild.id, user.id]); return i.reply({ embeds: [embed(`${user}: **${rows[0]?.points || 0}** نقطة`)], flags: EPH }); }
          const { rows } = await db.q('SELECT user_id, points FROM game_points WHERE guild_id=$1 ORDER BY points DESC LIMIT 10', [i.guild.id]);
          return i.reply({ embeds: [embed(rows.length ? rows.map((r, n) => `**${n + 1}.** <@${r.user_id}> — ${r.points}`).join('\n') : 'مفيش نقاط لسه.', '🏆 نقاط الألعاب')], allowedMentions: { parse: [] } });
        }
        if (!admin) return i.reply({ embeds: [err('للإدارة بس.')], flags: EPH });
        if (sub === 'set') await db.q(`INSERT INTO game_points(guild_id,user_id,points) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET points=EXCLUDED.points`, [i.guild.id, user.id, i.options.getInteger('points')]);
        else await db.q(user ? 'DELETE FROM game_points WHERE guild_id=$1 AND user_id=$2' : 'DELETE FROM game_points WHERE guild_id=$1', user ? [i.guild.id, user.id] : [i.guild.id]);
        return i.reply({ embeds: [ok('تم.')], flags: EPH });
      }
      const sub = i.options.getSubcommand();
      if (sub === 'ship' || sub === 'compat') {
        const a = i.options.getUser('user');
        const b = i.options.getUser('user2') || i.user;
        if (sub === 'ship') {
          const r = social.ship(a.id, b.id);
          const bar = '❤️'.repeat(Math.round(r.percent / 10)) + '🤍'.repeat(10 - Math.round(r.percent / 10));
          return i.reply({ embeds: [embed(`${a} 💘 ${b}\n\n${bar} **${r.percent}%**\n${r.verdict}`, '💘 Ship')], allowedMentions: { parse: [] } });
        }
        const r = social.compat(a.id, b.id);
        const lines = r.rows.map((x) => `${x.label}: **${x.percent}%**`).join('\n');
        return i.reply({ embeds: [embed(`${a} 🧩 ${b}\n\n${lines}\n\n**التوافق العام: ${r.avg}%**`, '🧩 التوافق')], allowedMentions: { parse: [] } });
      }
      if (sub === 'meme') {
        await i.deferReply();
        for (const subreddit of ['egyptian_memes', 'ArabMemes', 'arabfunny']) {
          try {
            const res = await fetch(`https://meme-api.com/gimme/${subreddit}`, { signal: AbortSignal.timeout(6000) });
            const j = await res.json();
            if (j && j.url && !j.nsfw && !j.spoiler) {
              return i.editReply({ embeds: [embed(String(j.title || social.memeCaption()).slice(0, 250), '😂 ميم مصري').setImage(j.url)] });
            }
          } catch { /* جرّب اللي بعده */ }
        }
        return i.editReply({ embeds: [embed(social.memeCaption(), '😂 ميم مصري')] });
      }
      if (sub === 'xo') return xo(i);
      return sub === 'roulette' ? roulette(i) : chairs(i);
    },
  },
  {
    category,
    data: cmd('game-event', 'حدث ألعاب سريعة تلقائي في الروم الحالي').setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand((s) => s.setName('start').setDescription('بدء الحدث'))
      .addSubcommand((s) => s.setName('stop').setDescription('إيقاف الحدث')),
    async execute(i) {
      const key = i.guild.id;
      if (i.options.getSubcommand() === 'stop') { clearInterval(events.get(key)); events.delete(key); return i.reply({ embeds: [ok('اتوقف الحدث.')] }); }
      if (events.has(key)) return i.reply({ embeds: [err('فيه حدث شغّال بالفعل.')], flags: EPH });
      const c = await cfg.get(key, 'fun');
      const run = () => playRace(i.channel, i.guild, rnd(Object.keys(RACES))).catch(() => {});
      events.set(key, setInterval(run, Math.max(5, Number(c.event_minutes) || 30) * 60000));
      await i.reply({ embeds: [ok(`بدأ حدث الألعاب — لعبة كل ${c.event_minutes} دقيقة.`)] });
      return run();
    },
  },
  {
    category,
    data: cmd('game-stop', 'إيقاف اللعبة المستمرة في الروم ده').setDefaultMemberPermissions(P.ManageGuild),
    async execute(i) {
      const key = `${i.guild.id}:${i.channelId}`;
      const c = await cfg.get(i.guild.id, 'fun');
      if (!(c.continuous_channels || []).includes(i.channelId)) return i.reply({ embeds: [err('اللعبة المستمرة مش مفعّلة في الروم ده من الداشبورد.')], flags: EPH });
      contStopped.add(key);
      await db.q('INSERT INTO game_cont_stop(guild_id,channel_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [i.guild.id, i.channelId]);
      return i.reply({ embeds: [ok('🛑 اتوقفت اللعبة المستمرة في الروم ده. للتشغيل تاني: `/game-start`')] });
    },
  },
  {
    category,
    data: cmd('game-start', 'تشغيل اللعبة المستمرة في الروم ده').setDefaultMemberPermissions(P.ManageGuild),
    async execute(i) {
      const key = `${i.guild.id}:${i.channelId}`;
      const c = await cfg.get(i.guild.id, 'fun');
      if (!(c.continuous_channels || []).includes(i.channelId)) return i.reply({ embeds: [err('فعّل الروم ده من الداشبورد (التسلية والألعاب ← الألعاب المستمرة) الأول.')], flags: EPH });
      contStopped.delete(key);
      await db.q('DELETE FROM game_cont_stop WHERE guild_id=$1 AND channel_id=$2', [i.guild.id, i.channelId]);
      await i.reply({ embeds: [ok('▶️ بدأت اللعبة المستمرة. للإيقاف: `/game-stop`')] });
      contLoop(i.client, i.guild.id, i.channelId).catch(() => {});
    },
  },
  {
    category,
    data: cmd('quote-tweet', 'اعمل رسالة بشكل تويتة').addStringOption((o) => o.setName('text').setDescription('النص').setRequired(true).setMaxLength(280)),
    async execute(i) {
      const n = () => Math.floor(Math.random() * 900) + 10;
      const e = embed(i.options.getString('text'), `${i.member.displayName} @${i.user.username}`).setThumbnail(i.user.displayAvatarURL()).setFooter({ text: `💬 ${n()}   🔁 ${n()}   ❤️ ${n()}` }).setColor(0x1d9bf0);
      return i.reply({ embeds: [e] });
    },
  },
];
module.exports.buttons = buttons;
module.exports.startContinuous = startContinuous;
