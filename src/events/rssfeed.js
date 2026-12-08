// خدمة خلاصات RSS: أي خلاصة RSS/Atom بتتنشر عناصرها الجديدة في روم تحدده لكل خلاصة.
// مقفولة افتراضيًا (enabled=false). أول مرة بتشوف خلاصة بتسجل عناصرها القديمة من غير نشر (نفس نمط تنبيهات يوتيوب).
// منع التكرار بالـ guid/link في DB، فلتر كلمات مفتاحية، قالب رسالة لكل خلاصة، و Backoff متصاعد + تنبيه المالك بعد 5 فشلات متتالية لكل خلاصة.
// حسابات X (تويتر): بتتقرأ كخلاصات RSS من مرايا RSSHub العامة اللي اتحقّق منها بالـ curl (شوف snippets/rss.md) —
// مفيش أي API رسمي ولا سكرابينج لـ x.com، ولو المرايا وقعت الـ backoff بيتصرف والمالك بيتبعّت له تنبيه.
// انستجرام: مفيش طريق مجاني شغال اتتحقّق منه — مش مدمج أصلًا (BLOCKED، الأدلة في الـ snippet).
const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');
const R = require('../rssParse');

const MAX_FEEDS = 30, MAX_POST_PER_SWEEP = 5, FRESH_MS = 2 * 864e5, FAIL_ALERT_AT = 5;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS rss_seen (guild_id TEXT, feed_key TEXT, item_id TEXT, seen_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, feed_key, item_id))');
      await db.q('CREATE TABLE IF NOT EXISTS rss_primed (guild_id TEXT, feed_key TEXT, PRIMARY KEY (guild_id, feed_key))');
      await db.q('CREATE TABLE IF NOT EXISTS rss_state (guild_id TEXT, feed_key TEXT, fails INTEGER DEFAULT 0, next_at BIGINT DEFAULT 0, last_ok BIGINT DEFAULT 0, PRIMARY KEY (guild_id, feed_key))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 12 * 3600 * 1000);
  console.error('[rssfeed]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ خلاصات RSS: مشكلة')] }); } catch { /* */ }
}
async function active(gid) {
  const c = await cfg.get(gid, 'rss');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'rss').catch(() => true))) return null;
  return c;
}

async function fetchFeed(urls) {
  let lastErr = null;
  for (const url of urls) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': BROWSER_UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) { lastErr = new Error('HTTP ' + r.status); continue; }
      const xml = (await r.text()).slice(0, 2 * 1024 * 1024);
      const parsed = R.parseFeed(xml);
      if (!parsed || !parsed.items.length) { lastErr = new Error('خلاصة فاضية أو غير صالحة'); continue; }
      return parsed;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('fetch failed');
}

async function getState(gid, key) {
  const { rows: [st] } = await db.q('SELECT fails, next_at FROM rss_state WHERE guild_id=$1 AND feed_key=$2', [gid, key]);
  return st || { fails: 0, next_at: 0 };
}
async function setState(gid, key, fails, nextAt) {
  await db.q('INSERT INTO rss_state(guild_id,feed_key,fails,next_at,last_ok) VALUES($1,$2,$3,$4,$5) ON CONFLICT (guild_id,feed_key) DO UPDATE SET fails=$3,next_at=$4,last_ok=CASE WHEN $3=0 THEN $5 ELSE rss_state.last_ok END',
    [gid, key, fails, nextAt, Date.now()]).catch(() => {});
}

