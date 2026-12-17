// تنبيهات يوتيوب: فيديو جديد على قناة بيتنشر في روم. بيستخدم الـ RSS العام (من غير مفتاح API).
// مقفولة افتراضيًا (enabled=false). أول مرة بيشوف القناة بيسجل الفيديوهات القديمة من غير نشر.
// لو جلب الخلاصة فشل فشلًا حقيقيًا 5 مرات ورا بعض بيتبعت تنبيه للمالك.
// أخطاء البوابة المؤقتة 502/503/504 لوج محلي وتراجع زمني، وتنبيه مجمع واحد
// بعد استمرار 24 ساعة ثم أسبوعيًا كحد أقصى، من غير روم أخطاء.
const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');
const errors = require('../errors');
const failurePolicy = require('../alertFailurePolicy');

const EVERY = 10 * 60 * 1000, MAX_SUBS = 10, FRESH_MS = 2 * 864e5;
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS yt_seen (guild_id TEXT, yt_channel TEXT, video_id TEXT, PRIMARY KEY (guild_id, yt_channel, video_id))');
      await db.q('CREATE TABLE IF NOT EXISTS yt_primed (guild_id TEXT, yt_channel TEXT, PRIMARY KEY (guild_id, yt_channel))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 12 * 3600 * 1000);
  console.error('[youtubealerts]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ تنبيهات يوتيوب: مشكلة')] }); } catch { /* */ }
}
async function active(gid) {
  const c = await cfg.get(gid, 'youtubealerts');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'youtubealerts').catch(() => true))) return null;
  return c;
}

