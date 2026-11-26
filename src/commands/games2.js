// ألعاب إضافية (/arcade): معلومات عامة، احسبها، كمّل المثل، كلمة السر، صح ولا خطأ
const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder } = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const db = require('../db');
const cfg = require('../config');
const { embed, err, EPH } = require('../utils');

const category = '🕹️ الألعاب';
const rnd = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const norm = (s) => String(s).toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const digits = (s) => String(s).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const lev = (a, b) => { const m = a.length, n = b.length; const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
let uid = 0; const nid = () => (++uid).toString(36) + Date.now().toString(36).slice(-4);

// ---- نقاط + بطاقة الفوز (نفس نظام الألعاب الأخرى) ----
async function award(guild, user) {
  const c = await cfg.get(guild.id, 'fun');
  const pts = Number(c.points_per_win) || 1;
  await db.q(`INSERT INTO game_points(guild_id,user_id,points) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET points=game_points.points+EXCLUDED.points`, [guild.id, user.id, pts]);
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
async function announce(channel, guild, user, title, extra = '') {
  const { c, pts } = await award(guild, user);
  const payload = { embeds: [embed(`🏆 ${user} كسب! (+${pts} نقطة)${extra}`, title)] };
  if (c.win_bg && /^https?:/.test(c.win_bg)) {
    try { payload.files = [{ attachment: await winCard(c.win_bg, user, c.show_username !== false), name: 'win.png' }]; payload.embeds[0].setImage('attachment://win.png'); } catch { /* */ }
  }
  return channel.send({ ...payload, allowedMentions: { parse: [] } });
}
const secsOf = async (guild, def) => { const c = await cfg.get(guild.id, 'fun'); return Math.min(120, Math.max(8, Number(c.arcade_time) || def)); };

const nw = (s) => String(s).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();
const TRIVIA = [
  ['ما عاصمة أستراليا؟', ['كانبرا', 'سيدني', 'ملبورن', 'بيرث'], 0], ['كم عدد أضلاع المسدس؟', ['5', '6', '7', '8'], 1],
  ['ما أكبر كوكب في المجموعة الشمسية؟', ['زحل', 'المشتري', 'نبتون', 'الأرض'], 1], ['ما أطول نهر في أفريقيا؟', ['الكونغو', 'النيجر', 'النيل', 'الزمبيزي'], 2],
  ['من رسم لوحة الموناليزا؟', ['فان جوخ', 'بيكاسو', 'ليوناردو دا فينشي', 'مايكل أنجلو'], 2], ['ما الغاز الذي يتنفسه الإنسان ليعيش؟', ['الأكسجين', 'النيتروجين', 'الهيليوم', 'الهيدروجين'], 0],
  ['كم عدد أيام السنة الكبيسة؟', ['364', '365', '366', '367'], 2], ['ما أكبر محيط في العالم؟', ['الأطلسي', 'الهندي', 'الهادي', 'المتجمد الشمالي'], 2],
  ['ما عاصمة اليابان؟', ['كيوتو', 'طوكيو', 'أوساكا', 'سول'], 1], ['ما الحيوان الأسرع في العالم على اليابسة؟', ['الأسد', 'الفهد', 'الحصان', 'النمر'], 1],
  ['كم عدد قارات العالم؟', ['5', '6', '7', '8'], 2], ['ما الرمز الكيميائي للذهب؟', ['Ag', 'Au', 'Gd', 'Go'], 1],
  ['في أي عام بدأت الحرب العالمية الثانية؟', ['1914', '1939', '1945', '1929'], 1], ['ما أصغر دولة في العالم مساحة؟', ['موناكو', 'الفاتيكان', 'مالطا', 'سان مارينو'], 1],
  ['ما لغة البرمجة التي رمزها الشعاري ثعبان؟', ['جافا', 'بايثون', 'روبي', 'سي'], 1], ['أي كوكب يعرف بالكوكب الأحمر؟', ['الزهرة', 'المريخ', 'عطارد', 'أورانوس'], 1],
  ['من مخترع المصباح الكهربائي؟', ['نيكولا تسلا', 'إديسون', 'نيوتن', 'أينشتاين'], 1], ['ما عدد لاعبي فريق كرة القدم داخل الملعب؟', ['9', '10', '11', '12'], 2],
  ['ما أعلى قمة جبل في العالم؟', ['كيه تو', 'إيفرست', 'كلمنجارو', 'مون بلان'], 1], ['ما عاصمة المغرب؟', ['الدار البيضاء', 'مراكش', 'الرباط', 'فاس'], 2],
  ['كم عدد ألوان قوس قزح؟', ['5', '6', '7', '8'], 2], ['أي عضو في الجسم يضخ الدم؟', ['الكبد', 'القلب', 'الرئة', 'الكلية'], 1],
  ['ما أكبر صحراء حارة في العالم؟', ['الصحراء الكبرى', 'غوبي', 'كالاهاري', 'الربع الخالي'], 0], ['من هو أول إنسان صعد إلى القمر؟', ['يوري جاجارين', 'نيل أرمسترونغ', 'باز ألدرين', 'جون غلين'], 1],
  ['ما العملة الرسمية لليابان؟', ['اليوان', 'الوون', 'الين', 'الدولار'], 2], ['كم ثانية في الساعة؟', ['360', '3600', '6000', '60'], 1],
  ['ما أكبر حيوان في العالم؟', ['الفيل', 'الحوت الأزرق', 'الزرافة', 'القرش'], 1], ['ما عاصمة تركيا؟', ['إسطنبول', 'أنقرة', 'إزمير', 'بورصة'], 1],
  ['ما المعدن السائل في درجة حرارة الغرفة؟', ['الحديد', 'الزئبق', 'النحاس', 'الألمنيوم'], 1], ['كم عدد حروف اللغة العربية؟', ['26', '28', '30', '32'], 1],
];
const PROVERBS = [
  ['اللي ملوش كبير', 'يشتري له كبير'], ['الصبر', 'مفتاح الفرج'], ['العجلة', 'من الشيطان'], ['اللي يخاف', 'من العفريت يطلع له'],
  ['مفيش دخان', 'من غير نار'], ['الجار', 'قبل الدار'], ['الطيور على أشكالها', 'تقع'], ['اللي اختشوا', 'ماتوا'],
  ['الباب اللي يجيلك منه الريح', 'سده واستريح'], ['القرد في عين أمه', 'غزال'], ['جحا', 'أولى بلحم ثوره'], ['اللي يزرع', 'يحصد'],
  ['العين', 'ما تعلاش على الحاجب'], ['اطلبوا العلم', 'ولو في الصين'], ['العلم في الصغر', 'كالنقش على الحجر'], ['اللي إيده في الميه', 'مش زي اللي إيده في النار'],
  ['إن كان حبيبك عسل', 'ما تلحسوش كله'], ['الصاحب', 'ساحب'], ['اضرب الحديد', 'وهو سخن'], ['اللي ما يعرفش', 'يقول عدس'],
  ['ضربني وبكى', 'سبقني واشتكى'], ['يا عم', 'الشاطر اللي يوصل'], ['الحاجة أم الاختراع', ''], ['اللي فات', 'مات'], ['كل تأخيرة', 'فيها خيرة'],
  ['رجل بتاكل', 'ورجل بتحفر'], ['الصديق وقت', 'الضيق'], ['خير الكلام', 'ما قل ودل'], ['من جد', 'وجد'], ['ما حك جلدك', 'مثل ظفرك'],
].filter((p) => p[1]);
const TF = [
  ['الشمس كوكب', false], ['القاهرة عاصمة مصر', true], ['الحوت سمكة', false], ['الماء يغلي عند 100 درجة مئوية', true], ['عدد أيام الأسبوع 8', false],
  ['الذهب أثقل من الحديد', true], ['الخفاش من الطيور', false], ['أكبر قارة في العالم هي آسيا', true], ['الإنسان له 3 كلى', false], ['القمر يدور حول الأرض', true],
  ['الأخطبوط له 8 أذرع', true], ['النعامة تستطيع الطيران', false], ['الصين تقع في أفريقيا', false], ['البرق أسرع من الصوت', false], ['الضوء أسرع من الصوت', true],
  ['الدلفين من الثدييات', true], ['عدد ألوان علم مصر 3', true], ['الزرافة أطول حيوان بري', true], ['البطريق يعيش في القطب الشمالي', false], ['الفراشة تبدأ حياتها يرقة', true],
  ['الكرة الأرضية مسطحة', false], ['الذهب يصدأ', false], ['الجبن يصنع من الحليب', true], ['الأرض تدور حول الشمس', true], ['العنكبوت من الحشرات', false],
  ['القلب يضخ الدم', true], ['القرش من الثدييات', false], ['اللغة العربية تكتب من اليمين لليسار', true], ['برج إيفل في إيطاليا', false], ['النيل يصب في البحر المتوسط', true],
  ['الكنغر يعيش في أستراليا', true], ['الطماطم نوع من الخضروات علميًا', false], ['العسل لا يفسد بسهولة', true], ['درجة تجمد الماء 10 درجات مئوية', false], ['الفيل يستطيع القفز', false],
  ['كوكب الزهرة أقرب كوكب للشمس', false], ['مصر بها أهرامات الجيزة', true], ['الإنسان يتنفس بالرئتين', true],
];
const WORDBANK0 = ['مدرسه', 'سياره', 'طائره', 'حاسوب', 'مكتبه', 'فنجان', 'برمجه', 'سفينه', 'مطبخ', 'حديقه', 'شباك', 'كتاب', 'قلعه', 'نافذه', 'صحراء', 'جزيره', 'بحيره', 'مدينه', 'قهوه', 'عصفور', 'دجاجه', 'تفاحه', 'برتقال', 'موزه', 'بطيخ', 'ثعلب', 'غزال', 'حصان', 'جمل', 'نمر', 'سمكه', 'فراشه', 'ساعه', 'مفتاح', 'شاشه', 'هاتف', 'لوحه', 'قلم', 'ممحاه', 'مسطره', 'دفتر', 'ملعب', 'مسرح', 'مطار', 'محطه', 'كهف', 'جبال', 'شلال', 'نجمه', 'قمر', 'شمس', 'غيمه', 'مطره', 'ثلج', 'عاصفه', 'كرسي', 'سرير', 'خزانه', 'مرآه', 'سجاده', 'وسادة', 'ستاره', 'حلوى', 'عسل', 'لبن', 'جبنه', 'خبز', 'سلطه', 'شوربه', 'عصير', 'شاي', 'تمر', 'زيتون', 'ملابس', 'قميص', 'حذاء', 'جورب', 'قبعه', 'نظاره', 'خاتم', 'سوار', 'عقد', 'طبيب', 'مهندس', 'معلم', 'شرطي', 'طيار', 'فلاح', 'تاجر', 'صياد', 'رسام', 'كاتب', 'لاعب', 'مدرب', 'بطل', 'فريق', 'هدف', 'كره', 'شبكه', 'موسم', 'ربيع', 'شتاء', 'خريف', 'صيف', 'صباح', 'مساء', 'ظهر', 'ليل', 'نهار', 'امير', 'ملك', 'وزير', 'قصر', 'سلطان', 'فارس', 'سيف', 'درع', 'قوس', 'سهم', 'صقر', 'نسر', 'حمامه', 'بجعه', 'طاووس', 'ببغاء', 'سلحفاه', 'ضفدع', 'تمساح', 'ثعبان', 'عقرب', 'نحله', 'نمله', 'ذبابه', 'بعوضه', 'عنكبوت'];
const WORDBANK = WORDBANK0.map(nw);
const WORDLE = WORDBANK.filter((w) => [...w].length === 5);
const HANG = WORDBANK.filter((w) => [...w].length >= 4 && [...w].length <= 7);

// ================= محرك الجولات المتتالية =================
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sessions = new Map(); // channelId -> { stop }
const cfgOf = async (guild) => cfg.get(guild.id, 'fun');
const timeOf = async (guild, def) => Math.min(120, Math.max(8, Number((await cfgOf(guild)).arcade_time) || def));
const wrongMsg = (m, text) => m.reply({ content: text, allowedMentions: { repliedUser: false } }).catch(() => {});

// جولة بالكتابة: judge(m) => 'WIN' | 'END' | نص رد | false (غلط) | null (تجاهل)
async function typedRound(channel, guild, { title, prompt, judge, reveal, def = 25, onSent, endText }) {
  const secs = await timeOf(guild, def);
  const msg = await channel.send({ embeds: [embed(`${prompt}\n\n⏱️ ${secs} ثانية`, title)] });
  if (onSent) onSent(msg);
  const last = new Map();
  return new Promise((resolve) => {
    const col = channel.createMessageCollector({ filter: (m) => !m.author.bot && m.content && m.content.length <= 60, time: secs * 1000 });
    let winner = null;
    col.on('collect', async (m) => {
      let r; try { r = await judge(m); } catch { r = null; }
      if (r === null || r === undefined) return;
      if (r === 'WIN') { winner = m.author; wrongMsg(m, '✅ صح!'); col.stop('win'); return; }
      if (r === 'END') { col.stop('end'); return; }
      const now = Date.now();
      if ((last.get(m.author.id) || 0) > now) return;
      last.set(m.author.id, now + 1500);
      wrongMsg(m, typeof r === 'string' ? r : '❌ غلط');
    });
    col.on('end', async (_c, reason) => {
      if (reason === 'win') { await announce(channel, guild, winner, title, reveal ? `\n${reveal()}` : '').catch(() => {}); return resolve(winner); }
      await channel.send({ embeds: [embed(reason === 'end' ? (endText ? endText() : '❌ خلصت المحاولات.') : `⌛ انتهى الوقت.${reveal ? `\n${reveal()}` : ''}`, title)] }).catch(() => {});
      resolve(null);
    });
  });
}

// جولة بأزرار: بتستنى أول إجابة صح
const BTN = new Map();
async function buttonRound(channel, guild, { title, prompt, options, correct, def = 20, reveal }) {
  const secs = await timeOf(guild, def); const id = nid();
  const rows = [new ActionRowBuilder().addComponents(options.map((o, k) => new ButtonBuilder().setCustomId(`g2:b:${id}:${k}`).setLabel(o.label.slice(0, 80)).setStyle(o.style || ButtonStyle.Secondary)))];
  if (options.some((o) => o.emoji)) rows[0].components.forEach((b, k) => { if (options[k].emoji) b.setEmoji(options[k].emoji); });
  const msg = await channel.send({ embeds: [embed(`${prompt}\n\n⏱️ ${secs} ثانية، محاولة واحدة لكل واحد`, title)], components: rows });
  return new Promise((resolve) => {
    const st = { correct, tried: new Set(), done: false, finish: null };
    const finish = async (winner, inter) => {
      if (st.done) return; st.done = true; BTN.delete(id); clearTimeout(tm);
      if (winner) { await inter.update({ components: [] }).catch(() => {}); inter.followUp({ content: '✅ صح!', flags: EPH }).catch(() => {}); await announce(channel, guild, winner, title, reveal ? `\n${reveal()}` : '').catch(() => {}); }
      else { await msg.edit({ components: [] }).catch(() => {}); await channel.send({ embeds: [embed(`⌛ انتهى الوقت.${reveal ? `\n${reveal()}` : ''}`, title)] }).catch(() => {}); }
      resolve(winner);
    };
    st.finish = finish; BTN.set(id, st);
    const tm = setTimeout(() => finish(null), secs * 1000); tm.unref?.();
  });
}

// ================= الألعاب (جولة واحدة لكل لعبة) =================
const G = {};

G.trivia = (ch, g) => {
  const [q, opts, ci] = rnd(TRIVIA);
  const order = shuffle(opts.map((o, k) => [o, k === ci])); const correct = order.findIndex((x) => x[1]);
  return buttonRound(ch, g, { title: '🧠 معلومات عامة', prompt: `**${q}**`, options: order.map((x) => ({ label: x[0] })), correct, def: 20, reveal: () => `الإجابة: **${order[correct][0]}**` });
};
G.truefalse = (ch, g) => {
  const [q, a] = rnd(TF);
  return buttonRound(ch, g, { title: '✅❌ صح ولا خطأ', prompt: `**${q}**`, options: [{ label: 'صح', emoji: '✅', style: ButtonStyle.Success }, { label: 'خطأ', emoji: '❌', style: ButtonStyle.Danger }], correct: a ? 0 : 1, def: 15, reveal: () => `الإجابة: **${a ? 'صح' : 'خطأ'}**` });
};

function mathQ() {
  const r = (a, b) => a + Math.floor(Math.random() * (b - a + 1)); const t = r(0, 3);
  if (t === 0) { const a = r(12, 99), b = r(12, 99); return [`${a} + ${b}`, a + b]; }
  if (t === 1) { const a = r(50, 150), b = r(11, 49); return [`${a} - ${b}`, a - b]; }
  if (t === 2) { const a = r(6, 19), b = r(6, 15), c = r(2, 40); return [`${a} × ${b} + ${c}`, a * b + c]; }
  const b = r(3, 12), q = r(4, 25), c = r(1, 30); return [`${b * q} ÷ ${b} + ${c}`, q + c];
}
G.math = (ch, g) => {
  const [q, a] = mathQ();
  return typedRound(ch, g, { title: '🧮 احسبها', prompt: `احسبها بسرعة:\n# ${q} = ؟`, reveal: () => `الإجابة: **${a}**`,
    judge: (m) => { const t = digits(m.content).trim().replace(/[,،]/g, ''); if (!/^-?\d+$/.test(t)) return null; return Number(t) === a ? 'WIN' : false; } });
};
G.proverb = (ch, g) => {
  const [a, b] = rnd(PROVERBS); const tb = norm(b);
  return typedRound(ch, g, { title: '📜 كمّل المثل', prompt: `كمّل المثل:\n# ${a} ...\nاكتب الباقي بس`, def: 30, reveal: () => `**${a} ${b}**`,
    judge: (m) => { const t = norm(m.content); if (!t) return null; return (t === tb || t === norm(a + ' ' + b) || lev(t, tb) <= Math.floor(tb.length / 6)) ? 'WIN' : false; } });
};

const FAMOUS = [
  ['لاعب مصري بيلعب في ليفربول ⚽🔴', ['محمد صلاح', 'صلاح']], ['أفضل لاعب أرجنتيني، رقمه 10 ⚽🇦🇷', ['ميسي', 'ليونيل ميسي']], ['لاعب برتغالي، صاحب هتاف SIUUU ⚽🇵🇹', ['رونالدو', 'كريستيانو رونالدو', 'كريستيانو']],
  ['كوكب الشرق 🎤🇪🇬', ['ام كلثوم', 'أم كلثوم']], ['الزعيم 🎭🇪🇬', ['عادل امام', 'عادل إمام']], ['العندليب الأسمر 🎶', ['عبد الحليم حافظ', 'عبد الحليم', 'عبدالحليم حافظ', 'عبدالحليم']],
  ['الهضبة 🎤🇪🇬', ['عمرو دياب']], ['الكينج 🎶🇪🇬', ['محمد منير', 'منير']], ['جارة القمر 🌙🎤', ['فيروز']],
  ['ملك البوب 🕺🧤', ['مايكل جاكسون', 'مايكل جاكسن']], ['مؤسس تسلا و سبيس إكس 🚀🚗', ['ايلون ماسك', 'إيلون ماسك', 'ماسك']], ['مؤسس مايكروسوفت 💻', ['بيل جيتس', 'بيل غيتس']],
  ['مؤسس شركة أبل 🍎📱', ['ستيف جوبز', 'ستيف جوبس']], ['صاحب نظرية النسبية 🧠⚛️', ['اينشتاين', 'أينشتاين', 'البرت اينشتاين']], ['أديب مصري حاصل على نوبل في الأدب 📚', ['نجيب محفوظ']],
  ['لاعب فرنسي شهير بسرعته، لعب في باريس سان جيرمان ⚽🇫🇷⚡', ['مبابي', 'كيليان مبابي']], ['لاعب برازيلي شهير بمهاراته، رقمه 10 في سان جيرمان والهلال ⚽🇧🇷', ['نيمار', 'نيمار جونيور']],
  ['الإمبراطور 🎬🇪🇬', ['احمد زكي', 'أحمد زكي']], ['صاحب أغنية "تملي معاك" 🎤', ['عمرو دياب']],
];
G.famous = (ch, g) => {
  const [clue, ans] = rnd(FAMOUS); const na = ans.map(norm);
  return typedRound(ch, g, { title: '🌟 من هو المشهور؟', prompt: `خمّن المشهور:\n# ${clue}`, def: 30, reveal: () => `هو **${ans[0]}**`,
    judge: (m) => { const t = norm(m.content); return t && na.some((x) => t === x || lev(t, x) <= Math.floor(x.length / 6)) ? 'WIN' : false; } });
};
const EMOJIQ = [['🦁👑', ['الاسد الملك', 'الأسد الملك', 'lion king']], ['🕷️🧑', ['سبايدرمان', 'سبيدرمان', 'spiderman', 'spider man']], ['🦇🧑', ['باتمان', 'batman']],
  ['🚢💔🧊', ['تيتانيك', 'titanic']], ['🧙‍♂️⚡👓', ['هاري بوتر', 'harry potter']], ['🐠🔍', ['البحث عن نيمو', 'نيمو', 'finding nemo']], ['🤠🚀🧸', ['توي ستوري', 'toy story']],
  ['🏴‍☠️🦜🌊', ['قراصنة الكاريبي', 'pirates of the caribbean']], ['🐼🥋', ['كونغ فو باندا', 'كونج فو باندا', 'kung fu panda']], ['🏠🎈👴', ['اب', 'up']], ['❄️👸⛄', ['ملكة الثلج', 'فروزن', 'frozen']],
  ['🦈🌊😱', ['الفك المفترس', 'jaws']], ['🧞‍♂️🪔', ['علاء الدين', 'aladdin']], ['🐘✈️', ['دامبو', 'dumbo']], ['🚗⚡🏁', ['كارز', 'cars', 'السيارات']]];
G.emoji = (ch, g) => {
  const [e, ans] = rnd(EMOJIQ); const na = ans.map(norm);
  return typedRound(ch, g, { title: '🎬 خمّن من الإيموجي', prompt: `إيه اسم الفيلم؟\n# ${e}`, def: 30, reveal: () => `الفيلم: **${ans[0]}**`,
    judge: (m) => { const t = norm(m.content); return t && na.some((x) => t === x || lev(t, x) <= Math.floor(x.length / 6)) ? 'WIN' : false; } });
};
const CAPS = [['مصر', ['القاهرة']], ['السعودية', ['الرياض']], ['الإمارات', ['ابوظبي', 'أبو ظبي', 'أبوظبي']], ['المغرب', ['الرباط']], ['الجزائر', ['الجزائر']], ['تونس', ['تونس']], ['ليبيا', ['طرابلس']],
  ['السودان', ['الخرطوم']], ['الأردن', ['عمان', 'عمّان']], ['لبنان', ['بيروت']], ['سوريا', ['دمشق']], ['العراق', ['بغداد']], ['الكويت', ['الكويت']], ['قطر', ['الدوحة', 'الدوحه']], ['عُمان', ['مسقط']],
  ['اليمن', ['صنعاء']], ['تركيا', ['انقرة', 'أنقرة']], ['فرنسا', ['باريس']], ['ألمانيا', ['برلين']], ['إيطاليا', ['روما']], ['إسبانيا', ['مدريد']], ['بريطانيا', ['لندن']], ['اليابان', ['طوكيو']],
  ['الصين', ['بكين']], ['الهند', ['نيودلهي', 'دلهي', 'نيو دلهي']], ['روسيا', ['موسكو']], ['البرازيل', ['برازيليا']], ['الأرجنتين', ['بوينس ايرس', 'بوينس آيرس']], ['كندا', ['اوتاوا', 'أوتاوا']],
  ['أستراليا', ['كانبرا']], ['أمريكا', ['واشنطن']], ['كوريا الجنوبية', ['سيول']], ['اليونان', ['اثينا', 'أثينا']], ['البرتغال', ['لشبونة']]];
G.capital = (ch, g) => {
  const [c, ans] = rnd(CAPS); const na = ans.map(norm);
  return typedRound(ch, g, { title: '🌍 خمّن العاصمة', prompt: `إيه عاصمة **${c}**؟`, def: 20, reveal: () => `العاصمة: **${ans[0]}**`, judge: (m) => { const t = norm(m.content); return t && na.some((x) => t === x || lev(t, x) <= (x.length > 5 ? 1 : 0)) ? 'WIN' : false; } });
};
const TR = [['apple', ['تفاحة', 'تفاح']], ['house', ['بيت', 'منزل', 'دار']], ['water', ['ماء', 'مياه', 'ميه', 'مية']], ['book', ['كتاب']], ['car', ['سيارة', 'عربية']], ['sun', ['شمس']], ['moon', ['قمر']], ['tree', ['شجرة']],
  ['door', ['باب']], ['window', ['شباك', 'نافذة']], ['friend', ['صديق', 'صاحب']], ['school', ['مدرسة']], ['teacher', ['معلم', 'مدرس', 'استاذ']], ['doctor', ['طبيب', 'دكتور']], ['bread', ['خبز', 'عيش']],
  ['milk', ['حليب', 'لبن']], ['cat', ['قطة', 'قط']], ['dog', ['كلب']], ['bird', ['طائر', 'عصفور']], ['fish', ['سمكة', 'سمك']], ['red', ['احمر', 'أحمر']], ['blue', ['ازرق', 'أزرق']], ['green', ['اخضر', 'أخضر']],
  ['big', ['كبير']], ['small', ['صغير']], ['fast', ['سريع']], ['night', ['ليل']], ['time', ['وقت']], ['love', ['حب']], ['king', ['ملك']]];
G.translate = (ch, g) => {
  const [w, ans] = rnd(TR); const na = ans.map(norm);
  return typedRound(ch, g, { title: '🔤 ترجم بسرعة', prompt: `معنى الكلمة بالعربي:\n# ${w}`, def: 15, reveal: () => `المعنى: **${ans[0]}**`, judge: (m) => { const t = norm(m.content); return t && na.includes(t) ? 'WIN' : false; } });
};
G.number = (ch, g) => {
  const n = 1 + Math.floor(Math.random() * 100); let tries = 0;
  return typedRound(ch, g, { title: '🔢 خمّن الرقم', prompt: 'اخترت رقم من **1 لـ 100**. اكتب تخمينك وهقولك أكبر ولا أصغر.', def: 60, reveal: () => `الرقم كان **${n}** (بعد ${tries} تخمين)`,
    judge: (m) => { const t = digits(m.content).trim(); if (!/^\d+$/.test(t)) return null; tries++; const v = Number(t); return v === n ? 'WIN' : v < n ? '⬆️ غلط، الرقم أكبر' : '⬇️ غلط، الرقم أصغر'; } });
};
G.hangman = (ch, g) => {
  const word = rnd(HANG); const guessed = new Set(); let wrong = 0; const MAX = 6; let msg = null;
  const shown = () => [...word].map((c) => (guessed.has(c) ? c : '＿')).join(' ');
  const stages = ['😀', '🙂', '😐', '😟', '😰', '😱', '💀'];
  const upd = () => msg?.edit({ embeds: [embed(`${stages[wrong]}  الكلمة: **${shown()}**\nالغلطات: ${wrong}/${MAX}${[...guessed].filter((c) => !word.includes(c)).length ? `\nحروف غلط: ${[...guessed].filter((c) => !word.includes(c)).join(' ')}` : ''}`, '🪢 الشنق')] }).catch(() => {});
  return typedRound(ch, g, { title: '🪢 الشنق', prompt: `خمّن الكلمة حرف حرف (أو الكلمة كلها)\n# ${shown()}\nكل غلطة بتقرّبك من الشنق (6 غلطات)`, def: 90, reveal: () => `الكلمة: **${word}**`, endText: () => `💀 خلصت المحاولات. الكلمة كانت **${word}**`,
    onSent: (m) => { msg = m; },
    judge: (m) => {
      const t = nw(m.content); if (!t) return null;
      if ([...t].length === 1) {
        if (guessed.has(t)) return 'الحرف ده اتجرب قبل كده.';
        guessed.add(t);
        if (word.includes(t)) { upd(); return [...word].every((c) => guessed.has(c)) ? 'WIN' : '✅ صح، الحرف موجود'; }
        wrong++; upd(); return wrong >= MAX ? 'END' : `❌ غلط، الحرف مش موجود (${wrong}/${MAX})`;
      }
      if (t === word) return 'WIN';
      if ([...t].length === [...word].length) { wrong++; upd(); return wrong >= MAX ? 'END' : `❌ غلط (${wrong}/${MAX})`; }
      return null;
    } });
};
const MEM = ['🍎', '🚗', '⭐', '🐱', '🌙', '🔥', '🎈', '🍕', '⚽', '🌸', '🐶', '🎵'];
G.memory = (ch, g) => {
  const seq = shuffle(MEM).slice(0, 4); const s = seq.join('');
  return typedRound(ch, g, { title: '🧠 تحدي الذاكرة', prompt: `احفظ الترتيب (هيختفي بعد 4 ثواني):\n# ${seq.join(' ')}`, def: 25, reveal: () => `الترتيب: ${seq.join(' ')}`,
    onSent: (m) => setTimeout(() => m.edit({ embeds: [embed('اكتب الإيموجي بنفس الترتيب (ممكن من غير مسافات).\n# ❓ ❓ ❓ ❓', '🧠 تحدي الذاكرة')] }).catch(() => {}), 4000).unref?.(),
    judge: (m) => { const t = m.content.replace(/\s/g, ''); if (!MEM.some((e) => t.includes(e))) return null; return t === s ? 'WIN' : false; } });
};
G.story = async (ch, g) => {
  const starts = ['في يوم من الأيام، كان فيه', 'الساعة كانت منتصف الليل لما سمعنا', 'فجأة ظهر قدامنا', 'قال لي صاحبي إنه شاف'];
  const parts = [rnd(starts)]; const secs = await timeOf(g, 60); let lastUser = null;
  const msg = await ch.send({ embeds: [embed(`كل واحد يكتب **كلمة واحدة** تكمل القصة (مش نفس الشخص مرتين ورا بعض).\n\n**${parts.join(' ')}**\n\n⏱️ ${secs} ثانية`, '📖 قصة جماعية')] });
  await new Promise((resolve) => {
    const col = ch.createMessageCollector({ filter: (m) => !m.author.bot && m.content && !/\s/.test(m.content.trim()) && m.content.length <= 20, time: secs * 1000 });
    col.on('collect', (m) => { if (m.author.id === lastUser) return wrongMsg(m, '⏳ استنى حد تاني يكمل'); lastUser = m.author.id; parts.push(m.content.trim()); m.react('✅').catch(() => {}); });
    col.on('end', resolve);
  });
  await ch.send({ embeds: [embed(`**${parts.join(' ')}**`, '📖 القصة اتكتبت')] }).catch(() => {});
  return parts.length > 1 ? 'story' : null;
};


// ================= أسئلة كروية =================
const FB = [
  ['مين فاز بكأس العالم 2022؟', ['الأرجنتين', 'فرنسا', 'كرواتيا', 'المغرب'], 0], ['مين فاز بكأس العالم 2018؟', ['كرواتيا', 'فرنسا', 'بلجيكا', 'إنجلترا'], 1],
  ['مين فاز بكأس العالم 2014؟', ['ألمانيا', 'الأرجنتين', 'هولندا', 'البرازيل'], 0], ['مين فاز بكأس العالم 2010؟', ['هولندا', 'إسبانيا', 'ألمانيا', 'أوروغواي'], 1],
  ['مين فاز بكأس العالم 2006؟', ['فرنسا', 'ألمانيا', 'إيطاليا', 'البرتغال'], 2], ['مين فاز بكأس العالم 2002؟', ['البرازيل', 'ألمانيا', 'تركيا', 'كوريا الجنوبية'], 0],
  ['أكتر منتخب فاز بكأس العالم؟', ['ألمانيا', 'إيطاليا', 'البرازيل', 'الأرجنتين'], 2], ['كأس العالم 2022 اتنظم في أي دولة؟', ['روسيا', 'قطر', 'البرازيل', 'جنوب أفريقيا'], 1],
  ['كأس العالم 2018 اتنظم في أي دولة؟', ['روسيا', 'ألمانيا', 'قطر', 'فرنسا'], 0], ['كأس العالم 2014 اتنظم في أي دولة؟', ['الأرجنتين', 'البرازيل', 'جنوب أفريقيا', 'ألمانيا'], 1],
  ['كأس العالم 2010 اتنظم في أي دولة؟', ['جنوب أفريقيا', 'مصر', 'المغرب', 'البرازيل'], 0], ['أول كأس عالم اتلعب سنة كام؟', ['1920', '1930', '1950', '1934'], 1],
  ['مين فاز بأول كأس عالم؟', ['البرازيل', 'الأرجنتين', 'أوروغواي', 'إيطاليا'], 2], ['إنجلترا فازت بكأس العالم سنة كام؟', ['1966', '1970', '1990', '1958'], 0],
  ['مين فاز بكأس العالم 1998؟', ['البرازيل', 'فرنسا', 'إيطاليا', 'ألمانيا'], 1], ['مين فاز بكأس العالم 1994؟', ['إيطاليا', 'البرازيل', 'السويد', 'ألمانيا'], 1],
  ['مين فاز بكأس العالم 1986 بقيادة مارادونا؟', ['الأرجنتين', 'ألمانيا', 'إنجلترا', 'بلجيكا'], 0], ['مين أكتر لاعب سجل أهداف في تاريخ كأس العالم؟', ['رونالدو الظاهرة', 'ميروسلاف كلوزه', 'بيليه', 'جيرد مولر'], 1],
  ['مين أكتر لاعب فاز بالكرة الذهبية؟', ['ميسي', 'رونالدو', 'بلاتيني', 'كرويف'], 0], ['مين فاز بالكرة الذهبية 2023؟', ['هالاند', 'ميسي', 'مبابي', 'بنزيما'], 1],
  ['مين فاز بالكرة الذهبية 2022؟', ['ميسي', 'مودريتش', 'بنزيما', 'ليفاندوفسكي'], 2], ['اللاعب الوحيد من الحراس اللي فاز بالكرة الذهبية؟', ['بوفون', 'ليف ياشين', 'كاسياس', 'نوير'], 1],
  ['مين أكتر نادي فاز بدوري أبطال أوروبا؟', ['برشلونة', 'ميلان', 'ريال مدريد', 'ليفربول'], 2], ['مين فاز بدوري أبطال أوروبا 2023؟', ['إنتر', 'مانشستر سيتي', 'ريال مدريد', 'باريس'], 1],
  ['مين فاز بدوري أبطال أوروبا 2022؟', ['ليفربول', 'ريال مدريد', 'تشيلسي', 'بايرن'], 1], ['مين فاز بدوري أبطال أوروبا 2021؟', ['تشيلسي', 'مانشستر سيتي', 'بايرن ميونخ', 'باريس'], 0],
  ['مين فاز بدوري أبطال أوروبا 2019؟', ['توتنهام', 'ليفربول', 'برشلونة', 'أياكس'], 1], ['"معجزة إسطنبول" 2005 كان فيها ليفربول قدام مين؟', ['ميلان', 'يوفنتوس', 'برشلونة', 'ريال مدريد'], 0],
  ['ليستر سيتي فاز بالدوري الإنجليزي في موسم؟', ['2015-16', '2012-13', '2017-18', '2019-20'], 0], ['أرسنال اشتهر بموسم "اللا هزيمة" في موسم؟', ['2003-04', '1998-99', '2007-08', '2010-11'], 0],
  ['مين أكتر لاعب سجل أهداف في تاريخ الدوري الإنجليزي؟', ['واين روني', 'آلان شيرر', 'هاري كين', 'تييري هنري'], 1], ['محمد صلاح بيلعب في أي نادي (من 2017)؟', ['تشيلسي', 'ليفربول', 'روما', 'أرسنال'], 1],
  ['محمد صلاح اتباع لليفربول من أي نادي؟', ['روما', 'فيورنتينا', 'تشيلسي', 'بازل'], 0], ['مصر شاركت في كأس العالم 2018 في أي دولة؟', ['قطر', 'روسيا', 'البرازيل', 'ألمانيا'], 1],
  ['كام مرة فازت مصر بكأس الأمم الأفريقية؟', ['5', '6', '7', '8'], 2], ['مصر فازت بالأمم الأفريقية 3 مرات ورا بعض في؟', ['2006-2008-2010', '1998-2000-2002', '2012-2014-2016', '1986-1988-1990'], 0],
  ['أكتر نادي فاز بدوري أبطال أفريقيا؟', ['الزمالك', 'الأهلي', 'الترجي', 'الوداد'], 1], ['الحارس عصام الحضري دخل التاريخ في كأس العالم 2018 كـ؟', ['أصغر لاعب', 'أكبر لاعب سنًا', 'أكتر حارس تصديات', 'أول حارس يسجل'], 1],
  ['مين لاعب الأهلي الأسطورة صاحب لقب "الماجيكو"؟', ['محمد أبو تريكة', 'محمد زيدان', 'عماد متعب', 'حسام غالي'], 0], ['ملعب "كامب نو" بتاع أي نادي؟', ['ريال مدريد', 'برشلونة', 'أتلتيكو مدريد', 'فالنسيا'], 1],
  ['ملعب "سانتياجو برنابيو" بتاع أي نادي؟', ['برشلونة', 'ريال مدريد', 'إشبيلية', 'فياريال'], 1], ['ملعب "أولد ترافورد" بتاع أي نادي؟', ['ليفربول', 'مانشستر سيتي', 'مانشستر يونايتد', 'إيفرتون'], 2],
  ['ملعب "أنفيلد" بتاع أي نادي؟', ['ليفربول', 'أرسنال', 'تشيلسي', 'وست هام'], 0], ['ملعب "أليانز أرينا" بتاع أي نادي؟', ['دورتموند', 'بايرن ميونخ', 'لايبزيج', 'ليفركوزن'], 1],
  ['ملعب "الاتحاد" (Etihad) بتاع أي نادي؟', ['مانشستر يونايتد', 'مانشستر سيتي', 'ليفربول', 'ليستر'], 1], ['ملعب "ستامفورد بريدج" بتاع أي نادي؟', ['تشيلسي', 'أرسنال', 'توتنهام', 'فولهام'], 0],
  ['ملعب "الإمارات" بتاع أي نادي؟', ['أرسنال', 'تشيلسي', 'وست هام', 'برينتفورد'], 0], ['ملعب "ماراكانا" الشهير في أي دولة؟', ['الأرجنتين', 'البرازيل', 'تشيلي', 'كولومبيا'], 1],
  ['نادي "السيدة العجوز" هو؟', ['ميلان', 'إنتر', 'يوفنتوس', 'روما'], 2], ['نادي "الشياطين الحمر" هو؟', ['ليفربول', 'مانشستر يونايتد', 'أرسنال', 'بايرن'], 1],
  ['نادي "المدفعجية" هو؟', ['أرسنال', 'تشيلسي', 'ويست هام', 'توتنهام'], 0], ['نادي "البلوغرانا" هو؟', ['ريال مدريد', 'برشلونة', 'فالنسيا', 'أتلتيكو'], 1],
  ['نادي "الميرنجي" هو؟', ['برشلونة', 'ريال مدريد', 'إشبيلية', 'ريال بيتيس'], 1], ['نادي "الروسونيري" هو؟', ['إنتر', 'ميلان', 'روما', 'نابولي'], 1],
  ['مين المدرب اللي قاد مانشستر يونايتد أطول فترة ونجاح؟', ['جوزيه مورينيو', 'السير أليكس فيرجسون', 'ديفيد مويس', 'لويس فان خال'], 1], ['مين مدرب أرسنال الشهير لمدة 22 سنة؟', ['أرسين فينجر', 'ميكيل أرتيتا', 'أوناي إيمري', 'جورج جراهام'], 0],
  ['مين المدرب اللي كسب ليفربول الدوري الإنجليزي 2020؟', ['كلوب', 'أنشيلوتي', 'رودجرز', 'بينيتيز'], 0], ['مين أكتر مدرب فاز بدوري أبطال أوروبا؟', ['جوارديولا', 'أنشيلوتي', 'مورينيو', 'فيرجسون'], 1],
  ['زيدان قاد ريال مدريد لـ 3 ألقاب أبطال أوروبا ورا بعض من؟', ['2016-2018', '2010-2012', '2004-2006', '2019-2021'], 0], ['"يد الله" لمارادونا كانت قدام مين في 1986؟', ['ألمانيا', 'إنجلترا', 'بلجيكا', 'إيطاليا'], 1],
  ['زيدان اتطرد في نهائي 2006 بعد نطحة لمين؟', ['بوفون', 'ماتيرازي', 'كانافارو', 'بيرلو'], 1], ['بيليه من أي دولة؟', ['الأرجنتين', 'البرازيل', 'أوروغواي', 'البرتغال'], 1],
  ['كام مرة فاز بيليه بكأس العالم؟', ['مرتين', '3 مرات', '4 مرات', 'مرة'], 1], ['ميسي مولود في أي دولة؟', ['إسبانيا', 'الأرجنتين', 'أوروغواي', 'تشيلي'], 1],
  ['كريستيانو رونالدو من أي دولة؟', ['إسبانيا', 'البرتغال', 'البرازيل', 'إيطاليا'], 1], ['هالاند من أي دولة؟', ['السويد', 'النرويج', 'الدنمارك', 'ألمانيا'], 1],
  ['مودريتش من أي دولة؟', ['صربيا', 'كرواتيا', 'سلوفينيا', 'البوسنة'], 1], ['دي بروين من أي دولة؟', ['هولندا', 'بلجيكا', 'ألمانيا', 'فرنسا'], 1],
  ['ساديو ماني من أي دولة؟', ['نيجيريا', 'السنغال', 'الكاميرون', 'مالي'], 1], ['سون هيونج مين من أي دولة؟', ['اليابان', 'كوريا الجنوبية', 'الصين', 'أستراليا'], 1],
  ['ليفاندوفسكي من أي دولة؟', ['بولندا', 'التشيك', 'ألمانيا', 'أوكرانيا'], 0], ['زلاتان إبراهيموفيتش من أي دولة؟', ['صربيا', 'السويد', 'كرواتيا', 'الدنمارك'], 1],
  ['مين هداف كأس العالم 2022؟', ['ميسي', 'مبابي', 'جيرو', 'ألفاريز'], 1], ['مين فاز بالكرة الذهبية لأحسن لاعب في كأس العالم 2022؟', ['مبابي', 'ميسي', 'مودريتش', 'دي ماريا'], 1],
  ['مين فاز بيورو 2024؟', ['إنجلترا', 'إسبانيا', 'فرنسا', 'ألمانيا'], 1], ['مين فاز بيورو 2020 (اتلعب 2021)؟', ['إنجلترا', 'إيطاليا', 'إسبانيا', 'بلجيكا'], 1],
  ['مين فاز بيورو 2016؟', ['فرنسا', 'البرتغال', 'ألمانيا', 'إيطاليا'], 1], ['اليونان فازت بيورو في سنة؟', ['2004', '2000', '2008', '1996'], 0],
  ['مين فاز بكوبا أمريكا 2021؟', ['البرازيل', 'الأرجنتين', 'أوروغواي', 'تشيلي'], 1], ['مين فاز بكأس العالم للأندية 2023؟', ['ريال مدريد', 'مانشستر سيتي', 'الأهلي', 'فلومينينسي'], 1],
  ['كام لاعب في الفريق جوه الملعب؟', ['10', '11', '12', '9'], 1], ['كام دقيقة وقت المباراة الأصلي؟', ['80', '90', '100', '120'], 1],
  ['الوقت الإضافي بيبقى كام دقيقة؟', ['15', '30', '20', '45'], 1], ['لو لاعب خد كارت أصفر تاني في نفس المباراة بيبقى؟', ['إنذار', 'كارت أحمر', 'ضربة جزاء', 'استبدال'], 1],
  ['تسجيل 3 أهداف في مباراة واحدة لنفس اللاعب اسمه؟', ['هاتريك', 'بوكر', 'دبل', 'سوبر'], 0], ['VAR معناها؟', ['حكم الفيديو المساعد', 'خط التسلل', 'حكم الراية', 'الكرة الذكية'], 0],
  ['ضربة الجزاء بتتنفذ من مسافة كام تقريبًا؟', ['9 متر', '11 متر', '16 متر', '20 متر'], 1], ['كام ضربة بتتنفذ لكل فريق في ركلات الترجيح الأساسية؟', ['3', '5', '7', '10'], 1],
  ['منتخب لونه الأساسي أصفر؟', ['البرازيل', 'إيطاليا', 'ألمانيا', 'إسبانيا'], 0], ['منتخب بيتلقب "الأزوري"؟', ['إيطاليا', 'فرنسا', 'أوروغواي', 'اليونان'], 0],
  ['منتخب بيتلقب "الماتادور" أو "الفيوريا روخا"؟', ['إسبانيا', 'البرتغال', 'المكسيك', 'تشيلي'], 0], ['منتخب لونه البرتقالي المشهور؟', ['هولندا', 'بلجيكا', 'سويسرا', 'السويد'], 0],
  ['منتخب المغرب وصل في كأس العالم 2022 لحد؟', ['دور الـ16', 'ربع النهائي', 'نصف النهائي', 'النهائي'], 2], ['أول منتخب أفريقي يوصل نصف نهائي كأس العالم؟', ['السنغال', 'المغرب', 'غانا', 'الكاميرون'], 1],
  ['مين لاعب برشلونة اللي سجل 91 هدف في سنة ميلادية واحدة (2012)؟', ['ميسي', 'سواريز', 'إنيستا', 'نيمار'], 0], ['نيمار بدأ مسيرته في أي نادي؟', ['سانتوس', 'فلامنجو', 'كورينثيانز', 'بالميراس'], 0],
  ['رقم قميص ميسي المشهور مع الأرجنتين؟', ['7', '10', '9', '11'], 1], ['رقم قميص رونالدو المشهور؟', ['7', '10', '9', '11'], 0],
  ['أكتر نادي فاز بالدوري الإيطالي؟', ['ميلان', 'إنتر', 'يوفنتوس', 'روما'], 2], ['أكتر نادي فاز بالدوري الألماني؟', ['دورتموند', 'بايرن ميونخ', 'هامبورج', 'شالكه'], 1],
  ['أكتر نادي فاز بالدوري الفرنسي؟', ['مارسيليا', 'باريس سان جيرمان', 'ليون', 'موناكو'], 1], ['أكتر نادي فاز بالدوري الإسباني؟', ['برشلونة', 'ريال مدريد', 'أتلتيكو', 'فالنسيا'], 1],
  ['أكتر نادي فاز بالدوري المصري؟', ['الزمالك', 'الأهلي', 'الإسماعيلي', 'المصري'], 1], ['الفيفا اتأسس في أي مدينة؟', ['زيورخ', 'باريس', 'لندن', 'روما'], 1],
];
G.football = (ch, g) => {
  const q = rnd(FB); const order = shuffle(q[1].map((o, k) => [o, k === q[2]])); const correct = order.findIndex((x) => x[1]);
  return buttonRound(ch, g, { title: '⚽ أسئلة كروية', prompt: `**${q[0]}**`, options: order.map((x) => ({ label: x[0] })), correct, def: 20, reveal: () => `الإجابة: **${order[correct][0]}**` });
};

// ================= كلمة السر (فردية، خاصة) =================
const WORDLE_STATE = new Map();
function wordleRows(st) {
  return st.guesses.map((g) => {
    const w = [...st.word], gg = [...g], res = Array(5).fill('⬛'), used = Array(5).fill(false);
    gg.forEach((ch, k) => { if (ch === w[k]) { res[k] = '🟩'; used[k] = true; } });
    gg.forEach((ch, k) => { if (res[k] === '🟩') return; const j = w.findIndex((x, n) => x === ch && !used[n]); if (j >= 0) { res[k] = '🟨'; used[j] = true; } });
    return `${gg.join(' ')}\n${res.join('')}`;
  }).join('\n\n');
}
const wBtn = (id) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`g2:w:${id}`).setLabel('خمّن').setEmoji('✏️').setStyle(ButtonStyle.Primary));
async function wordleStart(i) {
  const id = nid(); const st = { word: rnd(WORDLE), user: i.user, guesses: [], channel: i.channel, guild: i.guild, done: false };
  WORDLE_STATE.set(id, st); setTimeout(() => WORDLE_STATE.delete(id), 20 * 60000).unref();
  return i.reply({ embeds: [embed('خمّن كلمة من **5 حروف** في 6 محاولات.\n🟩 حرف صح في مكانه\n🟨 حرف موجود في مكان تاني\n⬛ مش موجود\n\nاضغط «خمّن» واكتب الكلمة.', '🔤 كلمة السر')], components: [wBtn(id)], flags: EPH });
}
async function wordleModal(i, id) {
  const st = WORDLE_STATE.get(id);
  if (!st) return i.reply({ embeds: [err('اللعبة انتهت، ابدأ واحدة جديدة.')], flags: EPH });
  if (st.user.id !== i.user.id) return i.reply({ embeds: [err('دي لعبة حد تاني.')], flags: EPH });
  return i.showModal(new ModalBuilder().setCustomId(`g2:wm:${id}`).setTitle('كلمة السر').addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('w').setLabel('كلمة من 5 حروف').setStyle(TextInputStyle.Short).setMinLength(5).setMaxLength(5).setRequired(true))));
}
async function wordleGuess(i, id) {
  const st = WORDLE_STATE.get(id);
  if (!st || st.done) return i.reply({ embeds: [err('اللعبة انتهت.')], flags: EPH });
  const g = nw(i.fields.getTextInputValue('w'));
  if ([...g].length !== 5) return i.reply({ embeds: [err('لازم 5 حروف.')], flags: EPH });
  st.guesses.push(g);
  const win = g === st.word, over = win || st.guesses.length >= 6;
  let head = win ? '✅ صح! الكلمة هي **' + st.word + '**' : `❌ غلط. المحاولة ${st.guesses.length}/6`;
  if (!win && over) head = `❌ غلط. خلصت المحاولات، الكلمة كانت **${st.word}**`;
  const again = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('g2:wn').setLabel('كلمة جديدة').setEmoji('🔁').setStyle(ButtonStyle.Success));
  const payload = { embeds: [embed(`${wordleRows(st)}\n\n${head}`, '🔤 كلمة السر')], components: [over ? again : wBtn(id)] };
  if (over) { st.done = true; WORDLE_STATE.delete(id); }
  if (i.isFromMessage()) await i.update(payload); else await i.reply({ ...payload, flags: EPH });
  if (win) await announce(st.channel, st.guild, i.user, '🔤 كلمة السر', `\nحلّها في ${st.guesses.length} محاولة.`);
}

