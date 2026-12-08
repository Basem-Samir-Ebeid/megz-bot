// واجهات المكتبة الإسلامية التفاعلية (أزرار/قوائم/مودالز) + تخزين السبحة والمهام اليومية.
// بيستخدمها أمر /islamiclib ومتعامل أحداث events/islamiclib.js (بادئة il:).
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const core = require('./islamicLibCore');
const data = require('./islamicLibData');
const { embed, ok, err, EPH } = require('./utils');

const { LIB, CATEGORIES, BOOKS } = data;
const sessions = data._sessions;
const cut = (t, n = 3900) => (String(t).length > n ? String(t).slice(0, n) + '…' : String(t));

// ===== جداول (إنشاء كسول) =====
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS islamic_tasbeeh (user_id TEXT PRIMARY KEY, dhikr TEXT NOT NULL DEFAULT 'سبحان الله', count INT NOT NULL DEFAULT 0, total BIGINT NOT NULL DEFAULT 0, cycles INT NOT NULL DEFAULT 0, target INT NOT NULL DEFAULT 33, updated_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS islamic_daily (user_id TEXT NOT NULL, day TEXT NOT NULL, tasks JSONB NOT NULL DEFAULT '[]', PRIMARY KEY (user_id, day))`);
      await db.q(`CREATE TABLE IF NOT EXISTS islamic_streak (user_id TEXT PRIMARY KEY, streak INT NOT NULL DEFAULT 0, best INT NOT NULL DEFAULT 0, last_day TEXT)`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// ===== السبحة =====
const DHIKRS = ['سبحان الله', 'الحمد لله', 'الله أكبر', 'لا إله إلا الله', 'أستغفر الله', 'اللهم صل على محمد', 'لا حول ولا قوة إلا بالله', 'سبحان الله وبحمده'];
async function tasbeehState(userId) {
  await init();
  await db.q('INSERT INTO islamic_tasbeeh(user_id) VALUES($1) ON CONFLICT DO NOTHING', [userId]);
  const { rows } = await db.q('SELECT * FROM islamic_tasbeeh WHERE user_id=$1', [userId]);
  return rows[0];
}
function tasbeehPayload(st, note) {
  const bar = '🟢'.repeat(Math.min(10, Math.round((st.count / st.target) * 10))) + '⚪'.repeat(Math.max(0, 10 - Math.round((st.count / st.target) * 10)));
  const e = embed(`${note ? `${note}\n\n` : ''}**الذكر:** ${st.dhikr}\n**العدّاد:** ${st.count} / ${st.target}\n${bar}\n**الدورات الكاملة:** ${st.cycles} 🔁\n**إجمالي ما سبّحته:** ${st.total}`, '📿 السبحة الإلكترونية');
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('il:ts:tap').setLabel('سبّح 📿').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('il:ts:target').setLabel(`الهدف: ${st.target}`).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('il:ts:reset').setLabel('تصفير الدورة').setStyle(ButtonStyle.Danger));
  const row2 = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('il:ts:dhikr').setPlaceholder('غيّر الذكر…')
      .addOptions(DHIKRS.map((d) => ({ label: d, value: d, default: d === st.dhikr }))));
  return { embeds: [e], components: [row1, row2] };
}

// ===== مهام اليوم =====
async function dailyState(userId) {
  await init();
  const day = core.dayKey();
  await db.q('INSERT INTO islamic_daily(user_id,day) VALUES($1,$2) ON CONFLICT DO NOTHING', [userId, day]);
  const { rows } = await db.q('SELECT tasks FROM islamic_daily WHERE user_id=$1 AND day=$2', [userId, day]);
  const { rows: [st] } = await db.q('SELECT * FROM islamic_streak WHERE user_id=$1', [userId]);
  return { day, done: rows[0]?.tasks || [], streak: st || { streak: 0, best: 0, last_day: null } };
}
function tasksPayload(st) {
  const doneSet = new Set(st.done);
  const lines = core.DAILY_TASKS.map((t) => `${doneSet.has(t.id) ? '✅' : '⬜'} ${t.label}`);
  const e = embed(`${lines.join('\n')}\n\n**التقدم:** ${st.done.length}/${core.DAILY_TASKS.length}\n🔥 **سلسلة الأيام الكاملة:** ${st.streak.streak} يوم (الأفضل: ${st.streak.best})`, `📋 مهامي الإسلامية — ${st.day}`);
  const rows = [];
  for (let k = 0; k < core.DAILY_TASKS.length; k += 3) {
    rows.push(new ActionRowBuilder().addComponents(core.DAILY_TASKS.slice(k, k + 3).map((t) =>
      new ButtonBuilder().setCustomId(`il:task:${t.id}`).setLabel(t.label).setStyle(doneSet.has(t.id) ? ButtonStyle.Success : ButtonStyle.Secondary))));
  }
  return { embeds: [e], components: rows };
}
async function toggleTask(userId, taskId) {
  const st = await dailyState(userId);
  const done = new Set(st.done);
  if (done.has(taskId)) done.delete(taskId); else done.add(taskId);
  const arr = [...done];
  await db.q('UPDATE islamic_daily SET tasks=$3 WHERE user_id=$1 AND day=$2', [userId, st.day, JSON.stringify(arr)]);
  const ns = core.applyCompletion(st.streak, st.day, core.allTasksDone(arr));
  await db.q(`INSERT INTO islamic_streak(user_id,streak,best,last_day) VALUES($1,$2,$3,$4)
    ON CONFLICT (user_id) DO UPDATE SET streak=$2,best=$3,last_day=$4`, [userId, ns.streak, ns.best, ns.last_day]);
  return { day: st.day, done: arr, streak: ns };
}

// ===== تصفح الأذكار/الأدعية بالفئات =====
function browsePayload(s) {
  const cats = CATEGORIES[s.kind];
  if (s.cat == null) {
    const { items, page, pages } = core.paginate(cats, s.catPage || 0, 25);
    const e = embed('اختار فئة من القائمة عشان تتصفح محتواها 👇', s.kind === 'adhkar' ? '🤍 تصفح الأذكار' : '🤲 تصفح الأدعية');
    const rows = [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(`il:br:cat:${s.sid}`).setPlaceholder('اختر الفئة…')
        .addOptions(items.map((c) => ({ label: cut(c.name, 100), value: String(cats.indexOf(c)), description: `${c.items.length} عنصر` }))))];
    if (pages > 1) rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`il:br:catprev:${s.sid}`).setLabel('◀ فئات سابقة').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
      new ButtonBuilder().setCustomId(`il:br:catnext:${s.sid}`).setLabel('فئات تالية ▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1)));
    return { embeds: [e], components: rows };
  }
  const cat = cats[s.cat];
  const it = cat.items[s.page || 0];
  const e = embed(`**${cut(it.text)}**${it.src ? `\n\n*${it.src}*` : ''}`, `${s.kind === 'adhkar' ? '🤍' : '🤲'} ${cat.name} — ${(s.page || 0) + 1}/${cat.items.length}`);
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`il:br:prev:${s.sid}`).setLabel('◀ السابق').setStyle(ButtonStyle.Primary).setDisabled((s.page || 0) === 0),
    new ButtonBuilder().setCustomId(`il:br:cats:${s.sid}`).setLabel('📂 الفئات').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`il:br:next:${s.sid}`).setLabel('التالي ▶').setStyle(ButtonStyle.Primary).setDisabled((s.page || 0) >= cat.items.length - 1))] };
}

// ===== أسماء الله الحسنى =====
function asmaPayload(page = 0) {
  const { items, page: p, pages } = core.paginate(LIB.asma, page, 10);
  const lines = items.map(([n, m], k) => `**${p * 10 + k + 1}. ${n}** — ${m}`);
  return { embeds: [embed(lines.join('\n'), `🌟 أسماء الله الحسنى — صفحة ${p + 1}/${pages}`)], components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`il:asma:prev:${p}`).setLabel('◀ السابق').setStyle(ButtonStyle.Primary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId(`il:asma:next:${p}`).setLabel('التالي ▶').setStyle(ButtonStyle.Primary).setDisabled(p >= pages - 1))] };
}

// ===== نتائج بحث الحديث =====
function hadithPayload(s) {
  const r = s.results[s.page || 0];
  const e = embed(cut(r.text), `📜 ${BOOKS[r.book].ar} — حديث رقم ${r.number} (${(s.page || 0) + 1}/${s.results.length})`);
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`il:hd:prev:${s.sid}`).setLabel('◀ السابق').setStyle(ButtonStyle.Primary).setDisabled((s.page || 0) === 0),
    new ButtonBuilder().setCustomId(`il:hd:next:${s.sid}`).setLabel('التالي ▶').setStyle(ButtonStyle.Primary).setDisabled((s.page || 0) >= s.results.length - 1))] };
}

// ===== الزكاة =====
async function guildNisab(gid) {
  const c = await cfg.get(gid, 'islamiclib').catch(() => ({}));
  if (Number(c.gold_price_egp) > 0) return core.nisabFromGoldPrice(c.gold_price_egp);
  if (Number(c.nisab_egp) > 0) return Number(c.nisab_egp);
  return 0;
}
function zakatModal() {
  return new ModalBuilder().setCustomId('il:zakat:submit').setTitle('حاسبة زكاة المال')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('إجمالي المال (جنيه)').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('مثال: 500000')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('debts').setLabel('ديون حالّة عليك (اختياري)').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('0')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gold').setLabel('سعر جرام الذهب عيار 24 اليوم (اختياري)').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('لو فاضي هنستخدم إعداد السيرفر')));
}
function zakatResultEmbed(amount, debts, nisab) {
  const r = core.calcMoneyZakat({ amount, debts, nisab });
  if (!nisab) return err('محتاج أعرف النصاب: اكتب سعر جرام الذهب عيار 24 في النموذج، أو خلي إدارة السيرفر تضبطه من الداشبورد (النصاب = 85 جرام ذهب).');
  const lines = [
    `**إجمالي المال:** ${Number(amount).toLocaleString('ar-EG')} جنيه`,
    `**الديون الحالّة:** ${Number(debts || 0).toLocaleString('ar-EG')} جنيه`,
    `**الصافي:** ${r.net.toLocaleString('ar-EG')} جنيه`,
    `**النصاب:** ${r.nisab.toLocaleString('ar-EG')} جنيه (85 جرام ذهب)`,
    r.due ? `✅ **الزكاة المستحقة: ${r.zakat.toLocaleString('ar-EG')} جنيه** (2.5% — بشرط مرور حول هجري كامل على المال)` : 'ℹ️ الصافي لم يبلغ النصاب — لا زكاة واجبة الآن (والصدقة خير دائمًا).',
    '',
    '🌙 **زكاة الفطر:** صاع من غالب قوت البلد (نحو 2.5–3 كجم أرز/قمح) عن كل شخص، وتُخرج قبل صلاة العيد.',
  ];
  return embed(lines.join('\n'), '🕌 نتيجة زكاة المال').setColor(0x17b7ad);
}

module.exports = { init, tasbeehState, tasbeehPayload, dailyState, tasksPayload, toggleTask, browsePayload, asmaPayload, hadithPayload, guildNisab, zakatModal, zakatResultEmbed, sessions, EPH, ok, err, embed };
