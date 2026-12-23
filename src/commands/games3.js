// ألعاب جماعية (/party): مين الكدّاب، سلسلة الكلمات، لعبة الذاكرة، تحدي الحساب، خمّن من الإيموجي،
// + القنبلة المتنقلة، المزاد الأعمى، إجابة الجمهور، لغز الجريمة، بينجو، المؤقّت المثالي، أعلى ولا أقل، سباق الرهانات، ماكينة الحظ، ٢٠ سؤال.
// البنوك المسبحية بتتسحب بنظام الـ deck من غير تكرار لحد ما البنك يخلص لكل سيرفر، وألعاب العملات بتستخدم اقتصاد users.balance.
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

// تسجيل الفوز في نظام الشارات (بيتبني بالتوازي) — اختياري، ولو مش جاهز اللعبة تكمل عادي.
function recordWin(guildId, userId, game) {
  try {
    const badges = require('../badgeSystem');
    if (typeof badges?.recordGameWin === 'function') Promise.resolve(badges.recordGameWin(guildId, userId, game, 1)).catch(() => {});
  } catch { /* نظام الشارات لسه مش جاهز */ }
}

async function award(guild, userId, times = 1, game = 'party') {
  const c = await cfg.get(guild.id, 'fun');
  const pts = (Number(c.points_per_win) || 1) * times;
  await db.q('INSERT INTO game_points(guild_id,user_id,points) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET points=game_points.points+EXCLUDED.points', [guild.id, userId, pts]);
  recordWin(guild.id, userId, game);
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
// أمثال مصرية للعبة «مين الكدّاب» في وضع الأمثال: [الفئة، المثل السري]
const IMPOSTOR_PROVERBS = [
  'القرش الأبيض ينفع في اليوم الأسود', 'اللي ما يعرفش الصقر يشويه', 'يا بخت من زار وخفف',
  'الجار قبل الدار', 'الصديق وقت الضيق', 'العلم نور والجهل ظلام',
  'من حفر حفرة لأخيه وقع فيها', 'القرد في عين أمه غزال', 'الطيور على أشكالها تقع',
  'اللي يلعب بالنار يتلسع', 'عصفور في اليد خير من عشرة على الشجرة', 'المية تكذب الغطاس',
  'الجمل ما يشوفش عوجة رقبته', 'يا ما جاب الغراب لأمه', 'اللي ما يطول العنب يقول حامض',
  'لما غاب القط العب يا فار', 'البعيد عن العين بعيد عن القلب', 'الوقت كالسيف إن لم تقطعه قطعك',
  'الصبر مفتاح الفرج', 'يد واحدة لا تصفق', 'خير الكلام ما قل ودل',
  'من جد وجد ومن زرع حصد', 'العلم في الصغر كالنقش على الحجر', 'اتق شر من أحسنت إليه',
  'في التأني السلامة وفي العجلة الندامة', 'اللي عايز العسل يستحمل قرص النحل', 'ابن الوز عوام',
  'اللي اختشوا ماتوا', 'حبل الكذب قصير', 'اللي فات مات',
].map((p) => ['أمثال مصرية', p]);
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
  const st = { host: i.user.id, players: new Map([[i.user.id, i.user.username]]), started: false, word: null, cat: null, imp: null, votes: new Map(), phase: 'lobby', mode: i.options.getString('mode') || 'normal' };
  impGames.set(ch.id, st);
  const row = () => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('g3:imp:join').setLabel('انضم 🙋').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('g3:imp:start').setLabel('ابدأ اللعبة ▶️').setStyle(ButtonStyle.Success));
  const msg = await i.reply({ embeds: [embed(`انضموا للعبة! كل اللاعبين هياخدوا نفس ${st.mode === 'proverbs' ? '**المثل المصري** السري' : 'الكلمة السرية'} ما عدا واحد بس (**الكدّاب** 🕵️) هيعرف الفئة بس.\nبعد النقاش صوّتوا على مين الكدّاب.\n\n👥 اللاعبين (${st.players.size}): ${[...st.players.values()].join('، ')}`, '🕵️ مين الكدّاب')], components: [row()], fetchReply: true }).catch(() => null);
  st.msg = msg;
  setTimeout(() => { if (impGames.get(ch.id) === st && st.phase === 'lobby') { impGames.delete(ch.id); msg?.edit({ embeds: [embed('⌛ اللعبة اتلغت عشان محدش بدأها.', '🕵️ مين الكدّاب')], components: [] }).catch(() => {}); } }, 120000).unref?.();
}

async function impostorBegin(ch, st) {
  st.phase = 'reveal'; st.started = true;
  const bank = st.mode === 'proverbs' ? IMPOSTOR_PROVERBS : IMPOSTOR_WORDS;
  const key = await deck.draw(ch.guild.id, st.mode === 'proverbs' ? 'party-impostor-proverbs' : 'party-impostor', bank.map((w) => w.join('|')));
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
    for (const id of winners) await award(ch.guild, id, 1, 'impostor').catch(() => {});
    await ch.send({ embeds: [embed(`🎉 كشفتوه! الكدّاب كان **${impName}** والكلمة كانت «**${st.word}**» (فئة: ${st.cat}).\nكل اللاعبين التانيين كسبوا نقطة 🏆`, '🕵️ مين الكدّاب')] }).catch(() => {});
  } else {
    const pts = await award(ch.guild, st.imp, 3, 'impostor').catch(() => 3);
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
      if (lastMover) { const pts = await award(i.guild, lastMover.id, 1, 'chain').catch(() => 1); await ch.send({ embeds: [embed(`🏆 السلسلة وقفت! آخر واحد لعب وكسب (${pts} نقطة): ${lastMover}\nعدد الكلمات: ${used.size} · آخر كلمة: **${cur}**\nهنبدأ سلسلة جديدة…`, '🔗 سلسلة الكلمات')] }).catch(() => {}); }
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
      if (winner) { idle = 0; const pts = await award(i.guild, winner.id, 1, 'emoji').catch(() => 1); await ch.send({ embeds: [embed(`🏆 ${winner} خمّن صح: **${ans[0]}** وكسب ${pts} نقطة!`, '🎬 خمّن من الإيموجي')] }).catch(() => {}); }
      else { idle++; await ch.send({ embeds: [embed(`⌛ محدش عرفها. كانت: **${ans[0]}**`, '🎬 خمّن من الإيموجي')] }).catch(() => {}); }
      await sleep(2500);
    }
  } finally { sessions.delete(ch.id); await ch.send({ embeds: [embed('⏹️ انتهت لعبة خمّن من الإيموجي.', '🎬 خمّن من الإيموجي')] }).catch(() => {}); }
}


// ================= أدوات الاقتصاد (عملات users.balance — نفس مسار /gamble واليانصيب) =================
async function ecoBalance(gid, uid) { const u = await db.getUser(gid, uid); return Number(u?.balance || 0); }
async function ecoSpend(gid, uid, amt) {
  amt = Math.floor(Number(amt) || 0);
  if (amt <= 0) return false;
  await db.getUser(gid, uid);
  const r = await db.q('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, amt]);
  return !!r.rowCount;
}
async function ecoGive(gid, uid, amt) {
  amt = Math.floor(Number(amt) || 0);
  if (amt <= 0) return;
  await db.q('INSERT INTO users(guild_id,user_id,balance) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET balance=users.balance+$3', [gid, uid, amt]);
}
async function penalize(guild, userId, times = 1) {
  const c = await cfg.get(guild.id, 'fun');
  const pts = (Number(c.points_per_win) || 1) * times;
  await db.q('INSERT INTO game_points(guild_id,user_id,points) VALUES($1,$2,0) ON CONFLICT (guild_id,user_id) DO UPDATE SET points=GREATEST(0, game_points.points-$3)', [guild.id, userId, pts]);
  return pts;
}

// سجل الألعاب المرحلية (لوبي/تصويت/رهانات): يمنع لعبتين في نفس الروم وبيخلي /party stop يلغي أي لعبة
const live = new Map(); // channelId -> state { kind, cancel }
function claimLive(ch, st) {
  if (sessions.has(ch.id) || impGames.has(ch.id) || live.has(ch.id)) return false;
  live.set(ch.id, st);
  return true;
}
function freeLive(ch, st) { if (live.get(ch.id) === st) live.delete(ch.id); }
const busyErr = (i) => i.reply({ embeds: [err('فيه لعبة شغالة في الروم ده. أوقفها بـ /party stop')], flags: EPH });

// ================= 6) القنبلة المتنقلة =================
const bombGames = new Map();
function bombRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('g3:bomb:join').setLabel('انضم 🙋').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('g3:bomb:start').setLabel('ابدأ اللعبة ▶️').setStyle(ButtonStyle.Success));
}
async function bombStart(i) {
  const ch = i.channel;
  if (bombGames.has(ch.id)) return i.reply({ embeds: [err('فيه لعبة قنبلة شغالة في الروم ده.')], flags: EPH });
  const st = { kind: 'bomb', host: i.user.id, players: new Map([[i.user.id, i.user.username]]), phase: 'lobby', holder: null, passes: 0, cancelled: false, msg: null, playMsg: null, fuseTimer: null, passTimer: null,
    cancel() { st.cancelled = true; clearTimeout(st.fuseTimer); clearTimeout(st.passTimer); bombGames.delete(ch.id); freeLive(ch, st); } };
  if (!claimLive(ch, st)) return busyErr(i);
  bombGames.set(ch.id, st);
  const list = () => `👥 اللاعبين (${st.players.size}): ${[...st.players.values()].join('، ')}`;
  st.list = list;
  const msg = await i.reply({ embeds: [embed(`القنبلة هتتنقل بينكم وفتيلها شغال من غير ما تعرفوا هتنفجر إمتى (30–90 ثانية) 💣\nاللي معاه القنبلة لازم يمررها بزر التمرير قبل 10 ثواني، واللي تنفجر في إيده بيخسر نقطتين وكل اللي نجوا بيكسبوا نقطة.\n\n${list()}`, '💣 القنبلة المتنقلة')], components: [bombRow()], fetchReply: true }).catch(() => null);
  st.msg = msg;
  setTimeout(() => { if (bombGames.get(ch.id) === st && st.phase === 'lobby') { st.cancel(); msg?.edit({ embeds: [embed('⌛ اللعبة اتلغت عشان محدش بدأها.', '💣 القنبلة المتنقلة')], components: [] }).catch(() => {}); } }, 120000).unref?.();
}
function bombArmPass(ch, st) {
  clearTimeout(st.passTimer);
  st.passTimer = setTimeout(() => { if (st.phase === 'play' && !st.cancelled) bombPass(ch, st, true); }, 10000);
  st.passTimer.unref?.();
}
async function bombPass(ch, st, auto = false) {
  const others = [...st.players.keys()].filter((id) => id !== st.holder);
  if (!others.length) return;
  st.holder = rnd(others);
  st.passes++;
  bombArmPass(ch, st);
  await st.playMsg?.edit({ embeds: [embed(`القنبلة دلوقتي مع ${`<@${st.holder}>`} 💣${auto ? '\n⏰ اتمررت تلقائيًا عشان اللي معاه اتأخر!' : ''}\nاضغط زر التمرير بسرعة قبل ما الفتيل يخلص… 🔥\n🔁 مرات التمرير: ${st.passes}`, '💣 القنبلة المتنقلة')], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('g3:bomb:pass').setLabel('مرّر القنبلة 💣').setStyle(ButtonStyle.Danger))] }).catch(() => {});
}
async function bombBegin(ch, st) {
  st.phase = 'play';
  st.holder = rnd([...st.players.keys()]);
  const fuseMs = 30000 + Math.floor(Math.random() * 60000);
  st.fuseTimer = setTimeout(() => bombExplode(ch, st), fuseMs);
  st.fuseTimer.unref?.();
  bombArmPass(ch, st);
  st.playMsg = await ch.send({ embeds: [embed(`بدأت اللعبة! القنبلة مع ${`<@${st.holder}>`} 💣\nالفتيل شغال 🔥 — مرّرها بسرعة!`, '💣 القنبلة المتنقلة')], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('g3:bomb:pass').setLabel('مرّر القنبلة 💣').setStyle(ButtonStyle.Danger))] }).catch(() => null);
}
async function bombExplode(ch, st) {
  if (st.cancelled || st.phase !== 'play') return;
  st.phase = 'done';
  clearTimeout(st.passTimer);
  const loser = st.holder;
  const lost = await penalize(ch.guild, loser, 2).catch(() => 2);
  const survivors = [...st.players.keys()].filter((id) => id !== loser);
  for (const id of survivors) await award(ch.guild, id).catch(() => {});
  await st.playMsg?.edit({ components: [] }).catch(() => {});
  await ch.send({ embeds: [embed(`💥💥 **بوووم!** القنبلة انفجرت في إيد ${`<@${loser}>`} بعد ${st.passes} تمريرة!\nخسر ${lost} نقطة، وكل اللي نجوا (${survivors.length}) كسبوا نقطة 🏆`, '💣 القنبلة المتنقلة')] }).catch(() => {});
  bombGames.delete(ch.id);
  freeLive(ch, st);
}

