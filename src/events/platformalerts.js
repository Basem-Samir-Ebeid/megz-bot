// تنبيهات المنصات: كيك (لايف) + ريديت (منشورات) + ستيم (أخبار لعبة) + بودكاست (حلقات).
// خطة واحدة لكل المنصات بنفس فلو تنبيهات يوتيوب: مقفولة افتراضيًا، أول مرة بنسجل القديم
// من غير نشر، منع تكرار في DB، سقف 10 مصادر لكل منصة، منشن الرتبة في سطر لوحده،
// وفشل الجلب 5 مرات ورا بعض لكل مصدر بيبلّغ المالك بالسبب (مش فشل صامت).
// فترات الفحص المعلنة: كيك 5 دقايق، ريديت 15، ستيم 30، بودكاست 30. من غير مفاتيح API.
const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');
const errors = require('../errors');
const R = require('../rssParse');
const A = require('../alertsParse');

const FRESH_MS = 2 * 864e5; // منشور أقدم من يومين مبيتنشرش (نفس يوتيوب/RSS)
const KICK_FRESH_MS = 12 * 3600 * 1000; // بث بدأ من أكتر من 12 ساعة مبيتعلنش عنه
const MAX_POST_PER_SWEEP = 5, FAIL_ALERT_AT = 5;
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS alerts_seen (guild_id TEXT, platform TEXT, source_key TEXT, item_id TEXT, seen_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, platform, source_key, item_id))');
      await db.q('CREATE TABLE IF NOT EXISTS alerts_primed (guild_id TEXT, platform TEXT, source_key TEXT, PRIMARY KEY (guild_id, platform, source_key))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, platform, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 12 * 3600 * 1000);
  console.error('[platformalerts]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, `⚠️ تنبيهات ${A.PLATFORMS[platform].label}: مشكلة`)] }); } catch { /* */ }
}
async function active(gid) {
  const c = await cfg.get(gid, 'platformalerts');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'platformalerts').catch(() => true))) return null;
  return c;
}

// جلب بهيدرز متصفح ومحاولتين (نفس إصلاح يوتيوب): الفشل بيترمي بسبب واضح.
async function fetchText(url) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((res) => setTimeout(res, 3000));
    try {
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!r.ok) { lastErr = new Error(`HTTP ${r.status}`); if (r.status === 404) break; continue; }
      // سقف 4MiB أثناء القراءة نفسها (مش بعد تحميل الرد كله في الذاكرة)
      const CAP = 4 * 1024 * 1024;
      if (!r.body) return (await r.text()).slice(0, CAP);
      const reader = r.body.getReader(); const chunks = []; let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > CAP) { await reader.cancel().catch(() => {}); throw new Error('الرد أكبر من 4MiB'); }
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString('utf8');
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('fetch failed');
}
async function fetchFirst(urls) {
  let lastErr;
  for (const u of urls) { try { return await fetchText(u); } catch (e) { lastErr = e; } }
  throw lastErr || new Error('fetch failed');
}

const fails = new Map(); // guild|platform|source -> فشلات متتالية (لكل مصدر لوحده)
const HINTS = {
  kick: 'كيك ممكن يكون حاجب طلبات شبكة جهاز البوت (Cloudflare) — التنبيهات هترجع لوحدها لو الحجب اتشال.',
  reddit: 'ريديت بيحجب الطلبات من غير تسجيل دخول من شبكات كتير — ممكن يكون الحجب على شبكة جهاز البوت.',
  steam: 'راجع رقم اللعبة (App ID) — لو صح، يبقى وصول الشبكة لستيم واقف من جهاز البوت.',
  podcast: 'راجع رابط خلاصة البودكاست — ممكن يكون اتغير أو الموقع واقع.',
};
async function noteFail(guild, platform, sourceKey, label, err) {
  const k = `${guild.id}|${platform}|${sourceKey}`;
  const n = (fails.get(k) || 0) + 1; fails.set(k, n);
  const why = String(err?.cause?.code || err?.message || err || 'unknown');
  console.error('[platformalerts] fetch fail', guild.id, platform, sourceKey, why, 'x' + n);
  if (n === FAIL_ALERT_AT) {
    errors.report(`platformalerts ${platform} ${sourceKey}`, err);
    await notifyOwner(guild, platform, `تنبيهات ${A.PLATFORMS[platform].label}: مقدرتش أوصل لمصدر «${label}» بقالي فترة. السبب: ${why}. ${HINTS[platform]} التنبيهات واقفة لحد ما ترجع.`);
  }
}
const noteOk = (guild, platform, sourceKey) => fails.set(`${guild.id}|${platform}|${sourceKey}`, 0);

