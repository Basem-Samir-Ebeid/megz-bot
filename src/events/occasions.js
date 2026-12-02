// تقويم هجري + تنبيهات المناسبات الإسلامية (رمضان، العيدين، عرفة، عاشوراء، أيام البيض، الجمعة...).
// بيشتغل من خدمة «المناسبات الإسلامية» في الداشبورد (مقفولة افتراضيًا). ملف مستقل: src/events/occasions.js
const { Events } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');

const MONTHS = ['محرّم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
const TZ = 'Africa/Cairo';

// التاريخ الهجري (أم القرى) بتوقيت القاهرة مع إزاحة يدوية (-1/0/+1) لو رؤية دار الإفتاء اختلفت
function hijri(date = new Date(), offset = 0) {
  const d = new Date(date.getTime() + offset * 864e5);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { timeZone: TZ, day: 'numeric', month: 'numeric', year: 'numeric' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { d: Number(p.day), m: Number(p.month), y: parseInt(p.year, 10) };
}
const weekday = (date = new Date()) => new Date(date.toLocaleString('en-US', { timeZone: TZ })).getDay(); // 0=الأحد .. 5=الجمعة
const cairoHour = (date = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(date)) % 24;
const cairoDay = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(date);

// بترجّع قايمة { key, kind, title, text } لمناسبات اليوم
function occasionsFor(h, wd, opt = {}) {
  const out = [];
  const major = opt.major !== false;
  if (major) {
    if (h.m === 1 && h.d === 1) out.push({ key: 'newyear', kind: 'major', title: '🌙 رأس السنة الهجرية', text: `كل عام وأنتم بخير، بدأت سنة **${h.y}هـ**.\nاللهم أهلّه علينا بالأمن والإيمان والسلامة والإسلام.` });
    if (h.m === 1 && h.d === 9) out.push({ key: 'tasua', kind: 'major', title: '🌙 تاسوعاء', text: 'غدًا عاشوراء. يُستحب صيام تاسوعاء مع عاشوراء.' });
    if (h.m === 1 && h.d === 10) out.push({ key: 'ashura', kind: 'major', title: '🌙 يوم عاشوراء', text: 'قال ﷺ: «صيامُ يومِ عاشوراءَ أحتسبُ على اللهِ أن يُكفِّرَ السنةَ التي قبله» (رواه مسلم).' });
    if (h.m === 3 && h.d === 12) out.push({ key: 'mawlid', kind: 'major', title: '🕌 ذكرى المولد النبوي', text: 'اللهم صلِّ وسلِّم وبارك على نبينا محمد، وأكثروا من الصلاة عليه ﷺ.' });
    if (h.m === 9 && h.d === 1) out.push({ key: 'ramadan', kind: 'major', title: '🌙 رمضان كريم', text: 'أهلّ علينا شهر رمضان، شهر القرآن والصيام والقيام.\nاللهم بلّغنا رمضان وأعنّا على صيامه وقيامه. 🤍' });
    if (h.m === 9 && h.d === 21) out.push({ key: 'last10', kind: 'major', title: '🌙 دخول العشر الأواخر', text: 'كان النبي ﷺ إذا دخل العشر أحيا ليله وأيقظ أهله وشدّ المئزر (متفق عليه).\nتحرّوا ليلة القدر في الوتر من العشر الأواخر.\nدعاء: «اللهم إنك عفوٌّ تحب العفو فاعفُ عني».' });
    if (h.m === 9 && h.d === 27) out.push({ key: 'qadr', kind: 'major', title: '🌙 ليلة السابع والعشرين', text: 'من الليالي التي يُرجى فيها ليلة القدر، فأكثروا من الدعاء والقيام.\n«اللهم إنك عفوٌّ تحب العفو فاعفُ عني».' });
    if (h.m === 10 && h.d === 1) out.push({ key: 'eidfitr', kind: 'major', title: '🎉 عيد فطر مبارك', text: 'تقبّل الله منا ومنكم صالح الأعمال، وكل عام وأنتم بخير. 🤍' });
    if (h.m === 12 && h.d === 1) out.push({ key: 'dhul10', kind: 'major', title: '🌙 أول ذي الحجة', text: 'قال ﷺ: «ما من أيامٍ العملُ الصالحُ فيها أحبُّ إلى الله من هذه الأيام» يعني العشر (رواه البخاري).\nأكثروا من التكبير والتهليل والتحميد والصيام.' });
    if (h.m === 12 && h.d === 9) out.push({ key: 'arafa', kind: 'major', title: '🌙 يوم عرفة', text: 'قال ﷺ: «صيامُ يومِ عرفةَ أحتسبُ على اللهِ أن يُكفِّرَ السنةَ التي قبلَه والسنةَ التي بعدَه» (رواه مسلم) لغير الحاج.\nأكثروا من الدعاء، فخير الدعاء دعاء يوم عرفة.' });
    if (h.m === 12 && h.d === 10) out.push({ key: 'eidadha', kind: 'major', title: '🎉 عيد أضحى مبارك', text: 'تقبّل الله منا ومنكم، وكل عام وأنتم بخير. 🤍' });
  }
  if (opt.white !== false && h.d === 13 && h.m !== 9 && h.m !== 12) {
    out.push({ key: `white${h.m}`, kind: 'white', title: '🌕 بداية الأيام البيض', text: `اليوم 13 ${MONTHS[h.m - 1]}: تبدأ الأيام البيض (13 و14 و15). قال ﷺ لأبي ذر: «إذا صُمتَ من الشهر ثلاثةَ أيامٍ فصُمْ ثلاثَ عشرةَ وأربعَ عشرةَ وخمسَ عشرةَ» (رواه الترمذي).` });
  }
  if (opt.friday !== false && wd === 5) out.push({ key: 'friday', kind: 'friday', title: '🕌 جمعة مباركة', text: 'قال ﷺ: «من قرأ سورةَ الكهفِ يومَ الجمعةِ أضاءَ له من النورِ ما بين الجمعتين».\nأكثروا من الصلاة على النبي ﷺ، وفي الجمعة ساعة إجابة فأكثروا من الدعاء.' });
  if (opt.monthu === true && (wd === 1 || wd === 4)) out.push({ key: 'monthu', kind: 'monthu', title: '🌙 صيام الاثنين والخميس', text: 'قال ﷺ: «تُعرضُ الأعمالُ يومَ الاثنين والخميس، فأحبُّ أن يُعرضَ عملي وأنا صائمٌ» (رواه الترمذي).' });
  return out;
}

let ready = null;
function init() {
  if (!ready) ready = db.q('CREATE TABLE IF NOT EXISTS occasion_sent (guild_id TEXT, okey TEXT, day TEXT, PRIMARY KEY (guild_id, okey, day))').catch((e) => { ready = null; throw e; });
  return ready;
}

async function runGuild(g, now = new Date()) {
  const c = await cfg.get(g.id, 'occasions');
  if (!c.enabled || !c.channel) return 0;
  if (cairoHour(now) < (Number.isFinite(Number(c.hour)) ? Number(c.hour) : 8)) return 0;
  if (!(await access.ok(g.id, 'occasions').catch(() => true))) return 0;
  const h = hijri(now, Number(c.hijri_offset) || 0);
  const list = occasionsFor(h, weekday(now), { major: c.major !== false, white: c.white_days !== false, friday: c.friday !== false, monthu: c.monthu === true });
  const ch = g.channels.cache.get(c.channel);
  if (!ch || !list.length) return 0;
  const day = cairoDay(now);
  let n = 0;
  for (const o of list) {
    const r = await db.q('INSERT INTO occasion_sent(guild_id,okey,day) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [g.id, o.key, day]);
    if (!r.rowCount) continue;
    const col = /^#[0-9a-f]{6}$/i.test(c.color || '') ? parseInt(c.color.slice(1), 16) : 0x17b7ad;
    const date = `📅 ${h.d} ${MONTHS[h.m - 1]} ${h.y}هـ · ${new Intl.DateTimeFormat('ar-EG', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' }).format(now)}`;
    // مسابقة رمضان: سطر إعلان المضاعفة بيتلحق بنسخة الرسالة دي بس لما تتبعت مناسبة رمضان فعليًا
    const text = o.key === 'ramadan' && c.seasonal_quiz === true
      ? `${o.text}\n\n🏆 **مسابقة رمضان مفعّلة!** نقاط المسابقات مضاعفة طوال الشهر الكريم.`
      : o.text;
    const e = embed(`${text}\n\n${date}`, o.title).setColor(col);
    const sent = await ch.send({ content: c.mention_role ? `<@&${c.mention_role}>` : undefined, embeds: [e], allowedMentions: c.mention_role ? { roles: [c.mention_role] } : { parse: [] } }).catch(() => null);
    if (!sent) await db.q('DELETE FROM occasion_sent WHERE guild_id=$1 AND okey=$2 AND day=$3', [g.id, o.key, day]).catch(() => {});
    else n++;
  }
  return n;
}

async function tick(client) {
  await init();
  for (const g of client.guilds.cache.values()) { try { await runGuild(g); } catch (e) { console.error('[occasions]', g.id, e.message); } }
}

module.exports = [{ name: Events.ClientReady, once: true, execute: (client) => { setTimeout(() => tick(client).catch(() => {}), 20000).unref(); setInterval(() => tick(client).catch((e) => console.error('[occasions]', e.message)), 60000).unref(); } }];
module.exports._t = { hijri, occasionsFor, runGuild, MONTHS };
