// خدمة الميمز: ميم مضحك بيتنشر تلقائيًا في روم مخصص بمواعيد انت تحددها. مقفولة افتراضيًا.
// المصادر: ريديت (meme-api)، قنوات تليجرام عامة (المعاينة العامة t.me/s من غير حساب تليجرام)، وروم ميمز يدوي بيجمع منه البوت.
// بنرفض أي ميم NSFW أو سبويلر من ريديت، ومبنكررش ميم اتنشر قبل كده في نفس السيرفر، ولو كل الجديد خلص بنمسح السجل القديم ونحاول تاني.
const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');

const DEFAULT_SUBS = ['egyptian_memes', 'ArabMemes', 'arabmemes', 'Arabs', 'arabfunny', 'memes', 'wholesomememes', 'dankmemes', 'me_irl', 'funny'];
const DEFAULT_TG = ['errzzl', 'INFINTLES', 'absaaaa1', 'bestmemes'];
const LATE_MS = 10 * 60 * 1000; // لو البوت كان واقع أكتر من 10 دقايق عن الميعاد منسيبوش ينزل متأخر
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS meme_seen (guild_id TEXT, post_id TEXT, seen_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, post_id))');
      await db.q('CREATE TABLE IF NOT EXISTS meme_state (guild_id TEXT PRIMARY KEY, last_key TEXT, last_at BIGINT)');
      await db.q('CREATE TABLE IF NOT EXISTS meme_pool (guild_id TEXT, ref TEXT, url TEXT, title TEXT, posted BOOLEAN DEFAULT FALSE, added_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, ref))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 12 * 3600 * 1000);
  console.error('[memes]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ الميمز: مشكلة')] }); } catch { /* */ }
}
async function active(gid) {
  const c = await cfg.get(gid, 'memes');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'memes').catch(() => true))) return null;
  return c;
}

function localNow(tz) {
  let f;
  try { f = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  catch { f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
function parseTimes(s) {
  return [...new Set(String(s || '').split(/[,،\s]+/).map((x) => /^(\d{1,2}):(\d{2})$/.exec(x)).filter(Boolean)
    .map((m) => [Number(m[1]), Number(m[2])]).filter(([h, mi]) => h < 24 && mi < 60).map(([h, mi]) => h * 60 + mi))].sort((a, b) => a - b).slice(0, 12);
}
const okImg = (u) => /^https:\/\/(i\.redd\.it|i\.imgur\.com|preview\.redd\.it)\/[^\s]+\.(jpe?g|png|gif|webp)(\?.*)?$/i.test(u || '');
const UA = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' };

// محاولتين لكل طلب عشان فصل لحظي في النت ميبوظش الميعاد
async function tryFetch(url, headers) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: headers || UA });
      if (r.ok) return r;
    } catch { /* */ }
    if (!i) await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

async function fetchReddit(subs, stats) {
  const out = [];
  for (const sub of [...subs].sort(() => Math.random() - 0.5)) {
    const r = await tryFetch(`https://meme-api.com/gimme/${encodeURIComponent(sub)}/20`);
    if (!r) { stats.fetchFailed++; continue; }
    let j; try { j = await r.json(); } catch { stats.fetchFailed++; continue; }
    stats.fetchOk++;
    for (const m of (j.memes || [])) {
      if (!m || m.nsfw || m.spoiler || !okImg(m.url) || !m.postLink) { stats.filtered++; continue; }
      out.push({ ref: 'rd:' + String(m.postLink).split('/').pop(), url: m.url, title: String(m.title || '😂').slice(0, 250) });
    }
  }
  return out;
}