// ================= 7) المزاد الأعمى =================
const AUC_TIERS = [
  { w: 15, m: 0.1, label: 'شوية فكة 😅' },
  { w: 25, m: 0.5, label: 'نص القيمة تقريبًا 😐' },
  { w: 30, m: 1.2, label: 'أكتر من القيمة بشوية 🙂' },
  { w: 20, m: 2.5, label: 'ضعفين ونص! 😍' },
  { w: 10, m: 5, label: 'الجاكبوت! خمس أضعاف 🤯' },
];
function boxPrize(base, roll = Math.random() * 100) {
  let acc = 0;
  for (const t of AUC_TIERS) { acc += t.w; if (roll < acc) return { mult: t.m, prize: Math.max(1, Math.round(base * t.m)), label: t.label }; }
  const t = AUC_TIERS[AUC_TIERS.length - 1];
  return { mult: t.m, prize: Math.max(1, Math.round(base * t.m)), label: t.label };
}
function auctionTop(bids) { let top = null; for (const [uid, amt] of bids) if (!top || amt > top[1]) top = [uid, amt]; return top; }
const aucGames = new Map();
async function auctionStart(i) {
  const ch = i.channel;
  if (aucGames.has(ch.id)) return i.reply({ embeds: [err('فيه مزاد شغال في الروم ده.')], flags: EPH });
  const base = rnd([100, 150, 200, 300, 500]);
  const st = { kind: 'auction', base, prize: boxPrize(base), bids: new Map(), endsAt: Date.now() + 45000, maxEnd: Date.now() + 90000, cancelled: false, msg: null,
    cancel() { st.cancelled = true; aucGames.delete(ch.id); freeLive(ch, st); } };
  if (!claimLive(ch, st)) return busyErr(i);
  aucGames.set(ch.id, st);
  const board = () => { const top = auctionTop(st.bids); return embed(`صندوق مقفول قيمته الأساسية **${base}** عملة — اللي جواه ممكن يكون فكة أو خمس أضعاف! 🎁\nزايدوا بالأزرار (المزايدة مش بتتخصم غير من الكسبان في الآخر).\n${top ? `🔝 أعلى مزايدة: **${top[1]}** عملة من <@${top[0]}>` : 'لسه مفيش مزايدات — مين يفتح المزاد؟'}\n⏱️ فاضل ~${Math.max(0, Math.ceil((st.endsAt - Date.now()) / 1000))} ثانية`, '🏆 المزاد الأعمى'); };
  st.board = board;
  const row = () => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('g3:auc:bid:10').setLabel('زايد +10').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('g3:auc:bid:50').setLabel('زايد +50').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('g3:auc:bid:100').setLabel('زايد +100').setStyle(ButtonStyle.Success));
  st.row = row;
  const msg = await i.reply({ embeds: [board()], components: [row()], fetchReply: true }).catch(() => null);
  st.msg = msg;
  while (!st.cancelled && Date.now() < st.endsAt) await sleep(500);
  aucGames.delete(ch.id);
  freeLive(ch, st);
  if (st.cancelled) { await msg?.edit({ embeds: [embed('⏹️ المزاد اتلغى — مفيش حاجة اتخصمت من حد.', '🏆 المزاد الأعمى')], components: [] }).catch(() => {}); return; }
  // التسوية: أعلى مزايد يقدر يدفع فعلًا بيكسب (بنعيد التحقق من الرصيد وقت الدفع)
  const sorted = [...st.bids.entries()].sort((a, b) => b[1] - a[1]);
  let winner = null, paid = 0;
  for (const [uid, amt] of sorted) { if (await ecoSpend(ch.guild.id, uid, amt).catch(() => false)) { winner = uid; paid = amt; break; } }
  if (!winner) {
    await msg?.edit({ embeds: [embed(sorted.length ? '😕 المزاد خلص بس محدش من المزايدين قدر يدفع مزايدته — الصندوق مراحش لحد.' : '⌛ المزاد خلص من غير أي مزايدة — الصندوق اتسحب.', '🏆 المزاد الأعمى')], components: [] }).catch(() => {});
    return;
  }
  await ecoGive(ch.guild.id, winner, st.prize.prize).catch(() => {});
  const diff = st.prize.prize - paid;
  await msg?.edit({ embeds: [embed(`🔨 **رست المزايدة على <@${winner}>** بـ **${paid}** عملة!\nفتحنا الصندوق… جواه **${st.prize.prize}** عملة (${st.prize.label})\n${diff >= 0 ? `🎉 كسب **${diff}** عملة فوق اللي دفعه!` : `😅 خسر **${-diff}** عملة — الحظ المرة الجاية!`}`, '🏆 المزاد الأعمى')], components: [] }).catch(() => {});
}


// ================= 8) إجابة الجمهور =================
// [السؤال، [[الإجابة، النقاط، [بدائل مقبولة]?], ...]] — مجموع نقاط كل سؤال = 100
const FEUD = [
  ['اذكر حاجة بتعملها أول ما تصحى من النوم', [['تمسك الموبايل', 32, ['الموبايل', 'التلفون', 'الهاتف']], ['تغسل وشك', 20], ['تشرب قهوة أو شاي', 16, ['قهوة', 'شاي', 'نسكافيه']], ['تتوضى وتصلي', 12, ['الصلاة', 'تصلي']], ['تفطر', 10], ['تتمطى وتتثاءب', 10, ['تتمطى', 'تتثاءب']]]],
  ['اذكر أكلة مصرية مشهورة', [['كشري', 34], ['ملوخية', 24], ['محشي', 16], ['طعمية', 12, ['فلافل']], ['فتة', 8], ['حواوشي', 6]]],
  ['اذكر حاجة بتاخدها معاك الشغل كل يوم', [['موبايل', 35], ['محفظة', 20], ['مفاتيح', 15], ['لاب توب', 12, ['لابتوب', 'اللابتوب']], ['سماعات', 10], ['أكل وسندويتشات', 8, ['اكل', 'سندويتشات']]]],
  ['اذكر سبب بيخلي الناس تتأخر عن ميعادها', [['الزحمة', 34], ['صحي متأخر', 24, ['صحيت متأخر', 'النوم']], ['المواصلات', 16], ['نسي حاجة ورجع يجيبها', 12, ['نسيت حاجه', 'رجع يجيب حاجه']], ['الطريق مقفول', 8], ['الكسل', 6]]],
  ['اذكر حاجة موجودة في التلاجة دايمًا', [['ميه', 28, ['ماء', 'المية']], ['بيض', 20], ['جبنة', 16], ['لبن', 14], ['طماطم', 12], ['لمون', 10]]],
  ['اذكر رياضة مشهورة في مصر', [['كورة قدم', 45, ['كوره', 'الكورة', 'كرة القدم']], ['سباحة', 15], ['كرة يد', 12], ['اسكواش', 10], ['ملاكمة', 9], ['تنس', 9]]],
  ['اذكر حاجة الناس بتخاف منها', [['الحشرات', 22], ['الظلمة', 20, ['الضلمة']], ['المرتفعات', 18], ['التعابين', 15, ['ثعابين', 'الثعابين']], ['البحر', 13], ['الامتحانات', 12]]],
  ['اذكر مشروب بيتشرب في الشتا', [['سحلب', 26], ['شاي', 22], ['قهوة', 18], ['حمص الشام', 14], ['كاكاو', 12], ['ينسون', 8]]],
  ['اذكر حاجة بتتعمل في العيد', [['العيدية', 26], ['زيارة الأهل', 24], ['الكحك', 20], ['لبس جديد', 14], ['الخروج والفسح', 10], ['دبح الأضحية', 6, ['الدبح', 'الاضحية', 'الأضحية']]]],
  ['اذكر مكان الناس بتروحه في الأجازة', [['البحر والساحل', 30, ['البحر', 'الساحل', 'المصيف']], ['إسكندرية', 20], ['الأقصر وأسوان', 14], ['دهب وشرم الشيخ', 12, ['دهب', 'شرم', 'شرم الشيخ']], ['عند الأهل والبلد', 12, ['البلد', 'الاهل']], ['السينما والمولات', 12, ['سينما', 'مول']]]],
  ['اذكر حاجة بتضيع منك دايمًا', [['المفاتيح', 35], ['الريموت', 20], ['الشاحن', 15], ['النضارة', 12], ['الشرابات', 10], ['القلم', 8]]],
  ['اذكر حاجة بتعملها وانت زهقان', [['تمسك الموبايل', 32, ['الموبايل']], ['تاكل', 20], ['تنام', 16], ['تتفرج على التلفزيون', 12, ['تلفزيون', 'مسلسلات', 'افلام']], ['تسمع أغاني', 10], ['تخرج تتمشى', 10, ['تتمشى', 'الخروج']]]],
  ['اذكر حاجة موجودة في كل بيت مصري', [['تلفزيون', 28], ['غلاية شاي', 20, ['الغلاية', 'براد']], ['مروحة', 16], ['سجادة', 14], ['طبلية', 12], ['صينية شاي', 10]]],
  ['اذكر مادة دراسية الطلبة بيكرهوها', [['رياضيات', 22, ['رياضه', 'حساب', 'ماث']], ['فيزيا', 20], ['كيميا', 18], ['إنجليزي', 15], ['نحو وعربي', 13, ['نحو', 'عربي', 'اللغه العربيه']], ['فرنساوي', 12]]],
  ['اذكر حاجة بتشتريها من السوبر ماركت كل أسبوع', [['لبن', 26], ['عيش', 22], ['بيض', 18], ['خضار', 14], ['فاكهة', 12], ['منظفات', 8]]],
  ['اذكر حيوان أليف بيتربى في البيت', [['قطة', 40], ['كلب', 25], ['عصفور', 15], ['سمك زينة', 12, ['سمك']], ['سلحفاة', 8]]],
  ['اذكر حاجة بتلبسها في الشتا', [['جاكيت', 32], ['بلوفر', 20], ['كوفية', 16, ['اسكارف', 'شال']], ['جوانتي', 12], ['طاقية', 10], ['شراب صوف', 10]]],
  ['اذكر حاجة بتتعمل بعد الفطار في رمضان', [['صلاة التراويح', 26, ['التراويح']], ['مسلسل', 24], ['كنافة وحلويات', 20, ['كنافه', 'قطايف', 'حلويات']], ['قهوة', 14], ['زيارة الأهل', 10], ['نومة', 6, ['النوم', 'انام']]]],
  ['اذكر حاجة بتخليك تضحك', [['نكتة', 22], ['فيلم كوميدي', 20], ['موقف محرج', 18], ['الميمز', 15], ['الأطفال', 13], ['أصحابك', 12, ['الصحاب']]]],
  ['اذكر مهنة كل الأطفال عايزين يطلعوها', [['لاعب كورة', 45, ['لاعب كرة قدم', 'كابتن']], ['دكتور', 15], ['طيار', 12], ['ظابط', 10], ['مهندس', 9], ['مدرس', 9]]],
  ['اذكر حاجة بتتسمع في العربية', [['أغاني', 26], ['راديو', 22], ['قرآن', 18], ['مكالمات', 14], ['بودكاست', 12], ['أخبار', 8]]],
  ['اذكر هدية مناسبة لعيد الأم', [['ورد', 26], ['عطر', 24], ['دهب', 20], ['عزومة حلوة', 14, ['عزومة']], ['عباية', 10], ['فلوس', 6]]],
  ['اذكر حاجة بتتعمل على البحر', [['العوم والسباحة', 32, ['عوم', 'سباحه', 'السباحة']], ['التان والتشميس', 20, ['تان', 'تشميس']], ['لعب كورة', 16], ['أكل ترمس وذرة', 12, ['ترمس', 'ذرة']], ['ركوب مركب', 10, ['مركب']], ['الصيد', 10]]],
  ['اذكر سبب مشهور للخناق في البيوت', [['الفلوس والمصاريف', 34, ['الفلوس', 'المصاريف']], ['النضافة والترتيب', 24, ['النضافة', 'الترتيب']], ['الريموت والتلفزيون', 16, ['الريموت']], ['النوم متأخر', 12], ['الموبايل', 8], ['الأكل إيه النهارده', 6, ['الاكل']]]],
  ['اذكر حاجة مهمة في شنطة المدرسة', [['الكتب والكراريس', 35, ['كتب', 'الكتب']], ['الأقلام والأدوات', 20, ['اقلام', 'الأقلام']], ['السندويتشات', 15], ['المصروف', 12], ['زمزمية الميه', 10, ['الزمزمية']], ['البراية والمسطرة', 8, ['مسطرة', 'براية']]]],
  ['اذكر فاكهة صيفية', [['بطيخ', 28], ['مانجا', 20, ['مانجو']], ['عنب', 16], ['خوخ', 14], ['كنتالوب', 12], ['تين', 10]]],
  ['اذكر حاجة بتفكرك بجدتك', [['أكلها وحلوياتها', 30, ['اكلها', 'الاكل']], ['حكاياتها', 20], ['دعواتها', 14, ['الدعاء']], ['البيت القديم', 12], ['الكحك', 12], ['لبسها وطرحتها', 12, ['الطرحة']]]],
  ['اذكر تطبيق بتفتحه كل يوم', [['واتساب', 35], ['فيسبوك', 20], ['يوتيوب', 15], ['تيك توك', 12], ['انستجرام', 10], ['إكس (تويتر)', 8, ['تويتر', 'اكس']]]],
  ['اذكر سبب بيخلي العربية تعطل', [['البطارية', 34], ['الكاوتش', 24], ['البنزين خلص', 16, ['البنزين']], ['الماتور', 12], ['الدينامو', 8], ['الفتيس', 6]]],
  ['اذكر كلمة بتقولها لما تتفاجئ', [['يا نهار أبيض', 22], ['يا لهوي', 20], ['معقول', 18], ['إيه ده', 15], ['يا خبر', 13], ['سبحان الله', 12]]],
  ['اذكر حاجة بتعملها قبل النوم', [['تمسك الموبايل', 26, ['الموبايل']], ['تغسل سنانك', 22], ['تتوضى وتصلي', 18, ['الصلاة']], ['تظبط المنبه', 14, ['المنبه']], ['تقرا', 12, ['القراءة', 'اقرا']], ['تشرب لبن', 8]]],
  ['اذكر مكان رومانسي للخروج', [['كورنيش النيل', 36, ['النيل', 'الكورنيش']], ['كافيه', 26], ['البحر', 16], ['سينما', 12], ['مطعم شيك', 10, ['مطعم']]]],
];
function feudMatch(raw, a) {
  const t = norm(raw);
  if (!t) return false;
  const cands = [a[0], ...(a[2] || [])].map(norm);
  const toks = (x) => x.split(' ').map((w) => w.replace(/^و/, '').replace(/^ال/, '')).filter((w) => w.length >= 3);
  const tt = toks(t);
  return cands.some((c) => {
    if (t === c) return true;
    if (c.length >= 4 && lev(t, c) <= Math.floor(c.length / 6)) return true;
    // مطابقة جزئية: كلمة كاملة من التخمين موجودة في الإجابة أو العكس (بعد شيل واو العطف و«ال»)
    const ct = toks(c);
    return tt.some((w) => ct.includes(w)) || ct.some((w) => tt.includes(w));
  });
}
async function feudSession(i) {
  const ch = i.channel;
  if (live.has(ch.id) || impGames.has(ch.id)) return busyErr(i);
  const s = claimSession(ch);
  if (!s) return busyErr(i);
  const lv = { kind: 'feud', cancel() { s.stop = true; } };
  live.set(ch.id, lv);
  await i.reply({ embeds: [embed('بدأت **إجابة الجمهور**! هسأل سؤال ليه إجابات مشهورة مرتبة بالنقاط — اكتب تخمينك في الشات، وكل إجابة صح بتتكشف وبتاخد نقاطها. 3 غلطات (❌) بيقفلوا الجولة، وأعلى واحد في الجولة بيكسب ضعف النقاط 👨‍👩‍👧', '👨‍👩‍👧 إجابة الجمهور')] });
  let idle = 0;
  try {
    while (!s.stop && idle < 3) {
      const key = await deck.draw(i.guild.id, 'party-feud', FEUD.map((f) => f[0]));
      const [q, answers] = FEUD.find((f) => f[0] === key);
      const revealed = new Set();
      const scores = new Map();
      let strikes = 0;
      const wrong = new Set();
      const board = () => embed(`${q}\n\n${answers.map((a, ix) => revealed.has(ix) ? `✅ **${a[0]}** — ${a[1]} نقطة` : `⬜ ${ix + 1}. ····· (${a[1]} نقطة)`).join('\n')}\n\n${'❌'.repeat(strikes)}${'▫️'.repeat(Math.max(0, 3 - strikes))} غلطات: ${strikes}/3`, '👨‍👩‍👧 إجابة الجمهور');
      const msg = await ch.send({ embeds: [board()] }).catch(() => null);
      await new Promise((resolve) => {
        const col = ch.createMessageCollector({ filter: (m) => !m.author.bot, time: 75000 });
        col.on('collect', (m) => {
          if (s.stop) return col.stop();
          const t = norm(m.content);
          if (!t) return;
          const ix = answers.findIndex((a, j) => !revealed.has(j) && feudMatch(t, a));
          if (ix >= 0) {
            revealed.add(ix);
            scores.set(m.author.id, (scores.get(m.author.id) || 0) + answers[ix][1]);
            m.react('✅').catch(() => {});
            msg?.edit({ embeds: [board()] }).catch(() => {});
            if (revealed.size === answers.length) col.stop();
          } else if (!wrong.has(t)) {
            wrong.add(t);
            strikes++;
            m.react('❌').catch(() => {});
            msg?.edit({ embeds: [board()] }).catch(() => {});
            if (strikes >= 3) col.stop();
          }
        });
        col.on('end', () => resolve());
      });
      if (s.stop) break;
      if (!scores.size) { idle++; await ch.send({ embeds: [embed(`⌛ الجولة خلصت من غير ما حد يكشف حاجة. الإجابات كانت: ${answers.map((a) => a[0]).join('، ')}`, '👨‍👩‍👧 إجابة الجمهور')] }).catch(() => {}); }
      else {
        idle = 0;
        const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
        const topId = sorted[0][0];
        for (const [uid] of sorted) await award(i.guild, uid, uid === topId ? 2 : 1).catch(() => {});
        const rest = answers.filter((a, ix) => !revealed.has(ix)).map((a) => a[0]);
        await ch.send({ embeds: [embed(`🏁 خلصت الجولة!\n${sorted.map(([uid, sc], ix) => `${ix === 0 ? '👑' : '•'} <@${uid}> — ${sc} نقطة${uid === topId ? ' (كسب ضعف النقاط!)' : ''}`).join('\n')}${rest.length ? `\nالإجابات اللي محدش جابها: ${rest.join('، ')}` : '\n🎉 كشفتوا اللوحة كلها!'}`, '👨‍👩‍👧 إجابة الجمهور')] }).catch(() => {});
      }
      await sleep(3000);
    }
  } finally { sessions.delete(ch.id); freeLive(ch, lv); await ch.send({ embeds: [embed('⏹️ انتهت لعبة إجابة الجمهور.', '👨‍👩‍👧 إجابة الجمهور')] }).catch(() => {}); }
}