const resolved = new Map(); // input -> UC id
async function resolveChannel(input) {
  const s = String(input || '').trim();
  let m = /(UC[\w-]{22})/.exec(s); if (m) return m[1];
  m = /youtube\.com\/(@[\w.-]{1,60})/i.exec(s) || /^(@[\w.-]{1,60})$/.exec(s);
  if (!m) return null;
  const handle = m[1];
  if (resolved.has(handle)) return resolved.get(handle);
  try {
    const r = await fetch(`https://www.youtube.com/${handle}`, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en' }, signal: AbortSignal.timeout(10000) });
    const html = await r.text();
    const mm = /"(?:channelId|externalId)":"(UC[\w-]{22})"/.exec(html) || /channel\/(UC[\w-]{22})/.exec(html);
    if (mm) { resolved.set(handle, mm[1]); return mm[1]; }
  } catch { /* */ }
  return null;
}

const dec = (t) => String(t || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const FEED_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/atom+xml, application/xml;q=0.9, */*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};
async function feed(ytId) {
  // محاولتين بهيدرز متصفح (يوتيوب أحيانًا بيحظر طلبات من غير User-Agent بـ403/429).
  // الفشل بيترمي بسبب واضح (HTTP status أو خطأ شبكة) بدل null صامت عشان التنبيه يقول السبب الحقيقي.
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((res) => setTimeout(res, 3000 * attempt));
    try {
      const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${ytId}`, { headers: FEED_HEADERS, signal: AbortSignal.timeout(15000) });
      if (!r.ok) { lastErr = new Error(`HTTP ${r.status}`); if (r.status === 404) break; continue; }
      const xml = await r.text();
      const parsed = parseFeed(xml);
      if (!parsed.author && !parsed.entries.length) { lastErr = new Error('خلاصة يوتيوب غير صالحة (صفحة حجب/موافقة غالبًا)'); continue; }
      return parsed;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('feed failed');
}
function parseFeed(xml) {
  const author = dec((/<author>\s*<name>([^<]*)<\/name>/.exec(xml) || [])[1]);
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((e) => ({
    id: (/<yt:videoId>([^<]+)<\/yt:videoId>/.exec(e[1]) || [])[1],
    title: ((/<title>([^<]*)<\/title>/.exec(e[1]) || [])[1] || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'),
    published: new Date((/<published>([^<]+)<\/published>/.exec(e[1]) || [])[1] || 0).getTime(),
  })).filter((e) => e.id);
  return { author, entries };
}

const feedFails = new failurePolicy.FailureTracker(); // guild_id|yt_channel -> سلسلة فشل وتراجع زمني لكل قناة
async function sweepGuild(guild) {
  const c = await active(guild.id); if (!c) return;
  await init();
  const subs = (c.channels || []).slice(0, MAX_SUBS);
  for (const sub of subs) {
    const out = sub.post_channel && guild.channels.cache.get(sub.post_channel);
    if (!out || !out.isTextBased() || !out.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages])) { await notifyOwner(guild, `تنبيهات يوتيوب: روم النشر للقناة «${sub.name || sub.channel}» مش متحدد أو البوت مش قادر يبعت فيه.`); continue; }
    const yt = await resolveChannel(sub.channel);
    if (!yt) { await notifyOwner(guild, `تنبيهات يوتيوب: مقدرتش أحدد قناة «${sub.name || sub.channel}». استخدم لينك القناة أو الـ ID اللي بيبدأ بـ UC.`); continue; }
    const failKey = guild.id + '|' + yt;
    if (!feedFails.shouldTry(failKey)) continue; // تراجع زمني بعد فشلات متتالية
    let f = null, feedErr = null;
    try { f = await feed(yt); } catch (e) { feedErr = e; }
    if (!f) {
      const kind = failurePolicy.classifyYouTubeFailure(feedErr);
      const r = feedFails.recordFailure(failKey, kind);
      const why = failurePolicy.whyOf(feedErr);
      if (kind === 'transient') {
        // 502/503/504: حالة مؤقتة معروفة، لوج محلي وتراجع زمني بس.
        console.warn('[youtubealerts] transient feed fail', guild.id, yt, why, 'x' + r.count, 'next try in', Math.round(r.delayMs / 60000) + 'm');
        if (r.alert === 'long') {
          await notifyOwner(guild, `تنبيهات يوتيوب: خلاصة قناة «${sub.name || sub.channel}» لسه بترد بخطأ مؤقت من ${Math.round(r.durationMs / 3600000)} ساعة (${r.count} محاولة). السبب: ${why}. يوتيوب/بوابة الشبكة ردّت بخطأ خادم مؤقت من شبكة جهاز البوت — غالبًا حجب أو ضغط على مخرج الشبكة، مش مشكلة إعداد القناة. البوت بيقلل المحاولات تلقائيًا والتنبيهات هترجع لوحدها لما الرد يتصلح. ده تنبيه مجمع واحد، ومش هيتكرر قبل أسبوع لو استمر.`);
        }
        continue;
      }
      console.error('[youtubealerts] feed fail', guild.id, yt, why, 'x' + r.count);
      if (r.alert === 'real') {
        errors.report('youtubealerts feed ' + yt, feedErr);
        const hint = /404/.test(why) ? 'القناة مش موجودة أو اتحذفت — راجع إعداد القناة.'
          : /403|429/.test(why) ? 'يوتيوب رافض الطلب من شبكة جهاز البوت (حظر مؤقت على الـ IP غالبًا).'
          : 'ممكن وصول الشبكة ليوتيوب واقف من جهاز البوت (فايروول/أنتي فايرس).';
        await notifyOwner(guild, `تنبيهات يوتيوب: مقدرتش أوصل لخلاصة قناة «${sub.name || sub.channel}» بقالي فترة. السبب: ${why}. ${hint} التنبيهات واقفة لحد ما ترجع.`);
      }
      continue;
    }
    const prevFail = feedFails.recordSuccess(failKey);
    if (prevFail?.longAlertedAt) console.log('[youtubealerts] recovered', guild.id, yt, 'after', prevFail.count, 'transient fails');
    const { rows: [pr] } = await db.q('SELECT 1 FROM yt_primed WHERE guild_id=$1 AND yt_channel=$2', [guild.id, yt]);
    if (!pr) { // أول مرة: سجل القديم من غير نشر
      for (const e of f.entries) await db.q('INSERT INTO yt_seen(guild_id,yt_channel,video_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, yt, e.id]);
      await db.q('INSERT INTO yt_primed(guild_id,yt_channel) VALUES($1,$2) ON CONFLICT DO NOTHING', [guild.id, yt]);
      continue;
    }
    for (const e of [...f.entries].reverse()) {
      const { rows } = await db.q('INSERT INTO yt_seen(guild_id,yt_channel,video_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1', [guild.id, yt, e.id]);
      if (!rows.length) continue;
      if (Date.now() - e.published > FRESH_MS) continue;
      const url = `https://www.youtu.be/${e.id}`.replace('www.', '');
      const text = String(sub.message || '📺 **{channel}** نزّل فيديو جديد!\n{title}\n{url}').replace(/\{channel\}/g, sub.name || f.author).replace(/\{title\}/g, e.title).replace(/\{url\}/g, url).slice(0, 1800);
      const role = sub.role && guild.roles.cache.get(sub.role);
      await out.send({ content: `${role ? `<@&${role.id}> ` : ''}${text}`, allowedMentions: { roles: role ? [role.id] : [] } }).catch((er) => notifyOwner(guild, 'تنبيهات يوتيوب: فشل النشر: ' + String(er?.message || er)));
    }
  }
}

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: (client) => {
    const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('youtubealerts sweep', e.message)); };
    setTimeout(run, 45000).unref(); setInterval(run, EVERY).unref();
  },
}];
module.exports.sweepGuild = sweepGuild;

module.exports._test = { failurePolicy };
