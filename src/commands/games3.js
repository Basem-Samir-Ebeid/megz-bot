// ألعاب جماعية جديدة (/party): مين الكدّاب، سلسلة الكلمات، لعبة الذاكرة التصاعدية، تحدي الحساب، خمّن من الإيموجي.
// البنوك المسبحية (impostor/emoji) بتتسحب بنظام الـ deck من غير تكرار لحد ما البنك يخلص لكل سيرفر.
const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const db = require('../db');
const deck = require('../gameDeck');
const cfg = require('../config');
const { embed, err, EPH } = require('../utils');

const category = '🕹️ الألعاب';
const rnd = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const norm = (s) => String(s).toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const digits = (s) => String(s).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const lev = (a, b) => { const m = a.length, n = b.length; const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function award(guild, userId, times = 1) {
  const c = await cfg.get(guild.id, 'fun');
  const pts = (Number(c.points_per_win) || 1) * times;
  await db.q('INSERT INTO game_points(guild_id,user_id,points) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET points=game_points.points+EXCLUDED.points', [guild.id, userId, pts]);
  return pts;
}

// ================= بنوك =================
// [الفئة، الكلمة السرية] — لعبة «مين الكدّاب»
const IMPOSTOR_WORDS = [
  ['أكلات مصرية', 'كشري'], ['أكلات مصرية', 'ملوخية'], ['أكلات مصرية', 'محشي'], ['أكلات مصرية', 'طعمية'], ['أكلات مصرية', 'حواوشي'], ['أكلات مصرية', 'فتة'],
  ['أماكن مشهورة', 'الأهرامات'], ['أماكن مشهورة', 'برج القاهرة'], ['أماكن مشهورة', 'البحر الأحمر'], ['أماكن مشهورة', 'الإسكندرية'], ['أماكن مشهورة', 'نهر النيل'], ['أماكن مشهورة', 'قناة السويس'],
  ['مهن', 'طبيب'], ['مهن', 'مهندس'], ['مهن', 'مدرس'], ['مهن', 'طيار'], ['مهن', 'طباخ'], ['مهن', 'شرطي'],
  ['حيوانات', 'جمل'], ['حيوانات', 'حصان'], ['حيوانات', 'قطة'], ['حيوانات', 'أسد'], ['حيوانات', 'فيل'], ['حيوانات', 'قرد'],
  ['حاجات يومية', 'موبايل'], ['حاجات يومية', 'عربية'], ['حاجات يومية', 'ساعة'], ['حاجات يومية', 'نظارة'], ['حاجات يومية', 'شنطة'], ['حاجات يومية', 'مفتاح'],
  ['رياضة', 'كرة قدم'], ['رياضة', 'سباحة'], ['رياضة', 'ملاكمة'], ['رياضة', 'تنس'], ['رياضة', 'كرة سلة'], ['رياضة', 'شطرنج'],
];
// [إيموجي، [إجابات مقبولة]، نوع] — لعبة «خمّن من الإيموجي»
const EMOJIX = [
  ['🦸‍♂️🔴🔵', ['سوبرمان', 'superman'], 'فيلم'], ['🐱👢⚔️', ['القط ذو الحذاء', 'puss in boots'], 'فيلم'], ['🤥👦🪵', ['بينوكيو', 'pinocchio'], 'فيلم'],
  ['👸🍎🧙‍♀️', ['بياض الثلج', 'snow white', 'سنو وايت'], 'فيلم'], ['👠🕛🎃', ['سندريلا', 'cinderella'], 'فيلم'], ['👸🌹👹', ['الجميلة والوحش', 'beauty and the beast'], 'فيلم'],
  ['🧜‍♀️🌊🐚', ['حورية البحر', 'the little mermaid', 'ليتل ميرميد'], 'فيلم'], ['🦁👦🌴', ['طرزان', 'tarzan'], 'فيلم'], ['🐻👦🎶', ['كتاب الادغال', 'كتاب الأدغال', 'jungle book'], 'فيلم'],
  ['👸🏹🐻', ['بريف', 'brave', 'مريدا'], 'فيلم'], ['🃏😈🎭', ['الجوكر', 'joker'], 'فيلم'], ['🦸‍♀️⚔️🛡️', ['وندر وومان', 'wonder woman', 'المرأة الخارقة'], 'فيلم'],
  ['🐜🧑🔬', ['الرجل النملة', 'ant-man', 'antman'], 'فيلم'], ['🦝🌌🔫', ['حراس المجرة', 'guardians of the galaxy'], 'فيلم'], ['🦹‍♂️💜👊', ['المنتقمون', 'avengers', 'افنجرز', 'ثانوس'], 'فيلم'],
  ['🥊🧑🏆', ['روكي', 'rocky'], 'فيلم'], ['🕵️‍♂️🔍🚂', ['جريمة في قطار الشرق', 'murder on the orient express'], 'فيلم'], ['🧛‍♂️🩸🌙', ['دراكولا', 'dracula', 'مصاص الدماء'], 'فيلم'],
  ['🚀👨‍🚀🪐', ['الجاذبية', 'gravity'], 'فيلم'], ['🎪🐘🤹', ['اعظم رجل استعراض', 'أعظم رجل استعراض', 'the greatest showman'], 'فيلم'], ['🎩🎤💃', ['مولان روج', 'moulin rouge'], 'فيلم'],
  ['🎭👻🎼', ['شبح الأوبرا', 'phantom of the opera'], 'فيلم'], ['🏃‍♂️🍫🪶', ['فورست جامب', 'forrest gump'], 'فيلم'], ['💍🧙‍♂️🗻', ['سيد الخواتم', 'lord of the rings'], 'فيلم'],
  ['🛸👽🏜️', ['يوم الاستقلال', 'independence day'], 'فيلم'], ['🦁🐗🎶', ['هاكونا ماتاتا', 'hakuna matata'], 'أغنية'],
  ['🍍🌊🧽', ['سبونج بوب', 'spongebob'], 'كرتون'], ['🐱🐭🧀', ['توم وجيري', 'tom and jerry'], 'كرتون'], ['🦆💰🏊', ['عم دهب', 'بطوط', 'scrooge mcduck'], 'كرتون'],
  ['🐰🥕🎬', ['باجز باني', 'bugs bunny'], 'كرتون'], ['🐭🎢🏰', ['ميكي ماوس', 'mickey mouse'], 'كرتون'],
  ['🐉🔥👑', ['لعبة العروش', 'game of thrones'], 'مسلسل'], ['🧑‍🏫💊💰', ['بريكنج باد', 'breaking bad'], 'مسلسل'], ['🦑🎮💰', ['لعبة الحبار', 'squid game'], 'مسلسل'],
  ['🏝️✈️💥', ['لوست', 'lost'], 'مسلسل'], ['🧟‍♂️🏹🚶', ['الموتى السائرون', 'the walking dead'], 'مسلسل'],
  ['🎤🌙⭐', ['الف ليلة وليلة', 'ألف ليلة وليلة'], 'أغنية'], ['🏚️💔🎤', ['الاطلال', 'الأطلال'], 'أغنية'], ['🌹🎤❤️', ['انت عمري', 'أنت عمري'], 'أغنية'],
  ['🌬️❤️🎤', ['جانا الهوى'], 'أغنية'], ['🌊🎤💙', ['موعود'], 'أغنية'],
  ['🐦✋🌳', ['عصفور في اليد خير من عشرة على الشجرة', 'عصفور في اليد'], 'مثل'], ['💰⚫📅', ['القرش الأبيض ينفع في اليوم الأسود', 'القرش الابيض ينفع في اليوم الاسود', 'القرش الأبيض'], 'مثل'],
  ['🕐⚔️', ['الوقت كالسيف', 'الوقت كالسيف ان لم تقطعه قطعك'], 'مثل'], ['📚💡', ['العلم نور', 'العلم نور والجهل ظلام'], 'مثل'], ['🤝⏰', ['الصديق وقت الضيق'], 'مثل'],
  ['🏠🚪', ['الجار قبل الدار'], 'مثل'], ['👏🚫', ['يد واحدة لا تصفق', 'يد واحده لا تصفق'], 'مثل'], ['⏳🔑', ['الصبر مفتاح الفرج'], 'مثل'],
  ['🍯🐝', ['اللي عايز العسل يستحمل قرص النحل', 'عايز العسل يستحمل قرص النحل'], 'مثل'], ['🔥👆', ['اللي يلعب بالنار يتلسع', 'يلعب بالنار'], 'مثل'],
  ['👀❤️', ['البعيد عن العين بعيد عن القلب', 'بعيد عن العين بعيد عن القلب'], 'مثل'], ['🐪👀', ['الجمل ما يشوفش عوجة رقبته', 'الجمل ما يشوف عوجة رقبته'], 'مثل'],
  ['🌊💧', ['المية تكذب الغطاس', 'الميه تكذب الغطاس'], 'مثل'], ['🐦‍⬛😮', ['يا ما جاب الغراب لامه', 'ما جاب الغراب لامه'], 'مثل'],
  ['🍇🦊', ['اللي ما يطول العنب يقول حامض', 'العنب الحامض'], 'مثل'], ['🐁🐈', ['لما غاب القط العب يا فار', 'العب يا فار'], 'مثل'], ['🐒🦌', ['القرد في عين امه غزال', 'القرد في عين أمه غزال'], 'مثل'],
  ['🪶🐦', ['الطيور على اشكالها تقع', 'الطيور على أشكالها تقع'], 'مثل'], ['🐕🐪🐪', ['الكلب ينبح والقافلة تسير', 'القافلة تسير'], 'مثل'], ['⚖️👁️', ['العين بالعين', 'العين بالعين والسن بالسن'], 'مثل'],
  ['🐢🏁🐇', ['السلحفاة والأرنب', 'السلحفاه والارنب'], 'قصة'],
  ['🗼🇫🇷', ['برج ايفل', 'برج إيفل', 'باريس'], 'مكان'], ['🗽🇺🇸', ['تمثال الحرية', 'نيويورك'], 'مكان'], ['🔺🐪', ['الاهرامات', 'الأهرامات', 'اهرامات الجيزة'], 'مكان'], ['🕰️🇬🇧', ['بيج بن', 'ساعة بيج بن', 'لندن'], 'مكان'],
];
const CHAIN_STARTS = ['مدرسة', 'كتاب', 'قمر', 'بحر', 'شجرة', 'نور', 'باب', 'ورد', 'سفر', 'حلم', 'مطر', 'ليل', 'سماء', 'ارض', 'قلب', 'علم'];
const MEM = ['🍎', '🚗', '⭐', '🐱', '🌙', '🔥', '🎈', '🍕', '⚽', '🌸', '🐶', '🎵', '🍇', '🦋', '⚡', '🎁'];

// ================= أدوات جلسات الروم =================
const sessions = new Map(); // channelId -> { stop }
function claimSession(ch) { if (sessions.has(ch.id)) return null; const s = { stop: false }; sessions.set(ch.id, s); return s; }

// ================= 1) مين الكدّاب =================
const impGames = new Map(); // channelId -> state
function pickImpostor(players) { return players[Math.floor(Math.random() * players.length)]; }

async function impostorStart(i) {
  const ch = i.channel;
  if (impGames.has(ch.id)) return i.reply({ embeds: [err('فيه لعبة «مين الكدّاب» شغالة في الروم ده.')], flags: EPH });
  const st = { host: i.user.id, players: new Map([[i.user.id, i.user.username]]), started: false, word: null, cat: null, imp: null, votes: new Map(), phase: 'lobby' };
  impGames.set(ch.id, st);
  const row = () => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('g3:imp:join').setLabel('انضم 🙋').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('g3:imp:start').setLabel('ابدأ اللعبة ▶️').setStyle(ButtonStyle.Success));
  const msg = await i.reply({ embeds: [embed(`انضموا للعبة! كل اللاعبين هياخدوا نفس الكلمة السرية ما عدا واحد بس (**الكدّاب** 🕵️) هيعرف الفئة بس.\nبعد النقاش صوّتوا على مين الكدّاب.\n\n👥 اللاعبين (${st.players.size}): ${[...st.players.values()].join('، ')}`, '🕵️ مين الكدّاب')], components: [row()], fetchReply: true }).catch(() => null);
  st.msg = msg;
  setTimeout(() => { if (impGames.get(ch.id) === st && st.phase === 'lobby') { impGames.delete(ch.id); msg?.edit({ embeds: [embed('⌛ اللعبة اتلغت عشان محدش بدأها.', '🕵️ مين الكدّاب')], components: [] }).catch(() => {}); } }, 120000).unref?.();
}