// ================= 9) لغز الجريمة =================
// [العنوان، القصة، [المشتبهين]، رقم الجاني، [3 أدلة]، الحل]
const MYSTERY = [
  ['سرقة لوحة المتحف', 'في ليلة مقفول فيها المتحف، اختفت لوحة «غروب على النيل» من قاعة العرض. مفيش أي باب أو شباك مكسور، والإنذار متعطّلش.', ['حارس الأمن الليلي', 'عاملة النظافة', 'مرمم اللوحات', 'سائق شركة النقل'], 2, ['باب مخزن اللوحات اتفتح بمفتاح أصلي، ومفيش أي أثر عنف.', 'على الأرض جنب مكان اللوحة نقطة طلاء أزرق طازة، نفس درجة لون السماء في اللوحة.', 'المرمم هو الوحيد في الفريق اللي بيستخدم الدرجة دي في شغله اليومين دول، ونسخة مفتاح المخزن معاه.'], 'الجاني هو مرمم اللوحات: دخل بمفتاحه، ولما شال اللوحة وقع منها طلاء الترميم الطازة على هدومه والأرض.'],
  ['كاس البطولة اختفى', 'صباح يوم الاحتفال، اكتشفوا إن كاس البطولة اختفى من فاترينة النادي، ومكانه كاس قديم شبهه بالظبط.', ['مدرب الفريق', 'اللاعب الاحتياطي', 'أمين المخزن', 'مصور النادي'], 1, ['على أرضية أوضة الكؤوس آثار طين من جزمة كورة رياضية.', 'الكاس البديل ده كان محفوظ في مخزن قديم مقفول من سنين.', 'اللاعب الاحتياطي اتدرب لوحده في الملعب ليلة السرقة، وكان بيتصور جنب الكاس الأصلي قبلها بيوم.'], 'الجاني هو اللاعب الاحتياطي: حس إنه ملعبش ولا دقيقة في البطولة، فبدّل الكاس الأصلي بالقديم عشان يحس إنه خد حتة من الفوز.'],
  ['مجوهرات العروسة', 'في أوضة تجهيز العروسة، اختفت شنطة المجوهرات الدهب من على التسريحة في عز الزحمة قبل الفرح بساعة.', ['أخت العروسة', 'صديقة العروسة', 'الميكب أرتست', 'مصورة الفرح'], 2, ['الشنطة عليها آثار بودرة تجميل من بره.', 'اللي دخلوا الأوضة أربعة بس، وثلاثة منهم فضلوا موجودين لحد آخر الفرح.', 'الميكب أرتست طلبت تمشي بدري فجأة بحجة ارتباط تاني، وكانت متوترة.'], 'الجاني هي الميكب أرتست: إيدها كانت مليانة بودرة وهي بتفتح الشنطة، وحاولت تهرب بدري قبل ما حد يكتشف السرقة.'],
  ['مخطوطة المكتبة النادرة', 'مخطوطة عمرها 400 سنة اختفت من خزنتها الزجاجية في مكتبة الجامعة، وإنذار الخزنة مرنّش خالص.', ['الباحث الزائر', 'أمينة المكتبة', 'طالب دكتوراه', 'عامل الصيانة'], 0, ['الخزنة اتفتحت بالكود السري، والكود اتغيّر من أسبوع بس.', 'الباحث الزائر طلب الكود من الأمينة بحجة إنه بيصوّر فهرس المخطوطات.', 'في شنطة الباحث لقوا غلاف واقي فاضي بنفس مقاس المخطوطة بالمللي.'], 'الجاني هو الباحث الزائر: أخد الكود بحجة البحث، وخبى المخطوطة في الغلاف اللي مجهزه على مقاسها.'],
  ['خزنة الشركة الفاضية', 'مدير شركة لقّى خزنة الفرع فاضية صباح السبت. الخزنة سليمة تمامًا ومفيش أي كسر في الباب.', ['مدير الفرع', 'المحاسب', 'حارس الأمن', 'موظفة الاستقبال'], 1, ['الخزنة اتفتحت بالرقم السري الصح من أول محاولة.', 'الرقم السري اتغيّر من أسبوع، واللي غيّره وكتبه في السجل هو المحاسب.', 'كاميرا الممر وقفت 10 دقايق بس ليلة السرقة، وريموت تشغيل الكاميرات بيبقى في مكتب المحاسب.'], 'الجاني هو المحاسب: هو اللي غيّر الرقم، وقفل الكاميرا من مكتبه، وفتح الخزنة على مهله.'],
  ['كلب الجائزة المسروق', 'كلب شو حائز على جوائز اختفى من قفصه في معرض الكلاب. القفص سليم والكلب معروف إنه بيخاف من الغربا وبيهوهو عليهم.', ['مدرب الكلب', 'الطبيب البيطري', 'حَكَم المسابقة', 'المنافس صاحب الكلب التاني'], 3, ['محدش سمع الكلب يهوهو ليلة الاختفاء، يعني اللي خده الكلب يعرفه.', 'المنافس اتشاف بيأكّل الكلب ويلعب معاه قبل المعرض بيومين.', 'قفص الكلب اتفتح بالمفتاح الاحتياطي اللي بيبقى في مكتب التنظيم، والمنافس تطوّع في التنظيم السنة دي.'], 'الجاني هو المنافس: قرّب من الكلب قبل المعرض عشان يألفه، وخده بالمفتاح الاحتياطي عشان يطلع كلبه هو الأول.'],
  ['دراجة البطل', 'دراجة سباق غالية اتسرقت من جراج مقفول. القفل مقصوص نضيف، والدراجة اتفك منها أغلى قطعتين بس والباقي اتساب.', ['المنافس في السباق', 'صحفي رياضي', 'ميكانيكي الفريق', 'حارس الجراج'], 2, ['القطع اللي اتاخدت هي أغلى قطع، واختيارها محتاج حد فاهم في الدراجات كويس.', 'الميكانيكي سأل إدارة الفريق عن أسعار القطع دي بالذات قبل السرقة بيوم.', 'القص في القفل اتعمل بأداة قص احترافية زي اللي في ورشة الصيانة.'], 'الجاني هو الميكانيكي: فاهم قيمة كل قطعة، وقص القفل بأدوات الورشة، وخد الغالي بس.'],
  ['وصفة المطعم السرية', 'دفتر الوصفة السرية لأشهر مطعم في الحي اختفى من مكتب الشيف الرئيسي المقفول.', ['الشيف الرئيسي', 'الشيف المساعد', 'مدير المطعم', 'الجرسون'], 1, ['باب المكتب اتفتح بمفتاح ومفيش كسر.', 'على مكان الدفتر آثار دقيق ناعم.', 'الشيف المساعد أعلن من أسبوع إنه هيفتح مطعمه الخاص الشهر الجاي بنفس نوع الأكل.'], 'الجاني هو الشيف المساعد: إيديه دايمًا عليها دقيق شغل المعجنات، وسرق الوصفة عشان يفتح بيها مشروعه المنافس.'],
  ['تليفون القطر', 'راكب صحي من النوم في القطر لقّى تليفونه اختفى من جيب الكرسي، مع إنه كان حاطه قدامه وهو صاحي.', ['الراكب اللي قاعد جنبه', 'الكمسري', 'بائع الشاي', 'راكب المقعد اللي وراه'], 0, ['الراكب اللي جنبه نزل في محطة قبل وجهته بكتير من غير سبب.', 'التليفون اتقفل بعد الاختفاء بدقايق، يعني اللي خده عارف يتصرف بسرعة.', 'أمن المحطة لقّى مع الراكب ده جراب تليفون فاضي نفس نوع التليفون المسروق.'], 'الجاني هو الراكب اللي كان قاعد جنبه: استنى لما نام، وخد التليفون ونزل بدري، بس الجراب فضحه.'],
  ['فلوس الجمعية', 'صندوق جمعية خيرية في الحارة اتفتح واتاخدت منه التبرعات. الصندوق والقفل سليمين تمامًا.', ['رئيس الجمعية', 'أمين الصندوق', 'العضو المؤسس', 'المحاسب المتطوع'], 1, ['مفتاح الصندوق نسختين بس: واحدة مع الرئيس وواحدة مع أمين الصندوق.', 'رئيس الجمعية كان مسافر بره البلد يوم السرقة ومعاه تذاكره.', 'إيصالات الصندوق فيها أرقام معدّلة بنفس خط إيد أمين الصندوق، وهو اشترى عربية فجأة.'], 'الجاني هو أمين الصندوق: الرئيس كان مسافر، فالمفتاح التاني معاه هو بس، والتعديلات في الإيصالات بخط إيده.'],
  ['ساعة الأستاذ', 'ساعة مدرس التاريخ الغالية اختفت من درج مكتبه في الفصل وقت الفسحة. الدرج كان مقفول.', ['فرّاش المدرسة', 'طالب مشاغب', 'مدرس زميل', 'ولي أمر زائر'], 0, ['الدرج بيفتح بمفتاح عادي، لكن فيه مفتاح ماستر واحد بيفتح كل الأدراج.', 'المفتاح الماستر بيبقى دايمًا مع فرّاش المدرسة.', 'الفراش اتشاف بعدها بيومين لابس ساعة غالية شبهها وهو بيتباهى بيها.'], 'الجاني هو الفرّاش: المفتاح الماستر معاه، وفتح الدرج في الفسحة، والساعة على إيده فضحته.'],
  ['خاتم الخطوبة', 'بنت خلعت خاتم خطوبتها الدهب على حوض حمام كافيه عشان تغسل إيدها، ولما رجعت بعد دقيقة ملقتوش.', ['عاملة النظافة', 'زبونة دخلت بعدها', 'الجرسونة', 'صديقة البنت'], 1, ['كاميرا الممر بيّنت إن زبونة واحدة بس دخلت الحمام بين خروج صاحبة الخاتم ورجوعها.', 'الزبونة دي وقفت عند الحوض وقت أطول من الطبيعي وحطت حاجة صغيرة في شنطتها.', 'الخاتم اتعرض للبيع في محل دهب قريب بعد السرقة بساعة واحدة.'], 'الجاني هي الزبونة: كانت لوحدها عند الحوض، وخدت الخاتم وجريت تبيعه، بس الكاميرا والمحل كشفوها.'],
  ['حصالة الأطفال', 'حصالة تبرعات كبيرة في نادي اجتماعي اتفتحت واتاخدت فلوسها. الحصالة تقيلة ومحدش سمع أي صوت بالليل.', ['المشرف الليلي', 'الطباخ', 'سائق الباص', 'مديرة النادي'], 0, ['باب أوضة الحصالة اتفتح بمفتاح ومفيش كسر.', 'مفتاح الأوضة بيبات مع المشرف الليلي بس.', 'المشرف الليلي غيّر شيفته فجأة عشان يبقى موجود ليلة السرقة، وبعدها طلب إجازة طويلة.'], 'الجاني هو المشرف الليلي: المفتاح معاه، وفتح الأوضة على مهله من غير ما حد يسمع حاجة.'],
  ['كاميرا المصور', 'كاميرا احترافية غالية اختفت من شنطة معدات مصور أفراح وقت الاستراحة. الشنطة سليمة والسحاب مقفول.', ['المصور الرئيسي', 'المصور المساعد', 'منظم الفرح', 'عامل الإضاءة'], 1, ['الشنطة اتفتحت واتقفلت بالسحاب عادي، يعني اللي فتحها يعرف مكان الكاميرا جواها.', 'المساعد عرض عدسة نفس نوع عدسات الكاميرا المسروقة للبيع أونلاين تاني يوم.', 'المساعد هو اللي كان بيجهز الشنط ويرتبها قبل الفرح.'], 'الجاني هو المصور المساعد: يعرف ترتيب الشنطة من جوه، وبدأ يبيع القطع على طول.'],
  ['مخزون محل الموبايلات', 'جرد محل موبايلات بيّن نقص كبير في المخزون من غير أي كسر في الأبواب أو الأقفال.', ['صاحب المحل', 'الكاشير', 'موظف المخزن', 'عامل التوصيل'], 2, ['النقص بيحصل بالتدريج كل يوم خميس بس.', 'كاميرا المخزن بتقف كل خميس 10 دقايق، واللي يعرف يوقفها هو موظف المخزن.', 'موظف المخزن هو الوحيد اللي شيفته يوم الخميس ومسؤول عن الجرد الأسبوعي.'], 'الجاني هو موظف المخزن: بيوقف الكاميرا في شيفته ويسرق على دفعات عشان الجرد ميبانش مرة واحدة.'],
  ['تمثال الحديقة', 'تمثال أثري صغير اختفى من حديقة متحف مفتوح. التمثال تقيل ومحتاج وسيلة نقل.', ['البستاني', 'حارس الحديقة', 'زائر متردد', 'سائق صيانة'], 0, ['على التراب جنب قاعدة التمثال آثار عجل عربية نقل صغيرة.', 'عربية نقل الحديقة الوحيدة مفاتيحها بتتسلم للبستاني كل يوم.', 'إطارات عربية الحديقة عليها طين طازة من نفس مكان التمثال.'], 'الجاني هو البستاني: نقل التمثال بعربية الحديقة اللي مفاتيحها معاه، والطين على الكاوتش فضحه.'],
  ['تسريب أسئلة الامتحان', 'أسئلة امتحان آخر السنة اتسربت واتصورت وانتشرت قبل الامتحان بيوم واحد.', ['المدرس واضع الامتحان', 'طالب متفوق', 'موظف شؤون الطلاب', 'فرّاش الكلية'], 2, ['الأسئلة اتصورت من أصل ورقي مش من ملف كمبيوتر.', 'جهاز تصوير مكتب الشؤون سجّل نسخ زيادة في نفس يوم التسريب.', 'باسورد جهاز التصوير مع موظف الشؤون بس، وهو اللي بيستلم الأظرف المقفولة.'], 'الجاني هو موظف شؤون الطلاب: فتح الظرف وصوّر الأسئلة من جهاز مكتبه اللي باسورده معاه لوحده.'],
  ['عقد اللؤلؤ على اليخت', 'عقد لؤلؤ غالي اختفى من كابينة مقفولة على يخت خاص أثناء رحلة بحرية.', ['المضيفة', 'الجرسون الخاص', 'القبطان', 'ضيفة على اليخت'], 1, ['المفتاح الاحتياطي للكبائن بيبقى مع الجرسون الخاص.', 'الجرسون بدّل ورديته مخصوص عشان يخدم الكابينة دي بالذات.', 'العقد اتلاقى مخبى في دولاب أدوات شغله وهو بيفتش.'], 'الجاني هو الجرسون الخاص: بدّل شيفته عشان يوصل للكابينة، وفتحها بالمفتاح الاحتياطي.'],
  ['كتب المعرض النادرة', 'ثلاث كتب نادرة اختفت من فاترينة مقفولة في معرض كتاب. الفاترينة سليمة تمامًا.', ['حارس المعرض', 'زائر', 'منظم الجناح', 'بائع في جناح تاني'], 2, ['مفتاح الفاترينة بيبقى مع منظم الجناح بس.', 'واحد من الكتب ظهر في مزاد أونلاين بحساب مستعار.', 'صور المزاد متاخدة من أوضة مكتب المنظم، وباين فيها انعكاس شهادة باسمه على الحيطة.'], 'الجاني هو منظم الجناح: المفتاح معاه، وحاول يبيع الكتب أونلاين بس الانعكاس في الصور كشفه.'],
  ['مفتاح المدينة الذهبي', 'في احتفال رسمي، اختفى مفتاح المدينة الذهبي الرمزي من علبته الزجاجية على المسرح قبل التكريم بدقايق.', ['المذيع', 'عامل المسرح', 'العمدة', 'المصور الصحفي'], 1, ['العلبة الزجاجية بتتفتح بمغناطيس خاص، مش بمفتاح عادي.', 'المغناطيس الخاص ده مع فريق المسرح بس، والعامل بدّل شيفته عشان يبقى موجود وقت الاحتفال.', 'المفتاح اتلاقى في عربية العامل، وكان بيقول إنه كان هيعمل مقلب ويرجعه.'], 'الجاني هو عامل المسرح: فتح العلبة بالمغناطيس بتاع الشغل، وخد المفتاح على سبيل المقلب فاتحولت لسرقة.'],
  ['صندوق تبرعات النادي', 'صندوق تبرعات نادي اجتماعي اتفتح واتسرقت فلوسه. الصندوق سليم ومفتاحه أصلي.', ['أمين النادي', 'السكرتير', 'حارس النادي', 'عضو مجلس إدارة'], 1, ['مفاتيح الصندوق نسختين: واحدة مع الأمين وواحدة مع السكرتير.', 'الأمين كان في مؤتمر بره المدينة يوم السرقة ومعاه ما يثبت سفره.', 'السكرتير سجّل في دفتر الحضور إنه مشي بدري، بس كاميرا الباب صورته راجع بالليل.'], 'الجاني هو السكرتير: الأمين كان مسافر، فالمفتاح التاني مع السكرتير بس، وكاميرا الباب صورته وهو راجع بالليل.'],
  ['حصان الإسطبل', 'حصان سباق أصيل اختفى من إسطبل مقفول بالليل. الحصان معروف إنه هادي ومبيخافش من اللي يعرفهم.', ['صاحب مزرعة مجاورة', 'مدرب الخيول', 'السائس الجديد', 'الطبيب البيطري'], 2, ['باب الإسطبل اتفتح بمفتاحه ومفيش أي كسر.', 'الحصان مشي بهدوء من غير صهيل، يعني اللي خده وش مألوف ليه.', 'السائس الجديد اختفى من يوم السرقة ومسابش أي عنوان ولا رقم.'], 'الجاني هو السائس الجديد: الحصان يعرفه فمشي معاه بهدوء، وبعدها هرب واختفى.'],
];
const mysGames = new Map();
async function mysteryStart(i) {
  const ch = i.channel;
  if (mysGames.has(ch.id)) return i.reply({ embeds: [err('فيه لغز شغال في الروم ده.')], flags: EPH });
  const key = await deck.draw(i.guild.id, 'party-mystery', MYSTERY.map((m) => m[0]));
  const C = MYSTERY.find((m) => m[0] === key);
  const st = { kind: 'mystery', case: C, votes: new Map(), phase: 'clues', cancelled: false,
    cancel() { st.cancelled = true; mysGames.delete(ch.id); freeLive(ch, st); } };
  if (!claimLive(ch, st)) return busyErr(i);
  mysGames.set(ch.id, st);
  const suspectsTxt = C[2].map((s, ix) => `${ix + 1}. **${s}**`).join('\n');
  await i.reply({ embeds: [embed(`${C[1]}\n\n🕵️ **المشتبه فيهم:**\n${suspectsTxt}\n\n🔎 **الدليل الأول:** ${C[4][0]}\n\nأدلة جديدة هتظهر كل 25 ثانية… ركزوا كويس!`, `🔍 لغز الجريمة: ${C[0]}`)] });
  await sleep(25000);
  if (st.cancelled) return;
  await ch.send({ embeds: [embed(`🔎 **الدليل التاني:** ${C[4][1]}`, `🔍 لغز الجريمة: ${C[0]}`)] }).catch(() => {});
  await sleep(25000);
  if (st.cancelled) return;
  await ch.send({ embeds: [embed(`🔎 **الدليل التالت:** ${C[4][2]}`, `🔍 لغز الجريمة: ${C[0]}`)] }).catch(() => {});
  await sleep(5000);
  if (st.cancelled) return;
  st.phase = 'vote';
  const menu = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('g3:mys:vote').setPlaceholder('مين الجاني؟ صوّت هنا').addOptions(C[2].map((s, ix) => ({ label: String(s).slice(0, 100), value: String(ix) }))));
  await ch.send({ embeds: [embed('🗳️ **التصويت فتح!** اختاروا مين الجاني على حسب الأدلة (40 ثانية). اللي هيصوّت صح هيكسب نقاط، ولو أغلبكم مسكه هياخد ضعفها!', `🔍 لغز الجريمة: ${C[0]}`)], components: [menu] }).catch(() => {});
  await sleep(40000);
  if (st.cancelled) return;
  st.phase = 'done';
  mysGames.delete(ch.id);
  freeLive(ch, st);
  const tally = new Map();
  for (const v of st.votes.values()) tally.set(v, (tally.get(v) || 0) + 1);
  let top = -1, topN = -1;
  for (const [ix, n] of tally) if (n > topN) { top = ix; topN = n; }
  const caught = top === C[3];
  const correct = [...st.votes.entries()].filter(([, v]) => v === C[3]).map(([uid]) => uid);
  for (const uid of correct) await award(ch.guild, uid, caught ? 2 : 1).catch(() => {});
  await ch.send({ embeds: [embed(`⚖️ **الحل:** ${C[5]}\n\nالجاني كان **${C[2][C[3]]}**.\n${caught ? '🎉 أغلبكم مسكه! ' : '😈 الجاني فلت من تصويتكم! '}${correct.length ? `اللي صوّتوا صح وكسبوا نقاط: ${correct.map((u) => `<@${u}>`).join('، ')}` : 'محدش صوّت صح المرة دي.'}`, `🔍 لغز الجريمة: ${C[0]}`)] }).catch(() => {});
}