async function sweepFeed(guild, c, feed) {
  const key = R.feedKey(feed);
  const st = await getState(guild.id, key);
  if (Number(st.next_at) > Date.now()) return; // لسه في فترة الـ backoff
  const chanId = R.resolveChannelId(feed, c);
  const out = chanId && guild.channels.cache.get(chanId);
  if (!out || !out.isTextBased() || !out.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) {
    await notifyOwner(guild, `خلاصات RSS: روم النشر للخلاصة «${feed.name || feed.url}» مش متحدد أو البوت مش قادر يبعت فيه (محتاج View وSend وEmbed Links).`);
    return;
  }
  let parsed;
  try { parsed = await fetchFeed(feed.urls); } catch (e) {
    const fails = Number(st.fails || 0) + 1;
    await setState(guild.id, key, fails, Date.now() + R.backoffMs(fails, c.poll_minutes));
    if (fails === FAIL_ALERT_AT) await notifyOwner(guild, `خلاصات RSS: الخلاصة «${feed.name || feed.url}» فشلت ${fails} مرات متتالية (آخر خطأ: ${String(e?.message || e)}). هكمّل المحاولة بفترات أطول تلقائيًا.`);
    return;
  }
  await setState(guild.id, key, 0, 0);
  const feedTitle = feed.name || parsed.title || feed.url;
  const { rows: [pr] } = await db.q('SELECT 1 FROM rss_primed WHERE guild_id=$1 AND feed_key=$2', [guild.id, key]);
  if (!pr) { // أول مرة: سجل القديم من غير نشر
    for (const it of parsed.items) await db.q('INSERT INTO rss_seen(guild_id,feed_key,item_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, key, String(it.id)]);
    await db.q('INSERT INTO rss_primed(guild_id,feed_key) VALUES($1,$2) ON CONFLICT DO NOTHING', [guild.id, key]);
    return;
  }
  let posted = 0;
  for (const it of [...parsed.items].reverse()) {
    const { rows } = await db.q('INSERT INTO rss_seen(guild_id,feed_key,item_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1', [guild.id, key, String(it.id)]);
    if (posted >= MAX_POST_PER_SWEEP) continue; // اتسجل «اتشاف» فوق، فمش هيغرق الروم في جولة جاية
    if (!rows.length) continue; // اتنشر/اتشاف قبل كده
    if (!R.matchesKeywords(it, feed.keywords)) continue;
    if (it.published && Date.now() - it.published > FRESH_MS) continue;
    const text = R.renderTemplate(feed.template || c.message, { feed: feedTitle, title: it.title, url: it.link, author: it.author, description: it.description });
    const e = embed(it.description ? it.description.slice(0, 500) : undefined, (it.title || '📰 خبر جديد').slice(0, 250));
    if (it.link) e.setURL(it.link);
    if (it.image && /^https?:\/\//i.test(it.image)) e.setImage(it.image);
    e.setFooter({ text: String(feedTitle).slice(0, 200) });
    if (it.published) e.setTimestamp(new Date(it.published));
    if (c.color && /^#[0-9a-fA-F]{6}$/.test(c.color)) e.setColor(parseInt(c.color.slice(1), 16));
    const role = feed.role && guild.roles.cache.get(feed.role);
    try {
      await out.send({ content: `${role ? `<@&${role.id}> ` : ''}${text}`, embeds: [e], allowedMentions: { roles: role ? [role.id] : [] } });
      posted++;
    } catch (er) {
      await db.q('DELETE FROM rss_seen WHERE guild_id=$1 AND feed_key=$2 AND item_id=$3', [guild.id, key, String(it.id)]).catch(() => {}); // فك الحجز عشان يتنشر الجولة الجاية
      await notifyOwner(guild, 'خلاصات RSS: فشل النشر: ' + String(er?.message || er));
      break;
    }
  }
}

const lastRun = new Map(); // guild_id -> آخر جولة (بنتحكم في إيقاع الـ poll من poll_minutes)
async function sweepGuild(guild, force = false) {
  const c = await active(guild.id); if (!c) return;
  const every = Math.max(5, Math.min(1440, Number(c.poll_minutes) || 15)) * 60000;
  if (!force && Date.now() - (lastRun.get(guild.id) || 0) < every) return;
  lastRun.set(guild.id, Date.now());
  await init();
  const feeds = R.expandFeeds(c).slice(0, MAX_FEEDS);
  for (const feed of feeds) await sweepFeed(guild, c, feed).catch((e) => console.error('rssfeed feed', e.message));
}

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: (client) => {
    const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('rssfeed sweep', e.message)); };
    setTimeout(run, 60000).unref(); setInterval(run, 60000).unref();
  },
}];
module.exports.sweepGuild = sweepGuild;
