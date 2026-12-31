const { embed } = require('./utils');
const { Readable } = require('stream');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const msgs = require('./message');

const ADHKAR = [
  'سبحان الله وبحمده، سبحان الله العظيم.', 'لا حول ولا قوة إلا بالله.', 'أستغفر الله العظيم وأتوب إليه.',
  'اللهم صلِّ وسلِّم على نبينا محمد.', 'لا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير.',
  'سبحان الله، والحمد لله، ولا إله إلا الله، والله أكبر.', 'حسبي الله لا إله إلا هو عليه توكلت وهو رب العرش العظيم.',
  'رضيت بالله ربًّا، وبالإسلام دينًا، وبمحمد ﷺ نبيًّا.', 'يا حيّ يا قيّوم برحمتك أستغيث.', 'الحمد لله حمدًا كثيرًا طيبًا مباركًا فيه.',
];
const DUAS = [
  'رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الْآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ.', 'رَبِّ اشْرَحْ لِي صَدْرِي وَيَسِّرْ لِي أَمْرِي.',
  'رَبِّ زِدْنِي عِلْمًا.', 'رَبَّنَا تَقَبَّلْ مِنَّا إِنَّكَ أَنتَ السَّمِيعُ الْعَلِيمُ.', 'رَبَّنَا اغْفِرْ لِي وَلِوَالِدَيَّ وَلِلْمُؤْمِنِينَ يَوْمَ يَقُومُ الْحِسَابُ.',
  'اللهم إنك عفوٌّ تحب العفو فاعفُ عني.', 'اللهم إني أسألك الهدى والتقى والعفاف والغنى.', 'اللهم اجعل القرآن ربيع قلوبنا ونور صدورنا.',
];
const last = new Map();
const hooks = new Map();

