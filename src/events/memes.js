// خدمة الميمز: ميم مضحك بيتنشر تلقائيًا في روم مخصص بمواعيد انت تحددها. مقفولة افتراضيًا.
// المصادر: ريديت (meme-api.com) + قنوات تليجرام العامة + روم إعادة النشر اليدوي. بنرفض أي ميم NSFW أو سبويلر، ومبنكررش ميم اتنشر قبل كده في نفس السيرفر.
// عربي بس (قرار المالك 2026-12-31): مفيش ميم إنجليزي أو بلا نص عربي واضح بيتنشر مهما كان المصدر —
// العنوان/الكابشن لازم يعدي فلتر src/memeArabic.js، ولو مفيش ميم عربي متاح بنبلغ المالك بدل نشر إنجليزي.
// إصلاح 2026-12-06: إعادة محاولة بهدوء لأي مصدر + هيدر متصفح + تجميعة أكبر (50) + مصادر افتراضية أكتر،
// وذاكرة «اتشاف» بتتفضى بعد 30 يوم وبتتنضف قبل كل نشر، ولو كل المرشحين اتنشروا قبل كده بنعيد أقدم واحد بدل ما الخدمة تعطّل،
// والميم مبيتحرقش من الذاكرة لو النشر نفسه فشل.
const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');
const { ARABIC_SUBS, isArabicText, filterArabicMemes, parseTelegramArabic } = require('../memeArabic');

const DEFAULT_SUBS = ARABIC_SUBS; // مصادر عربية بس — الإنجليزية اتشالت والفلتر بيحكم على العنوان كمان
const DEFAULT_TG = ['errzzl', 'INFINTLES', 'absaaaa1']; // bestmemes اتشالت (إنجليزية) والكابشن العربي شرط في كل الأحوال
const LATE_MS = 10 * 60 * 1000; // لو البوت كان واقع أكتر من 10 دقايق عن الميعاد منسيبوش ينزل متأخر
const SEEN_KEEP_DAYS = 30; // بعد 30 يوم الميم بيتنسي وبيرجع مرشح تاني — كده التجميعة مبتموتش
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS meme_seen (guild_id TEXT, post_id TEXT, seen_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, post_id))');
      await db.q('CREATE TABLE IF NOT EXISTS meme_state (guild_id TEXT PRIMARY KEY, last_key TEXT, last_at BIGINT)');
      await db.q('CREATE TABLE IF NOT EXISTS meme_queue (id SERIAL PRIMARY KEY, guild_id TEXT, message_id TEXT, channel_id TEXT, image_url TEXT, author_id TEXT, queued_at TIMESTAMPTZ DEFAULT NOW(), used_at TIMESTAMPTZ, UNIQUE (guild_id, message_id))');
      await db.q('ALTER TABLE meme_queue ADD COLUMN IF NOT EXISTS caption TEXT');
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
const okImg = (u) => {
  if (!u) return false;
  if (/^https:\/\/(i\.redd\.it|i\.imgur\.com|preview\.redd\.it)\/[^\s]+\.(jpe?g|png|gif|webp)(\?.*)?$/i.test(u)) return true;
  // صور تليجرام من صفحة المعاينة العامة (telesco.pe / telegram.org): الرابط ممكن يبقى من غير امتداد
  return /^https:\/\/([a-z0-9-]+\.)*(telesco\.pe|telegram\.org)\/[^\s]+$/i.test(u);
};