async function impostorBegin(ch, st) {
  st.phase = 'reveal'; st.started = true;
  const key = await deck.draw(ch.guild.id, 'party-impostor', IMPOSTOR_WORDS.map((w) => w.join('|')));
  const [cat, word] = key.split('|');
  st.cat = cat; st.word = word;
  st.imp = pickImpostor([...st.players.keys()]);
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('g3:imp:see').setLabel('شوف كلمتك 👀').setStyle(ButtonStyle.Primary));
  await ch.send({ embeds: [embed(`بدأت اللعبة! الفئة: **${cat}**\nكل لاعب يضغط الزر عشان يشوف كلمته (الكدّاب مش هيشوف الكلمة 😉).\n\n👥 ${[...st.players.values()].join('، ')}\n⏱️ النقاش هيبدأ بعد 30 ثانية`, '🕵️ مين الكدّاب')], components: [row] }).catch(() => {});
  await sleep(30000);
  if (impGames.get(ch.id) !== st) return;
  st.phase = 'discuss';
  await ch.send({ embeds: [embed(`🗣️ **وقت النقاش!** اتكلموا واسألوا بعض عن الكلمة من غير ما تقولوها صراحةً، وحاولوا تكشفوا الكدّاب.\nالتصويت هيفتح بعد 60 ثانية.`, '🕵️ مين الكدّاب')] }).catch(() => {});
  await sleep(60000);
  if (impGames.get(ch.id) !== st) return;
  st.phase = 'vote';
  const opts = [...st.players.entries()].map(([id, name]) => ({ label: String(name).slice(0, 100), value: id }));
  const menu = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('g3:imp:vote').setPlaceholder('مين الكدّاب؟ صوّت هنا').addOptions(opts));
  await ch.send({ embeds: [embed('🗳️ **التصويت فتح!** كل لاعب يختار مين فاكره الكدّاب (45 ثانية).', '🕵️ مين الكدّاب')], components: [menu] }).catch(() => {});
  await sleep(45000);
  if (impGames.get(ch.id) !== st) return;
  await impostorResult(ch, st);
}

