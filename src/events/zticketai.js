// مساعد التذاكر (مجاني بدون API): بيرد على رسالة العضو في التذكرة من أسئلة وأجوبة السيرفر (مطابقة بالكلمات المفتاحية).
// لو مفيش مطابقة كافية أو العضو طلب الإدارة أو كتب بعد الرد بينادي فريق الدعم ويسكت. مقفول افتراضيًا (من الداشبورد: مساعد التذاكر).
// ملف جديد مستقل: مبيعدّلش tickets.js. بيقرا جدول tickets الموجود.
const D = require('discord.js');
const db = require('../db');
const cfg = require('../config');

const STARTER = [
 {
  "enabled": true,
  "escalate": false,
  "name": "الاشتراك والدفع",
  "keywords": "ازاي اشترك, اشتراك, الاشتراك, بريميوم, premium, الباقات, الخطط, ازاي ادفع, طريقة الدفع, انستاباي, انستا باي, instapay, اشتري",
  "answer": "للاشتراك افتح صفحة الاشتراك في لوحة التحكم (https://megz-dashboard.vercel.app/dashboard)، اختار الخطة، وحوّل بإنستاباي على بيانات الدفع الظاهرة في الصفحة. بعدها ابعت طلب الدفع برقم العملية وصورة إيصال واضحة. الخدمات اللي عليها 👑 في اللوحة هي اللي للمشتركين. الأسعار والتفاصيل بتظهر في صفحة الاشتراك نفسها."
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "دفعت ولسه مفعّلش",
  "keywords": "دفعت, حولت, حولت الفلوس, لسه مفعلش, لسه ما اتفعلش, ما اتفعلش, مش متفعل, تأكيد الدفع, طلب الدفع, الاشتراك مفعلش, مش مفعل, الدفع لسه",
  "answer": "طلبات الدفع بتتراجع يدويًا من الإدارة، فممكن ياخد وقت. اتأكد إنك كتبت رقم العملية ورفعت صورة إيصال واضحة، وتقدر تشوف حالة الطلب في صفحة الاشتراك. لو الطلب اترفض أو فيه مشكلة، اكتب هنا رقم العملية وتاريخ التحويل والإدارة هتراجعه معاك."
 },
 {
  "enabled": true,
  "escalate": true,
  "name": "إلغاء أو استرجاع",
  "keywords": "الغاء الاشتراك, إلغاء الاشتراك, استرجاع, استرداد, refund, فلوسي, ارجع فلوسي, الغي الاشتراك",
  "answer": "طلبات الإلغاء والاسترجاع بتحددها الإدارة. اكتب رقم العملية وتاريخها وسبب طلبك، وهنراجعه معاك."
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "قايمة الأوامر والمساعدة",
  "keywords": "الاوامر, اوامر, الأوامر, help, ازاي استخدم, قايمة الاوامر, شرح الاوامر, ايه الاوامر, الدوكس, شرح البوت",
  "answer": "اكتب /help في أي روم عشان تشوف الأوامر. الشرح الكامل لكل الخدمات والأوامر خطوة بخطوة في صفحة الدوكس: https://megz-dashboard.vercel.app/docs . قولنا الأمر اللي محتاجه بالظبط لو لسه محتاج مساعدة."
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "البوت أو الأمر مش شغال",
  "keywords": "البوت مش شغال, البوت وقف, مبيردش, مش بيرد, الامر مش شغال, الأمر مش شغال, الاوامر مش بتظهر, الأوامر مش بتظهر, offline, اوفلاين, slash مش بيظهر, This command is outdated",
  "answer": "جرّب الأول: اعمل Ctrl+R في ديسكورد (أو اقفل التطبيق وافتحه) عشان قايمة الأوامر تتحدّث. اتأكد إن البوت له صلاحية يشوف الروم ويكتب فيه ويبعت Embeds. وشوف حالة البوت من https://megz-dashboard.vercel.app/status . لو لسه المشكلة موجودة، اكتب اسم الأمر والروم والرسالة اللي بتظهرلك."
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "الإبلاغ عن مشكلة أو باج",
  "keywords": "باج, bug, عطل, خطأ, ايرور, error, بيعمل ايرور, في مشكلة في البوت, مشكلة في الداشبورد, مشكلة في اللوحة, بلاغ",
  "answer": "شكرًا إنك بلّغت. عشان نقدر نتعامل معاها اكتب هنا: إيه الأمر أو الصفحة، الخطوات اللي عملتها، اللي حصل، واللي كنت متوقعه، ولو تقدر ابعت سكرين شوت. أول ما تكتب التفاصيل هنبلّغ الإدارة."
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "استئناف الحظر",
  "keywords": "استئناف, appeal, حظر, اتحظرت, فك الحظر, باند, ban, unban, اتبنيت, فك الباند",
  "answer": "لو اتحظرت من سيرفر شغّال فيه خدمة الاستئناف، هتوصلك رسالة خاصة من البوت فيها زرار «طلب استئناف». لو مجتش، اكتب هنا اسم السيرفر وسبب طلبك. القرار في الآخر بتاع إدارة السيرفر اللي حظرك، وإحنا مش بنقدر نفك حظر من سيرفر تاني."
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "الرتب والمستويات",
  "keywords": "رتبة, رتب, الرتبة, رانك, rank, لفل, level, المستوى, ما خدتش الرتبة, الرتبة مجتش, رتبة المستوى",
  "answer": "الرتب بتتحدد من إعدادات السيرفر (رتب المستويات، الرتب التلقائية، رتب الأزرار). أهم نقطة: رتبة البوت لازم تكون أعلى من الرتبة اللي هيديها. اكتب اسم الرتبة وإيه المفروض يحصل وإيه اللي حصل بدل كده، والإدارة هتراجع."
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "إعداد البوت من الأول",
  "keywords": "ازاي اضيف البوت, اضافة البوت, إضافة البوت, ازاي اظبط, اعداد البوت, إعداد البوت, setup, لوحة التحكم, داشبورد, ابدأ منين, البداية",
  "answer": "1) أضف البوت من زرار «إضافة البوت» في https://megz-dashboard.vercel.app (محتاج صلاحية Manage Server). 2) ادخل لوحة التحكم بحساب ديسكورد واختار السيرفر. 3) ابدأ بـ«الإعداد السريع» للترحيب والسجلات والتذاكر. 4) فعّل باقي الخدمات من «كل الخدمات». الشرح التفصيلي: https://megz-dashboard.vercel.app/docs"
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "السيرفر مش ظاهر في اللوحة",
  "keywords": "السيرفر مش ظاهر, سيرفري مش ظاهر, مش عارف ادخل, مش قادر ادخل, مش بيظهر السيرفر, تسجيل الدخول, لوحة التحكم مش بتفتح",
  "answer": "لازم يكون معاك صلاحية Manage Server (أو تكون المالك) في السيرفر، والبوت يكون مضاف فيه. جرّب تسجّل خروج وتدخل تاني بحساب ديسكورد الصح. لو لسه مش ظاهر اكتب اسم السيرفر."
 },
 {
  "enabled": true,
  "escalate": false,
  "name": "اقتراح ميزة",
  "keywords": "اقتراح, اقتراحات, suggestion, ميزة, اضافة ميزة, عايز ميزة, feature, ممكن تضيفوا",
  "answer": "شكرًا على اقتراحك. اكتب فكرتك بالتفصيل وإيه المشكلة اللي هتحلها، وهنراجعها. مفيش وعد بميعاد أو بتنفيذ، بس كل اقتراح بيتقرا."
 }
];