async function isPrimed(gid, platform, key) {
  const { rows: [pr] } = await db.q('SELECT 1 FROM alerts_primed WHERE guild_id=$1 AND platform=$2 AND source_key=$3', [gid, platform, key]);
  return !!pr;
}
async function prime(gid, platform, key, ids) {
  for (const id of ids) await db.q('INSERT INTO alerts_seen(guild_id,platform,source_key,item_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [gid, platform, key, String(id)]);
  await db.q('INSERT INTO alerts_primed(guild_id,platform,source_key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [gid, platform, key]);
}
async function claim(gid, platform, key, id) {
  const { rows } = await db.q('INSERT INTO alerts_seen(guild_id,platform,source_key,item_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING 1', [gid, platform, key, String(id)]);
  return rows.length > 0;
}
// فك حجز عنصر فشل نشره؛ لو الـ DELETE فشل (DB واقعة) بنحتفظ بيه ونعيد المحاولة
// كل جولة لحد ما ينجح، بدل ما العنصر يضيع للأبد وهو متسجل «اتشاف».
const pendingReleases = new Map(); // gid|platform|key|id -> [gid,platform,key,id]
async function release(gid, platform, key, id) {
  try {
    await db.q('DELETE FROM alerts_seen WHERE guild_id=$1 AND platform=$2 AND source_key=$3 AND item_id=$4', [gid, platform, key, String(id)]);
    pendingReleases.delete(`${gid}|${platform}|${key}|${id}`);
  } catch { pendingReleases.set(`${gid}|${platform}|${key}|${id}`, [gid, platform, key, id]); }
}
async function retryReleases() { for (const v of [...pendingReleases.values()]) await release(...v); }

function postChannel(guild, sub) {
  const out = sub.post_channel && guild.channels.cache.get(sub.post_channel);
  if (!out || !out.isTextBased() || !out.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) return null;
  return out;
}
// النشر الموحّد: منشن الرتبة في سطر لوحده فوق نص الرسالة، وإمبد عربي بلون المنصة.
async function post(guild, platform, sub, out, { text, title, description, url, image, footer, timestamp }) {
  const meta = A.PLATFORMS[platform];
  const e = embed(description ? String(description).slice(0, 500) : undefined, String(title || `${meta.icon} ${meta.label}`).slice(0, 250));
  e.setColor(meta.color);
  if (url) e.setURL(url);
  if (image && /^https?:\/\//i.test(image)) e.setImage(image);
  e.setFooter({ text: String(footer || meta.label).slice(0, 200) });
  if (timestamp) e.setTimestamp(new Date(timestamp));
  const role = sub.role && guild.roles.cache.get(sub.role);
  await out.send({
    content: `${role ? `<@&${role.id}>\n` : ''}${text}`,
    embeds: [e],
    allowedMentions: { roles: role ? [role.id] : [] },
  });
}

// ---------- كيك: إعلان مرة واحدة لكل جلسة بث ----------
async function sweepKick(guild, sub) {
  const slug = A.kickSlug(sub.target);
  if (!slug) { await notifyOwner(guild, 'kick', `تنبيهات كيك: مقدرتش أحدد قناة «${sub.name || sub.target}». حط لينك القناة (kick.com/الاسم) أو الاسم بس.`); return; }
  const out = postChannel(guild, sub);
  if (!out) { await notifyOwner(guild, 'kick', `تنبيهات كيك: روم النشر لقناة «${sub.name || slug}» مش متحدد أو البوت مش قادر يبعت فيه (محتاج View وSend وEmbed Links).`); return; }
  let ch;
  try {
    ch = A.parseKickChannel(JSON.parse(await fetchText(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`)));
    if (!ch) throw new Error('رد غير صالح من كيك');
  } catch (e) { await noteFail(guild, 'kick', slug, sub.name || slug, e); return; }
  noteOk(guild, 'kick', slug);
  const name = sub.name || ch.username;
  if (!(await isPrimed(guild.id, 'kick', slug))) { // أول مرة: لو لايف دلوقتي منعلنش عن بث شغال أصلًا
    await prime(guild.id, 'kick', slug, ch.live ? [ch.live.id] : []);
    return;
  }
  if (!ch.live) return;
  if (!(await claim(guild.id, 'kick', slug, ch.live.id))) return; // اتعلن عن الجلسة دي قبل كده
  if (!A.isFresh(ch.live.startedAt, Date.now(), KICK_FRESH_MS)) return;
  const url = `https://kick.com/${slug}`;
  const text = A.renderAlert(sub.message, 'kick', { channel: name, title: ch.live.title, url, game: ch.live.category, viewers: ch.live.viewers });
  try {
    await post(guild, 'kick', sub, out, {
      text, title: `🟢 ${name} لايف على كيك`, url,
      description: [ch.live.title, ch.live.category && `🎮 ${ch.live.category}`, ch.live.viewers && `👀 ${ch.live.viewers} مشاهد`].filter(Boolean).join('\n'),
      image: ch.live.thumbnail || ch.avatar, footer: 'كيك', timestamp: ch.live.startedAt || null,
    });
  } catch (er) { await release(guild.id, 'kick', slug, ch.live.id); await notifyOwner(guild, 'kick', 'تنبيهات كيك: فشل النشر: ' + String(er?.message || er)); }
}

// ---------- المنصات الخلاصية: ريديت / ستيم / بودكاست بنفس الفلو ----------
const steamNames = new Map(); // appId -> اسم اللعبة (من appdetails من غير مفتاح، أفضل جهد)
async function steamName(appId) {
  if (steamNames.has(appId)) return steamNames.get(appId);
  try {
    const j = JSON.parse(await fetchText(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic`));
    const name = j?.[appId]?.data?.name;
    if (name) { steamNames.set(appId, name); return name; }
  } catch { /* الاسم اختياري */ }
  return null;
}

async function resolveFeed(platform, sub) {
  if (platform === 'reddit') {
    const t = A.redditTarget(sub.target);
    if (!t) return { error: `تنبيهات ريديت: مقدرتش أحدد مصدر «${sub.name || sub.target}». حط r/اسم_السابريديت أو u/اسم_المستخدم أو اللينك.` };
    return { key: t.key, urls: t.urls, parse: A.parseRedditFeed, fallbackName: t.kind === 'sub' ? `r/${t.name}` : `u/${t.name}` };
  }
  if (platform === 'steam') {
    const appId = A.steamAppId(sub.target);
    if (!appId) return { error: `تنبيهات ستيم: مقدرتش أحدد لعبة «${sub.name || sub.target}». حط رقم اللعبة (App ID) أو لينك صفحتها على ستيم.` };
    return { key: `app:${appId}`, urls: [A.steamFeedUrl(appId)], parse: A.parseSteamFeed, fallbackName: (await steamName(appId)) || `Steam ${appId}` };
  }
  const url = String(sub.target || '').trim();
  if (!R.isSafeFeedUrl(url)) return { error: `تنبيهات بودكاست: رابط الخلاصة «${sub.name || sub.target}» مش صالح. حط رابط RSS البودكاست المباشر.` };
  return { key: `pod:${url}`, urls: [url], parse: A.parsePodcastFeed, fallbackName: sub.name || 'بودكاست' };
}

async function sweepFeed(guild, platform, sub) {
  const meta = A.PLATFORMS[platform];
  const src = await resolveFeed(platform, sub);
  if (src.error) { await notifyOwner(guild, platform, src.error); return; }
  const out = postChannel(guild, sub);
  if (!out) { await notifyOwner(guild, platform, `تنبيهات ${meta.label}: روم النشر لمصدر «${sub.name || src.fallbackName}» مش متحدد أو البوت مش قادر يبعت فيه (محتاج View وSend وEmbed Links).`); return; }
  let parsed;
  try {
    parsed = src.parse(await fetchFirst(src.urls));
    if (!parsed) throw new Error('خلاصة غير صالحة'); // فاضية بس صالحة: بنهيّئها عادي وأول عنصر بعدين بيتنشر
  } catch (e) { await noteFail(guild, platform, src.key, sub.name || src.fallbackName, e); return; }
  noteOk(guild, platform, src.key);
  const name = sub.name || (platform === 'podcast' ? (parsed.title || src.fallbackName) : src.fallbackName);
  if (!(await isPrimed(guild.id, platform, src.key))) { // أول مرة: سجل القديم من غير نشر
    await prime(guild.id, platform, src.key, parsed.items.map((it) => it.id));
    return;
  }
  let posted = 0;
  for (const it of [...parsed.items].reverse()) { // الأقدم للأحدث
    if (!(await claim(guild.id, platform, src.key, it.id))) continue; // اتنشر/اتشاف قبل كده
    if (posted >= MAX_POST_PER_SWEEP) continue; // اتسجل «اتشاف» فوق، فمش هيغرق الروم
    if (!R.matchesKeywords(it, sub.keywords)) continue;
    if (!A.isFresh(it.published, Date.now(), FRESH_MS)) continue; // قديم: مبيتنشرش
    const text = A.renderAlert(sub.message, platform, {
      channel: name, title: it.title, url: it.link, author: it.author || '', duration: it.duration || '',
    });
    try {
      await post(guild, platform, sub, out, {
        text, title: `${meta.icon} ${it.title}`, url: it.link,
        description: [it.description, it.duration && `⏱️ مدة الحلقة: ${it.duration}`, it.audio && it.audio !== it.link && `🎧 ${it.audio}`, it.author && platform === 'reddit' && `✍️ u/${it.author}`].filter(Boolean).join('\n'),
        image: it.image, footer: `${meta.label} • ${name}`, timestamp: it.published || null,
      });
      posted++;
    } catch (er) {
      await release(guild.id, platform, src.key, it.id); // فك الحجز عشان يتنشر الجولة الجاية
      await notifyOwner(guild, platform, `تنبيهات ${meta.label}: فشل النشر: ` + String(er?.message || er));
      break;
    }
  }
}

const lastRun = new Map(); // guild|platform -> آخر جولة (إيقاع كل منصة لوحدها)
async function sweepGuild(guild, force = false) {
  const c = await active(guild.id); if (!c) return;
  await init();
  await retryReleases().catch(() => {});
  for (const platform of Object.keys(A.PLATFORMS)) {
    const subs = (Array.isArray(c[platform]) ? c[platform] : []).filter((s) => s && s.enabled !== false).slice(0, A.PLATFORMS[platform].cap);
    if (!subs.length) continue;
    const k = `${guild.id}|${platform}`;
    if (!force && Date.now() - (lastRun.get(k) || 0) < A.PLATFORMS[platform].pollMinutes * 60000) continue;
    lastRun.set(k, Date.now());
    for (const sub of subs) {
      const run = platform === 'kick' ? sweepKick(guild, sub) : sweepFeed(guild, platform, sub);
      await run.catch((e) => console.error('platformalerts', platform, e.message));
    }
  }
}

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: (client) => {
    const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('platformalerts sweep', e.message)); };
    setTimeout(run, 50000).unref(); setInterval(run, 5 * 60000).unref();
  },
}];
module.exports.sweepGuild = sweepGuild;