// ================= 10) بينجو =================
function bingoCard() {
  const cols = [];
  for (let c = 0; c < 5; c++) cols.push(shuffle(Array.from({ length: 15 }, (_, k) => c * 15 + k + 1)).slice(0, 5));
  const card = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) card.push(cols[c][r]);
  card[12] = 0; // الخانة اللي في النص هدية
  return card;
}
function bingoLines(card, drawn) {
  const has = (v) => v === 0 || drawn.has(v);
  const linesIdx = [];
  for (let r = 0; r < 5; r++) linesIdx.push([0, 1, 2, 3, 4].map((c) => r * 5 + c));
  for (let c = 0; c < 5; c++) linesIdx.push([0, 1, 2, 3, 4].map((r) => r * 5 + c));
  linesIdx.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
  let lines = 0;
  for (const L of linesIdx) if (L.every((ix) => has(card[ix]))) lines++;
  return { lines, full: card.every(has) };
}
function bingoMarked(card, drawn) { return card.filter((v) => v === 0 || drawn.has(v)).length; }
function renderCard(card, drawn) {
  const cell = (v) => v === 0 ? ' ★ ' : drawn.has(v) ? `[${String(v).padStart(2, ' ')}]` : ` ${String(v).padStart(2, ' ')} `;
  const rows = [' B   I   N   G   O '];
  for (let r = 0; r < 5; r++) rows.push([0, 1, 2, 3, 4].map((c) => cell(card[r * 5 + c])).join(''));
  return '```\n' + rows.join('\n') + '\n```';
}
const bingoGames = new Map();
async function bingoStart(i) {
  const ch = i.channel;
  if (bingoGames.has(ch.id)) return i.reply({ embeds: [err('فيه لعبة بينجو شغالة في الروم ده.')], flags: EPH });
  const st = { kind: 'bingo', host: i.user.id, players: new Map(), phase: 'lobby', drawn: [], cancelled: false, msg: null,
    cancel() { st.cancelled = true; bingoGames.delete(ch.id); freeLive(ch, st); } };
  if (!claimLive(ch, st)) return busyErr(i);
  st.players.set(i.user.id, { name: i.user.username, card: bingoCard() });
  bingoGames.set(ch.id, st);
  const row = () => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('g3:bingo:join').setLabel('انضم وخد كارتك 🎟️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('g3:bingo:card').setLabel('كارتك 👀').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('g3:bingo:start').setLabel('ابدأ السحب ▶️').setStyle(ButtonStyle.Success));
  const board = () => embed(`انضموا وخدوا كروتكم! السحب بيبدأ لما صاحب اللعبة يدوس «ابدأ» (لاعبين على الأقل).\nالأرقام بتتعلم على كارتك تلقائيًا — أول سطر كامل بيكسب، والكارت الكامل بيكسب أكتر.\n\n👥 اللاعبين (${st.players.size}): ${[...st.players.values()].map((p) => p.name).join('، ')}`, '🔢 بينجو');
  st.board = board; st.row = row;
  const msg = await i.reply({ embeds: [board()], components: [row()], fetchReply: true }).catch(() => null);
  st.msg = msg;
  setTimeout(() => { if (bingoGames.get(ch.id) === st && st.phase === 'lobby') { st.cancel(); msg?.edit({ embeds: [embed('⌛ اللعبة اتلغت عشان محدش بدأها.', '🔢 بينجو')], components: [] }).catch(() => {}); } }, 150000).unref?.();
}
async function bingoRun(ch, st) {
  st.phase = 'draw';
  const drawnSet = new Set();
  const pool = shuffle(Array.from({ length: 75 }, (_, k) => k + 1));
  let lineWinnerDone = false;
  await st.msg?.edit({ embeds: [embed('🎲 بدأ السحب! الأرقام هتظهر هنا وكروتكم بتتعلم لوحدها…', '🔢 بينجو')], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('g3:bingo:card').setLabel('كارتك 👀').setStyle(ButtonStyle.Secondary))] }).catch(() => {});
  while (!st.cancelled && pool.length) {
    await sleep(4000);
    if (st.cancelled) return;
    const n = pool.pop();
    st.drawn.push(n);
    drawnSet.add(n);
    let fullWinner = null;
    const newLine = [];
    for (const [uid, p] of st.players) {
      const r = bingoLines(p.card, drawnSet);
      if (r.full) { fullWinner = [uid, p]; break; }
      if (!lineWinnerDone && r.lines > 0) newLine.push([uid, p]);
    }
    const progress = [...st.players.values()].map((p) => `${p.name}: ${bingoMarked(p.card, drawnSet)}/25`).join(' · ');
    await st.msg?.edit({ embeds: [embed(`🎱 الرقم اللي طلع: **${n}**\nاتسحب ${st.drawn.length} رقم لحد دلوقتي.\n📊 التقدم: ${progress}`, '🔢 بينجو')], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('g3:bingo:card').setLabel('كارتك 👀').setStyle(ButtonStyle.Secondary))] }).catch(() => {});
    if (!lineWinnerDone && newLine.length) {
      lineWinnerDone = true;
      for (const [uid] of newLine) await award(ch.guild, uid, 2).catch(() => {});
      await ch.send({ embeds: [embed(`🎉 **بينجو!** ${newLine.map(([, p]) => p.name).join('، ')} كمّلوا أول سطر وكسبوا نقطتين! مكملين على الكارت الكامل…`, '🔢 بينجو')] }).catch(() => {});
    }
    if (fullWinner) {
      await award(ch.guild, fullWinner[0], 3).catch(() => {});
      await ch.send({ embeds: [embed(`🏆🏆 **كارت كااامل!** ${fullWinner[1].name} علّم الكارت كله وكسب 3 نقاط! شكرًا لكل اللي لعبوا.`, '🔢 بينجو')] }).catch(() => {});
      break;
    }
  }
  bingoGames.delete(ch.id);
  freeLive(ch, st);
  await st.msg?.edit({ components: [] }).catch(() => {});
}

