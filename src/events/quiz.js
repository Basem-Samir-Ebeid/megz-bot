// مسابقة دينية يومية: سؤال كل يوم بأزرار، والإجابة الصح بتدّي عملات الاقتصاد (الأول بيكسب الضعف).
// بتشتغل من خدمة «المسابقة الدينية اليومية» في الداشبورد (مقفولة افتراضيًا). ملف مستقل: src/events/quiz.js
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, EPH } = require('../utils');

const TZ = 'Africa/Cairo';
// [السؤال, الإجابة الصحيحة, [إجابات خاطئة x3]]
const Q = [
  ['كم عدد سور القرآن الكريم؟', '114', ['110', '120', '99']],
  ['ما أطول سورة في القرآن الكريم؟', 'البقرة', ['آل عمران', 'النساء', 'الأعراف']],
  ['ما أقصر سورة في القرآن الكريم؟', 'الكوثر', ['الإخلاص', 'العصر', 'النصر']],
  ['ما أول ما نزل من القرآن الكريم؟', 'سورة العلق (اقرأ)', ['سورة الفاتحة', 'سورة المدثر', 'سورة البقرة']],
  ['كم عدد أركان الإسلام؟', '5', ['4', '6', '7']],
  ['كم عدد أركان الإيمان؟', '6', ['5', '4', '7']],
  ['كم عدد الصلوات المفروضة في اليوم والليلة؟', '5', ['3', '4', '6']],
  ['كم عدد ركعات صلاة الفجر؟', 'ركعتان', ['3 ركعات', '4 ركعات', 'ركعة واحدة']],
  ['كم عدد ركعات صلاة المغرب؟', '3 ركعات', ['ركعتان', '4 ركعات', '5 ركعات']],
  ['في أي شهر نزل القرآن الكريم؟', 'رمضان', ['شعبان', 'محرّم', 'رجب']],
  ['في أي مدينة وُلد النبي محمد ﷺ؟', 'مكة المكرمة', ['المدينة المنورة', 'الطائف', 'القدس']],
  ['إلى أي مدينة هاجر النبي ﷺ؟', 'المدينة المنورة', ['الطائف', 'مكة', 'الحبشة']],
  ['ما اسم أم النبي ﷺ؟', 'آمنة بنت وهب', ['خديجة بنت خويلد', 'فاطمة بنت أسد', 'حليمة السعدية']],
  ['من هو أول الخلفاء الراشدين؟', 'أبو بكر الصديق', ['عمر بن الخطاب', 'عثمان بن عفان', 'علي بن أبي طالب']],
  ['من هو الخليفة الراشد الثاني؟', 'عمر بن الخطاب', ['أبو بكر الصديق', 'عثمان بن عفان', 'علي بن أبي طالب']],
  ['ما اسم الغزوة الكبرى التي وقعت في رمضان من السنة الثانية للهجرة؟', 'بدر', ['أُحد', 'الخندق', 'حنين']],
  ['من النبي الذي ابتلعه الحوت؟', 'يونس عليه السلام', ['موسى عليه السلام', 'نوح عليه السلام', 'أيوب عليه السلام']],
  ['من النبي الذي رفع قواعد الكعبة مع ابنه إسماعيل؟', 'إبراهيم عليه السلام', ['نوح عليه السلام', 'موسى عليه السلام', 'آدم عليه السلام']],
  ['من النبي الذي كلّمه الله تكليمًا؟', 'موسى عليه السلام', ['عيسى عليه السلام', 'إبراهيم عليه السلام', 'يوسف عليه السلام']],
  ['من النبي الذي ألان الله له الحديد؟', 'داود عليه السلام', ['سليمان عليه السلام', 'موسى عليه السلام', 'يوسف عليه السلام']],
  ['من النبي الذي سخّر الله له الريح؟', 'سليمان عليه السلام', ['داود عليه السلام', 'نوح عليه السلام', 'إدريس عليه السلام']],
  ['كم عدد أولي العزم من الرسل؟', '5', ['3', '7', '10']],
  ['من هو الملك الموكّل بالوحي؟', 'جبريل عليه السلام', ['ميكائيل عليه السلام', 'إسرافيل عليه السلام', 'مالك']],
  ['من هو الملك الموكّل بالنفخ في الصور؟', 'إسرافيل عليه السلام', ['جبريل عليه السلام', 'ميكائيل عليه السلام', 'عزرائيل']],
  ['على أي نبي أُنزل الإنجيل؟', 'عيسى عليه السلام', ['موسى عليه السلام', 'داود عليه السلام', 'إبراهيم عليه السلام']],
  ['على أي نبي أُنزلت التوراة؟', 'موسى عليه السلام', ['عيسى عليه السلام', 'داود عليه السلام', 'هارون عليه السلام']],
  ['على أي نبي أُنزل الزبور؟', 'داود عليه السلام', ['سليمان عليه السلام', 'موسى عليه السلام', 'عيسى عليه السلام']],
  ['في أي شهر هجري يكون الحج؟', 'ذو الحجة', ['رمضان', 'شوال', 'محرّم']],
  ['اليوم التاسع من ذي الحجة يُسمّى؟', 'يوم عرفة', ['يوم التروية', 'يوم النحر', 'يوم التشريق']],
  ['ما نسبة زكاة المال؟', '2.5%', ['5%', '10%', '20%']],
  ['ما اسم الغار الذي نزل فيه الوحي على النبي ﷺ لأول مرة؟', 'غار حراء', ['غار ثور', 'غار أُحد', 'غار النور']],
  ['ما اسم الغار الذي اختبأ فيه النبي ﷺ وأبو بكر أثناء الهجرة؟', 'غار ثور', ['غار حراء', 'غار أُحد', 'غار الطائف']],
  ['ما أول مسجد بُني في الإسلام؟', 'مسجد قباء', ['المسجد النبوي', 'المسجد الأقصى', 'مسجد القبلتين']],
  ['ما القبلة الأولى للمسلمين قبل الكعبة؟', 'بيت المقدس', ['المسجد النبوي', 'عرفة', 'جبل أُحد']],
  ['ما السورة التي لا تبدأ بالبسملة؟', 'التوبة', ['الأنفال', 'يونس', 'الكهف']],
  ['في أي سورة وردت آية الكرسي؟', 'البقرة', ['آل عمران', 'النساء', 'الأنعام']],
  ['أي سورة ثبت أنها تعدل ثلث القرآن؟', 'الإخلاص', ['الفاتحة', 'الكافرون', 'الناس']],
  ['من هي أول زوجات النبي ﷺ؟', 'خديجة بنت خويلد', ['عائشة بنت أبي بكر', 'حفصة بنت عمر', 'سودة بنت زمعة']],
  ['من الصحابي الملقّب بأمين هذه الأمة؟', 'أبو عبيدة بن الجراح', ['خالد بن الوليد', 'سعد بن أبي وقاص', 'الزبير بن العوام']],
  ['من الصحابي الملقّب بسيف الله المسلول؟', 'خالد بن الوليد', ['عمر بن الخطاب', 'حمزة بن عبد المطلب', 'علي بن أبي طالب']],
  ['من الخليفة الراشد الملقّب بالفاروق؟', 'عمر بن الخطاب', ['أبو بكر الصديق', 'عثمان بن عفان', 'علي بن أبي طالب']],
  ['من الخليفة الراشد الملقّب بذي النورين؟', 'عثمان بن عفان', ['علي بن أبي طالب', 'عمر بن الخطاب', 'أبو بكر الصديق']],
  ['ما الشهر الهجري الذي يلي رمضان؟', 'شوال', ['شعبان', 'ذو القعدة', 'رجب']],
  ['كم عدد الأشهر الحُرُم؟', '4', ['2', '3', '6']],
  ['كم عدد الأشهر في السنة الهجرية؟', '12', ['10', '11', '13']],
  ['ما أول شهور السنة الهجرية؟', 'محرّم', ['رجب', 'رمضان', 'صفر']],
  ['من هو أكثر نبي ذُكر اسمه في القرآن الكريم؟', 'موسى عليه السلام', ['إبراهيم عليه السلام', 'محمد ﷺ', 'عيسى عليه السلام']],
  ['من الصحابي الذي كان مؤذّن النبي ﷺ؟', 'بلال بن رباح', ['أبو هريرة', 'سلمان الفارسي', 'أنس بن مالك']],
  ['من الصحابي الذي كلّفه أبو بكر بجمع القرآن؟', 'زيد بن ثابت', ['عبد الله بن مسعود', 'أبو هريرة', 'معاذ بن جبل']],
  ['كم عدد المساجد التي تُشدّ إليها الرحال؟', '3', ['2', '4', '5']],
  ['كم عدد أجزاء القرآن الكريم؟', '30', ['20', '40', '60']],
  ['في أي سورة ورد ذكر اسم "أحمد" بشارةً بالنبي ﷺ؟', 'الصف', ['الفتح', 'محمد', 'الأحزاب']],
  ['ما اسم السورة التي تبدأ بقوله تعالى «الرحمن علّم القرآن»؟', 'الرحمن', ['الملك', 'يس', 'الواقعة']],
  ['كم عدد ركعات صلاة الظهر؟', '4 ركعات', ['3 ركعات', 'ركعتان', '5 ركعات']],
  ['في أي شهر تقع ليلة القدر؟', 'رمضان', ['شعبان', 'ذو الحجة', 'رجب']],
  ['ما الصلاة التي تُسمّى الصلاة الوسطى على قول الجمهور؟', 'العصر', ['الفجر', 'الظهر', 'العشاء']],
  ['ما اسم أبي النبي ﷺ؟', 'عبد الله بن عبد المطلب', ['أبو طالب', 'عبد المطلب', 'أبو لهب']],
  ['ما اسم الجبل الذي وقعت عنده غزوة أُحد؟', 'جبل أُحد', ['جبل ثور', 'جبل عرفات', 'جبل النور']],
  ['من هو أول المؤمنين من النساء؟', 'خديجة بنت خويلد', ['عائشة بنت أبي بكر', 'فاطمة بنت محمد', 'أسماء بنت أبي بكر']],
];

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS quiz_posts (
        id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, qidx INTEGER, ord JSONB, day TEXT,
        status TEXT DEFAULT 'open', reward INTEGER DEFAULT 30, created_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE (guild_id, day))`);
      await db.q(`CREATE TABLE IF NOT EXISTS quiz_answers (
        post_id INTEGER, user_id TEXT, choice INTEGER, correct BOOLEAN, first BOOLEAN DEFAULT FALSE, paid INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (post_id, user_id))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const cairoHour = (d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(d)) % 24;
const cairoDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const shuffle = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const color = (c) => (/^#[0-9a-f]{6}$/i.test(c.color || '') ? parseInt(c.color.slice(1), 16) : 0x17b7ad);

function view(q, ord, p, c, closed, stats) {
  const [text, right] = [Q[q][0], Q[q][1]];
  const opts = ord.map((i) => (i === 0 ? Q[q][1] : Q[q][2][i - 1]));
  const L = ['أ', 'ب', 'ج', 'د'];
  const body = `**${text}**\n\n${opts.map((o, i) => `**${L[i]}.** ${o}`).join('\n')}`;
  const e = embed(closed ? `${body}\n\n✅ الإجابة الصحيحة: **${right}**\n${stats}` : `${body}\n\n💰 الإجابة الصح بتكسّبك **${p.reward}** عملة (والأول بيكسب الضعف).\nلكل عضو محاولة واحدة.`, '🧠 مسابقة اليوم').setColor(color(c));
  const row = new ActionRowBuilder().addComponents(opts.map((_, i) => new ButtonBuilder().setCustomId(`qz:${p.id}:${i}`).setLabel(L[i]).setStyle(ButtonStyle.Primary).setDisabled(!!closed)));
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}

async function postFor(g, c, now = new Date()) {
  const day = cairoDay(now);
  const ch = g.channels.cache.get(c.channel);
  if (!ch) return null;
  const { rows: used } = await db.q('SELECT qidx FROM quiz_posts WHERE guild_id=$1 ORDER BY id DESC LIMIT $2', [g.id, Q.length - 5]);
  const free = Q.map((_, i) => i).filter((i) => !used.some((u) => u.qidx === i));
  const pool = free.length ? free : Q.map((_, i) => i);
  const qidx = pool[Math.floor(Math.random() * pool.length)];
  const ord = shuffle([0, 1, 2, 3]);
  const reward = Math.max(1, Math.min(100000, Number(c.reward) || 30));
  const ins = await db.q('INSERT INTO quiz_posts(guild_id,channel_id,qidx,ord,day,reward) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (guild_id, day) DO NOTHING RETURNING *', [g.id, ch.id, qidx, JSON.stringify(ord), day, reward]);
  const p = ins.rows[0];
  if (!p) return null;
  const msg = await ch.send({ content: c.mention_role ? `<@&${c.mention_role}>` : undefined, ...view(qidx, ord, p, c, false), allowedMentions: c.mention_role ? { roles: [c.mention_role] } : { parse: [] } }).catch(() => null);
  if (!msg) { await db.q('DELETE FROM quiz_posts WHERE id=$1', [p.id]); return null; }
  await db.q('UPDATE quiz_posts SET message_id=$2 WHERE id=$1', [p.id, msg.id]);
  return p;
}

// مضاعفة رمضان: نقاط المسابقة ×2 لو الوضع الموسمي + مسابقة رمضان مفعّلين وإحنا في رمضان (شهر 9)
async function isRamadanQuiz(guildId) {
  try {
    const oc = await cfg.get(guildId, 'occasions');
    if (!oc?.seasonal_mode || !oc?.seasonal_quiz) return false;
    return require('./occasions')._t.hijri(new Date(), Number(oc.hijri_offset) || 0).m === 9;
  } catch { return false; }
}

async function onButton(i) {
  if (!i.isButton() || !i.customId.startsWith('qz:') || !i.guild) return;
  await init();
  const [, idStr, chStr] = i.customId.split(':');
  const { rows: [p] } = await db.q('SELECT * FROM quiz_posts WHERE id=$1 AND guild_id=$2', [Number(idStr), i.guild.id]);
  if (!p || p.status !== 'open') return i.reply({ embeds: [embed('المسابقة دي خلصت.')], flags: EPH });
  const k = Number(chStr);
  if (!(k >= 0 && k < 4)) return;
  const correct = p.ord[k] === 0;
  const ins = await db.q('INSERT INTO quiz_answers(post_id,user_id,choice,correct) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING 1', [p.id, i.user.id, k, correct]);
  if (!ins.rowCount) return i.reply({ embeds: [embed('إنت جاوبت على سؤال النهاردة بالفعل 🙂')], flags: EPH });
  if (!correct) return i.reply({ embeds: [embed('❌ إجابة غلط. حظ أوفر بكرة!')], flags: EPH });
  // الأول (ذرّي): أول إجابة صح بس بتتعلّم first
  const f = await db.q('UPDATE quiz_answers SET first=TRUE WHERE post_id=$1 AND user_id=$2 AND NOT EXISTS (SELECT 1 FROM quiz_answers WHERE post_id=$1 AND first) RETURNING 1', [p.id, i.user.id]);
  const first = !!f.rowCount;
  const amt = p.reward * (first ? 2 : 1) * ((await isRamadanQuiz(i.guild.id)) ? 2 : 1);
  await db.q('INSERT INTO users(guild_id,user_id,balance) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET balance=users.balance+$3', [i.guild.id, i.user.id, amt]);
  await db.q('UPDATE quiz_answers SET paid=$3 WHERE post_id=$1 AND user_id=$2', [p.id, i.user.id, amt]);
  return i.reply({ embeds: [embed(`✅ إجابة صح! ${first ? '🥇 إنت الأول! ' : ''}كسبت **${amt}** عملة 💰`)], flags: EPH });
}

async function closeDue(client) {
  const { rows } = await db.q("SELECT * FROM quiz_posts WHERE status='open'");
  for (const p of rows) {
    const c = await cfg.get(p.guild_id, 'quiz').catch(() => ({}));
    const hrs = Math.max(1, Number(c.close_hours) || 12);
    if (Date.now() - new Date(p.created_at).getTime() < hrs * 3600e3) continue;
    await db.q("UPDATE quiz_posts SET status='closed' WHERE id=$1", [p.id]);
    const { rows: [s] } = await db.q('SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE correct)::int AS ok FROM quiz_answers WHERE post_id=$1', [p.id]);
    const { rows: [w] } = await db.q('SELECT user_id FROM quiz_answers WHERE post_id=$1 AND first', [p.id]);
    const ch = client.channels.cache.get(p.channel_id);
    const msg = ch && p.message_id ? await ch.messages.fetch(p.message_id).catch(() => null) : null;
    if (msg) await msg.edit(view(p.qidx, p.ord, p, c, true, `👥 جاوب ${s.n} · صح ${s.ok}${w ? ` · 🥇 الأول: <@${w.user_id}>` : ''}`)).catch(() => {});
  }
}

async function tick(client) {
  await init();
  const now = new Date();
  for (const g of client.guilds.cache.values()) {
    try {
      const c = await cfg.get(g.id, 'quiz');
      if (!c.enabled || !c.channel) continue;
      if (cairoHour(now) < (Number.isFinite(Number(c.hour)) ? Number(c.hour) : 18)) continue;
      if (!(await access.ok(g.id, 'quiz').catch(() => true))) continue;
      await postFor(g, c, now);
    } catch (e) { console.error('[quiz]', g.id, e.message); }
  }
  await closeDue(client);
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: (client) => { setTimeout(() => tick(client).catch(() => {}), 25000).unref(); setInterval(() => tick(client).catch((e) => console.error('[quiz]', e.message)), 60000).unref(); } },
  { name: Events.InteractionCreate, execute: onButton },
];
module.exports._t = { Q, postFor, onButton, closeDue, view, init };