// تليجرام: بنقرأ المعاينة العامة للقناة (t.me/s) من غير أي حساب، وبناخد الرسايل اللي فيها صور
function parseTg(html) {
  const posts = [];
  const re = /data-post="([A-Za-z0-9_]+)\/(\d+)"/g;
  let m; const marks = [];
  while ((m = re.exec(html))) marks.push({ chan: m[1], id: m[2], at: m.index });
  for (let i = 0; i < marks.length; i++) {
    const seg = html.slice(marks[i].at, marks[i + 1]?.at ?? html.length);
    const img = /background-image:url\('(https:\/\/cdn\d*\.telesco\.pe\/file\/[^']+)'\)/.exec(seg)?.[1];
    if (!img) continue;
    const raw = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(seg)?.[1] || '';
    const txt = raw.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#33;/g, '!').trim();
    posts.push({ ref: `tg:${marks[i].chan}:${marks[i].id}`, url: img, title: (txt || '😂').slice(0, 250) });
  }
  return posts;
}
async function fetchTelegram(chans, stats) {
  const out = [];
  for (const ch of [...chans].sort(() => Math.random() - 0.5)) {
    const r = await tryFetch(`https://t.me/s/${encodeURIComponent(ch)}`);
    if (!r) { stats.fetchFailed++; continue; }
    let html; try { html = await r.text(); } catch { stats.fetchFailed++; continue; }
    const posts = parseTg(html);
    if (!posts.length) { stats.filtered++; continue; }
    stats.fetchOk++;
    out.push(...posts);
  }
  return out;
}