// ================= 11) المؤقّت المثالي =================
let tmReady = null;
function tmInit() {
  if (!tmReady) {
    tmReady = (async () => { await db.q(`CREATE TABLE IF NOT EXISTS party_timer_best (guild_id TEXT, user_id TEXT, best_ms INT, PRIMARY KEY (guild_id, user_id))`); })().catch((e) => { tmReady = null; throw e; });
  }
  return tmReady;
}
async function tmBestGet(gid, uid) { await tmInit(); const { rows } = await db.q('SELECT best_ms FROM party_timer_best WHERE guild_id=$1 AND user_id=$2', [gid, uid]); return rows[0] ? Number(rows[0].best_ms) : null; }
async function tmBestSet(gid, uid, ms) { await tmInit(); await db.q('INSERT INTO party_timer_best(guild_id,user_id,best_ms) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET best_ms=LEAST(party_timer_best.best_ms, EXCLUDED.best_ms)', [gid, uid, ms]); }
const timerScore = (elapsedMs, targetMs) => Math.abs(elapsedMs - targetMs);
const tmGames = new Map(); // channelId -> { target, attempts: Map<uid,{start,done,diff}>, open }
async function timerSession(i) {
  const ch = i.channel;
  if (live.has(ch.id) || impGames.has(ch.id)) return busyErr(i);
  const s = claimSession(ch);
  if (!s) return busyErr(i);
  const lv = { kind: 'timer', cancel() { s.stop = true; } };
  live.set(ch.id, lv);
  await i.reply({ embeds: [embed('بدأت **المؤقّت المثالي**! كل جولة هدفها عدد ثواني — اضغط «ابدأ» وبعدين «وقّف» لما تحس إنك وصلت للهدف بالظبط. الأقرب للهدف بيكسب، وأحسن دقة ليك بتتسجل ⏱️', '⏱️ المؤقّت المثالي')] });
  let idle = 0;
  try {
    while (!s.stop && idle < 2) {
      const target = rnd([5000, 7500, 10000, 12500, 15000]);
      const round = { target, attempts: new Map(), open: true };
      tmGames.set(ch.id, round);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('g3:tm:start').setLabel('ابدأ ⏱️').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('g3:tm:stop').setLabel('وقّف 🛑').setStyle(ButtonStyle.Danger));
      await ch.send({ embeds: [embed(`🎯 الهدف: **${(target / 1000).toFixed(2)} ثانية**\nاضغط «ابدأ» وبعدين «وقّف» في اللحظة اللي تحس إنها صح. الجولة 45 ثانية، ومحاولة واحدة لكل لاعب.`, '⏱️ المؤقّت المثالي')], components: [row] }).catch(() => {});
      const t0 = Date.now();
      while (!s.stop && Date.now() - t0 < 45000) await sleep(500);
      round.open = false;
      tmGames.delete(ch.id);
      if (s.stop) break;
      const done = [...round.attempts.entries()].filter(([, a]) => a.done).map(([uid, a]) => [uid, a.diff]).sort((a, b) => a[1] - b[1]);
      if (!done.length) { idle++; await ch.send({ embeds: [embed('⌛ محدش جرّب في الجولة دي.', '⏱️ المؤقّت المثالي')] }).catch(() => {}); continue; }
      idle = 0;
      for (const [uid, diff] of done) await tmBestSet(i.guild.id, uid, diff).catch(() => {});
      const [winId, winDiff] = done[0];
      let pts = await award(i.guild, winId).catch(() => 1);
      let extra = '';
      if (winDiff <= 100) { pts += await award(i.guild, winId).catch(() => 1); extra = ' 🤯 دقة مجنونة (أقل من 0.1 ثانية)! نقطة زيادة'; }
      const lines = done.slice(0, 5).map(([uid, d], ix) => `${ix === 0 ? '👑' : '•'} <@${uid}> — فرق **${(d / 1000).toFixed(3)}** ثانية`).join('\n');
      await ch.send({ embeds: [embed(`🏁 نتائج الجولة (الهدف ${(target / 1000).toFixed(2)} ثانية):\n${lines}\n\n🏆 <@${winId}> كسب ${pts} نقطة!${extra}`, '⏱️ المؤقّت المثالي')] }).catch(() => {});
      await sleep(3000);
    }
  } finally { sessions.delete(ch.id); freeLive(ch, lv); tmGames.delete(ch.id); await ch.send({ embeds: [embed('⏹️ انتهت لعبة المؤقّت المثالي.', '⏱️ المؤقّت المثالي')] }).catch(() => {}); }
}


