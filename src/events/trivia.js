// لعبة «مين هيكسب العملات» على طريقة «من سيربح المليون»: 9 أسئلة بتصعب، مساعدة 50:50 مرة واحدة، نقطتين أمان، والانسحاب بياخد اللي وصله.
// الجايزة عملات الاقتصاد (users.balance). بتشتغل من خدمة «لعبة الأسئلة (من سيربح)» في الداشبورد (مقفولة افتراضيًا).
// ملف مستقل: src/events/trivia.js (+ src/commands/trivia.js)
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const deck = require('../gameDeck');
const cfg = require('../config');
const access = require('../access');
const { embed, EPH } = require('../utils');

const TZ = 'Africa/Cairo';
const MULT = [1, 2, 3, 5, 8, 12, 20, 35, 50]; // جايزة كل سؤال = الأساس × الرقم ده
const SAFE = [2, 5]; // بعد السؤال 3 و 6 الجايزة مضمونة
// كل موضوع 24 سؤال: 8 سهلة، 8 متوسطة، 8 صعبة. [السؤال، الصح، [3 غلط]]
const T = {
  general: { name: 'ثقافة عامة', icon: '🌍', q: [
    ['ما عاصمة مصر؟', 'القاهرة', ['الإسكندرية', 'الجيزة', 'أسوان']],
    ['كم عدد أيام الأسبوع؟', '7', ['5', '6', '8']],
    ['ما أكبر كوكب في المجموعة الشمسية؟', 'المشتري', ['زحل', 'الأرض', 'نبتون']],
    ['أي حيوان يُلقّب بملك الغابة؟', 'الأسد', ['النمر', 'الفيل', 'الذئب']],
    ["ما عاصمة سويسرا؟","برن",["زيورخ","جنيف","لوزان"]],
    ["كم عدد شهور السنة الميلادية؟","12",["10","11","13"]],
    ["ما أطول أنهار أفريقيا بعد النيل؟","نهر الكونغو",["نهر النيجر","نهر زمبيزي","نهر السنغال"]],
    ["ما العملة الرسمية لكوريا الجنوبية؟","الوون",["الين","اليوان","الدولار"]],
    ['كم عدد قارات العالم؟', '7', ['5', '6', '8']],
    ['ما أشهر نهر في مصر؟', 'النيل', ['الفرات', 'دجلة', 'الأمازون']],
    ['ما أكبر محيط في العالم؟', 'الهادئ', ['الأطلسي', 'الهندي', 'المتجمد الشمالي']],
    ['في أي سنة بدأت الحرب العالمية الثانية؟', '1939', ['1914', '1945', '1929']],
    ["ما أول دولة استخدمت الورق في الكتابة بعد الصين؟","مصر",["اليونان","الهند","فارس"]],
    ["كم عدد أعضاء مجلس الأمن الدائمين؟","5",["7","10","15"]],
    ["ما أصغر دولة في العالم من حيث عدد السكان؟","الفاتيكان",["موناكو","سان مارينو","ليختنشتاين"]],
    ["من كتب رواية «مئة عام من العزلة»؟","غابرييل غارسيا ماركيز",["خورخي لويس بورخيس","ماريو فارغاس يوسا","إيزابيل الليندي"]],
    ['ما أصغر دولة في العالم مساحةً؟', 'الفاتيكان', ['موناكو', 'سان مارينو', 'ليختنشتاين']],
    ['في أي عام افتُتحت قناة السويس للملاحة؟', '1869', ['1859', '1882', '1914']],
    ['ما عاصمة أستراليا؟', 'كانبرا', ['سيدني', 'ملبورن', 'بيرث']],
    ['من هو أول رئيس لجمهورية مصر؟', 'محمد نجيب', ['جمال عبد الناصر', 'أنور السادات', 'حسني مبارك']],
    ["ما أكبر محيط من حيث العمق المتوسط؟","المحيط الهادئ",["المحيط الأطلسي","المحيط الهندي","المحيط المتجمد الشمالي"]],
    ["في أي عام سقط جدار برلين؟","1989",["1991","1985","1979"]],
    ["ما أطول سلسلة جبال برية في العالم؟","جبال الأنديز",["جبال الهيمالايا","جبال روكي","جبال الألب"]],
    ["من أول رئيس وزراء لبريطانيا؟","روبرت والبول",["ونستون تشرشل","وليم بت","بنجامين دزرائيلي"]]
  ] },
  science: { name: 'علوم', icon: '🔬', q: [
    ['ما الرمز الكيميائي للماء؟', 'H2O', ['CO2', 'O2', 'NaCl']],
    ['ما الكوكب الذي يُسمّى الكوكب الأحمر؟', 'المريخ', ['الزهرة', 'عطارد', 'المشتري']],
    ['كم عدد أرجل العنكبوت؟', '8', ['6', '10', '4']],
    ['الشمس هي؟', 'نجم', ['كوكب', 'قمر', 'مذنّب']],
    ["ما وحدة قياس شدة التيار الكهربائي؟","الأمبير",["الفولت","الأوم","الواط"]],
    ["ما الغاز الذي يشكل معظم الغلاف الجوي؟","النيتروجين",["الأكسجين","الأرجون","ثاني أكسيد الكربون"]],
    ["كم عدد الكروموسومات في خلية الإنسان؟","46",["23","44","48"]],
    ["ما أخف عنصر في الكون؟","الهيدروجين",["الهيليوم","الليثيوم","الأكسجين"]],
    ['ما الغاز الذي يحتاجه الإنسان للتنفس؟', 'الأكسجين', ['النيتروجين', 'ثاني أكسيد الكربون', 'الهيدروجين']],
    ['ما الرمز الكيميائي للذهب؟', 'Au', ['Ag', 'Fe', 'Gd']],
    ['كم عدد عظام جسم الإنسان البالغ؟', '206', ['150', '250', '300']],
    ['ما أسرع حيوان بري؟', 'الفهد', ['الأسد', 'الحصان', 'الغزال']],
    ["ما اسم العملية التي تحول بها النباتات ضوء الشمس إلى طاقة؟","البناء الضوئي",["التنفس الخلوي","النتح","التخمر"]],
    ["ما أقوى عضلة في جسم الإنسان بالنسبة لحجمها؟","عضلة الفك",["عضلة القلب","عضلة الفخذ","عضلة اللسان"]],
    ["ما الصيغة الكيميائية لملح الطعام؟","NaCl",["KCl","CaCO3","NaOH"]],
    ["كم تبلغ سرعة الضوء في الفراغ تقريبًا؟","300 ألف كم/ثانية",["150 ألف كم/ثانية","1000 كم/ثانية","30 ألف كم/ثانية"]],
    ['كم تبلغ سرعة الضوء تقريبًا؟', '300,000 كم/ث', ['150,000 كم/ث', '30,000 كم/ث', '3,000,000 كم/ث']],
    ['ما العنصر الأكثر وفرة في القشرة الأرضية؟', 'الأكسجين', ['السيليكون', 'الحديد', 'الألمنيوم']],
    ['ما العدد الذري للكربون؟', '6', ['8', '12', '14']],
    ['ما أخف عنصر في الجدول الدوري؟', 'الهيدروجين', ['الهيليوم', 'الليثيوم', 'الأكسجين']],
    ["ما الطبقة الخارجية الصلبة للأرض؟","القشرة الأرضية",["الوشاح","النواة الخارجية","النواة الداخلية"]],
    ["من وضع نظرية النسبية العامة؟","ألبرت أينشتاين",["إسحاق نيوتن","نيكولا تسلا","ماكس بلانك"]],
    ["ما أصغر وحدة بنائية للحياة؟","الخلية",["الجزيء","الذرة","النسيج"]],
    ["ما اسم أول قمر صناعي أطلقه الإنسان؟","سبوتنيك 1",["أبولو 11","فوياجر 1","إكسبلورر 1"]]
  ] },
  geo: { name: 'جغرافيا', icon: '🗺️', q: [
    ['ما عاصمة المملكة العربية السعودية؟', 'الرياض', ['جدة', 'مكة المكرمة', 'الدمام']],
    ['ما عاصمة فرنسا؟', 'باريس', ['ليون', 'مرسيليا', 'بروكسل']],
    ['في أي قارة تقع معظم أراضي مصر؟', 'أفريقيا', ['آسيا', 'أوروبا', 'أمريكا']],
    ['ما عاصمة اليابان؟', 'طوكيو', ['كيوتو', 'أوساكا', 'سيول']],
    ["ما عاصمة إيطاليا؟","روما",["ميلانو","نابولي","البندقية"]],
    ["ما عاصمة ألمانيا؟","برلين",["ميونخ","هامبورغ","فرانكفورت"]],
    ["في أي قارة تقع الأرجنتين؟","أمريكا الجنوبية",["أمريكا الشمالية","أفريقيا","أوروبا"]],
    ["ما البحر الذي يطل عليه ساحل مصر الشمالي؟","البحر المتوسط",["البحر الأحمر","بحر قزوين","البحر الأسود"]],
    ['ما أكبر دولة في العالم مساحةً؟', 'روسيا', ['كندا', 'الصين', 'الولايات المتحدة']],
    ['ما عاصمة تركيا؟', 'أنقرة', ['إسطنبول', 'إزمير', 'بورصة']],
    ['ما عاصمة المغرب؟', 'الرباط', ['الدار البيضاء', 'مراكش', 'فاس']],
    ['ما أعلى قمة جبلية في العالم؟', 'إفرست', ['كي 2', 'كليمنجارو', 'مون بلان']],
    ["ما عاصمة نيوزيلندا؟","ويلينغتون",["أوكلاند","كرايستشيرش","هاميلتون"]],
    ["ما أطول نهر في أمريكا الجنوبية؟","الأمازون",["بارانا","أورينوكو","ساو فرانسيسكو"]],
    ["ما أكبر جزيرة في العالم؟","غرينلاند",["مدغشقر","بورنيو","سومطرة"]],
    ["ما الدولة التي سُميت نسبة إلى خط الاستواء؟","الإكوادور",["كولومبيا","البرازيل","كينيا"]],
    ['ما عاصمة كندا؟', 'أوتاوا', ['تورنتو', 'فانكوفر', 'مونتريال']],
    ['ما أكبر دولة عربية من حيث المساحة؟', 'الجزائر', ['السعودية', 'السودان', 'ليبيا']],
    ['ما عاصمة البرازيل؟', 'برازيليا', ['ريو دي جانيرو', 'ساو باولو', 'سلفادور']],
    ['ما أعمق بحيرة في العالم؟', 'بحيرة بايكال', ['بحيرة فيكتوريا', 'بحيرة سوبيريور', 'بحيرة تنجانيقا']],
    ["ما عاصمة كازاخستان؟","أستانا",["ألماتي","طشقند","بيشكك"]],
    ["ما أصغر دولة عربية من حيث المساحة؟","البحرين",["قطر","الكويت","لبنان"]],
    ["ما المضيق الذي يربط البحر الأحمر بخليج عدن؟","باب المندب",["مضيق هرمز","مضيق جبل طارق","مضيق ملقا"]],
    ["ما الدولة الأكبر سكانًا في أفريقيا؟","نيجيريا",["مصر","إثيوبيا","الكونغو الديمقراطية"]]
  ] },
  sports: { name: 'رياضة', icon: '⚽', q: [
    ['كم عدد لاعبي فريق كرة القدم داخل الملعب؟', '11', ['9', '10', '12']],
    ['كل كم سنة تُقام بطولة كأس العالم لكرة القدم؟', '4 سنوات', ['سنتين', '3 سنوات', '5 سنوات']],
    ['كم مدة مباراة كرة القدم الأصلية؟', '90 دقيقة', ['60 دقيقة', '80 دقيقة', '100 دقيقة']],
    ['في أي رياضة تُستخدم المضرب والشبكة وكرة صفراء؟', 'التنس', ['الاسكواش', 'الريشة الطائرة', 'تنس الطاولة']],
    ["كم عدد لاعبي فريق كرة اليد داخل الملعب؟","7",["6","5","8"]],
    ["في أي دولة أقيمت أولمبياد 2016؟","البرازيل",["الصين","بريطانيا","روسيا"]],
    ["كم مرة فازت البرازيل بكأس العالم حتى 2022؟","5",["4","6","3"]],
    ["من أكثر لاعب سجل أهدافًا في تاريخ الدوري الإنجليزي الممتاز؟","آلان شيرر",["هاري كين","واين روني","سيرخيو أغويرو"]],
    ['أي دولة فازت بكأس العالم 2022؟', 'الأرجنتين', ['فرنسا', 'البرازيل', 'كرواتيا']],
    ['أي دولة استضافت كأس العالم 2018؟', 'روسيا', ['ألمانيا', 'البرازيل', 'قطر']],
    ['كم عدد الحلقات في شعار الأولمبياد؟', '5', ['4', '6', '7']],
    ['أي نادٍ يُلقّب بـ«الملكي»؟', 'ريال مدريد', ['برشلونة', 'أتلتيكو مدريد', 'فالنسيا']],
    ["ما طول سباق الماراثون تقريبًا؟","42 كم",["26 كم","50 كم","38 كم"]],
    ["في أي رياضة يستخدم مصطلح «الضربة القاضية»؟","الملاكمة",["الجودو","المصارعة","الكاراتيه"]],
    ["من أول لاعب كسر حاجز 10 ثوانٍ في سباق 100 متر رسميًا؟","جيم هاينز",["يوسين بولت","كارل لويس","جيسي أوينز"]],
    ["كم عدد لاعبي فريق كرة الطائرة داخل الملعب؟","6",["5","7","8"]],
    ['من هو الهداف التاريخي لكأس العالم؟', 'ميروسلاف كلوزه', ['ليونيل ميسي', 'بيليه', 'رونالدو']],
    ['أي دولة فازت بأول كأس عالم عام 1930؟', 'الأوروغواي', ['البرازيل', 'الأرجنتين', 'إيطاليا']],
    ['أي دولة فازت بأكبر عدد من بطولات كأس العالم؟', 'البرازيل', ['ألمانيا', 'إيطاليا', 'الأرجنتين']],
    ['في أي عام أُقيمت أول دورة ألعاب أولمبية حديثة؟', '1896', ['1900', '1912', '1924']],
    ["ما الدولة الأكثر فوزًا بميداليات الألعاب الأولمبية عبر التاريخ؟","أمريكا",["روسيا","ألمانيا","الصين"]],
    ["من فاز بكأس العالم 1938؟","إيطاليا",["المجر","البرازيل","تشيكوسلوفاكيا"]],
    ["كم دقيقة مدة مباراة كرة السلة مقسمة على أربعة أرباع في الدوري الأمريكي NBA؟","48",["40","44","36"]],
    ["من أكثر سائق فاز ببطولة العالم للفورمولا 1 بالتساوي مع هاميلتون؟","مايكل شوماخر",["آيرتون سينا","سيباستيان فيتل","ألان بروست"]]
  ] },
};
const KEYS = Object.keys(T);
const L = ['أ', 'ب', 'ج', 'د'];

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS trivia_games (
        id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, user_id TEXT, topic TEXT,
        qs JSONB, ords JSONB, step INTEGER DEFAULT 0, lifeline BOOLEAN DEFAULT TRUE, hidden JSONB DEFAULT '[]',
        status TEXT DEFAULT 'open', base INTEGER DEFAULT 10, secs INTEGER DEFAULT 45, deadline TIMESTAMPTZ,
        paid INTEGER DEFAULT 0, day TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const cairoDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const shuffle = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const prize = (g, step) => g.base * MULT[step];
const safeAmount = (g, step) => { let s = 0; for (const k of SAFE) if (step > k) s = prize(g, k); return s; }; // step = السؤال اللي غلط فيه (0-based)
const colorOf = (c) => (/^#[0-9a-f]{6}$/i.test(c?.color || '') ? parseInt(c.color.slice(1), 16) : 0xf5b301);

// الأسئلة بتتسحب من «ديك» السيرفر لكل (موضوع، مستوى): مفيش سؤال بييجي مرتين في
// نفس السيرفر قبل ما بنك المستوى يخلص كله، وبعدها بتبدأ دورة جديدة (gameDeck).
const TIER_N = 8; // عدد أسئلة كل مستوى داخل كل موضوع
async function pickQuestions(topic, guildId) {
  const scope = KEYS.includes(topic) ? topic : 'mixed';
  const topics = scope === 'mixed' ? KEYS : [scope];
  const qs = [];
  for (let tier = 0; tier < 3; tier++) {
    const pool = [];
    for (const k of topics) for (let n = 0; n < TIER_N; n++) pool.push(`${k}:${tier * TIER_N + n}`);
    const picked = await deck.drawMany(guildId, `trivia:${scope}:${tier}`, pool, 3);
    qs.push(...picked.map((s) => { const [k, n] = s.split(':'); return [k, Number(n)]; }));
  }
  return qs; // [[topicKey, idx] x9]
}

function ladder(g) {
  return MULT.map((_, s) => `${s === g.step ? '▶️' : s < g.step ? '✅' : '▫️'} ${s + 1}. ${prize(g, s)} 🪙${SAFE.includes(s) ? ' 🔒' : ''}`).reverse().join('\n');
}

function view(g, c, final) {
  const [tk, qi] = g.qs[Math.min(g.step, 8)];
  const q = T[tk].q[qi];
  const ord = g.ords[Math.min(g.step, 8)];
  const opts = ord.map((o) => (o === 0 ? q[1] : q[2][o - 1]));
  const hid = new Set(g.hidden || []);
  const tier = ['سهل', 'متوسط', 'صعب'][Math.floor(Math.min(g.step, 8) / 3)];
  let desc;
  if (final) desc = final;
  else desc = `**${q[0]}**\n\n${opts.map((o, i) => (hid.has(i) ? `~~${L[i]}. ${o}~~` : `**${L[i]}.** ${o}`)).join('\n')}\n\n⏱️ <t:${Math.floor(new Date(g.deadline).getTime() / 1000)}:R> · مستوى ${tier} · جايزة السؤال **${prize(g, g.step)}** 🪙`;
  const e = embed(desc, `${T[g.topic]?.icon || '🎯'} ${g.topic === 'mixed' ? 'منوّعات' : T[g.topic].name} · لاعب: ${g.name || ''}`).setColor(colorOf(c));
  if (!final) e.addFields({ name: 'السلّم', value: ladder(g).slice(0, 1000), inline: false });
  const rows = [];
  if (!final) {
    rows.push(new ActionRowBuilder().addComponents(opts.map((_, i) => new ButtonBuilder().setCustomId(`tv:${g.id}:${g.step}:a${i}`).setLabel(L[i]).setStyle(ButtonStyle.Primary).setDisabled(hid.has(i)))));
    const r2 = [new ButtonBuilder().setCustomId(`tv:${g.id}:${g.step}:ff`).setLabel('50:50').setEmoji('✂️').setStyle(ButtonStyle.Secondary).setDisabled(!g.lifeline)];
    if (g.step > 0) r2.push(new ButtonBuilder().setCustomId(`tv:${g.id}:${g.step}:out`).setLabel(`انسحب بـ ${prize(g, g.step - 1)}`).setEmoji('💰').setStyle(ButtonStyle.Success));
    rows.push(new ActionRowBuilder().addComponents(r2));
  }
  return { embeds: [e], components: rows, allowedMentions: { parse: [] } };
}

async function pay(g, amt) {
  if (amt > 0) await db.q('INSERT INTO users(guild_id,user_id,balance) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET balance=users.balance+$3', [g.guild_id, g.user_id, amt]);
  await db.q('UPDATE trivia_games SET paid=$2 WHERE id=$1', [g.id, amt]);
}

// ينهي اللعبة مرة واحدة فقط (ذرّي) ويدفع
async function finish(id, status, amtFn) {
  const { rows: [g] } = await db.q("UPDATE trivia_games SET status=$2 WHERE id=$1 AND status='open' RETURNING *", [id, status]);
  if (!g) return null;
  const amt = amtFn(g);
  await pay(g, amt);
  return { g, amt };
}

async function start(i) {
  await init();
  const c = await cfg.get(i.guild.id, 'trivia');
  if (!c.enabled) return i.reply({ embeds: [embed('لعبة الأسئلة مش مفعّلة في السيرفر ده.')], flags: EPH });
  if (!(await access.ok(i.guild.id, 'trivia').catch(() => true))) return i.reply({ embeds: [embed('الخدمة دي متاحة للمشتركين بس.')], flags: EPH });
  if (c.channel && i.channelId !== c.channel) return i.reply({ embeds: [embed(`اللعبة بتتلعب في <#${c.channel}> بس.`)], flags: EPH });
  const day = cairoDay();
  const max = Math.max(1, Math.min(50, Number(c.max_plays) || 3));
  const { rows: act } = await db.q("SELECT 1 FROM trivia_games WHERE guild_id=$1 AND user_id=$2 AND status='open'", [i.guild.id, i.user.id]);
  if (act.length) return i.reply({ embeds: [embed('عندك لعبة شغالة بالفعل، كمّلها الأول.')], flags: EPH });
  const { rows: [pl] } = await db.q('SELECT COUNT(*)::int n FROM trivia_games WHERE guild_id=$1 AND user_id=$2 AND day=$3', [i.guild.id, i.user.id, day]);
  if (pl.n >= max) return i.reply({ embeds: [embed(`خلّصت عدد المحاولات النهاردة (${max}). ارجع بكرة 🙂`)], flags: EPH });
  const topic = i.options.getString('topic') || 'mixed';
  const qs = await pickQuestions(topic, i.guild.id);
  const ords = qs.map(() => shuffle([0, 1, 2, 3]));
  const base = Math.max(1, Math.min(10000, Number(c.base_reward) || 10));
  const secs = Math.max(15, Math.min(180, Number(c.question_seconds) || 45));
  const { rows: [g] } = await db.q(`INSERT INTO trivia_games(guild_id,channel_id,user_id,topic,qs,ords,base,secs,deadline,day)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,NOW()+make_interval(secs => $8::int),$9) RETURNING *`, [i.guild.id, i.channelId, i.user.id, KEYS.includes(topic) ? topic : 'mixed', JSON.stringify(qs), JSON.stringify(ords), base, secs, day]);
  g.name = i.member?.displayName || i.user.username;
  const msg = await i.reply({ ...view(g, c), fetchReply: true });
  await db.q('UPDATE trivia_games SET message_id=$2 WHERE id=$1', [g.id, msg.id]);
}

async function onButton(i) {
  if (!i.isButton() || !i.customId.startsWith('tv:') || !i.guild) return;
  await init();
  const [, idStr, stepStr, act] = i.customId.split(':');
  const { rows: [g] } = await db.q('SELECT * FROM trivia_games WHERE id=$1 AND guild_id=$2', [Number(idStr), i.guild.id]);
  if (!g || g.status !== 'open') return i.reply({ embeds: [embed('اللعبة دي خلصت.')], flags: EPH });
  if (i.user.id !== g.user_id) return i.reply({ embeds: [embed('دي لعبة حد تاني. ابدأ لعبتك بالأمر /trivia 🙂')], flags: EPH });
  if (Number(stepStr) !== g.step) return i.deferUpdate().catch(() => {}); // ضغطة قديمة/مكررة على سؤال سابق
  g.name = i.member?.displayName || i.user.username;
  const c = await cfg.get(i.guild.id, 'trivia').catch(() => ({}));
  if (Date.now() > new Date(g.deadline).getTime() + 1500) return expire(i.client, g.id);
  if (act === 'ff') {
    const ord = g.ords[g.step];
    const wrong = [1, 2, 3].map((o) => ord.indexOf(o));
    const hide = shuffle(wrong).slice(0, 2);
    const { rows: [u] } = await db.q("UPDATE trivia_games SET lifeline=FALSE, hidden=$3 WHERE id=$1 AND step=$2 AND lifeline AND status='open' RETURNING *", [g.id, g.step, JSON.stringify(hide)]);
    if (!u) return i.reply({ embeds: [embed('المساعدة اتستخدمت.')], flags: EPH });
    u.name = g.name;
    return i.update(view(u, c));
  }
  if (act === 'out') {
    if (g.step < 1) return i.reply({ embeds: [embed('جاوب على سؤال الأول.')], flags: EPH });
    const r = await finish(g.id, 'walked', (x) => prize(x, x.step - 1));
    if (!r) return i.reply({ embeds: [embed('اللعبة دي خلصت.')], flags: EPH });
    return i.update(view(r.g, c, `💰 انسحبت وكسبت **${r.amt}** عملة. برافو!`));
  }
  const k = Number(act.slice(1));
  if (!(act[0] === 'a' && k >= 0 && k < 4)) return;
  if ((g.hidden || []).includes(k)) return i.reply({ embeds: [embed('الاختيار ده اتشال.')], flags: EPH });
  const correct = g.ords[g.step][k] === 0;
  const [tk, qi] = g.qs[g.step];
  const right = T[tk].q[qi][1];
  if (!correct) {
    const r = await finish(g.id, 'lost', (x) => safeAmount(x, x.step));
    if (!r) return i.reply({ embeds: [embed('اللعبة دي خلصت.')], flags: EPH });
    return i.update(view(r.g, c, `❌ إجابة غلط. الصح: **${right}**\n${r.amt ? `خدت **${r.amt}** عملة من نقطة الأمان 🔒` : 'مفيش جايزة المرة دي. حاول تاني!'}`));
  }
  if (g.step >= 8) {
    const r = await finish(g.id, 'won', (x) => prize(x, 8));
    if (!r) return i.reply({ embeds: [embed('اللعبة دي خلصت.')], flags: EPH });
    return i.update(view(r.g, c, `🏆 مبروك! جاوبت على الـ9 أسئلة وكسبت **${r.amt}** عملة!`));
  }
  const { rows: [n] } = await db.q("UPDATE trivia_games SET step=step+1, hidden='[]', deadline=NOW()+make_interval(secs => secs) WHERE id=$1 AND step=$2 AND status='open' RETURNING *", [g.id, g.step]);
  if (!n) return i.reply({ embeds: [embed('اتسجلت إجابتك بالفعل.')], flags: EPH });
  n.name = g.name;
  return i.update(view(n, c));
}

async function expire(client, id) {
  const r = await finish(id, 'timeout', (x) => safeAmount(x, x.step));
  if (!r) return;
  const c = await cfg.get(r.g.guild_id, 'trivia').catch(() => ({}));
  const ch = client.channels.cache.get(r.g.channel_id);
  const msg = ch && r.g.message_id ? await ch.messages.fetch(r.g.message_id).catch(() => null) : null;
  const m = await ch?.guild?.members.fetch(r.g.user_id).catch(() => null);
  r.g.name = m?.displayName || '';
  if (msg) await msg.edit(view(r.g, c, `⏱️ خلص الوقت.\n${r.amt ? `خدت **${r.amt}** عملة من نقطة الأمان 🔒` : 'مفيش جايزة المرة دي.'}`)).catch(() => {});
}

async function tick(client) {
  await init();
  const { rows } = await db.q("SELECT id FROM trivia_games WHERE status='open' AND deadline < NOW() - INTERVAL '2 seconds'");
  for (const r of rows) await expire(client, r.id).catch((e) => console.error('[trivia]', e.message));
}

async function command(i) { return start(i).catch((e) => { console.error('[trivia]', e); return (i.replied || i.deferred ? i.followUp : i.reply).call(i, { embeds: [embed('حصل خطأ، جرب تاني.')], flags: EPH }).catch(() => {}); }); }

module.exports = [
  { name: Events.ClientReady, once: true, execute: (client) => { setInterval(() => tick(client).catch(() => {}), 60000).unref(); } },
  { name: Events.InteractionCreate, execute: onButton },
];
module.exports._t = { T, pickQuestions, safeAmount, prize, start, onButton, tick, init, view };
module.exports.cmds = [{
  category: '🎯 الأسئلة',
  data: new B().setName('trivia').setDescription('لعبة أسئلة بتصعب والجايزة عملات (من سيربح)').setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('topic').setDescription('الموضوع').addChoices({ name: 'منوّعات', value: 'mixed' }, ...KEYS.map((k) => ({ name: T[k].name, value: k })))),
  cooldown: 5,
  execute: command,
}];