async function post(channel, c, payload) {
  if (c.webhook_name) {
    try {
      let hook = hooks.get(channel.id);
      if (!hook) { hook = (await channel.fetchWebhooks()).find((h) => h.owner?.id === channel.client.user.id && h.name === 'MeGz') || await channel.createWebhook({ name: 'MeGz' }); hooks.set(channel.id, hook); }
      return hook.send({ ...payload, username: c.webhook_name, avatarURL: /^https?:\/\//.test(c.webhook_avatar) ? c.webhook_avatar : undefined });
    } catch { /* fallback */ }
  }
  return channel.send(payload);
}

// آخر مرة اتبعت فيها كل خدمة: متخزنة في الداتابيز عشان ريستارت البوت ميصفّرش العدّاد
async function lastRun(key) {
  if (last.has(key)) return last.get(key);
  const { rows } = await db.q('SELECT last_run FROM job_state WHERE key=$1', [key]).catch(() => ({ rows: [] }));
  const t = rows[0] ? new Date(rows[0].last_run).getTime() : null;
  if (t) last.set(key, t);
  return t;
}
async function markRun(key) {
  const now = Date.now();
  last.set(key, now);
  await db.q(`INSERT INTO job_state(key,last_run) VALUES($1,NOW()) ON CONFLICT (key) DO UPDATE SET last_run=NOW()`, [key]).catch(() => {});
  return now;
}

// الآيات بتتخزن في الذاكرة وفي الداتابيز (النص ثابت، فمفيش داعي لطلب الـ API كل مرة)
const ayahMem = new Map();
async function ayah(n, editions) {
  const key = `${n}|${editions}`;
  if (ayahMem.has(key)) return ayahMem.get(key);
  const { rows } = await db.q('SELECT data FROM ayah_cache WHERE cache_key=$1', [key]).catch(() => ({ rows: [] }));
  if (rows[0]) { ayahMem.set(key, rows[0].data); return rows[0].data; }
  const r = await fetch(`https://api.alquran.cloud/v1/ayah/${n}/editions/${editions}`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('quran api');
  const data = (await r.json()).data;
  ayahMem.set(key, data);
  if (ayahMem.size > 500) ayahMem.delete(ayahMem.keys().next().value);
  await db.q('INSERT INTO ayah_cache(cache_key,data) VALUES($1,$2) ON CONFLICT DO NOTHING', [key, JSON.stringify(data)]).catch(() => {});
  return data;
}

// بيختار عنصر من غير ما يكرر آخر اللي اتبعت (بدل Math.random العادي)
const lastPick = new Map();
function pick(name, arr) {
  let i;
  do { i = Math.floor(Math.random() * arr.length); } while (arr.length > 1 && i === lastPick.get(name));
  lastPick.set(name, i);
  return arr[i];
}

const pool = require('./islamicpool');
const DATA = (() => { try { return require('./data/islamic.json'); } catch { return { adhkar: [], duas: [] }; } })();
const ALL_ADHKAR = [...pool.ADHKAR, ...DATA.adhkar];
// الأدعية: نصوص + أدعية قرآنية (مرجع سورة:آية، والنص بيتجاب من الـ API)
const ALL_DUAS = [...pool.DUAS, ...DATA.duas, ...pool.QURAN_DUAS.map((r) => ({ q: r }))];
const cut = (t) => (t.length > 3900 ? t.slice(0, 3900) + '…' : t);
const src = (s) => (s ? `\n\n*${s}*` : '');

const BUILDERS = {
  adhkar: async (c, gid) => {
    const [t, s] = ALL_ADHKAR[await pool.draw(`${gid}:adhkar`, ALL_ADHKAR.length)];
    return embed(`**${cut(t)}**${src(s)}`, '🤍 ذِكر');
  },
  duas: async (c, gid) => {
    const it = ALL_DUAS[await pool.draw(`${gid}:duas`, ALL_DUAS.length)];
    if (Array.isArray(it)) return embed(`**${cut(it[0])}**${src(it[1])}`, '🤲 دعاء');
    const [a] = await ayah(it.q, 'quran-uthmani');
    return embed(`**${a.text}**\n\n📖 سورة ${a.surah.name} — آية ${a.numberInSurah}`, '🤲 دعاء من القرآن');
  },
  quran: async (c, gid) => {
    const n = (await pool.draw(`${gid}:quran`, 6236)) + 1;
    const [a] = await ayah(n, 'quran-uthmani');
    return embed(`**${a.text}**\n\n📖 سورة ${a.surah.name} — آية ${a.numberInSurah}\n🎧 [استمع للتلاوة](https://cdn.islamic.network/quran/audio/128/ar.alafasy/${a.number}.mp3)`, '📖 آية');
  },
  learnverse: async (c, gid) => {
    const n = (await pool.draw(`${gid}:learnverse`, 6236)) + 1;
    const [a, t] = await ayah(n, 'quran-uthmani,ar.muyassar');
    return embed(`**${a.text}**\n📖 سورة ${a.surah.name} — آية ${a.numberInSurah}\n\n**التفسير الميسر:**\n${String(t.text).slice(0, 1500)}`, '🕌 علمني آية وتفسير');
  },
};

// بتتنادى كل دقيقة
async function periodic(client) {
  for (const g of client.guilds.cache.values()) {
    for (const svc of Object.keys(BUILDERS)) {
      const c = await cfg.get(g.id, svc);
      if (!c.channel) continue;
      const key = `${g.id}:${svc}`, every = Math.min(2880, Math.max(20, Number(c.interval_minutes) || 30)) * 60000;
      const prev = await lastRun(key);
      if (!prev) { await markRun(key); continue; }
      if (Date.now() - prev < every) continue;
      if (!(await access.ok(g.id, svc))) continue;
      const ch = g.channels.cache.get(c.channel);
      if (!ch) continue;
      await markRun(key);
      try {
        const e = (await BUILDERS[svc](c, g.id)).setColor(msgs.colorOf(c.color));
        await post(ch, c, { content: c.mention_role ? `<@&${c.mention_role}>` : undefined, embeds: [e], allowedMentions: { parse: ['roles'] } });
      } catch (e) { console.error(`[islamic:${svc}]`, e.message); }
    }
  }
}

// ===== مواقيت الصلاة =====
const NAMES = { Fajr: 'الفجر', Dhuhr: 'الظهر', Asr: 'العصر', Maghrib: 'المغرب', Isha: 'العشاء' };
const timings = new Map();
const sent = new Set();

async function dayTimings(s, dateKey) {
  const key = `${s.city}|${s.country}|${s.method}|${s.asr}|${dateKey}`;
  if (timings.has(key)) return timings.get(key);
  const url = `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(s.city)}&country=${encodeURIComponent(s.country || '')}&method=${Number(s.method) || 5}&school=${s.asr === 'hanafi' ? 1 : 0}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('aladhan api');
  const j = (await r.json()).data;
  const v = { t: j.timings, tz: j.meta.timezone, date: j.date || null }; // date: هجري/ميلادي من نفس رد Aladhan
  timings.set(key, v);
  if (timings.size > 200) timings.delete(timings.keys().next().value);
  return v;
}

// الأذان على بوت القرآن (مفيش discord-player هناك): بث مباشر بـ discord-voip.
// الأولوية: أذان مخصوص مرفوع > رابط صوتي مباشر في adhan_query > أذان افتراضي.
// الإذاعة بتقف مؤقتًا وترجع بعد الأذان لو في نفس الروم؛ لو روم الأذان مختلفة
// والإذاعة شغالة، التنبيه النصي بس (البوت مينفعش يكون في رومين) والإذاعة متتكسرش.
const DEFAULT_ADHAN_URL = 'https://www.islamcan.com/audio/adhan/azan2.mp3';
const isDirectAudioUrl = (u) => /^https?:\/\//i.test(String(u || '').trim());

async function playStream(g, vc, url, maxSeconds = 360) {
  const v = require('discord-voip');
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok || !res.body) throw new Error(`adhan stream HTTP ${res.status}`);
  let conn = v.getVoiceConnection(g.id);
  let own = false;
  if (!conn) {
    conn = v.joinVoiceChannel({ channelId: vc.id, guildId: g.id, adapterCreator: g.voiceAdapterCreator, selfDeaf: true });
    own = true;
  }
  const maxMs = maxSeconds * 1000 + 15000;
  try {
    await v.entersState(conn, v.VoiceConnectionStatus.Ready, 10000);
    const player = v.createAudioPlayer();
    conn.subscribe(player);
    player.play(v.createAudioResource(Readable.fromWeb(res.body), { inlineVolume: true }));
    await Promise.race([
      v.entersState(player, v.AudioPlayerStatus.Playing, 8000).then(() => v.entersState(player, v.AudioPlayerStatus.Idle, maxMs)),
      new Promise((r) => setTimeout(r, maxMs + 10000)),
    ]);
    player.stop(true);
  } finally {
    if (own) { try { conn.destroy(); } catch { /* ignore */ } }
  }
}

// أذان مخصوص مرفوع من الداشبورد (جدول adhan_audio): تشغيل مباشر من قاعدة البيانات من غير بحث. لو البوت مشغول بنرجع للافتراضي
async function playCustom(g, vc, data, seconds) {
  const v = require('discord-voip');
  let conn = v.getVoiceConnection(g.id);
  let own = false;
  if (!conn) {
    conn = v.joinVoiceChannel({ channelId: vc.id, guildId: g.id, adapterCreator: g.voiceAdapterCreator, selfDeaf: true });
    own = true;
  }
  const maxMs = Math.min(360, Math.max(10, Number(seconds) || 240)) * 1000 + 15000;
  console.log(`[adhan:custom] playing uploaded adhan (${data.length} bytes, ${seconds || '?'}s) in ${vc.name || vc.id}`);
  try {
    await v.entersState(conn, v.VoiceConnectionStatus.Ready, 10000);
    const player = v.createAudioPlayer();
    conn.subscribe(player);
    player.play(v.createAudioResource(Readable.from([data])));
    await Promise.race([
      v.entersState(player, v.AudioPlayerStatus.Playing, 8000).then(() => v.entersState(player, v.AudioPlayerStatus.Idle, maxMs)),
      new Promise((r) => setTimeout(r, maxMs + 10000)),
    ]);
    player.stop(true);
  } finally {
    if (own) { try { conn.destroy(); } catch { /* ignore */ } }
  }
}

async function prayerJob(client) {
  for (const g of client.guilds.cache.values()) {
    const c = await cfg.get(g.id, 'prayer');
    if (!(c.schedules || []).length || !(await access.ok(g.id, 'prayer'))) continue;
    // الوضع الموسمي: هل السيرفر مفعّل وضع رمضان وإحنا فعلاً في رمضان؟
    let ramadan = false;
    try {
      const oc = await cfg.get(g.id, 'occasions');
      if (oc?.seasonal_mode) ramadan = require('./events/occasions')._t.hijri(new Date(), Number(oc.hijri_offset) || 0).m === 9;
    } catch { ramadan = false; }
    for (const s of c.schedules) {
      if (!s.city || !s.channel) continue;
      try {
        const now = new Date();
        const dateKey = now.toISOString().slice(0, 10);
        const day = await dayTimings(s, dateKey);
        const local = new Intl.DateTimeFormat('en-GB', { timeZone: day.tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
        for (const [p, ar] of Object.entries(NAMES)) {
          if (String(day.t[p]).slice(0, 5) !== local) continue;
          const sk = `${g.id}:${s.id}:${dateKey}:${p}`;
          if (sent.has(sk)) continue;
          sent.add(sk);
          const ch = g.channels.cache.get(s.channel);
          let desc = `🕌 حان الآن موعد أذان **${ar}** بتوقيت ${s.city}\n⏰ ${local}`;
          if (ramadan && p === 'Maghrib') desc += '\n🌙 **تقبّل الله صيامكم — إفطار مبارك**';
          else if (ramadan && p === 'Fajr') desc += '\n🌙 **الإمساك** — نية الصيام من الفجر';
          if (ch) {
            try {
              const payload = require('./prayerPlus').adhanMessage({ schedule: s, prayer: p, day, now, extra: ramadan && p === 'Maghrib' ? '🌙 **تقبّل الله صيامكم — إفطار مبارك**' : ramadan && p === 'Fajr' ? '🌙 **الإمساك** — نية الصيام من الفجر' : '' });
              await ch.send({ content: s.mention_role ? `<@&${s.mention_role}>` : undefined, ...payload, allowedMentions: { parse: ['roles'] } });
            } catch (e) { console.error('[adhan-card]', e.message); ch.send({ content: s.mention_role ? `<@&${s.mention_role}>` : undefined, embeds: [embed(desc, `أذان ${ar}`).setColor(0x17b7ad)], allowedMentions: { parse: ['roles'] } }).catch(() => {}); }
          }
          const vc = s.adhan_voice && g.channels.cache.get(s.adhan_voice);
          if (s.adhan_voice && !vc) console.log('[adhan] saved voice channel not found');
          if (vc) {
            const radio = require('./quranRadio');
            const hold = radio.pauseForAdhan(g);
            try {
              if (hold.held && hold.channelId && String(hold.channelId) !== String(vc.id)) {
                console.log('[adhan] radio playing in another channel — text alert only, radio untouched');
              } else {
                let custom = false;
                if (s.adhan_audio) {
                  try {
                    const { rows: [a] } = await db.q('SELECT data, seconds FROM adhan_audio WHERE id=$1 AND guild_id=$2 AND done IS NOT FALSE', [Number(s.adhan_audio) || 0, g.id]);
                    if (a && a.data && a.data.length) { await playCustom(g, vc, a.data, a.seconds); custom = true; }
                    else console.log('[adhan:custom] saved audio not found in db, using default stream');
                  } catch (e) { console.error('[adhan:custom]', e.message); }
                }
                if (!custom) {
                  const url = isDirectAudioUrl(s.adhan_query) ? String(s.adhan_query).trim() : DEFAULT_ADHAN_URL;
                  if (s.adhan_query && !isDirectAudioUrl(s.adhan_query)) console.log('[adhan] search-text query not supported on Quran bot, using default adhan stream');
                  await playStream(g, vc, url);
                }
              }
            } catch (e) { console.error('[adhan]', e.message); }
            finally { radio.resumeAfterAdhan(g); }
          }
        }
      } catch (e) { console.error('[prayer]', e.message); }
    }
  }
  if (sent.size > 2000) sent.clear();
}

// dayTimings + NAMES مُصدَّرين لـ src/prayerPlus.js (تنبيهات قبل الأذان + كارت المواقيت)
// عشان يفضلوا على نفس مصدر المواقيت بالظبط — ممنوع أي مصدر مواقيت تاني.
module.exports = { periodic, prayerJob, dayTimings, NAMES, _t: { isDirectAudioUrl, DEFAULT_ADHAN_URL } };