// ================= 12) أعلى ولا أقل =================
// قيم تقريبية معروفة وثابتة (سكان 2024 بالمليون، ارتفاعات بالمتر، أنهار بالكيلومتر) — واللعبة بتتخطى أي مقارنة متقاربة (فرق ≤ 2%)
const HL_CATS = [
  { id: 'pop', label: 'سكان الدول', unit: 'مليون نسمة', cards: [['الهند', 1429], ['الصين', 1411], ['أمريكا', 335], ['إندونيسيا', 277], ['باكستان', 240], ['نيجيريا', 223], ['البرازيل', 216], ['بنغلاديش', 173], ['روسيا', 144], ['المكسيك', 128], ['إثيوبيا', 126], ['اليابان', 123], ['الفلبين', 117], ['مصر', 116], ['تركيا', 85], ['ألمانيا', 84], ['بريطانيا', 67], ['فرنسا', 68], ['إيطاليا', 59], ['إسبانيا', 48], ['السودان', 48], ['العراق', 45], ['الجزائر', 45], ['كندا', 40], ['السعودية', 37], ['المغرب', 37], ['أستراليا', 26]] },
  { id: 'hgt', label: 'ارتفاعات وقمم', unit: 'متر', cards: [['جبل إفرست', 8848], ['برج خليفة', 828], ['برج شنغهاي', 632], ['برج الساعة في مكة', 601], ['جبل كليمنجارو', 5895], ['جبل مون بلان', 4808], ['جبل فوجي', 3776], ['برج إيفل', 330], ['برج القاهرة', 187], ['الهرم الأكبر', 139], ['ساعة بيج بن', 96], ['تمثال الحرية', 93], ['برج بيزا المائل', 57], ['أبو الهول', 20]] },
  { id: 'riv', label: 'أطوال الأنهار', unit: 'كم', cards: [['نهر النيل', 6650], ['نهر الأمازون', 6400], ['نهر اليانغتسي', 6300], ['نهر المسيسيبي', 6275], ['نهر بارانا', 4880], ['نهر الكونغو', 4700], ['نهر المكونغ', 4500], ['نهر النيجر', 4180], ['نهر أوب', 3650], ['نهر الفولغا', 3530], ['نهر الدانوب', 2860], ['نهر الغانج', 2525], ['نهر زامبيزي', 2574], ['نهر الراين', 1230], ['نهر التايمز', 346]] },
];
const hlCompare = (curV, nextV) => nextV > curV ? 'up' : nextV < curV ? 'down' : 'same';
const hlTooClose = (a, b) => Math.abs(a - b) <= Math.max(1, Math.max(a, b) * 0.02);
const hlGames = new Map(); // channelId -> { votes: Map<uid,'up'|'down'>, open }
async function hlSession(i) {
  const ch = i.channel;
  if (live.has(ch.id) || impGames.has(ch.id)) return busyErr(i);
  const s = claimSession(ch);
  if (!s) return busyErr(i);
  const lv = { kind: 'higher', cancel() { s.stop = true; } };
  live.set(ch.id, lv);
  const cat = rnd(HL_CATS);
  const find = (name) => cat.cards.find((c) => c[0] === name);
  await i.reply({ embeds: [embed(`بدأت **أعلى ولا أقل**! فئة الجلسة: **${cat.label}** (بال${cat.unit}). هوريك بطاقة بقيمتها، وخمنوا اللي جاية قيمتها أعلى ولا أقل. كل إجابة صح بتبني ستريك، وكل 5 صح ورا بعض = نقطة 📈`, '📈 أعلى ولا أقل')] });
  const streaks = new Map();
  let idle = 0;
  try {
    let curKey = await deck.draw(i.guild.id, `party-higher:${cat.id}`, cat.cards.map((c) => c[0]));
    let cur = find(curKey);
    while (!s.stop && idle < 3) {
      let nxt = null;
      for (let t = 0; t < 6 && !nxt; t++) {
        const k = await deck.draw(i.guild.id, `party-higher:${cat.id}`, cat.cards.map((c) => c[0]));
        const c = find(k);
        if (c && !hlTooClose(cur[1], c[1])) nxt = c;
      }
      if (!nxt) { idle++; continue; }
      const st = { votes: new Map(), open: true };
      hlGames.set(ch.id, st);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('g3:hl:up').setLabel('أعلى ⬆️').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('g3:hl:down').setLabel('أقل ⬇️').setStyle(ButtonStyle.Danger));
      await ch.send({ embeds: [embed(`البطاقة الحالية: **${cur[0]}** = **${cur[1]}** ${cat.unit}\nالبطاقة اللي جاية قيمتها… أعلى ولا أقل؟ صوّتوا في 9 ثواني!`, '📈 أعلى ولا أقل')], components: [row] }).catch(() => {});
      const t0 = Date.now();
      while (!s.stop && Date.now() - t0 < 9000) await sleep(400);
      st.open = false;
      hlGames.delete(ch.id);
      if (s.stop) break;
      const ans = hlCompare(cur[1], nxt[1]);
      let right = 0, wrong = 0;
      const notes = [];
      for (const [uid, v] of st.votes) {
        if (v === ans) {
          right++;
          const st2 = (streaks.get(uid) || 0) + 1;
          streaks.set(uid, st2);
          if (st2 % 5 === 0) { await award(i.guild, uid).catch(() => {}); notes.push(`🔥 <@${uid}> وصل ستريك ${st2} وكسب نقطة!`); }
        } else { wrong++; streaks.set(uid, 0); }
      }
      idle = st.votes.size ? 0 : idle + 1;
      await ch.send({ embeds: [embed(`البطاقة اللي جت: **${nxt[0]}** = **${nxt[1]}** ${cat.unit} — يعني **${ans === 'up' ? 'أعلى ⬆️' : 'أقل ⬇️'}**!\n✅ صح: ${right} · ❌ غلط: ${wrong}${notes.length ? `\n${notes.join('\n')}` : ''}`, '📈 أعلى ولا أقل')] }).catch(() => {});
      cur = nxt;
      await sleep(2000);
    }
  } finally { sessions.delete(ch.id); freeLive(ch, lv); hlGames.delete(ch.id); await ch.send({ embeds: [embed('⏹️ انتهت لعبة أعلى ولا أقل.', '📈 أعلى ولا أقل')] }).catch(() => {}); }
}

// ================= 13) سباق الرهانات =================
const RACERS = [['🏇', 'الحصان الأصيل'], ['🐎', 'الفرس الرمّاح'], ['🦄', 'اليونيكورن'], ['🐢', 'السلحفاة العنيدة']];
const RACE_AMOUNTS = [10, 25, 50, 100, 250];
const RACE_ODDS = 3, RACE_LEN = 12;
function racePayouts(bets, winners) {
  const out = new Map();
  for (const b of bets) if (winners.has(b.racer)) out.set(b.user, (out.get(b.user) || 0) + b.amt * RACE_ODDS);
  return out;
}
const raceGames = new Map();
async function raceStart(i) {
  const ch = i.channel;
  if (raceGames.has(ch.id)) return i.reply({ embeds: [err('فيه سباق شغال في الروم ده.')], flags: EPH });
  const st = { kind: 'race', bets: [], phase: 'bet', endsAt: Date.now() + 45000, cancelled: false, msg: null,
    async cancel() { if (st.cancelled) return; st.cancelled = true; for (const b of st.bets) await ecoGive(ch.guild.id, b.user, b.amt).catch(() => {}); st.bets = []; raceGames.delete(ch.id); freeLive(ch, st); } };
  if (!claimLive(ch, st)) return busyErr(i);
  raceGames.set(ch.id, st);
  const board = () => embed(`اختاروا متسابق واراهنوا عليه بعملات الاقتصاد — اللي يكسب بياخد **${RACE_ODDS} أضعاف** رهانه!\nالرهانات بتتخصم فورًا وبتترجع لو السباق اتلغى.\n\n${RACERS.map((r, ix) => `${r[0]} **${r[1]}**`).join('\n')}\n\n🎟️ الرهانات لحد دلوقتي (${st.bets.length}): ${st.bets.length ? st.bets.map((b) => `<@${b.user}>: ${b.amt} على ${RACERS[b.racer][0]}`).join('، ') : 'لسه مفيش'}\n⏱️ الرهان بيقفل بعد ~${Math.max(0, Math.ceil((st.endsAt - Date.now()) / 1000))} ثانية`, '🏇 سباق الرهانات');
  st.board = board;
  const row = () => new ActionRowBuilder().addComponents(RACERS.map((r, ix) => new ButtonBuilder().setCustomId(`g3:race:bet:${ix}`).setLabel(`${r[0]} ${r[1]}`).setStyle(ButtonStyle.Primary)));
  st.row = row;
  const msg = await i.reply({ embeds: [board()], components: [row()], fetchReply: true }).catch(() => null);
  st.msg = msg;
  while (!st.cancelled && Date.now() < st.endsAt) await sleep(500);
  if (st.cancelled) { await msg?.edit({ embeds: [embed('⏹️ السباق اتلغى وكل الرهانات اترجعت.', '🏇 سباق الرهانات')], components: [] }).catch(() => {}); return; }
  raceGames.delete(ch.id);
  freeLive(ch, st);
  if (!st.bets.length) { await msg?.edit({ embeds: [embed('⌛ السباق اتلغى عشان مفيش رهانات.', '🏇 سباق الرهانات')], components: [] }).catch(() => {}); return; }
  st.phase = 'run';
  const pos = [0, 0, 0, 0];
  const render = () => pos.map((p, ix) => `${RACERS[ix][0]} ${'▬'.repeat(Math.min(p, RACE_LEN))}${p >= RACE_LEN ? '🏁' : '▷'} (${RACERS[ix][1]})`).join('\n');
  const raceMsg = await ch.send({ embeds: [embed(`🏁 **بدأ السباق!**\n${render()}`, '🏇 سباق الرهانات')] }).catch(() => null);
  let winners = new Set();
  while (!winners.size) {
    await sleep(1100);
    for (let ix = 0; ix < 4; ix++) pos[ix] += Math.floor(Math.random() * 3);
    pos.forEach((p, ix) => { if (p >= RACE_LEN) winners.add(ix); });
    await raceMsg?.edit({ embeds: [embed(`🏁 **السباق شغال…**\n${render()}`, '🏇 سباق الرهانات')] }).catch(() => {});
  }
  const payouts = racePayouts(st.bets, winners);
  for (const [uid, amt] of payouts) await ecoGive(ch.guild.id, uid, amt).catch(() => {});
  const winTxt = [...winners].map((ix) => `${RACERS[ix][0]} **${RACERS[ix][1]}**`).join(' و ');
  const payTxt = payouts.size ? [...payouts.entries()].map(([uid, amt]) => `<@${uid}>: +${amt} عملة`).join('\n') : 'محدش راهن على الكسبان 😅';
  await ch.send({ embeds: [embed(`🏆 الفائز: ${winTxt}!\n\n💰 **الأرباح (×${RACE_ODDS}):**\n${payTxt}`, '🏇 سباق الرهانات')] }).catch(() => {});
  await msg?.edit({ components: [] }).catch(() => {});
}

// ================= 14) ماكينة الحظ =================
const SLOT_SYMBOLS = [
  { e: '🍒', w: 30, triple: 5 }, { e: '🍋', w: 25, triple: 6 }, { e: '🍇', w: 18, triple: 8 },
  { e: '🔔', w: 12, triple: 10 }, { e: '⭐', w: 8, triple: 15 }, { e: '7️⃣', w: 4, triple: 25 }, { e: '💎', w: 3, triple: 50 },
];
const SLOT_PAIR_MULT = 1.2;
function slotPick(rng = Math.random) {
  const total = SLOT_SYMBOLS.reduce((a, s) => a + s.w, 0);
  let r = rng() * total;
  for (const s of SLOT_SYMBOLS) { r -= s.w; if (r < 0) return s; }
  return SLOT_SYMBOLS[SLOT_SYMBOLS.length - 1];
}
const slotSpin = (rng = Math.random) => [slotPick(rng), slotPick(rng), slotPick(rng)];
function slotEval(reels) {
  const [a, b, c] = reels;
  if (a.e === b.e && b.e === c.e) return { mult: a.triple, kind: 'triple', sym: a.e };
  if (a.e === b.e || b.e === c.e || a.e === c.e) return { mult: SLOT_PAIR_MULT, kind: 'pair', sym: (a.e === b.e || a.e === c.e) ? a.e : b.e };
  return { mult: 0, kind: 'none', sym: null };
}
function slotRTP() {
  const total = SLOT_SYMBOLS.reduce((a, s) => a + s.w, 0);
  let ev = 0;
  for (const a of SLOT_SYMBOLS) for (const b of SLOT_SYMBOLS) for (const c of SLOT_SYMBOLS) {
    ev += (a.w * b.w * c.w / (total ** 3)) * slotEval([a, b, c]).mult;
  }
  return ev;
}
async function slotsPlay(i) {
  const amt = i.options.getInteger('amount');
  if (!(await ecoSpend(i.guild.id, i.user.id, amt).catch(() => false))) {
    const bal = await ecoBalance(i.guild.id, i.user.id).catch(() => 0);
    return i.reply({ embeds: [err(`رصيدك مش كفاية 🎰 رصيدك الحالي **${bal}** عملة والرهان **${amt}**.`)], flags: EPH });
  }
  const frame = (x, y, z, note) => embed(`# ${x} │ ${y} │ ${z}\n${note}`, '🎰 ماكينة الحظ');
  const msg = await i.reply({ embeds: [frame('❓', '❓', '❓', `رهانك: **${amt}** عملة — بتدووور…`)], fetchReply: true }).catch(() => null);
  for (let f = 0; f < 3; f++) { await sleep(550); const r = slotSpin(); await msg?.edit({ embeds: [frame(r[0].e, r[1].e, r[2].e, 'بتدووور… 🎲')] }).catch(() => {}); }
  const reels = slotSpin();
  const ev = slotEval(reels);
  const payout = Math.floor(amt * ev.mult);
  if (payout > 0) await ecoGive(i.guild.id, i.user.id, payout).catch(() => {});
  const note = ev.kind === 'triple' ? (reels[0].e === '💎' ? `🤯🤯 **جاكبوت!!!** ثلاث ماسات! كسبت **${payout}** عملة (×${ev.mult})` : `🎉🎉 ثلاثة زي بعض! كسبت **${payout}** عملة (×${ev.mult})`)
    : ev.kind === 'pair' ? `🙂 زوج ${ev.sym}! كسبت **${payout}** عملة (×${SLOT_PAIR_MULT})`
    : `😢 مفيش تركيبة كسبانة — خسرت **${amt}** عملة. جرّب تاني!`;
  await msg?.edit({ embeds: [frame(reels[0].e, reels[1].e, reels[2].e, note)] }).catch(() => {});
}