// تحقق حي قبل النشر: رابط شكله سليم ممكن يكون ميت (بوست اتمسح، توقيع preview انتهى،
// صورة imgur اتشالت) وساعتها ديسكورد بيعرض مكان رمادي فاضي. بنجرب HEAD (ولو السيرفر رفضه
// GET جزئي) ونتأكد إن الرد ناجح ونوعه صورة وحجمه مش placeholder صغير.
function imageVerdict({ status, contentType, contentLength } = {}) {
  if (!status || status < 200 || status >= 300) return false;
  const ct = String(contentType || '').toLowerCase();
  if (ct && !ct.startsWith('image/') && ct !== 'application/octet-stream') return false;
  const len = Number(contentLength);
  if (Number.isFinite(len) && len > 0 && len < 2048) return false; // placeholder/صورة محذوفة
  return true;
}
async function imageAlive(url, fetchImpl = fetch) {
  const opts = { headers: { 'User-Agent': BROWSER_UA, Accept: 'image/*' }, signal: AbortSignal.timeout(6000), redirect: 'follow' };
  try {
    let r = await fetchImpl(url, { ...opts, method: 'HEAD' });
    if (r.status === 405 || r.status === 501) { // سيرفرات بترفض HEAD
      r = await fetchImpl(url, { ...opts, method: 'GET', headers: { ...opts.headers, Range: 'bytes=0-0' } });
      try { await r.body?.cancel(); } catch { /* */ }
      // رد الـRange بيبقى 206 وحجمه 1 بايت — بنحكم على النوع والحالة بس
      return imageVerdict({ status: r.status === 206 ? 200 : r.status, contentType: r.headers.get('content-type') });
    }
    return imageVerdict({ status: r.status, contentType: r.headers.get('content-type'), contentLength: r.headers.get('content-length') });
  } catch { return false; }
}
// أول رابط عايش من المرشحين (الأصلي ثم أكبر preview) — null لو كله ميت
async function firstAliveImage(urls, fetchImpl = fetch) {
  for (const u of urls.filter(Boolean)) if (await imageAlive(u, fetchImpl)) return u;
  return null;
}