// ================= حجر ورقة مقص =================
async function rps(i) {
  const row = new ActionRowBuilder().addComponents([['rock', 'حجر', '🪨'], ['paper', 'ورقة', '📄'], ['scissors', 'مقص', '✂️']].map(([k, l, e]) => new ButtonBuilder().setCustomId(`g2:r:${k}`).setLabel(l).setEmoji(e).setStyle(ButtonStyle.Primary)));
  return i.reply({ embeds: [embed('العب ضد البوت! اضغط اختيارك (تقدر تلعب أكتر من مرة، كل فوز بيدي نقاط).', '🪨📄✂️ حجر ورقة مقص')], components: [row] });
}
async function rpsClick(i, pick) {
  const names = { rock: '🪨 حجر', paper: '📄 ورقة', scissors: '✂️ مقص' }; const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
  const bot = rnd(['rock', 'paper', 'scissors']);
  const res = pick === bot ? '🤝 تعادل' : beats[pick] === bot ? '✅ صح، كسبت!' : '❌ غلط، البوت كسب';
  await i.reply({ embeds: [embed(`انت: ${names[pick]}\nالبوت: ${names[bot]}\n\n**${res}**`, '🪨📄✂️')], flags: EPH });
  if (beats[pick] === bot) await announce(i.channel, i.guild, i.user, '🪨📄✂️ حجر ورقة مقص', `\nضد البوت (${names[pick]} على ${names[bot]})`).catch(() => {});
}