// ================= 15) ٢٠ سؤال =================
// [الاسم، حقيقي؟، حي؟، رجل؟، عربي؟، المجال، العصر (حديث/قديم)، [أسماء بديلة]?]
const TWENTY_RAW = [
  ['أم كلثوم', true, false, false, true, 'غناء', 'حديث', ['كوكب الشرق', 'الست']],
  ['عبد الحليم حافظ', true, false, true, true, 'غناء', 'حديث', ['العندليب', 'حليم']],
  ['فيروز', true, true, false, true, 'غناء', 'حديث'],
  ['محمد صلاح', true, true, true, true, 'رياضة', 'حديث', ['مو صلاح', 'صلاح']],
  ['أحمد زويل', true, false, true, true, 'علوم', 'حديث', ['زويل']],
  ['نجيب محفوظ', true, false, true, true, 'أدب', 'حديث'],
  ['طه حسين', true, false, true, true, 'أدب', 'حديث', ['عميد الأدب العربي']],
  ['عادل إمام', true, true, true, true, 'تمثيل', 'حديث', ['الزعيم']],
  ['فاتن حمامة', true, false, false, true, 'تمثيل', 'حديث', ['سيدة الشاشة العربية']],
  ['عمر الشريف', true, false, true, true, 'تمثيل', 'حديث'],
  ['جمال عبد الناصر', true, false, true, true, 'سياسة', 'حديث', ['ناصر']],
  ['أنور السادات', true, false, true, true, 'سياسة', 'حديث', ['السادات']],
  ['صلاح الدين الأيوبي', true, false, true, true, 'تاريخ', 'قديم', ['صلاح الدين']],
  ['ابن سينا', true, false, true, true, 'علوم', 'قديم'],
  ['الخوارزمي', true, false, true, true, 'علوم', 'قديم'],
  ['هارون الرشيد', true, false, true, true, 'سياسة', 'قديم'],
  ['خالد بن الوليد', true, false, true, true, 'تاريخ', 'قديم'],
  ['ابن بطوطة', true, false, true, true, 'تاريخ', 'قديم'],
  ['ابن خلدون', true, false, true, true, 'تاريخ', 'قديم'],
  ['الظاهر بيبرس', true, false, true, true, 'تاريخ', 'قديم', ['بيبرس']],
  ['عنترة بن شداد', true, false, true, true, 'أدب', 'قديم', ['عنترة']],
  ['ماري كوري', true, false, false, false, 'علوم', 'حديث', ['مدام كوري']],
  ['ألبرت أينشتاين', true, false, true, false, 'علوم', 'حديث', ['اينشتاين', 'أينشتاين']],
  ['إسحاق نيوتن', true, false, true, false, 'علوم', 'قديم', ['نيوتن']],
  ['وليام شكسبير', true, false, true, false, 'أدب', 'قديم', ['شكسبير']],
  ['ليونيل ميسي', true, true, true, false, 'رياضة', 'حديث', ['ميسي']],
  ['كريستيانو رونالدو', true, true, true, false, 'رياضة', 'حديث', ['رونالدو', 'الدون']],
  ['مايكل جاكسون', true, false, true, false, 'غناء', 'حديث', ['ملك البوب']],
  ['تشارلي تشابلن', true, false, true, false, 'تمثيل', 'حديث', ['تشابلن']],
  ['نابليون بونابرت', true, false, true, false, 'تاريخ', 'قديم', ['نابليون']],
  ['كليوباترا', true, false, false, false, 'سياسة', 'قديم'],
  ['الإسكندر الأكبر', true, false, true, false, 'تاريخ', 'قديم', ['الاسكندر']],
  ['شهرزاد', false, false, false, true, 'أدب', 'قديم'],
  ['علاء الدين', false, false, true, true, 'أدب', 'قديم'],
  ['سندباد', false, false, true, true, 'أدب', 'قديم', ['السندباد']],
  ['جحا', false, false, true, true, 'أدب', 'قديم'],
  ['سوبرمان', false, false, true, false, 'أدب', 'حديث'],
  ['باتمان', false, false, true, false, 'أدب', 'حديث', ['الرجل الوطواط']],
  ['سبونج بوب', false, false, true, false, 'أدب', 'حديث', ['سبونج بوب سكوير بانتس']],
  ['هاري بوتر', false, false, true, false, 'أدب', 'حديث'],
  ['شرلوك هولمز', false, false, true, false, 'أدب', 'قديم', ['هولمز']],
  ['دراكولا', false, false, true, false, 'أدب', 'قديم', ['الكونت دراكولا']],
  ['سندريلا', false, false, false, false, 'أدب', 'قديم'],
  ['ميكي ماوس', false, false, true, false, 'أدب', 'حديث', ['ميكي']],
  ['طرزان', false, false, true, false, 'أدب', 'حديث'],
  ['بيتر بان', false, false, true, false, 'أدب', 'حديث'],
];
const TWENTY = TWENTY_RAW.map((a) => ({ name: a[0], real: a[1], alive: a[2], male: a[3], arab: a[4], field: a[5], era: a[6], aliases: a[7] || [] }));
const TQ_FIELDS = ['تمثيل', 'غناء', 'رياضة', 'علوم', 'سياسة', 'أدب', 'تاريخ'];
const TQ_QUESTIONS = [
  { id: 'real', label: 'هل الشخصية حقيقية؟', f: (c) => c.real },
  { id: 'male', label: 'هل الشخصية رجل؟', f: (c) => c.male },
  { id: 'arab', label: 'هل الشخصية عربية؟', f: (c) => c.arab },
  { id: 'alive', label: 'هل الشخصية على قيد الحياة؟', f: (c) => c.alive },
  { id: 'modern', label: 'هل الشخصية من العصر الحديث؟', f: (c) => c.era === 'حديث' },
  ...TQ_FIELDS.map((fd) => ({ id: `field:${fd}`, label: `هل مجالها ${fd}؟`, f: (c) => c.field === fd })),
];
const tqAnswer = (ch, qid) => { const q = TQ_QUESTIONS.find((x) => x.id === qid); return q ? !!q.f(ch) : null; };
function tqMatch(text, ch) {
  const t = norm(text);
  if (!t) return false;
  return [ch.name, ...ch.aliases].map(norm).some((n) => t === n || (n.length >= 4 && lev(t, n) <= Math.floor(n.length / 6)));
}
const tqGames = new Map();
async function twentyStart(i) {
  const ch = i.channel;
  if (tqGames.has(ch.id)) return i.reply({ embeds: [err('فيه لعبة ٢٠ سؤال شغالة في الروم ده.')], flags: EPH });
  const key = await deck.draw(i.guild.id, 'party-twenty', TWENTY.map((c) => c.name));
  const char = TWENTY.find((c) => c.name === key);
  const st = { kind: 'twenty', char, left: 20, log: [], over: false, msg: null,
    cancel() { st.over = true; tqGames.delete(ch.id); freeLive(ch, st); } };
  if (!claimLive(ch, st)) return busyErr(i);
  tqGames.set(ch.id, st);
  const rows = () => {
    const btns = TQ_QUESTIONS.map((q) => new ButtonBuilder().setCustomId(`g3:tq:q:${q.id}`).setLabel(q.label.replace('هل ', '').replace('؟', '')).setStyle(ButtonStyle.Secondary));
    const out = [];
    for (let k = 0; k < btns.length; k += 5) out.push(new ActionRowBuilder().addComponents(btns.slice(k, k + 5)));
    return out;
  };
  st.rows = rows;
  const board = () => embed(`اخترت شخصية مشهورة في سرّي 🤫\nقدامكم **${st.left}** سؤال من الأزرار تحت — كل سؤال بيقلل العدد، وأي تخمين غلط للاسم بيقلله كمان.\nاكتبوا اسم الشخصية في الشات لو عرفتوها!\n${st.log.length ? `\n📜 **الأسئلة اللي اتسألت:**\n${st.log.slice(-10).join('\n')}` : ''}`, '❓ ٢٠ سؤال');
  st.board = board;
  const msg = await i.reply({ embeds: [board()], components: rows(), fetchReply: true }).catch(() => null);
  st.msg = msg;
  const finish = async (winner) => {
    if (st.over) return;
    st.over = true;
    tqGames.delete(ch.id);
    freeLive(ch, st);
    await msg?.edit({ embeds: [embed(winner ? `🎉 <@${winner}> عرفها! الشخصية كانت **${char.name}**` : `⌛ خلصت الأسئلة! الشخصية كانت **${char.name}** — محدش عرفها المرة دي.`, '❓ ٢٠ سؤال')], components: [] }).catch(() => {});
    if (winner) await ch.send({ embeds: [embed(`🏆 <@${winner}> خمّن صح وكسب نقطتين! الشخصية: **${char.name}**`, '❓ ٢٠ سؤال')] }).catch(() => {});
  };
  st.finish = finish;
  const col = ch.createMessageCollector({ filter: (m) => !m.author.bot, time: 5 * 60000 });
  col.on('collect', async (m) => {
    if (st.over) return;
    if (tqMatch(m.content, char)) { await award(ch.guild, m.author.id, 2).catch(() => {}); col.stop(); return finish(m.author.id); }
    const t = norm(m.content);
    if (t.length >= 3 && st.left > 0) {
      st.left--;
      m.react('❌').catch(() => {});
      if (st.left <= 0) { col.stop(); return finish(null); }
      await msg?.edit({ embeds: [board()], components: rows() }).catch(() => {});
    }
  });
  col.on('end', () => { if (!st.over) finish(null); });
}


