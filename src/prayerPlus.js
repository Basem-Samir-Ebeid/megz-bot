// إضافات خدمة مواقيت الصلاة: (1) تنبيه قبل الأذان بـ N دقيقة (قابلة للضبط لكل سيرفر)،
// (2) كارت مواقيت اليوم كصورة Canvas قابلة للمشاركة.
// المواقيت بتتاخد من نفس مصدر خدمة الصلاة الأصلية بالظبط: islamic.dayTimings
// (نفس Aladhan API ونفس الكاش) — مفيش مصدر مواقيت مكرر هنا.
const kit = require('./cardKit');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const { embed } = require('./utils');
const islamic = require('./islamic');

const NAMES = islamic.NAMES;
const ORDER = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];

// ===== منطق نقي (بيتختبر في الـ harness) =====
const hmToMin = (hm) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const minToHm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// الصلوات اللي تنبيهها «دلوقتي بالظبط»: وقت التنبيه = وقت الصلاة - pre،
// والدالة دي بتشتغل على دقيقة واحدة محددة — فكل صلاة بتطلع مرة واحدة بس في اليوم،
// والـ sent (Set بمفاتيح الصلاة) بيمنع أي تكرار لو اتنادى عليها مرتين في نفس الدقيقة.
function duePreAlerts(timings, nowMin, pre, sent = new Set()) {
  const out = [];
  if (!(pre > 0) || !timings) return out;
  for (const p of ORDER) {
    const t = hmToMin(timings[p]);
    if (t == null) continue;
    const at = t - pre;
    if (at < 0) continue; // تنبيه الفجر قبل نص الليل: برّه نطاق اليوم (ملحوظة في الـ snippet)
    if (at === nowMin && !sent.has(p)) out.push({ prayer: p, name: NAMES[p], at, atHm: minToHm(at), time: String(timings[p]).slice(0, 5) });
  }
  return out;
}

// ===== التخزين =====
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS prayer_prealerts (
        guild_id TEXT, schedule_id TEXT, day TEXT, prayer TEXT,
        PRIMARY KEY (guild_id, schedule_id, day, prayer))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// بتتنادى كل 30 ثانية من events/prayerplus.js. الادّعاء (claim) بيتم بإدخال صف في