// ================= مافيا =================
const MAFIA = new Map();
const ROLE = { mafia: '🔪 مافيا', doctor: '🩺 دكتور', detective: '🕵️ مخبر', citizen: '🙂 مواطن' };
const alive = (st) => [...st.players.values()].filter((p) => p.alive);
const mafiaCheck = (st) => { const a = alive(st); const m = a.filter((p) => p.role === 'mafia').length; if (!m) return 'citizens'; if (m >= a.length - m) return 'mafia'; return null; };
const mBtn = (id, k, label, emoji, style = ButtonStyle.Primary) => new ButtonBuilder().setCustomId(`g2:m:${k}:${id}`).setLabel(label).setEmoji(emoji).setStyle(style);
async function mafia(i) {
  const ch = i.channel, guild = i.guild, id = nid();
  const st = { players: new Map(), phase: 'lobby', night: {}, votes: new Map(), channel: ch, guild };
  MAFIA.set(id, st); st.players.set(i.user.id, { user: i.user, alive: true, role: null });
  await i.reply({ embeds: [embed(`🔪 **مافيا**\nاضغط انضم. لازم **4 لاعبين** على الأقل (الحد الأقصى 12).\nالأدوار سرية وبتظهر لك بزرار «دوري».\n\nالمنضمين: ${i.user}\n\n⏱️ 45 ثانية`, '🔪 لعبة المافيا')], components: [new ActionRowBuilder().addComponents(mBtn(id, 'j', 'انضم', '🙋', ButtonStyle.Success))] });
  const sent = await i.fetchReply().catch(() => null);
  await sleep(45000);
  if (st.players.size < 4) { MAFIA.delete(id); sent?.edit({ components: [] }).catch(() => {}); return ch.send({ embeds: [embed('❌ العدد مش كفاية (لازم 4 على الأقل). اتلغت اللعبة.', '🔪 المافيا')] }); }
  const list = shuffle([...st.players.values()]); const n = list.length; const mc = Math.max(1, Math.floor(n / 4));
  list.forEach((p, k) => { p.role = k < mc ? 'mafia' : k === mc && n >= 5 ? 'doctor' : k === mc + 1 && n >= 6 ? 'detective' : 'citizen'; });
  st.phase = 'play'; sent?.edit({ components: [] }).catch(() => {});
  await ch.send({ embeds: [embed(`🎭 اتوزعت الأدوار على **${n}** لاعبين (${mc} مافيا${n >= 5 ? '، دكتور' : ''}${n >= 6 ? '، مخبر' : ''}).\nاضغط «دوري» عشان تعرف دورك (بيظهر لك انت بس).`, '🔪 المافيا')], components: [new ActionRowBuilder().addComponents(mBtn(id, 'r', 'دوري', '🎭'))] });
  await sleep(15000);
  let round = 0, winner = null;
  while (!winner && round < 12) {
    round++; st.phase = 'night'; st.night = {};
    await ch.send({ embeds: [embed(`🌙 **الليل ${round}**: القرية نايمة. أصحاب الأدوار (مافيا، دكتور، مخبر) يضغطوا «إجراء الليل».\n⏱️ 35 ثانية`, '🌙 الليل')], components: [new ActionRowBuilder().addComponents(mBtn(id, 'n', 'إجراء الليل', '🌙'))] });
    await sleep(35000);
    const kill = st.night.kill, save = st.night.save; let txt;
    if (kill && kill !== save) { const v = st.players.get(kill); v.alive = false; txt = `☀️ الصبح... اتقتل ${v.user} 💀 (كان ${ROLE[v.role]})`; } else txt = '☀️ الصبح... محدش اتقتل الليلة!';
    await ch.send({ embeds: [embed(txt, '☀️ النهار')], allowedMentions: { parse: [] } });
    if ((winner = mafiaCheck(st))) break;
    st.phase = 'day'; st.votes = new Map();
    await ch.send({ embeds: [embed(`💬 نقاش 45 ثانية: مين المافيا؟\nالأحياء: ${alive(st).map((p) => p.user).join('، ')}`, '☀️ النقاش')], allowedMentions: { parse: [] } });
    await sleep(45000);
    await ch.send({ embeds: [embed('🗳️ وقت التصويت! اضغط «صوّت» واختار اللي هتطرده.\n⏱️ 30 ثانية', '🗳️ التصويت')], components: [new ActionRowBuilder().addComponents(mBtn(id, 'v', 'صوّت', '🗳️'))] });
    await sleep(30000);
    const tally = new Map(); st.votes.forEach((t) => tally.set(t, (tally.get(t) || 0) + 1));
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1]);
    if (!top.length || (top[1] && top[1][1] === top[0][1])) await ch.send({ embeds: [embed('🤷 تعادل أو مفيش أصوات، محدش اتطرد.', '🗳️ النتيجة')] });
    else { const v = st.players.get(top[0][0]); v.alive = false; await ch.send({ embeds: [embed(`⚖️ القرية طردت ${v.user} (${top[0][1]} صوت). كان **${ROLE[v.role]}**.`, '🗳️ النتيجة')], allowedMentions: { parse: [] } }); }
    winner = mafiaCheck(st);
  }
  MAFIA.delete(id);
  if (!winner) return ch.send({ embeds: [embed('⏹️ انتهت اللعبة من غير فائز (عدد جولات كبير).', '🔪 المافيا')] });
  const w = [...st.players.values()].filter((p) => (winner === 'mafia') === (p.role === 'mafia'));
  for (const p of w) await award(guild, p.user).catch(() => {});
  return ch.send({ embeds: [embed(`🏆 ${winner === 'mafia' ? '**المافيا** كسبت!' : '**القرية** كسبت!'}\nالفايزين (+نقاط): ${w.map((p) => p.user).join('، ')}\n\nالأدوار: ${[...st.players.values()].map((p) => `${p.user} ${ROLE[p.role]}`).join(' | ')}`, '🔪 نهاية المافيا')], allowedMentions: { parse: [] } });
}
async function mafiaBtn(i, k, id) {
  const st = MAFIA.get(id); if (!st) return i.reply({ embeds: [err('اللعبة خلصت.')], flags: EPH });
  if (k === 'j') {
    if (st.phase !== 'lobby') return i.reply({ embeds: [err('اللعبة بدأت.')], flags: EPH });
    if (st.players.size >= 12) return i.reply({ embeds: [err('العدد اكتمل.')], flags: EPH });
    st.players.set(i.user.id, { user: i.user, alive: true, role: null });
    return i.update({ embeds: [embed(`🔪 **مافيا**\nاضغط انضم. لازم **4 لاعبين** على الأقل.\n\nالمنضمين (${st.players.size}): ${[...st.players.values()].map((p) => p.user).join('، ')}`, '🔪 لعبة المافيا')], allowedMentions: { parse: [] } });
  }
  const me = st.players.get(i.user.id);
  if (!me) return i.reply({ embeds: [err('انت مش في اللعبة.')], flags: EPH });
  if (k === 'r') { const mates = me.role === 'mafia' ? `\nزمايلك: ${[...st.players.values()].filter((p) => p.role === 'mafia' && p !== me).map((p) => p.user.username).join('، ') || 'مفيش'}` : ''; return i.reply({ embeds: [embed(`دورك: **${ROLE[me.role]}**${mates}`, '🎭 دورك')], flags: EPH }); }
  if (!me.alive) return i.reply({ embeds: [err('انت مت 💀')], flags: EPH });
  const menu = (action, ph) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`g2:ms:${action}:${id}`).setPlaceholder(ph).addOptions(alive(st).filter((p) => !(action === 'kill' && p.role === 'mafia' && p !== me && false)).map((p) => ({ label: p.user.username.slice(0, 90), value: p.user.id }))));
  if (k === 'n') {
    if (st.phase !== 'night') return i.reply({ embeds: [err('مش وقت الليل.')], flags: EPH });
    if (me.role === 'mafia') return i.reply({ embeds: [embed('اختار ضحية الليلة:')], components: [menu('kill', 'مين تقتل؟')], flags: EPH });
    if (me.role === 'doctor') return i.reply({ embeds: [embed('اختار مين تحميه الليلة (ممكن نفسك):')], components: [menu('save', 'مين تحمي؟')], flags: EPH });
    if (me.role === 'detective') return i.reply({ embeds: [embed('اختار مين تكشفه:')], components: [menu('look', 'مين تكشف؟')], flags: EPH });
    return i.reply({ embeds: [embed('انت مواطن، نام 😴')], flags: EPH });
  }
  if (k === 'v') {
    if (st.phase !== 'day') return i.reply({ embeds: [err('مش وقت التصويت.')], flags: EPH });
    return i.reply({ embeds: [embed('اختار اللي هتطرده:')], components: [menu('vote', 'صوّت')], flags: EPH });
  }
}
async function mafiaSelect(i, action, id) {
  const st = MAFIA.get(id); if (!st) return i.reply({ embeds: [err('اللعبة خلصت.')], flags: EPH });
  const me = st.players.get(i.user.id); const t = i.values[0]; const tp = st.players.get(t);
  if (!me?.alive || !tp) return i.reply({ embeds: [err('مش متاح.')], flags: EPH });
  if (action === 'vote' && st.phase === 'day') { st.votes.set(i.user.id, t); return i.update({ embeds: [embed(`✅ صوّتت ضد ${tp.user.username}`)], components: [] }); }
  if (st.phase !== 'night') return i.update({ embeds: [err('الليل خلص.')], components: [] });
  if (action === 'kill' && me.role === 'mafia') st.night.kill = t;
  if (action === 'save' && me.role === 'doctor') st.night.save = t;
  if (action === 'look' && me.role === 'detective') return i.update({ embeds: [embed(`🕵️ ${tp.user.username}: **${tp.role === 'mafia' ? 'مافيا 🔪' : 'بريء 🙂'}**`)], components: [] });
  return i.update({ embeds: [embed(`✅ تم اختيار ${tp.user.username}`)], components: [] });
}