async function impostorResult(ch, st) {
  impGames.delete(ch.id);
  const tally = new Map();
  for (const v of st.votes.values()) tally.set(v, (tally.get(v) || 0) + 1);
  let top = null, topN = -1;
  for (const [id, n] of tally) if (n > topN) { top = id; topN = n; }
  const impName = st.players.get(st.imp);
  if (top === st.imp) {
    const winners = [...st.players.keys()].filter((id) => id !== st.imp);
    for (const id of winners) await award(ch.guild, id).catch(() => {});
    await ch.send({ embeds: [embed(`🎉 كشفتوه! الكدّاب كان **${impName}** والكلمة كانت «**${st.word}**» (فئة: ${st.cat}).\nكل اللاعبين التانيين كسبوا نقطة 🏆`, '🕵️ مين الكدّاب')] }).catch(() => {});
  } else {
    const pts = await award(ch.guild, st.imp, 3).catch(() => 3);
    await ch.send({ embeds: [embed(`😈 الكدّاب **${impName}** فلت منكم! الكلمة كانت «**${st.word}**» (فئة: ${st.cat}).\nالكدّاب كسب ${pts} نقاط 🏆`, '🕵️ مين الكدّاب')] }).catch(() => {});
  }
}

// ================= 2) سلسلة الكلمات =================
function chainCheck(prev, next, used) {
  const p = norm(prev), n = norm(next);
  if (!n || /\s/.test(n)) return { ok: false, reason: 'لازم كلمة واحدة بس' };
  if (used.has(n)) return { ok: false, reason: 'الكلمة دي اتقالت قبل كده' };
  const lastCh = [...p].pop();
  const firstCh = [...n][0];
  if (firstCh !== lastCh) return { ok: false, reason: `لازم تبدأ بحرف «${lastCh}»` };
  return { ok: true };
}