async function pickMeme(gid, c, stats) {
  // 1) روم الميمز اليدوي الأول: صاحب السيرفر حطهم بنفسه
  const { rows: pool } = await db.q('SELECT ref, url, title FROM meme_pool WHERE guild_id=$1 AND posted=false ORDER BY random() LIMIT 20', [gid]).catch(() => ({ rows: [] }));
  for (const p of pool) {
    const { rows } = await db.q('INSERT INTO meme_seen(guild_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING 1', [gid, 'pool:' + p.ref]);
    if (rows.length) {
      await db.q('UPDATE meme_pool SET posted=true WHERE guild_id=$1 AND ref=$2', [gid, p.ref]).catch(() => {});
      return { url: p.url, title: String(p.title || '😂').slice(0, 250) };
    }
    stats.seen++;
  }
  // 2) المصادر الخارجية
  const subs = String(c.subreddits || '').split(/[,،\s]+/).map((x) => x.replace(/^r\//i, '').trim()).filter((x) => /^[A-Za-z0-9_]{2,30}$/.test(x)).slice(0, 12);
  const tgs = String(c.tg_channels || '').split(/[,،\s]+/).map((x) => x.replace(/^(https?:\/\/)?(t\.me\/)?@?/i, '').trim()).filter((x) => /^[A-Za-z0-9_]{4,32}$/.test(x)).slice(0, 8);
  const jobs = [];
  if (c.use_reddit !== false) jobs.push(fetchReddit(subs.length ? subs : DEFAULT_SUBS, stats));
  if (c.use_telegram) jobs.push(fetchTelegram(tgs.length ? tgs : DEFAULT_TG, stats));
  const got = (await Promise.all(jobs)).flat().sort(() => Math.random() - 0.5);
  for (const cand of got) {
    const { rows } = await db.q('INSERT INTO meme_seen(guild_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING 1', [gid, cand.ref]);
    if (rows.length) return cand;
    stats.seen++;
  }
  return null;
}

async function postOne(guild, c, out) {
  let stats = { fetchOk: 0, fetchFailed: 0, seen: 0, filtered: 0 };
  let m = await pickMeme(guild.id, c, stats);
  if (!m && stats.seen > 0) {
    // كل اللي لقيناه اتنشر قبل كده: امسح السجل القديم (أقدم من يوم) وجرّب دورة جديدة
    await db.q("DELETE FROM meme_seen WHERE guild_id=$1 AND seen_at < NOW() - INTERVAL '1 day'", [guild.id]).catch(() => {});
    stats = { fetchOk: 0, fetchFailed: 0, seen: 0, filtered: 0 };
    m = await pickMeme(guild.id, c, stats);
    if (!m && stats.seen > 0) {
      await notifyOwner(guild, 'الميمز: كل الميمز اللي لقيتها من المصادر اتنشرت قبل كده قريب. ضيف قنوات/سابريديت جديدة من الداشبورد أو حط ميمز في الروم اليدوي.'); return false;
    }
  }
  if (!m) {
    if (!stats.fetchOk && stats.fetchFailed) await notifyOwner(guild, 'الميمز: مصادر الميمز مش بترد دلوقتي (النت أو المصدر). هحاول تاني في الميعاد الجاي.');
    else if (!stats.fetchOk) await notifyOwner(guild, 'الميمز: مفيش مصدر شغال متفعّل. فعّل ريديت أو تليجرام أو الروم اليدوي من الداشبورد.');
    else await notifyOwner(guild, 'الميمز: الميمز اللي لقيتها كلها اتفلترت (مش صور صالحة). راجع المصادر في الداشبورد.');
    return false;
  }
  const e = embed(String(m.title || '😂').slice(0, 250), '😂 ميم').setImage(m.url);
  const role = c.mention_role && guild.roles.cache.get(c.mention_role);
  try {
    await out.send({ content: role ? `<@&${role.id}>` : undefined, embeds: [e], allowedMentions: { roles: role ? [role.id] : [] } });
    db.q("DELETE FROM meme_seen WHERE guild_id=$1 AND seen_at < NOW() - INTERVAL '45 days'", [guild.id]).catch(() => {});
    return true;
  } catch (er) { await notifyOwner(guild, 'الميمز: فشل النشر: ' + String(er?.message || er)); return false; }
}

async function sweepGuild(guild) {
  const c = await active(guild.id); if (!c) return;
  const out = c.channel && guild.channels.cache.get(c.channel);
  if (!out || !out.isTextBased() || !out.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) {
    await notifyOwner(guild, 'الميمز: روم الميمز مش متحدد أو البوت مش قادر يبعت فيه (محتاج View وSend وEmbed Links).'); return;
  }
  await init();
  const { rows: [st] } = await db.q('SELECT last_key,last_at FROM meme_state WHERE guild_id=$1', [guild.id]);
  const save = (key) => db.q('INSERT INTO meme_state(guild_id,last_key,last_at) VALUES($1,$2,$3) ON CONFLICT (guild_id) DO UPDATE SET last_key=$2,last_at=$3', [guild.id, key, Date.now()]);
  if (c.mode === 'interval') {
    const every = Math.max(30, Math.min(10080, Number(c.interval_minutes) || 240)) * 60000;
    if (!st) { await save('start'); return; } // أول تفعيل: ابدأ العد من دلوقتي
    if (Date.now() - Number(st.last_at) < every) return;
    await save('i'); await postOne(guild, c, out); return;
  }
  const times = parseTimes(c.times || '12:00, 20:00');
  const { day, min } = localNow(c.timezone);
  const due = times.filter((t) => t <= min && min - t <= LATE_MS / 60000).pop();
  if (due === undefined) return;
  const key = `${day}|${due}`;
  if (st && st.last_key === key) return;
  await save(key); await postOne(guild, c, out);
}

// روم الميمز اليدوي: أي رسالة فيها صورة في الروم المحدد بتتخزن في قائمة النشر
async function collect(msg) {
  try {
    if (!msg.guild || msg.author?.bot) return;
    const c = await active(msg.guild.id);
    if (!c || !c.repost_channel || msg.channel.id !== c.repost_channel) return;
    const imgs = [];
    for (const a of msg.attachments.values()) {
      if ((a.contentType || '').startsWith('image/') || /\.(png|jpe?g|gif|webp)(\?|#|$)/i.test(a.url || '')) imgs.push(a.url);
    }
    for (const e of msg.embeds || []) { const u = e.image?.url || e.thumbnail?.url; if (u && /^https:\/\//i.test(u)) imgs.push(u); }
    const link = /(https?:\/\/\S+?\.(?:png|jpe?g|gif|webp)(?:\?\S*)?)/i.exec(msg.content || '');
    if (link) imgs.push(link[1]);
    if (!imgs.length) return;
    await init();
    let n = 0;
    for (const u of [...new Set(imgs)].slice(0, 4)) {
      await db.q('INSERT INTO meme_pool(guild_id,ref,url,title) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [msg.guild.id, msg.id + ':' + n++, u, (msg.content || '').replace(/https?:\/\/\S+/g, '').trim().slice(0, 200)]);
    }
    await msg.react('✅').catch(() => {});
  } catch (e) { console.error('memes collect', e.message); }
}

module.exports = [
  {
    name: Events.ClientReady, once: true,
    execute: (client) => {
      const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('memes sweep', e.message)); };
      setTimeout(run, 50000).unref(); setInterval(run, 60000).unref();
    },
  },
  { name: Events.MessageCreate, execute: collect },
];
module.exports.sweepGuild = sweepGuild; module.exports.parseTimes = parseTimes;