// ================= الجلسات المتتالية + الأمر =================
const SESSION_GAMES = { trivia: ['🧠 معلومات عامة'], math: ['🧮 احسبها'], proverb: ['📜 كمّل المثل'], famous: ['🌟 من هو المشهور؟'], emoji: ['🎬 خمّن من الإيموجي'], capital: ['🌍 خمّن العاصمة'], translate: ['🔤 ترجم بسرعة'], number: ['🔢 خمّن الرقم'], hangman: ['🪢 الشنق'], memory: ['🧠 تحدي الذاكرة'], truefalse: ['✅❌ صح ولا خطأ'], football: ['⚽ أسئلة كروية'], story: ['📖 قصة جماعية'] };
async function session(i, name) {
  const ch = i.channel;
  if (sessions.has(ch.id)) return i.reply({ embeds: [err('فيه لعبة شغالة في الروم ده. أوقفها بـ /arcade stop')], flags: EPH });
  const s = { stop: false }; sessions.set(ch.id, s);
  const c = await cfgOf(i.guild); const delay = Math.min(60, Math.max(2, Number(c.arcade_delay) || 5)); const maxIdle = Math.min(10, Math.max(1, Number(c.arcade_idle_stop) || 3));
  await i.reply({ embeds: [embed(`بدأت الجولات المتتالية: **${SESSION_GAMES[name][0]}**\nكل جولة بتبدأ بعد اللي قبلها لوحدها. للإيقاف: \`/arcade stop\``, '🎮 /arcade')] });
  let idle = 0, rounds = 0;
  try {
    while (!s.stop) {
      const r = await G[name](ch, i.guild).catch((e) => { console.error('[arcade]', name, e.message); return null; });
      rounds++;
      if (name === 'story') break;
      idle = r ? 0 : idle + 1;
      if (s.stop) break;
      if (idle >= maxIdle) { await ch.send({ embeds: [embed(`⏹️ اتوقفت اللعبة لأن محدش جاوب ${maxIdle} جولات ورا بعض. ابدأها تاني بـ /arcade ${name}`, '🎮 /arcade')] }).catch(() => {}); break; }
      await sleep(delay * 1000);
    }
  } finally { sessions.delete(ch.id); }
}