async function chainSession(i) {
  const ch = i.channel;
  const s = claimSession(ch);
  if (!s) return i.reply({ embeds: [err('فيه لعبة شغالة في الروم ده. أوقفها بـ /party stop')], flags: EPH });
  await i.reply({ embeds: [embed('بدأت **سلسلة الكلمات**! كل كلمة لازم تبدأ بآخر حرف من اللي قبلها، وممنوع التكرار، وممنوع نفس الشخص مرتين ورا بعض. اللي يقف عنده الدور 20 ثانية بيخسر، وآخر واحد لعب بيكسب 🏆', '🔗 سلسلة الكلمات')] });
  try {
    while (!s.stop) {
      let cur = await deck.draw(i.guild.id, 'party-chain-start', CHAIN_STARTS);
      const used = new Set([norm(cur)]);
      let lastUser = null, lastMover = null;
      await ch.send({ embeds: [embed(`كلمة البداية: **${cur}**\nاكتب كلمة بتبدأ بحرف «${[...norm(cur)].pop()}»`, '🔗 سلسلة الكلمات')] }).catch(() => {});
      const ended = await new Promise((resolve) => {
        const col = ch.createMessageCollector({ filter: (m) => !m.author.bot, idle: 20000, time: 10 * 60000 });
        col.on('collect', (m) => {
          if (s.stop) return col.stop('stop');
          if (m.author.id === lastUser) { m.react('⏳').catch(() => {}); return; }
          const chk = chainCheck(cur, m.content, used);
          if (!chk.ok) { m.react('❌').catch(() => {}); return; }
          cur = m.content.trim(); used.add(norm(cur)); lastUser = m.author.id; lastMover = m.author;
          m.react('✅').catch(() => {});
        });
        col.on('end', (_c, reason) => resolve(reason));
      });
      if (s.stop || ended === 'stop') break;
      if (lastMover) { const pts = await award(i.guild, lastMover.id).catch(() => 1); await ch.send({ embeds: [embed(`🏆 السلسلة وقفت! آخر واحد لعب وكسب (${pts} نقطة): ${lastMover}\nعدد الكلمات: ${used.size} · آخر كلمة: **${cur}**\nهنبدأ سلسلة جديدة…`, '🔗 سلسلة الكلمات')] }).catch(() => {}); }
      else await ch.send({ embeds: [embed('محدش لعب! هنبدأ سلسلة جديدة…', '🔗 سلسلة الكلمات')] }).catch(() => {});
      await sleep(4000);
    }
  } finally { sessions.delete(ch.id); }
}