function parseSubs(c) {
  return String(c.subreddits || '').split(/[,،\s]+/).map((x) => x.replace(/^r\//i, '').trim()).filter((x) => /^[A-Za-z0-9_]{2,30}$/.test(x)).slice(0, 8);
}
function parseChannels(c) {
  return String(c.tg_channels || '').split(/[,،\s]+/).map((x) => x.replace(/^@/, '').trim()).filter((x) => /^[A-Za-z0-9_]{4,32}$/.test(x)).slice(0, 8);
}

// جلب مع إعادة محاولة: هفوة شبكة أو 429/5xx من المصدر مبتوقعش الخدمة كلها
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchRetry(url, { tries = 3, timeout = 12000, headers = {} } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json, text/html;q=0.9, */*;q=0.8', ...headers }, signal: AbortSignal.timeout(timeout) });
      if (r.ok) return r;
      last = new Error('HTTP ' + r.status);
      if (r.status !== 429 && r.status < 500) return r; // 4xx غير 429: إعادة المحاولة مش هتغير حاجة
    } catch (e) { last = e; }
    if (i < tries - 1) await sleep(900 * (i + 1) + Math.floor(Math.random() * 400));
  }
  throw last || new Error('fetch failed');
}

// ذاكرة «اتشاف»: الحجز الذري بيمنع تكرار نفس الميم، والفك بيحصل لو النشر فشل عشان الميم ميتحرقش
async function claimSeen(gid, id) {
  const { rows } = await db.q('INSERT INTO meme_seen(guild_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING 1', [gid, id]);
  return rows.length > 0;
}
async function releaseSeen(gid, id) {
  await db.q('DELETE FROM meme_seen WHERE guild_id=$1 AND post_id=$2', [gid, id]).catch(() => {});
}
async function refreshSeen(gid, id) {
  await db.q('INSERT INTO meme_seen(guild_id,post_id) VALUES($1,$2) ON CONFLICT (guild_id,post_id) DO UPDATE SET seen_at=NOW()', [gid, id]).catch(() => {});
}
async function cleanupSeen(gid) {
  await db.q(`DELETE FROM meme_seen WHERE guild_id=$1 AND seen_at < NOW() - INTERVAL '${SEEN_KEEP_DAYS} days'`, [gid]).catch(() => {});
}
async function seenSet(gid, ids) {
  if (!ids.length) return new Set();
  const { rows } = await db.q('SELECT post_id FROM meme_seen WHERE guild_id=$1 AND post_id = ANY($2)', [gid, ids]);
  return new Set(rows.map((r) => r.post_id));
}
// ممر إعادة التدوير: لو كل المرشحين اتنشروا قبل كده، بنختار صاحب أقدم seen_at بدل ما نعطّل الخدمة.
// الصورة بتتفحص هنا كمان (مرشحي التجميعة ممكن يكونوا من غير فحص) والميت بيترحل لآخر الطابور.
async function pickRecycled(gid, cands) {
  if (!cands.length) return null;
  const { rows } = await db.q('SELECT post_id, seen_at FROM meme_seen WHERE guild_id=$1 AND post_id = ANY($2)', [gid, cands.map((x) => x.seenId)]);
  const at = new Map(rows.map((r) => [r.post_id, new Date(r.seen_at).getTime()]));
  const ordered = [...cands].sort((a, b) => (at.get(a.seenId) ?? 0) - (at.get(b.seenId) ?? 0));
  for (const cand of ordered.slice(0, 8)) {
    const alive = await firstAliveImage([cand.url, Array.isArray(cand.preview) ? cand.preview[cand.preview.length - 1] : null]);
    if (!alive) { console.log('[memes] skip dead image (recycled)', cand.url); await refreshSeen(gid, cand.seenId); continue; }
    cand.url = alive;
    if (at.get(cand.seenId) === undefined) { if (await claimSeen(gid, cand.seenId)) return cand; continue; } // اتفك حجزها بين الممرين (اتنضفت) — احجزها وانشرها كميم جديد
    return { ...cand, recycled: true };
  }
  return null;
}

async function pickMeme(gid, subs) {
  const list = [...subs].sort(() => Math.random() - 0.5);
  const pool = [];
  for (const sub of list) {
    let j;
    try {
      const r = await fetchRetry(`https://meme-api.com/gimme/${encodeURIComponent(sub)}/50`);
      if (!r.ok) continue;
      j = await r.json();
    } catch { continue; }
    const cands = filterArabicMemes(j.memes).filter((m) => okImg(m.url) && m.postLink)
      .map((m) => ({ ...m, seenId: String(m.postLink).split('/').pop() })).sort(() => Math.random() - 0.5);
    const seen = await seenSet(gid, cands.map((x) => x.seenId)).catch(() => new Set());
    for (const cand of cands) {
      if (seen.has(cand.seenId)) { pool.push(cand); continue; } // اتنشر قبل كده — للتجميعة بس، فحصه عند التدوير
      // صورة ميتة: بنعلّمها «اتشافت» عشان منعيدش فحصها كل مرة، وبنكمل للي بعده
      const alive = await firstAliveImage([cand.url, Array.isArray(cand.preview) ? cand.preview[cand.preview.length - 1] : null]);
      if (!alive) { console.log('[memes] skip dead image', cand.url); await claimSeen(gid, cand.seenId).catch(() => false); continue; }
      cand.url = alive;
      pool.push(cand);
      if (await claimSeen(gid, cand.seenId)) return cand;
    }
  }
  return pickRecycled(gid, pool);
}

// قنوات تليجرام العامة: بنقرأ صفحة المعاينة العامة t.me/s/<channel> (صور بس، من غير حساب تليجرام)
async function pickTelegram(gid, channels) {
  const list = [...channels].sort(() => Math.random() - 0.5);
  const pool = [];
  for (const ch of list) {
    let html;
    try {
      const r = await fetchRetry(`https://t.me/s/${encodeURIComponent(ch)}`, { tries: 2 });
      if (!r.ok) continue;
      html = await r.text();
    } catch { continue; }
    // عربي بس: الصورة لازم كابشنها عربي واضح، غير كده بتتخطى مهما كانت القناة
    const found = parseTelegramArabic(html, ch).filter((x) => okImg(x.url));
    const seenPost = new Set();
    const cands = found.filter((x) => !seenPost.has(x.postLink) && seenPost.add(x.postLink)).sort(() => Math.random() - 0.5);
    const fulls = cands.map((cand) => ({ ...cand, seenId: `tg:${ch}:${String(cand.postLink).split('/').pop()}` }));
    const seen = await seenSet(gid, fulls.map((x) => x.seenId)).catch(() => new Set());
    for (const full of fulls) {
      if (seen.has(full.seenId)) { pool.push(full); continue; }
      if (!(await imageAlive(full.url))) { console.log('[memes] skip dead image', full.url); await claimSeen(gid, full.seenId).catch(() => false); continue; }
      pool.push(full);
      if (await claimSeen(gid, full.seenId)) return full;
    }
  }
  return pickRecycled(gid, pool);
}

// روم إعادة النشر: أقدم صورة في الطابور (بتتعلّم مستخدمة ذريًا عشان مستحيل تتنشر مرتين)
async function pickQueued(gid) {
  const { rows } = await db.q('SELECT id,image_url,channel_id,caption FROM meme_queue WHERE guild_id=$1 AND used_at IS NULL ORDER BY queued_at ASC,id ASC LIMIT 20', [gid]);
  for (const row of rows) {
    const { rows: claimed } = await db.q('UPDATE meme_queue SET used_at=NOW() WHERE id=$1 AND used_at IS NULL RETURNING 1', [row.id]);
    if (!claimed.length) continue;
    // عربي بس: عنصر الطابور من غير كابشن عربي واضح (قديم أو إنجليزي) بيترمي وميتنشرش
    if (!isArabicText(row.caption)) { console.log('[memes] skip non-Arabic queued meme', row.id); continue; }
    // روابط مرفقات ديسكورد موقعة وبتنتهي — الميت بيفضل «مستخدم» وبنجرب اللي بعده في الطابور
    if (!(await imageAlive(row.image_url))) { console.log('[memes] skip dead queued image', row.image_url); continue; }
    return { title: String(row.caption).slice(0, 250), url: row.image_url, postLink: null, fromQueue: true, queueChannelId: row.channel_id, queueId: row.id };
  }
  return null;
}

async function postOne(guild, c, out) {
  await cleanupSeen(guild.id); // التنضيف قبل الاختيار مش بعد النشر بس — كده التجميعة بتتجدد حتى لو النشر فشل
  let m = null;
  if (c.repost_channel) m = await pickQueued(guild.id).catch(() => null); // الطابور اليدوي له الأولوية
  if (!m) {
    const tries = [];
    if (c.use_reddit !== false) { const subs = parseSubs(c); tries.push(() => pickMeme(guild.id, subs.length ? subs : DEFAULT_SUBS)); }
    if (c.use_telegram === true) { const tgs = parseChannels(c); tries.push(() => pickTelegram(guild.id, tgs.length ? tgs : DEFAULT_TG)); }
    for (const t of tries.sort(() => Math.random() - 0.5)) { m = await t().catch(() => null); if (m) break; }
  }
  if (!m) { await notifyOwner(guild, 'الميمز: مفيش ميم عربي متاح دلوقتي (المصدر مش بيرد، أو اللي لقيته مش عربي، أو اتنشر قبل كده). منشرتش أي ميم إنجليزي، وهحاول في الميعاد الجاي.'); return false; }
  const e = embed(String(m.title || '😂').slice(0, 250), '😂 ميم').setImage(m.url);
  if (m.fromQueue) e.setFooter({ text: `نقلاً عن #${guild.channels.cache.get(m.queueChannelId)?.name || 'روم إعادة النشر'}` });
  const role = c.mention_role && guild.roles.cache.get(c.mention_role);
  try {
    await out.send({ content: role ? `<@&${role.id}>` : undefined, embeds: [e], allowedMentions: { roles: role ? [role.id] : [] } });
    if (m.recycled && m.seenId) await refreshSeen(guild.id, m.seenId); // الميم المعاد تدويره بياخد تاريخ نشر جديد
    return true;
  } catch (er) {
    // النشر فشل: فك حجز الميم/عنصر الطابور عشان يفضل متاح للميعاد الجاي بدل ما يتحرق
    if (m.seenId && !m.recycled) await releaseSeen(guild.id, m.seenId);
    if (m.fromQueue && m.queueId) await db.q('UPDATE meme_queue SET used_at=NULL WHERE id=$1', [m.queueId]).catch(() => {});
    await notifyOwner(guild, 'الميمز: فشل النشر: ' + String(er?.message || er)); return false;
  }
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

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: (client) => {
    const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('memes sweep', e.message)); };
    setTimeout(run, 50000).unref(); setInterval(run, 60000).unref();
  },
}];
module.exports.sweepGuild = sweepGuild; module.exports.parseTimes = parseTimes;
module.exports.okImg = okImg; module.exports.DEFAULT_SUBS = DEFAULT_SUBS; module.exports.DEFAULT_TG = DEFAULT_TG; module.exports.imageVerdict = imageVerdict;
module.exports.imageAlive = imageAlive; module.exports.firstAliveImage = firstAliveImage;