// ================= توجيه تفاعلات الألعاب الجديدة =================
async function dispatch2(i, parts) {
  const ch = i.channel;
  const kind = parts[1];
  if (kind === 'bomb') {
    const st = bombGames.get(ch.id);
    if (parts[2] === 'join') {
      if (!st || st.phase !== 'lobby') return i.reply({ embeds: [err('اللعبة بدأت أو انتهت.')], flags: EPH });
      if (st.players.has(i.user.id)) return i.reply({ embeds: [err('أنت منضم أصلًا 😄')], flags: EPH });
      st.players.set(i.user.id, i.user.username);
      await st.msg?.edit({ embeds: [embed(`القنبلة هتتنقل بينكم وفتيلها شغال من غير ما تعرفوا هتنفجر إمتى (30–90 ثانية) 💣\nاللي معاه القنبلة لازم يمررها بزر التمرير قبل 10 ثواني، واللي تنفجر في إيده بيخسر نقطتين وكل اللي نجوا بيكسبوا نقطة.\n\n${st.list()}`, '💣 القنبلة المتنقلة')], components: [bombRow()] }).catch(() => {});
      return i.reply({ embeds: [embed('انضميت ✅ استنى البداية.', '💣 القنبلة المتنقلة')], flags: EPH });
    }
    if (parts[2] === 'start') {
      if (!st || st.phase !== 'lobby') return i.reply({ embeds: [err('اللعبة مش في مرحلة الانضمام.')], flags: EPH });
      if (i.user.id !== st.host) return i.reply({ embeds: [err('اللي فتح اللعبة بس يقدر يبدأها.')], flags: EPH });
      if (st.players.size < 3) return i.reply({ embeds: [err('محتاجين 3 لاعبين على الأقل.')], flags: EPH });
      await i.reply({ embeds: [embed('بدأنا! 💣', '💣 القنبلة المتنقلة')], flags: EPH });
      bombBegin(ch, st).catch((e) => { console.error('[party-bomb]', e); st.cancel(); });
      return;
    }
    if (parts[2] === 'pass') {
      if (!st || st.phase !== 'play') return i.reply({ embeds: [err('القنبلة مش شغالة دلوقتي.')], flags: EPH });
      if (i.user.id !== st.holder) return i.reply({ embeds: [err('القنبلة مش معاك دلوقتي 😅')], flags: EPH });
      await i.reply({ embeds: [embed('مررتها! 🏃💣', '💣 القنبلة المتنقلة')], flags: EPH });
      await bombPass(ch, st, false);
      return;
    }
    return;
  }
  if (kind === 'auc' && parts[2] === 'bid') {
    const st = aucGames.get(ch.id);
    if (!st || st.cancelled || Date.now() > st.endsAt) return i.reply({ embeds: [err('المزاد خلص أو اتلغى.')], flags: EPH });
    const inc = Number(parts[3]);
    const top = auctionTop(st.bids);
    if (top && top[0] === i.user.id) return i.reply({ embeds: [err('أنت أعلى مزايد أصلًا 🔨')], flags: EPH });
    const newBid = (top ? top[1] : 0) + inc;
    const bal = await ecoBalance(ch.guild.id, i.user.id).catch(() => 0);
    if (bal < newBid) return i.reply({ embeds: [err(`رصيدك مش كفاية للمزايدة دي. رصيدك **${bal}** والمزايدة هتبقى **${newBid}**.`)], flags: EPH });
    st.bids.set(i.user.id, newBid);
    if (st.endsAt - Date.now() < 6000) st.endsAt = Math.min(st.maxEnd, Date.now() + 6000);
    await i.reply({ embeds: [embed(`بقيت أعلى مزايد بـ **${newBid}** عملة 🔨`, '🏆 المزاد الأعمى')], flags: EPH });
    await st.msg?.edit({ embeds: [st.board()], components: [st.row()] }).catch(() => {});
    return;
  }
  if (kind === 'mys' && parts[2] === 'vote' && i.isStringSelectMenu()) {
    const st = mysGames.get(ch.id);
    if (!st || st.phase !== 'vote') return i.reply({ embeds: [err('التصويت مش مفتوح دلوقتي.')], flags: EPH });
    st.votes.set(i.user.id, Number(i.values[0]));
    return i.reply({ embeds: [embed(`اتسجل صوتك ✅ (${st.votes.size} صوت لحد دلوقتي)`, '🔍 لغز الجريمة')], flags: EPH });
  }
  if (kind === 'bingo') {
    const st = bingoGames.get(ch.id);
    if (!st) return i.reply({ embeds: [err('اللعبة انتهت.')], flags: EPH });
    if (parts[2] === 'join') {
      if (st.phase !== 'lobby') return i.reply({ embeds: [err('السحب بدأ خلاص — استنى اللعبة الجاية.')], flags: EPH });
      if (st.players.has(i.user.id)) return i.reply({ embeds: [err('أنت منضم ومعاك كارت أصلًا 😄')], flags: EPH });
      st.players.set(i.user.id, { name: i.user.username, card: bingoCard() });
      await st.msg?.edit({ embeds: [st.board()], components: [st.row()] }).catch(() => {});
      return i.reply({ embeds: [embed('انضميت واتعمل كارتك ✅ دوس «كارتك» عشان تشوفه.', '🔢 بينجو')], flags: EPH });
    }
    if (parts[2] === 'card') {
      const p = st.players.get(i.user.id);
      if (!p) return i.reply({ embeds: [err('انضم الأول عشان يتعمل كارتك.')], flags: EPH });
      return i.reply({ content: `🎟️ **كارتك يا ${i.user.username}** (الأرقام اللي بين [ ] اتعلّمت):\n${renderCard(p.card, new Set(st.drawn))}`, flags: EPH });
    }
    if (parts[2] === 'start') {
      if (st.phase !== 'lobby') return i.reply({ embeds: [err('السحب بدأ أصلًا.')], flags: EPH });
      if (i.user.id !== st.host) return i.reply({ embeds: [err('اللي فتح اللعبة بس يقدر يبدأها.')], flags: EPH });
      if (st.players.size < 2) return i.reply({ embeds: [err('محتاجين لاعبين على الأقل.')], flags: EPH });
      await i.reply({ embeds: [embed('بدأ السحب! 🎲', '🔢 بينجو')], flags: EPH });
      bingoRun(ch, st).catch((e) => { console.error('[party-bingo]', e); st.cancel(); });
      return;
    }
    return;
  }
  if (kind === 'tm') {
    const round = tmGames.get(ch.id);
    if (!round || !round.open) return i.reply({ embeds: [err('مفيش جولة مؤقّت مفتوحة دلوقتي.')], flags: EPH });
    if (parts[2] === 'start') {
      const ex = round.attempts.get(i.user.id);
      if (ex && ex.done) return i.reply({ embeds: [err('جربت خلاص في الجولة دي — استنى الجاية.')], flags: EPH });
      round.attempts.set(i.user.id, { start: i.createdTimestamp, done: false, diff: null });
      return i.reply({ embeds: [embed(`⏱️ بدأ العدّ من دلوقتي! الهدف **${(round.target / 1000).toFixed(2)}** ثانية — اضغط «وقّف» لما تحس إنك وصلتها.`, '⏱️ المؤقّت المثالي')], flags: EPH });
    }
    if (parts[2] === 'stop') {
      const att = round.attempts.get(i.user.id);
      if (!att) return i.reply({ embeds: [err('اضغط «ابدأ» الأول.')], flags: EPH });
      if (att.done) return i.reply({ embeds: [err('وقفت خلاص — نتيجتك اتسجلت.')], flags: EPH });
      const elapsed = Math.max(0, i.createdTimestamp - att.start);
      att.done = true;
      att.diff = timerScore(elapsed, round.target);
      return i.reply({ embeds: [embed(`🛑 وقفت عند **${(elapsed / 1000).toFixed(3)}** ثانية — الفرق عن الهدف **${(att.diff / 1000).toFixed(3)}** ثانية.`, '⏱️ المؤقّت المثالي')], flags: EPH });
    }
    return;
  }
  if (kind === 'hl') {
    const st = hlGames.get(ch.id);
    if (!st || !st.open) return i.reply({ embeds: [err('تصويت البطاقة دي قفل.')], flags: EPH });
    if (st.votes.has(i.user.id)) return i.reply({ embeds: [err('صوتت خلاص في البطاقة دي.')], flags: EPH });
    st.votes.set(i.user.id, parts[2] === 'up' ? 'up' : 'down');
    return i.reply({ embeds: [embed('اتسجل اختيارك ✅', '📈 أعلى ولا أقل')], flags: EPH });
  }
  if (kind === 'race') {
    const st = raceGames.get(ch.id);
    if (!st || st.phase !== 'bet' || st.cancelled) return i.reply({ embeds: [err('الرهان قفل أو السباق اتلغى.')], flags: EPH });
    if (parts[2] === 'bet') {
      const ix = Number(parts[3]);
      const menu = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`g3:race:amt:${ix}`).setPlaceholder('اختار مبلغ الرهان').addOptions(RACE_AMOUNTS.map((a) => ({ label: `${a} عملة`, value: String(a) }))));
      return i.reply({ embeds: [embed(`هتراهن على ${RACERS[ix][0]} **${RACERS[ix][1]}** — اختار المبلغ:`, '🏇 سباق الرهانات')], components: [menu], flags: EPH });
    }
    if (parts[2] === 'amt' && i.isStringSelectMenu()) {
      const ix = Number(parts[3]);
      const amt = Number(i.values[0]);
      if (!(await ecoSpend(ch.guild.id, i.user.id, amt).catch(() => false))) {
        const bal = await ecoBalance(ch.guild.id, i.user.id).catch(() => 0);
        return i.reply({ embeds: [err(`رصيدك مش كفاية. رصيدك **${bal}** والرهان **${amt}**.`)], flags: EPH });
      }
      st.bets.push({ user: i.user.id, racer: ix, amt });
      await i.reply({ embeds: [embed(`اتسجل رهانك: **${amt}** عملة على ${RACERS[ix][0]} **${RACERS[ix][1]}** 🎟️`, '🏇 سباق الرهانات')], flags: EPH });
      await st.msg?.edit({ embeds: [st.board()], components: [st.row()] }).catch(() => {});
      return;
    }
    return;
  }
  if (kind === 'tq' && parts[2] === 'q') {
    const st = tqGames.get(ch.id);
    if (!st || st.over) return i.reply({ embeds: [err('اللعبة انتهت.')], flags: EPH });
    const qid = parts.slice(3).join(':');
    const q = TQ_QUESTIONS.find((x) => x.id === qid);
    if (!q) return;
    if (st.left <= 0) return i.reply({ embeds: [err('الأسئلة خلصت!')], flags: EPH });
    st.left--;
    const ans = tqAnswer(st.char, qid);
    st.log.push(`❓ ${q.label} ← **${ans ? 'أيوه ✅' : 'لأ ❌'}**`);
    await i.reply({ embeds: [embed(`${q.label} ← **${ans ? 'أيوه ✅' : 'لأ ❌'}**\nفاضل **${st.left}** سؤال.`, '❓ ٢٠ سؤال')], flags: EPH });
    if (st.left <= 0) { await st.finish(null); return; }
    await st.msg?.edit({ embeds: [st.board()], components: st.rows() }).catch(() => {});
    return;
  }
}

// ================= التوجيه =================
async function dispatch(i) {
  const cid = i.customId || '';
  if (!cid.startsWith('g3:')) return;
  const parts = cid.split(':');
  if (parts[1] !== 'imp') return dispatch2(i, parts);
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
      .addSubcommand((s) => s.setName('impostor').setDescription('🕵️ مين الكدّاب — كلمة سرية وكدّاب واحد بينكم').addStringOption((o) => o.setName('mode').setDescription('نوع الكلمة السرية').addChoices({ name: 'عادي', value: 'normal' }, { name: 'أمثال مصرية', value: 'proverbs' })))
      .addSubcommand((s) => s.setName('chain').setDescription('🔗 سلسلة الكلمات — كل كلمة تبدأ بآخر حرف'))
      .addSubcommand((s) => s.setName('memory').setDescription('🧠 لعبة الذاكرة — تسلسل بيطول كل جولة'))
      .addSubcommand((s) => s.setName('mathduel').setDescription('🧮 تحدي الحساب — سباق حل وستريك'))
      .addSubcommand((s) => s.setName('emoji').setDescription('🎬 خمّن من الإيموجي — أفلام وأغاني وأمثال'))
      .addSubcommand((s) => s.setName('bomb').setDescription('💣 القنبلة المتنقلة — مررها قبل ما تنفجر في إيدك'))
      .addSubcommand((s) => s.setName('auction').setDescription('🏆 المزاد الأعمى — زايد بعملاتك على صندوق مقفول'))
      .addSubcommand((s) => s.setName('feud').setDescription('👨‍👩‍👧 إجابة الجمهور — خمن الإجابات المشهورة'))
      .addSubcommand((s) => s.setName('mystery').setDescription('🔍 لغز الجريمة — أدلة وتصويت على الجاني'))
      .addSubcommand((s) => s.setName('bingo').setDescription('🔢 بينجو — كروت وسحب أرقام تلقائي'))
      .addSubcommand((s) => s.setName('timer').setDescription('⏱️ المؤقّت المثالي — وقّف عند الهدف بالظبط'))
      .addSubcommand((s) => s.setName('higher').setDescription('📈 أعلى ولا أقل — ستريك تخمين القيم'))
      .addSubcommand((s) => s.setName('race').setDescription('🏇 سباق الرهانات — راهن بعملاتك على متسابق'))
      .addSubcommand((s) => s.setName('slots').setDescription('🎰 ماكينة الحظ — العب بعملات الاقتصاد').addIntegerOption((o) => o.setName('amount').setDescription('مبلغ الرهان').setMinValue(10).setMaxValue(1000).setRequired(true)))
      .addSubcommand((s) => s.setName('twenty').setDescription('❓ ٢٠ سؤال — خمن الشخصية المشهورة'))
      .addSubcommand((s) => s.setName('stop').setDescription('إيقاف لعبة /party في الروم')),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'stop') {
        const s = sessions.get(i.channel.id);
        const hadImp = impGames.delete(i.channel.id);
        const lv = live.get(i.channel.id);
        if (s) s.stop = true;
        if (lv) { try { await lv.cancel(); } catch { /* */ } live.delete(i.channel.id); }
        if (!s && !hadImp && !lv) return i.reply({ embeds: [err('مفيش لعبة /party شغالة هنا.')], flags: EPH });
        return i.reply({ embeds: [embed('⏹️ هتتوقف اللعبة.', '🎉 /party')] });
      }
      if (sub === 'impostor') return impostorStart(i);
      if (sub === 'chain') return chainSession(i);
      if (sub === 'memory') return memorySession(i);
      if (sub === 'mathduel') return mathSession(i);
      if (sub === 'emoji') return emojiSession(i);
      if (sub === 'bomb') return bombStart(i);
      if (sub === 'auction') return auctionStart(i);
      if (sub === 'feud') return feudSession(i);
      if (sub === 'mystery') return mysteryStart(i);
      if (sub === 'bingo') return bingoStart(i);
      if (sub === 'timer') return timerSession(i);
      if (sub === 'higher') return hlSession(i);
      if (sub === 'race') return raceStart(i);
      if (sub === 'slots') return slotsPlay(i);
      if (sub === 'twenty') return twentyStart(i);
    },
  },
];
module.exports.dispatch = dispatch;
module.exports._t = { IMPOSTOR_WORDS, IMPOSTOR_PROVERBS, EMOJIX, CHAIN_STARTS, chainCheck, pickImpostor, mathQ, FEUD, feudMatch, MYSTERY, HL_CATS, hlCompare, hlTooClose, bingoCard, bingoLines, bingoMarked, renderCard, timerScore, SLOT_SYMBOLS, slotSpin, slotEval, slotRTP, boxPrize, auctionTop, AUC_TIERS, racePayouts, RACERS, RACE_ODDS, TWENTY, TQ_QUESTIONS, tqAnswer, tqMatch, ecoBalance, ecoSpend, ecoGive };