// ================= 3) لعبة الذاكرة التصاعدية =================
async function memorySession(i) {
  const ch = i.channel;
  const s = claimSession(ch);
  if (!s) return i.reply({ embeds: [err('فيه لعبة شغالة في الروم ده. أوقفها بـ /party stop')], flags: EPH });
  await i.reply({ embeds: [embed('بدأت **لعبة الذاكرة**! هوريك تسلسل إيموجي وهيختفي، وأول واحد يكتبه بالظبط بيكسب الجولة. كل جولة التسلسل بيطول 🧠', '🧠 لعبة الذاكرة')] });
  let len = 4, idle = 0;
  try {
    while (!s.stop && idle < 3) {
      const seq = shuffle(MEM).slice(0, len);
      const target = seq.join('');
      const msg = await ch.send({ embeds: [embed(`احفظ التسلسل (${len} إيموجي) — هيختفي بعد 4 ثواني:\n# ${seq.join(' ')}`, '🧠 لعبة الذاكرة')] }).catch(() => null);
      await sleep(4000);
      await msg?.edit({ embeds: [embed('اكتب التسلسل بالظبط (ممكن من غير مسافات). أول واحد صح بيكسب!', '🧠 لعبة الذاكرة')] }).catch(() => {});
      const winner = await new Promise((resolve) => {
        let done = false;
        const col = ch.createMessageCollector({ filter: (m) => !m.author.bot, time: 30000 });
        col.on('collect', (m) => { if (!done && m.content.replace(/\s/g, '') === target) { done = true; col.stop(); resolve(m.author); } });
        col.on('end', () => { if (!done) resolve(null); });
      });
      if (s.stop) break;
      if (winner) { idle = 0; const pts = await award(i.guild, winner.id).catch(() => 1); await ch.send({ embeds: [embed(`🏆 ${winner} فاكر صح وكسب ${pts} نقطة! التسلسل كان: ${seq.join(' ')}\nالجولة الجاية أطول (${len + 1})…`, '🧠 لعبة الذاكرة')] }).catch(() => {}); len++; }
      else { idle++; await ch.send({ embeds: [embed(`⌛ محدش عرفها. التسلسل كان: ${seq.join(' ')}`, '🧠 لعبة الذاكرة')] }).catch(() => {}); }
      await sleep(3000);
    }
  } finally { sessions.delete(ch.id); await ch.send({ embeds: [embed('⏹️ انتهت لعبة الذاكرة.', '🧠 لعبة الذاكرة')] }).catch(() => {}); }
}