const DEBOUNCE = 5000, FOLLOWUP_GRACE = 20000;
const BASE = { strict: 2, normal: 1, loose: 1 };
const HUMAN = /(مدير|ادار|إدار|موظف|شخص حقيقي|بشر|عاجل|كلمني|كلموني|human|staff|admin|support agent)/i;

// ---------- مطابقة نصوص عربية ----------
const norm = (s) => String(s || '').toLowerCase()
  .replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/[\u060C\u061B\u061F\u066A-\u066D]/g, ' ').replace(/[^a-z0-9\u0600-\u06FF\s]/g, ' ').replace(/\s+/g, ' ').trim();
const stem = (w) => w.replace(/^(وال|بال|كال|فال|لل|ال)(?=.{2,})/, '');
const toks = (s) => norm(s).split(' ').filter((w) => w.length >= 2).map(stem);
const STOP = new Set(['انا', 'عايز', 'عاوز', 'في', 'من', 'علي', 'ده', 'دي', 'ايه', 'ازاي', 'هو', 'هي', 'لو', 'يا', 'مع', 'عن', 'الي', 'ان', 'او', 'و']);

function phrases(kw) { return String(kw || '').split(/[,،\n]+/).map((x) => toks(x).filter((w) => !STOP.has(w) || toks(x).length === 1)).filter((p) => p.length); }