async function dispatch(i) {
  const cid = i.customId || ''; if (!cid.startsWith('g2:')) return;
  const [, kind, a, b] = cid.split(':');
  if (i.isButton()) {
    if (kind === 'w') return wordleModal(i, a);
    if (kind === 'wn') return wordleStart(i);
    if (kind === 'r') return rpsClick(i, a);
    if (kind === 'm') return mafiaBtn(i, a, b);
    if (kind === 'b') {
      const st = BTN.get(a);
      if (!st || st.done) return i.reply({ embeds: [err('الجولة خلصت.')], flags: EPH });
      if (st.tried.has(i.user.id)) return i.reply({ content: 'جاوبت قبل كده.', flags: EPH });
      st.tried.add(i.user.id);
      if (Number(b) !== st.correct) return i.reply({ content: '❌ غلط', flags: EPH });
      return st.finish(i.user, i);
    }
  } else if (i.isModalSubmit() && kind === 'wm') return wordleGuess(i, a);
  else if (i.isStringSelectMenu() && kind === 'ms') return mafiaSelect(i, a, b);
}

const NAMES = { trivia: 'أسئلة معلومات عامة (متتالية)', math: 'احسبها (سباق حساب متتالي)', proverb: 'كمّل المثل', famous: 'من هو المشهور؟', emoji: 'خمّن الفيلم من الإيموجي', capital: 'خمّن العاصمة', translate: 'ترجم بسرعة', number: 'خمّن الرقم من 1 لـ 100', hangman: 'الشنق', memory: 'تحدي الذاكرة', truefalse: 'صح ولا خطأ', football: 'أسئلة كروية (⚽ مجموعة كبيرة)', story: 'قصة جماعية' };
module.exports = [
  {
    category,
    data: (() => {
      let b = new B().setName('arcade').setDescription('ألعاب إضافية بجولات متتالية').setContexts(InteractionContextType.Guild);
      for (const [n, d] of Object.entries(NAMES)) b = b.addSubcommand((s) => s.setName(n).setDescription(d));
      return b.addSubcommand((s) => s.setName('wordle').setDescription('كلمة السر (وردل عربي)'))
        .addSubcommand((s) => s.setName('rps').setDescription('حجر ورقة مقص ضد البوت'))
        .addSubcommand((s) => s.setName('mafia').setDescription('لعبة المافيا الجماعية'))
        .addSubcommand((s) => s.setName('stop').setDescription('إيقاف الجولات المتتالية في الروم'));
    })(),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'stop') { const s = sessions.get(i.channel.id); if (!s) return i.reply({ embeds: [err('مفيش لعبة شغالة هنا.')], flags: EPH }); s.stop = true; return i.reply({ embeds: [embed('⏹️ هتتوقف بعد الجولة الحالية.', '🎮 /arcade')] }); }
      if (sub === 'wordle') return wordleStart(i);
      if (sub === 'rps') return rps(i);
      if (sub === 'mafia') return mafia(i);
      return session(i, sub);
    },
  },
];
module.exports.dispatch = dispatch;