// ================= 4) تحدي الحساب =================
function mathQ() {
  const r = (a, b) => a + Math.floor(Math.random() * (b - a + 1)); const t = r(0, 3);
  if (t === 0) { const a = r(12, 99), b = r(12, 99); return [`${a} + ${b}`, a + b]; }
  if (t === 1) { const a = r(50, 150), b = r(11, 49); return [`${a} - ${b}`, a - b]; }
  if (t === 2) { const a = r(6, 19), b = r(6, 15), c = r(2, 40); return [`${a} × ${b} + ${c}`, a * b + c]; }
  const b = r(3, 12), q = r(4, 25), c = r(1, 30); return [`${b * q} ÷ ${b} + ${c}`, q + c];
}

async function mathSession(i) {
  const ch = i.channel;
  const s = claimSession(ch);
  if (!s) return i.reply({ embeds: [err('فيه لعبة شغالة في الروم ده. أوقفها بـ /party stop')], flags: EPH });
  await i.reply({ embeds: [embed('بدأ **تحدي الحساب**! أول واحد يحل صح بيكسب، وكل 3 إجابات صح ورا بعض (ستريك 🔥) ليها نقطة زيادة.', '🧮 تحدي الحساب')] });
  const streaks = new Map();
  let idle = 0;
  try {
    while (!s.stop && idle < 3) {
      const [q, a] = mathQ();
      await ch.send({ embeds: [embed(`احسبها بسرعة:\n# ${q} = ؟`, '🧮 تحدي الحساب')] }).catch(() => {});
      const winner = await new Promise((resolve) => {
        const col = ch.createMessageCollector({ filter: (m) => !m.author.bot, time: 20000 });
        col.on('collect', (m) => {
          const t = digits(m.content).trim().replace(/[,،]/g, '');
          if (!/^-?\d+$/.test(t)) return;
          if (Number(t) === a) { col.stop(); resolve(m.author); }
        });
        col.on('end', (c, reason) => { if (reason !== 'user') resolve(null); });
      });
      if (s.stop) break;
      if (winner) {
        idle = 0;
        const st = (streaks.get(winner.id) || 0) + 1; streaks.set(winner.id, st);
        for (const k of streaks.keys()) if (k !== winner.id) streaks.set(k, 0);
        let pts = await award(i.guild, winner.id).catch(() => 1);
        let extra = '';
        if (st % 3 === 0) { pts += await award(i.guild, winner.id).catch(() => 1); extra = ` 🔥 ستريك ${st}! نقطة زيادة`; }
        await ch.send({ embeds: [embed(`🏆 ${winner} حلّها صح (${a}) وكسب ${pts} نقطة!${extra}`, '🧮 تحدي الحساب')] }).catch(() => {});
      } else { idle++; await ch.send({ embeds: [embed(`⌛ محدش حلّها. الإجابة كانت **${a}**`, '🧮 تحدي الحساب')] }).catch(() => {}); }
      await sleep(2500);
    }
  } finally { sessions.delete(ch.id); await ch.send({ embeds: [embed('⏹️ انتهى تحدي الحساب.', '🧮 تحدي الحساب')] }).catch(() => {}); }
}