function match(text, items, min, strictTie = true) {
  const strict = strictTie;
  const mt = new Set(toks(text));
  if (!mt.size) return null;
  const arr = [...mt];
  // كلمة العضو تطابق الكلمة المفتاحية لو متساوية أو فيها بادئة قصيرة (بانستاباي = انستاباي)
  const has = (k) => mt.has(k) || (k.length >= 4 && arr.some((w) => w.length > k.length && w.length - k.length <= 2 && w.endsWith(k)));
  const scored = [];
  items.forEach((it, idx) => {
    if (it.enabled === false || !it.answer) return;
    let best = 0;
    for (const p of phrases(it.keywords)) if (p.every(has)) best = Math.max(best, p.length);
    // نقاط إضافية لو كلمات من عبارات مختلفة ظهرت
    let extra = 0; const seen = new Set();
    for (const p of phrases(it.keywords)) for (const w of p) if (has(w) && !seen.has(w) && !STOP.has(w) && w.length >= 3) { seen.add(w); extra++; }
    const score = Math.max(best, Math.min(extra, 3));
    if (score > 0) scored.push({ idx, score, best });
  });
  scored.sort((a, b) => b.score - a.score || b.best - a.best);
  const top = scored[0];
  if (!top || top.score < min) return null;
  const tie = strict && scored[1] && scored[1].score === top.score && scored[1].best === top.best;
  if (tie) return null; // غموض: الإدارة أحسن من إجابة غلط
  return items[top.idx];
}

// ---------- حالة التذكرة ----------
let ready = null;
const init = () => (ready ||= db.q('CREATE TABLE IF NOT EXISTS ticketai_state (channel_id TEXT PRIMARY KEY, state TEXT NOT NULL, at TIMESTAMPTZ DEFAULT now())').catch((e) => { ready = null; throw e; }));
const getState = async (ch) => (await db.q('SELECT state, at FROM ticketai_state WHERE channel_id=$1', [ch])).rows[0];
const setState = (ch, s) => db.q('INSERT INTO ticketai_state(channel_id,state,at) VALUES($1,$2,now()) ON CONFLICT (channel_id) DO UPDATE SET state=$2, at=now()', [ch, s]);

async function conf(gid) {
  const c = await cfg.get(gid, 'ticketai').catch(() => ({})) || {};
  return { enabled: c.enabled === true, sensitivity: c.sensitivity || 'normal', escalate_role: c.escalate_role || null, handoff: c.handoff_text || 'نادّيت فريق الدعم وهيرد عليك هنا. اكتب تفاصيل مشكلتك لحد ما يوصلوا.', items: Array.isArray(c.items) ? c.items : STARTER };
}
async function ticketOf(ch) { return (await db.q("SELECT * FROM tickets WHERE channel_id=$1 AND status='open'", [ch])).rows[0]; }
async function staffRoles(gid, t, c) {
  let ids = [];
  try { const tc = await cfg.get(gid, 'tickets'); ids = (tc.panels || []).find((p) => p.id === t.panel_id)?.staff_roles || []; } catch { /* */ }
  if (c.escalate_role) ids = [...new Set([...ids, c.escalate_role])];
  return ids;
}

