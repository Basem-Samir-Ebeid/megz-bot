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
function renderCard(cities, dateLabel, accent = '#c9a227') {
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
  const accent = /^#[0-9a-f]{6}$/i.test(c.card_color || '') ? c.card_color : '#c9a227';
  return renderCard(cities, dateLabel, accent);
}

module.exports = { tick, init, cardForGuild, renderCard, _t: { duePreAlerts, hmToMin, minToHm, ORDER } };