// ================= 5) خمّن من الإيموجي (جلسة) =================
async function emojiSession(i) {
  const ch = i.channel;
  const s = claimSession(ch);
  if (!s) return i.reply({ embeds: [err('فيه لعبة شغالة في الروم ده. أوقفها بـ /party stop')], flags: EPH });
  await i.reply({ embeds: [embed('بدأت **خمّن من الإيموجي**! هوريك إيموجي يعبّر عن فيلم أو أغنية أو مثل، وأول واحد يخمّن صح بيكسب 🎬', '🎬 خمّن من الإيموجي')] });
  let idle = 0;
  try {
    while (!s.stop && idle < 3) {
      const key = await deck.draw(i.guild.id, 'party-emoji', EMOJIX.map((x) => x[0]));
      const [e, ans, tag] = EMOJIX.find((x) => x[0] === key);
      const na = ans.map(norm);
      await ch.send({ embeds: [embed(`خمّن الـ**${tag}** ده:\n# ${e}`, '🎬 خمّن من الإيموجي')] }).catch(() => {});
      const winner = await new Promise((resolve) => {
        const col = ch.createMessageCollector({ filter: (m) => !m.author.bot, time: 30000 });
        col.on('collect', (m) => {
          const t = norm(m.content);
          if (t && na.some((x) => t === x || lev(t, x) <= Math.floor(x.length / 6))) { col.stop(); resolve(m.author); }
        });
        col.on('end', (c, reason) => { if (reason !== 'user') resolve(null); });
      });
      if (s.stop) break;
      if (winner) { idle = 0; const pts = await award(i.guild, winner.id).catch(() => 1); await ch.send({ embeds: [embed(`🏆 ${winner} خمّن صح: **${ans[0]}** وكسب ${pts} نقطة!`, '🎬 خمّن من الإيموجي')] }).catch(() => {}); }
      else { idle++; await ch.send({ embeds: [embed(`⌛ محدش عرفها. كانت: **${ans[0]}**`, '🎬 خمّن من الإيموجي')] }).catch(() => {}); }
      await sleep(2500);
    }
  } finally { sessions.delete(ch.id); await ch.send({ embeds: [embed('⏹️ انتهت لعبة خمّن من الإيموجي.', '🎬 خمّن من الإيموجي')] }).catch(() => {}); }
}