async function escalate(channel, t, c, why) {
  await setState(channel.id, 'escalated');
  const roles = await staffRoles(channel.guild.id, t, c);
  const ping = roles.map((r) => `<@&${r}>`).join(' ');
  await channel.send({ content: `${ping ? ping + '\n' : ''}🙋 ${c.handoff}${why ? `\n-# ${why}` : ''}`.slice(0, 1900), allowedMentions: { roles: roles } }).catch(() => {});
}

const timers = new Map(); // channelId -> { t, texts, msg }

async function process_(channel, owner, texts, lastMsg) {
  try {
    const t = await ticketOf(channel.id); if (!t) return;
    const c = await conf(channel.guild.id); if (!c.enabled) return;
    await init();
    const st = await getState(channel.id);
    if (st?.state === 'escalated') return;
    if (st?.state === 'answered') {
      if (Date.now() - new Date(st.at).getTime() < FOLLOWUP_GRACE) return;
      return escalate(channel, t, c, 'العضو كتب بعد رد المساعد');
    }
    const text = texts.join(' \n ');
    if (HUMAN.test(text)) return escalate(channel, t, c, 'العضو طلب الإدارة');
    const hit = match(text, c.items, BASE[c.sensitivity] || 1, c.sensitivity !== 'loose');
    if (!hit) return escalate(channel, t, c, 'مفيش إجابة جاهزة مناسبة');
    await setState(channel.id, 'answered');
    const e = new D.EmbedBuilder().setColor(0x7c5cff).setTitle('🤖 مساعد التذاكر').setDescription(String(hit.answer).slice(0, 4000))
      .setFooter({ text: 'رد آلي من أسئلة السيرفر. لو مش كفاية اضغط «كلّم الإدارة».' });
    const row = new D.ActionRowBuilder().addComponents(
      new D.ButtonBuilder().setCustomId('tai:ok').setLabel('حلّت مشكلتي').setEmoji('✅').setStyle(D.ButtonStyle.Success),
      new D.ButtonBuilder().setCustomId('tai:staff').setLabel('كلّم الإدارة').setEmoji('🙋').setStyle(D.ButtonStyle.Secondary),
    );
    await lastMsg.reply({ embeds: [e], components: [row], allowedMentions: { repliedUser: false } }).catch(() => channel.send({ embeds: [e], components: [row] }).catch(() => {}));
    if (hit.escalate) await escalate(channel, t, c, 'الموضوع ده بيتحوّل للإدارة');
  } catch (e) { console.error('[ticketai]', e.message); }
}

async function onMessage(m) {
  try {
    if (!m.guild || m.author.bot || m.webhookId || !m.channel) return;
    const t = await ticketOf(m.channel.id); if (!t) return;
    if (m.author.id !== t.owner_id) { // حد من الإدارة دخل: المساعد يسكت
      const c = await conf(m.guild.id); if (!c.enabled) return;
      await init(); const st = await getState(m.channel.id); if (st?.state !== 'escalated') await setState(m.channel.id, 'escalated');
      return;
    }
    const c = await conf(m.guild.id); if (!c.enabled) return;
    const text = String(m.content || '').trim(); if (text.length < 2) return;
    const cur = timers.get(m.channel.id);
    if (cur) { clearTimeout(cur.t); cur.texts.push(text); cur.msg = m; }
    const slot = cur || { texts: [text], msg: m };
    slot.t = setTimeout(() => { timers.delete(m.channel.id); process_(m.channel, m.author, slot.texts, slot.msg); }, DEBOUNCE);
    timers.set(m.channel.id, slot);
  } catch (e) { console.error('[ticketai]', e.message); }
}

async function onInteraction(i) {
  if (!i.isButton?.() || !String(i.customId).startsWith('tai:')) return;
  try {
    const t = await ticketOf(i.channelId);
    if (!t) return i.reply({ content: 'التذكرة دي مش مفتوحة.', flags: 64 });
    await init();
    if (i.customId === 'tai:ok') {
      if (i.user.id !== t.owner_id) return i.reply({ content: 'الزرار ده لصاحب التذكرة.', flags: 64 });
      await setState(i.channelId, 'resolved');
      return i.update({ components: [] }).then(() => i.followUp({ content: 'تمام 👍 لو احتجت حاجة تانية اكتبها هنا. ولو مش محتاج التذكرة تقدر تقفلها.' })).catch(() => {});
    }
    if (i.customId === 'tai:staff') {
      const c = await conf(i.guildId);
      await i.update({ components: [] }).catch(() => {});
      return escalate(i.channel, t, c, 'العضو ضغط «كلّم الإدارة»');
    }
  } catch (e) { console.error('[ticketai]', e.message); }
}

module.exports = [
  { name: D.Events.MessageCreate, execute: onMessage },
  { name: D.Events.InteractionCreate, execute: onInteraction },
];
module.exports._t = { match, toks, norm, STARTER, process_, onMessage, onInteraction, conf };
