const { embed } = require('./utils');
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

async function ayah(n, editions) {
  const r = await fetch(`https://api.alquran.cloud/v1/ayah/${n}/editions/${editions}`);
  if (!r.ok) throw new Error('quran api');
  return (await r.json()).data;
}

const BUILDERS = {
  adhkar: async (c) => embed(`**${ADHKAR[Math.floor(Math.random() * ADHKAR.length)]}**`, '🤍 ذِكر'),
  duas: async (c) => embed(`**${DUAS[Math.floor(Math.random() * DUAS.length)]}**`, '🤲 دعاء'),
  quran: async (c) => {
    const n = Math.floor(Math.random() * 6236) + 1;
    const [a] = await ayah(n, 'quran-uthmani');
    return embed(`**${a.text}**\n\n📖 سورة ${a.surah.name} — آية ${a.numberInSurah}\n🎧 [استمع للتلاوة](https://cdn.islamic.network/quran/audio/128/ar.alafasy/${a.number}.mp3)`, '📖 آية');
  },
  learnverse: async (c) => {
    const n = Math.floor(Math.random() * 6236) + 1;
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
      if (!last.has(key)) { last.set(key, Date.now()); continue; }
      if (Date.now() - last.get(key) < every) continue;
      if (!(await access.ok(g.id, svc))) continue;
      const ch = g.channels.cache.get(c.channel);
      if (!ch) continue;
      last.set(key, Date.now());
      try {
        const e = (await BUILDERS[svc](c)).setColor(msgs.colorOf(c.color));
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
  const r = await fetch(url);
  if (!r.ok) throw new Error('aladhan api');
  const j = (await r.json()).data;
  const v = { t: j.timings, tz: j.meta.timezone };
  timings.set(key, v);
  if (timings.size > 200) timings.delete(timings.keys().next().value);
  return v;
}

async function prayerJob(client) {
  for (const g of client.guilds.cache.values()) {
    const c = await cfg.get(g.id, 'prayer');
    if (!(c.schedules || []).length || !(await access.ok(g.id, 'prayer'))) continue;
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
          if (ch) ch.send({ content: s.mention_role ? `<@&${s.mention_role}>` : undefined, embeds: [embed(`🕌 حان الآن موعد أذان **${ar}** بتوقيت ${s.city}\n⏰ ${local}`, `أذان ${ar}`).setColor(0x17b7ad)], allowedMentions: { parse: ['roles'] } }).catch(() => {});
          const vc = s.adhan_voice && g.channels.cache.get(s.adhan_voice);
          if (vc) {
            try {
              const { useMainPlayer } = require('discord-player');
              await useMainPlayer().play(vc, s.adhan_query || 'أذان مكة المكرمة', { nodeOptions: { leaveOnEnd: true, leaveOnEndCooldown: 5000, selfDeaf: true, volume: 70 } });
            } catch (e) { console.error('[adhan]', e.message); }
          }
        }
      } catch (e) { console.error('[prayer]', e.message); }
    }
  }
  if (sent.size > 2000) sent.clear();
}

module.exports = { periodic, prayerJob };