// ================= التوجيه =================
async function dispatch(i) {
  const cid = i.customId || '';
  if (!cid.startsWith('g3:')) return;
  const parts = cid.split(':');
  if (parts[1] !== 'imp') return;
  const ch = i.channel;
  const st = impGames.get(ch.id);
  if (parts[2] === 'join') {
    if (!st || st.phase !== 'lobby') return i.reply({ embeds: [err('اللعبة بدأت أو انتهت.')], flags: EPH });
    if (st.players.has(i.user.id)) return i.reply({ embeds: [err('أنت منضم أصلًا 😄')], flags: EPH });
    st.players.set(i.user.id, i.user.username);
    await st.msg?.edit({ embeds: [embed(`انضموا للعبة! كل اللاعبين هياخدوا نفس الكلمة السرية ما عدا واحد بس (**الكدّاب** 🕵️) هيعرف الفئة بس.\nبعد النقاش صوّتوا على مين الكدّاب.\n\n👥 اللاعبين (${st.players.size}): ${[...st.players.values()].join('، ')}`, '🕵️ مين الكدّاب')] }).catch(() => {});
    return i.reply({ embeds: [embed('انضميت ✅ استنى البداية.', '🕵️ مين الكدّاب')], flags: EPH });
  }
  if (parts[2] === 'start') {
    if (!st || st.phase !== 'lobby') return i.reply({ embeds: [err('اللعبة مش في مرحلة الانضمام.')], flags: EPH });
    if (i.user.id !== st.host) return i.reply({ embeds: [err('اللي فتح اللعبة بس يقدر يبدأها.')], flags: EPH });
    if (st.players.size < 3) return i.reply({ embeds: [err('محتاجين 3 لاعبين على الأقل.')], flags: EPH });
    await i.reply({ embeds: [embed('بدأنا! 🎬', '🕵️ مين الكدّاب')], flags: EPH });
    impostorBegin(ch, st).catch((e) => { console.error('[party-impostor]', e); impGames.delete(ch.id); });
    return;
  }
  if (parts[2] === 'see') {
    if (!st || !st.players.has(i.user.id)) return i.reply({ embeds: [err('أنت مش في اللعبة دي.')], flags: EPH });
    if (i.user.id === st.imp) return i.reply({ embeds: [embed(`أنت **الكدّاب** 🕵️!\nالفئة: **${st.cat}** — بس الكلمة نفسها؟ خمّنها من كلام اللي حواليك ومتتكشفش 😉`, '🕵️ مين الكدّاب')], flags: EPH });
    return i.reply({ embeds: [embed(`كلمتك السرية: **${st.word}** (فئة: ${st.cat})\nمتقولهاش لحد! اسأل وجاوب بحذر عشان تكشفوا الكدّاب.`, '🕵️ مين الكدّاب')], flags: EPH });
  }
  if (parts[2] === 'vote' && i.isStringSelectMenu()) {
    if (!st || st.phase !== 'vote') return i.reply({ embeds: [err('التصويت مش مفتوح دلوقتي.')], flags: EPH });
    if (!st.players.has(i.user.id)) return i.reply({ embeds: [err('أنت مش في اللعبة دي.')], flags: EPH });
    const target = i.values[0];
    if (target === i.user.id) return i.reply({ embeds: [err('ماينفعش تصوّت لنفسك.')], flags: EPH });
    st.votes.set(i.user.id, target);
    await i.reply({ embeds: [embed(`اتسجل صوتك ✅ (${st.votes.size}/${st.players.size})`, '🕵️ مين الكدّاب')], flags: EPH });
    if (st.votes.size >= st.players.size) { st.phase = 'done'; await impostorResult(ch, st); }
    return;
  }
}

module.exports = [
  {
    category,
    data: new B().setName('party').setDescription('ألعاب جماعية جديدة').setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('impostor').setDescription('🕵️ مين الكدّاب — كلمة سرية وكدّاب واحد بينكم'))
      .addSubcommand((s) => s.setName('chain').setDescription('🔗 سلسلة الكلمات — كل كلمة تبدأ بآخر حرف'))
      .addSubcommand((s) => s.setName('memory').setDescription('🧠 لعبة الذاكرة — تسلسل بيطول كل جولة'))
      .addSubcommand((s) => s.setName('mathduel').setDescription('🧮 تحدي الحساب — سباق حل وستريك'))
      .addSubcommand((s) => s.setName('emoji').setDescription('🎬 خمّن من الإيموجي — أفلام وأغاني وأمثال'))
      .addSubcommand((s) => s.setName('stop').setDescription('إيقاف لعبة /party في الروم')),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'stop') {
        const s = sessions.get(i.channel.id);
        const hadImp = impGames.delete(i.channel.id);
        if (s) s.stop = true;
        if (!s && !hadImp) return i.reply({ embeds: [err('مفيش لعبة /party شغالة هنا.')], flags: EPH });
        return i.reply({ embeds: [embed('⏹️ هتتوقف اللعبة.', '🎉 /party')] });
      }
      if (sub === 'impostor') return impostorStart(i);
      if (sub === 'chain') return chainSession(i);
      if (sub === 'memory') return memorySession(i);
      if (sub === 'mathduel') return mathSession(i);
      if (sub === 'emoji') return emojiSession(i);
    },
  },
];
module.exports.dispatch = dispatch;
module.exports._t = { IMPOSTOR_WORDS, EMOJIX, CHAIN_STARTS, chainCheck, pickImpostor, mathQ };