// prayer_prealerts الأول — فالتنبيه بيتبعت مرة واحدة بس حتى بعد ريستارت البوت.
async function tick(client) {
  await init();
  for (const g of client.guilds.cache.values()) {
    try {
      const c = await cfg.get(g.id, 'prayer');
      const pre = Math.max(0, Math.min(120, Number(c.prealert_minutes) || 0));
      if (!pre || !(c.schedules || []).length) continue;
      if (!(await access.ok(g.id, 'prayer').catch(() => true))) continue;
      for (const s of c.schedules) {
        if (!s.city) continue;
        const chId = s.prealert_channel || s.channel;
        if (!chId) continue;
        const now = new Date();
        const dateKey = now.toISOString().slice(0, 10);
        const day = await islamic.dayTimings(s, dateKey);
        const local = new Intl.DateTimeFormat('en-GB', { timeZone: day.tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
        const nowMin = hmToMin(local);
        if (nowMin == null) continue;
        for (const d of duePreAlerts(day.t, nowMin, pre)) {
          const claim = await db.q('INSERT INTO prayer_prealerts(guild_id,schedule_id,day,prayer) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING 1',
            [g.id, String(s.id ?? s.city), dateKey, d.prayer]);
          if (!claim.rowCount) continue; // اتبعت قبل كده
          const ch = g.channels.cache.get(chId);
          if (!ch) continue;
          const role = s.prealert_role || s.mention_role;
          await ch.send({
            content: role ? `<@&${role}>` : undefined,
            embeds: [embed(`⏰ تنبيه: أذان **${d.name}** بعد **${pre} دقيقة** (الساعة ${d.time}) بتوقيت ${s.city}\nاستعد للصلاة 🤲`, `تنبيه قبل أذان ${d.name}`).setColor(0xc9a227)],
            allowedMentions: { parse: ['roles'] },
          }).catch(() => {});
        }
      }
    } catch (e) { console.error('[prayerPlus]', g.id, e.message); }
  }
}

// ===== كارت المواقيت (cardKit الموحّد) =====
// بيرسم كارت مواقيت اليوم لكل مدن الجداول المضبوطة (حد أقصى 4 مدن).
// cities: [{ city, tz, timings }] — بتتجهّز من dayTimings في cardForGuild.
function renderCard(cities, dateLabel, accent = '#f5c542') {
  const W = 1000;
  const blockH = 64 + ORDER.length * 62;
  const H = 196 + cities.length * blockH + 64;
  const acc = kit.accentOf(accent, kit.GOLD);
  const { c, ctx } = kit.shell(W, H, {
    kicker: 'MEGZ | PRAYER TIMES', footer: dateLabel || '', accent: acc,
  });
  kit.titleRow(ctx, W, 'Prayer times', '🕌 مواقيت الصلاة');
  let y = 168;
  for (const city of cities) {
    kit.text(ctx, `📍 ${city.city}`, W - 52, y + 34,
      { weight: 700, size: 32, color: acc, align: 'right', maxW: W - 104 });
    kit.listRows(ctx, ORDER.map((k) => ({
      label: NAMES[k], value: String(city.timings[k] || '--:--').slice(0, 5), accent: acc,
    })), 52, y + 52, W - 104, { rowH: 52, gap: 10, accent: acc });
    y += blockH;
  }
  return c.toBuffer('image/png');
}

async function cardForGuild(g, c) {
  const schedules = (c.schedules || []).filter((s) => s.city).slice(0, 4);
  if (!schedules.length) return null;
  const dateKey = new Date().toISOString().slice(0, 10);
  const cities = [];
  for (const s of schedules) {
    const day = await islamic.dayTimings(s, dateKey);
    cities.push({ city: s.city, tz: day.tz, timings: day.t });
  }
  const dateLabel = new Intl.DateTimeFormat('ar-EG', { timeZone: cities[0].tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  const accent = /^#[0-9a-f]{6}$/i.test(c.card_color || '') ? c.card_color : '#f5c542';
  return renderCard(cities, dateLabel, accent);
}


// ===== عرض «فاذكروني» بهوية MeGz: كارت اليوم + بانر الأذان + أزرار =====
const { AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const ALL = ['Fajr', 'Sunrise', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
const ALL_NAMES = { ...NAMES, Sunrise: 'الشروق' };
const ICONS = { Fajr: '🌅', Sunrise: '☀️', Dhuhr: '🌞', Asr: '🌤️', Maghrib: '🌇', Isha: '🌙' };
const CITY_AR = { cairo: 'القاهرة', alexandria: 'الإسكندرية', giza: 'الجيزة', mansoura: 'المنصورة', tanta: 'طنطا', asyut: 'أسيوط', luxor: 'الأقصر', aswan: 'أسوان', suez: 'السويس', ismailia: 'الإسماعيلية', 'port said': 'بورسعيد', zagazig: 'الزقازيق', damietta: 'دمياط', fayoum: 'الفيوم', minya: 'المنيا', sohag: 'سوهاج', qena: 'قنا', 'beni suef': 'بني سويف', hurghada: 'الغردقة', 'sharm el sheikh': 'شرم الشيخ' };
const COUNTRY_AR = { egypt: 'مصر', 'saudi arabia': 'السعودية', uae: 'الإمارات', 'united arab emirates': 'الإمارات', kuwait: 'الكويت', qatar: 'قطر', jordan: 'الأردن', palestine: 'فلسطين', lebanon: 'لبنان', syria: 'سوريا', iraq: 'العراق', yemen: 'اليمن', oman: 'عُمان', bahrain: 'البحرين', libya: 'ليبيا', tunisia: 'تونس', algeria: 'الجزائر', morocco: 'المغرب', sudan: 'السودان' };
const cityAr = (s) => CITY_AR[String(s?.city || '').trim().toLowerCase()] || String(s?.city || '');
const countryAr = (s) => COUNTRY_AR[String(s?.country || '').trim().toLowerCase()] || String(s?.country || '');
const placeLabel = (s) => [cityAr(s), countryAr(s)].filter(Boolean).join(' - ');
const isEgypt = (s) => /^(egypt|مصر)$/i.test(String(s?.country || '').trim()) || !!CITY_AR[String(s?.city || '').trim().toLowerCase()];
const arDigits = (v) => String(v).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
// "05:18" -> "٥:١٨ ص" ، "17:05" -> "٥:٠٥ م"
function fmt12(hm) {
  const m = hmToMin(hm); if (m == null) return '--:--';
  let h = Math.floor(m / 60); const suf = h >= 12 ? 'م' : 'ص'; h = h % 12 || 12;
  return `${arDigits(h)}:${arDigits(String(m % 60).padStart(2, '0'))} ${suf}`;
}
function hijriLabel(day) {
  const h = day?.date?.hijri;
  if (h?.day && h?.month?.ar && h?.year) return `${arDigits(h.day)} ${h.month.ar} ${arDigits(h.year)}هـ`;
  try { return new Intl.DateTimeFormat('ar-EG-u-ca-islamic', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()); } catch { return ''; }
}
function gregLabel(day, tz) {
  const g = day?.date?.gregorian;
  if (g?.day && g?.month?.en && g?.year) {
    try { return new Intl.DateTimeFormat('ar-EG', { timeZone: tz || 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()); } catch { /* fall */ }
  }
  return new Intl.DateTimeFormat('ar-EG', { timeZone: tz || 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
}
// الصلاة اللي بعد الحالية (الشروق مش صلاة فمش في حساب التالية)
function nextPrayer(prayer) {
  const i = ORDER.indexOf(prayer);
  return ORDER[(i + 1) % ORDER.length];
}
// epoch لوقت محلي HH:MM في منطقة زمنية، النهاردة أو بكرة (addDays)
function epochInTz(tz, hm, addDays = 0, now = new Date()) {
  const m = hmToMin(hm); if (m == null) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, mo, d] = parts.split('-').map(Number);
  let guess = Date.UTC(y, mo - 1, d + addDays, Math.floor(m / 60), m % 60);
  for (let k = 0; k < 2; k++) {
    const local = new Date(new Date(guess).toLocaleString('en-US', { timeZone: tz }));
    const utc = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' }));
    guess += (Date.UTC(y, mo - 1, d + addDays, Math.floor(m / 60), m % 60) - guess) + (utc - local) - (Date.UTC(y, mo - 1, d + addDays, Math.floor(m / 60), m % 60) - guess);
    // تبسيط: offset = utc-local عند guess
    guess = Date.UTC(y, mo - 1, d + addDays, Math.floor(m / 60), m % 60) + (utc - local);
  }
  return Math.floor(guess / 1000);
}
function drawEgyptFlag(ctx, x, y, w, h) {
  const stripe = h / 3;
  ctx.save(); kit.rr(ctx, x, y, w, h, 14); ctx.clip();
  ctx.fillStyle = '#ce1126'; ctx.fillRect(x, y, w, stripe);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y + stripe, w, stripe);
  ctx.fillStyle = '#000000'; ctx.fillRect(x, y + stripe * 2, w, stripe);
  // نسر صلاح الدين مبسّط دهبي في النص
  const cx = x + w / 2, cy = y + h / 2;
  ctx.fillStyle = '#c9a227';
  ctx.beginPath(); ctx.ellipse(cx, cy, w * 0.055, stripe * 0.34, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(cx - w * 0.13, cy - stripe * 0.05); ctx.lineTo(cx - w * 0.045, cy - stripe * 0.28); ctx.lineTo(cx, cy - stripe * 0.38); ctx.lineTo(cx + w * 0.045, cy - stripe * 0.28); ctx.lineTo(cx + w * 0.13, cy - stripe * 0.05); ctx.lineTo(cx + w * 0.06, cy + stripe * 0.05); ctx.lineTo(cx + w * 0.06, cy + stripe * 0.3); ctx.lineTo(cx - w * 0.06, cy + stripe * 0.3); ctx.lineTo(cx - w * 0.06, cy + stripe * 0.05); ctx.closePath(); ctx.fill();
  ctx.fillRect(cx - w * 0.09, cy + stripe * 0.3, w * 0.18, stripe * 0.12);
  ctx.restore();
  ctx.strokeStyle = 'rgba(245,197,66,.8)'; ctx.lineWidth = 2.5; kit.rr(ctx, x, y, w, h, 14); ctx.stroke();
}
function drawMosque(ctx, W, baseY, color = 'rgba(10,4,20,.92)') {
  ctx.fillStyle = color;
  ctx.fillRect(0, baseY, W, 400);
  const cx = W / 2;
  ctx.beginPath(); ctx.arc(cx, baseY, 58, Math.PI, 0); ctx.fill();
  ctx.fillRect(cx - 3, baseY - 86, 6, 32);
  ctx.fillStyle = '#f5c542'; kit.text(ctx, '☪', cx, baseY - 78, { size: 26, align: 'center', maxW: 50 });
  ctx.fillStyle = color;
  for (const dx of [-330, 330]) {
    ctx.fillRect(cx + dx - 11, baseY - 104, 22, 104);
    ctx.beginPath(); ctx.moveTo(cx + dx - 18, baseY - 104); ctx.lineTo(cx + dx, baseY - 146); ctx.lineTo(cx + dx + 18, baseY - 104); ctx.closePath(); ctx.fill();
    ctx.fillRect(cx + dx - 20, baseY - 72, 40, 8);
  }
  for (const dx of [-175, 175]) { ctx.beginPath(); ctx.arc(cx + dx, baseY, 36, Math.PI, 0); ctx.fill(); }
}
// كارت «أوقات صلاة اليوم»: علم + ٦ خانات (فجر/شروق/ظهر/عصر/مغرب/عشاء) + تاريخين
function renderDayCard({ schedule, day, accent = '#f5c542' }) {
  const W = 1200, H = 760;
  const acc = kit.accentOf(accent, kit.GOLD);
  const { c, ctx } = kit.shell(W, H, { kicker: 'MEGZ | PRAYER TIMES', accent: acc });
  kit.text(ctx, `مواقيت الصلاة في ${placeLabel(schedule)} اليوم`, W - 52, 126, { weight: 700, size: 42, color: '#fff', align: 'right', maxW: W - 104 });
  // شارة العنوان
  kit.panel(ctx, W - 470, 148, 418, 62, { accent: acc, fill: 'rgba(245,197,66,.92)' });
  kit.text(ctx, '🕐 أوقات صلاة اليوم', W - 261, 190, { weight: 700, size: 32, color: '#1e0a33', align: 'center', maxW: 400 });
  kit.text(ctx, `📍 ${placeLabel(schedule)}`, 52, 190, { weight: 700, size: 30, color: acc, maxW: 560 });
  drawMosque(ctx, W, H - 64);
  // العلم شمال
  if (isEgypt(schedule)) drawEgyptFlag(ctx, 64, 246, 360, 240);
  else { kit.panel(ctx, 64, 246, 360, 240, { accent: acc }); kit.text(ctx, '🕌', 244, 400, { size: 110, align: 'center', maxW: 300 }); }
  kit.text(ctx, placeLabel(schedule), 244, 532, { weight: 700, size: 28, color: '#fff', align: 'center', maxW: 380 });
  kit.text(ctx, hijriLabel(day), 244, 572, { size: 24, color: kit.FAINT, align: 'center', maxW: 380 });
  // خانات المواقيت يمين: عمودين × ٣ صفوف (يمين: فجر/ظهر/مغرب — شمال: شروق/عصر/عشاء زي المرجع)
  const cols = [['Fajr', 'Dhuhr', 'Maghrib'], ['Sunrise', 'Asr', 'Isha']];
  const gx = [816, 480], gw = 320, gh = 104, gap = 18, gy = 246;
  cols.forEach((col, ci) => col.forEach((k, ri) => {
    const x = gx[ci], y = gy + ri * (gh + gap);
    kit.panel(ctx, x, y, gw, gh, { accent: acc });
    kit.text(ctx, `${ICONS[k]} ${ALL_NAMES[k]}`, x + gw - 24, y + 42, { weight: 700, size: 30, color: '#fff', align: 'right', maxW: gw - 48 });
    kit.text(ctx, fmt12(day.t[k]), x + gw - 24, y + 86, { weight: 700, size: 34, color: acc, align: 'right', maxW: gw - 48 });
  }));
  kit.text(ctx, `${hijriLabel(day)} • ${gregLabel(day, day.tz)}`, 52, H - 24, { size: 21, color: '#fff', maxW: W - 260 });
  kit.text(ctx, 'M̷e̷G̷z̷', W - 52, H - 24, { weight: 700, size: 25, color: kit.GOLD, align: 'right', maxW: 160 });
  return c.toBuffer('image/png');
}
// بانر «حان موعد أذان [الصلاة]»
function renderAdhanBanner({ schedule, prayer, accent = '#f5c542' }) {
  const W = 1200, H = 360;
  const acc = kit.accentOf(accent, kit.GOLD);
  const { c, ctx } = kit.shell(W, H, { kicker: 'MEGZ | ADHAN', accent: acc });
  drawMosque(ctx, W, H - 56);
  kit.text(ctx, '🌙', 120, 190, { size: 92, align: 'center', maxW: 160 });
  kit.text(ctx, `حان موعد أذان ${NAMES[prayer] || prayer}`, W - 64, 178, { weight: 700, size: 64, color: '#fff', align: 'right', maxW: W - 280 });
  kit.text(ctx, `بتوقيت ${placeLabel(schedule)}`, W - 64, 238, { size: 32, color: acc, align: 'right', maxW: W - 280 });
  kit.text(ctx, placeLabel(schedule), 52, H - 20, { size: 21, color: '#fff', maxW: 400 });
  kit.text(ctx, 'M̷e̷G̷z̷', W - 52, H - 20, { weight: 700, size: 25, color: kit.GOLD, align: 'right', maxW: 160 });
  return c.toBuffer('image/png');
}
function prayerButtons(prayer) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`pry:adhkar:${prayer}`).setLabel('أذكار وأدعية').setEmoji('🤲').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`pry:info:${prayer}`).setLabel(`معلومات عن صلاة ${NAMES[prayer] || ''}`).setEmoji('🕌').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`pry:share:${prayer}`).setLabel('مشاركة').setEmoji('↗️').setStyle(ButtonStyle.Primary),
  )];
}
const PRAYER_INFO = {
  Fajr: 'صلاة الفجر ركعتان فرضًا، ووقتها من طلوع الفجر الصادق إلى شروق الشمس. قال ﷺ: «ركعتا الفجر خيرٌ من الدنيا وما فيها» (مسلم) — يقصد سنة الفجر القبلية.',
  Dhuhr: 'صلاة الظهر أربع ركعات فرضًا، ووقتها من زوال الشمس إلى أن يصير ظل كل شيء مثله. سنتها أربع قبلها وركعتان بعدها.',
  Asr: 'صلاة العصر أربع ركعات فرضًا، ووقتها إلى اصفرار الشمس. قال ﷺ: «من فاتته صلاة العصر فكأنما وُتر أهله وماله» (متفق عليه).',
  Maghrib: 'صلاة المغرب ثلاث ركعات فرضًا، ووقتها من غروب الشمس إلى مغيب الشفق الأحمر. سنتها ركعتان بعدها.',
  Isha: 'صلاة العشاء أربع ركعات فرضًا، ووقتها إلى نصف الليل. قال ﷺ: «لو يعلم الناس ما في العتمة والصبح لأتوهما ولو حبوًا» (متفق عليه).',
};
// رسالة الأذان الكاملة: كارت اليوم + نص الحان + بانر + أزرار
function adhanMessage({ schedule, prayer, day, now = new Date(), extra = '' }) {
  const next = nextPrayer(prayer);
  const addDays = ORDER.indexOf(next) <= ORDER.indexOf(prayer) ? 1 : 0;
  const ts = epochInTz(day.tz, day.t[next], addDays, now);
  const card = new AttachmentBuilder(renderDayCard({ schedule, day }), { name: 'prayer-day.png' });
  const banner = new AttachmentBuilder(renderAdhanBanner({ schedule, prayer }), { name: 'adhan-banner.png' });
  const e1 = new EmbedBuilder().setColor(0xf5c542)
    .setTitle(`مواقيت الصلاة في ${placeLabel(schedule)} اليوم`)
    .setImage('attachment://prayer-day.png');
  const desc = [
    `🕌 **حان الآن موعد أذان ${NAMES[prayer]} بتوقيت ${placeLabel(schedule)}**`,
    `• ${hijriLabel(day)} الموافق ${gregLabel(day, day.tz)}`,
    '',
    `وقت الصلاة التالية **${NAMES[next]}** بعد:${ts ? ` <t:${ts}:R>` : ''} (${fmt12(day.t[next])})`,
    extra,
  ].filter(Boolean).join('\n');
  const e2 = new EmbedBuilder().setColor(0x2a1150).setDescription(desc).setImage('attachment://adhan-banner.png');
  return { embeds: [e1, e2], files: [card, banner], components: prayerButtons(prayer) };
}
// معالج أزرار pry:* (بيتسجل في buttons.js)
async function onButton(i) {
  const [, action, prayer] = String(i.customId).split(':');
  if (action === 'info') {
    return i.reply({ embeds: [embed(PRAYER_INFO[prayer] || 'معلومات الصلاة غير متاحة.', `🕌 صلاة ${NAMES[prayer] || ''}`)], flags: 64 });
  }
  if (action === 'adhkar') {
    const pool = require('./islamicpool');
    const [t, s] = pool.ADHKAR[Math.floor(Math.random() * pool.ADHKAR.length)];
    const d = pool.DUAS[Math.floor(Math.random() * pool.DUAS.length)];
    const dua = Array.isArray(d) ? d[0] : '';
    return i.reply({ embeds: [embed(`**${t}**${s ? `\n*${s}*` : ''}${dua ? `\n\n🤲 ${dua}` : ''}`, '🤲 أذكار وأدعية')], flags: 64 });
  }
  if (action === 'share') {
    await i.deferReply({ flags: 64 });
    try {
      const c = await cfg.get(i.guild.id, 'prayer');
      const s = (c.schedules || []).find((x) => x.city);
      if (!s) return i.editReply({ embeds: [embed('مفيش جداول مواقيت مضبوطة في السيرفر ده.')] });
      const day = await islamic.dayTimings(s, new Date().toISOString().slice(0, 10));
      const buf = renderDayCard({ schedule: s, day });
      return i.editReply({
        content: `🕌 مواقيت الصلاة في ${placeLabel(s)} اليوم — ${hijriLabel(day)}`,
        files: [new AttachmentBuilder(buf, { name: 'prayer-day.png' })],
      });
    } catch (e) { console.error('[pry:share]', e.message); return i.editReply({ embeds: [embed('معرفتش أجهّز الكارت دلوقتي، جرب تاني.')] }); }
  }
}

module.exports = { tick, init, cardForGuild, renderCard, renderDayCard, renderAdhanBanner, adhanMessage, prayerButtons, onButton, _t: { duePreAlerts, hmToMin, minToHm, ORDER, ALL, fmt12, nextPrayer, epochInTz, placeLabel, hijriLabel, PRAYER_INFO } };
