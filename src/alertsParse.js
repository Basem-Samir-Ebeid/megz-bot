// محلّلات نقية لتنبيهات المنصات (كيك / ريديت / ستيم / بودكاست) — Node built-ins + rssParse بس.
// كل الدوال هنا نقية (من غير DB ولا Discord ولا شبكة) عشان تتختبر بفيكستشرز مباشرة.
// مصادر البيانات (كلها مجانية ومن غير مفاتيح API — اتحقّق منها بالـ curl يوم 2026-12-14):
// - كيك: GET kick.com/api/v2/channels/{slug} (endpoint غير رسمي؛ الـ API الرسمي api.kick.com
//   بيطلب OAuth فمش مستخدم). ردّ 200 وقت التحقق، بس Cloudflare ممكن يحجب IP جهاز البوت.
// - ريديت: خلاصة Atom من reddit.com/r/{sub}/new.rss — وقت التحقق ردّت 404 من IP مركز بيانات
//   وJSON ردّ 403، فالخدمة «أفضل جهد» وبتبلّغ المالك لو الحجب استمر.
// - ستيم: خلاصة أخبار اللعبة store.steampowered.com/feeds/news/app/{appid}/ (200 مؤكد).
// - بودكاست: أي خلاصة RSS فيها itunes tags (الحلقة = item، الصوت في enclosure).
'use strict';
const R = require('./rssParse');

// خطة واحدة لكل المنصات: نفس السقف ونفس الفلو، وفترة فحص معلنة لكل منصة.
const PLATFORMS = {
  kick: { label: 'كيك', icon: '🟢', color: 0x53fc18, pollMinutes: 5, cap: 10 },
  reddit: { label: 'ريديت', icon: '🟠', color: 0xff4500, pollMinutes: 15, cap: 10 },
  steam: { label: 'ستيم', icon: '🎮', color: 0x2a475e, pollMinutes: 30, cap: 10 },
  podcast: { label: 'بودكاست', icon: '🎙️', color: 0x8e44ad, pollMinutes: 30, cap: 10 },
};
const DEFAULT_MESSAGES = {
  kick: '🟢 **{channel}** بقى لايف على كيك دلوقتي!\n{title}\n{url}',
  reddit: '🟠 منشور جديد في **{channel}** على ريديت:\n**{title}**\n{url}',
  steam: '🎮 أخبار جديدة عن **{channel}** على ستيم:\n**{title}**\n{url}',
  podcast: '🎙️ حلقة جديدة من **{channel}**:\n**{title}**\n{url}',
};

// ---------- كيك ----------
function kickSlug(input) {
  const s = String(input || '').trim();
  const m = /kick\.com\/([A-Za-z0-9_-]{1,40})/i.exec(s) || /^@?([A-Za-z0-9_-]{1,40})$/.exec(s);
  if (!m) return null;
  const slug = m[1].toLowerCase();
  if (['categories', 'category', 'browse', 'following', 'search', 'clips', 'videos'].includes(slug)) return null;
  return slug;
}
// بيحوّل رد api/v2/channels لشكل موحّد؛ live=null لو القناة أوفلاين.
function parseKickChannel(json) {
  if (!json || typeof json !== 'object' || !json.slug) return null;
  const ls = json.livestream;
  let live = null;
  if (ls && ls.id != null) {
    const cats = Array.isArray(ls.categories) ? ls.categories : [];
    const thumb = typeof ls.thumbnail === 'string' ? ls.thumbnail : (ls.thumbnail && ls.thumbnail.src) || '';
    live = {
      id: String(ls.id),
      title: String(ls.session_title || ls.title || '').trim(),
      viewers: Number(ls.viewer_count) || 0,
      category: String((cats[0] && (cats[0].name || cats[0].slug)) || '').trim(),
      thumbnail: /^https?:\/\//i.test(thumb) ? thumb : '',
      startedAt: Date.parse(ls.created_at || ls.start_time || '') || 0,
    };
  }
  return {
    slug: String(json.slug).toLowerCase(),
    username: String((json.user && json.user.username) || json.slug),
    avatar: (json.user && /^https?:\/\//i.test(json.user.profile_pic || '')) ? json.user.profile_pic : '',
    followers: Number(json.followers_count) || 0,
    live,
  };
}

// ---------- ريديت ----------
// بيقبل: r/name أو /r/name أو لينك سابريديت، وu/name أو /user/name أو لينك مستخدم.
function redditTarget(input) {
  const s = String(input || '').trim();
  let m = /reddit\.com\/(?:r)\/([A-Za-z0-9_]{2,30})/i.exec(s) || /^\/?r\/([A-Za-z0-9_]{2,30})$/i.exec(s);
  if (m) {
    const name = m[1];
    return { kind: 'sub', name, key: `r/${name.toLowerCase()}`, oauthPath: `/r/${name}/new?limit=25&raw_json=1`,
      urls: [`https://www.reddit.com/r/${name}/new.rss`, `https://old.reddit.com/r/${name}/new.rss`] };
  }
  m = /reddit\.com\/(?:user|u)\/([A-Za-z0-9_-]{2,30})/i.exec(s) || /^\/?(?:u|user)\/([A-Za-z0-9_-]{2,30})$/i.exec(s);
  if (m) {
    const name = m[1];
    return { kind: 'user', name, key: `u/${name.toLowerCase()}`, oauthPath: `/user/${name}/submitted?sort=new&limit=25&raw_json=1`,
      urls: [`https://www.reddit.com/user/${name}/submitted.rss?sort=new`, `https://old.reddit.com/user/${name}/submitted.rss?sort=new`] };
  }
  return null;
}
// خلاصة ريديت Atom: كل entry منشور. بنطلع الصورة من محتوى الـ HTML لو موجودة.
function parseRedditFeed(xml) {
  const parsed = R.parseFeed(xml);
  if (!parsed || parsed.format !== 'atom') return null;
  const items = parsed.items.map((it) => ({
    id: String(it.id || it.link),
    title: it.title,
    link: it.link,
    author: String(it.author || '').replace(/^\/?u\//i, ''),
    published: it.published,
    description: it.description,
    image: it.image || '',
  })).filter((it) => it.id && it.link);
  return { title: parsed.title, items };
}

// رد OAuth JSON (oauth.reddit.com): نفس شكل عناصر الخلاصة عشان الفلو ميفرقش.
function parseRedditJson(json) {
  const children = json && json.data && Array.isArray(json.data.children) ? json.data.children : null;
  if (!children) return null;
  const items = children.map((c) => (c && c.data) || {}).filter((d) => d.id && d.title).map((d) => ({
    id: String(d.name || d.id), title: String(d.title),
    link: d.permalink ? `https://www.reddit.com${d.permalink}` : String(d.url || ''),
    author: String(d.author || ''), published: (Number(d.created_utc) || 0) * 1000,
    description: String(d.selftext || '').slice(0, 500),
    image: /^https?:\/\//i.test(d.thumbnail || '') ? d.thumbnail : '',
  })).filter((it) => it.link);
  return { title: 'Reddit', items };
}

// ---------- ستيم ----------
function steamAppId(input) {
  const s = String(input || '').trim();
  const m = /store\.steampowered\.com\/app\/(\d{1,10})/i.exec(s)
    || /steamcommunity\.com\/app\/(\d{1,10})/i.exec(s)
    || /^(\d{1,10})$/.exec(s);
  return m ? m[1] : null;
}
const steamFeedUrl = (appId) => `https://store.steampowered.com/feeds/news/app/${appId}/`;
function parseSteamFeed(xml) {
  const parsed = R.parseFeed(xml);
  if (!parsed) return null;
  // وصف ستيم بيبدأ بصورة HTML وبعده نص الخبر — rssParse بيشيل الوسوم وبيطلع الصورة لوحده.
  const items = parsed.items.map((it) => ({
    id: String(it.id || it.link), title: it.title, link: it.link,
    published: it.published, description: it.description, image: it.image || '',
  })).filter((it) => it.id && it.title);
  return { title: parsed.title, items };
}

// ---------- بودكاست ----------
function fmtDuration(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return s;
  const sec = Number(s);
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = Math.floor(sec % 60);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? h + ':' : ''}${mm}:${String(x).padStart(2, '0')}`;
}
// خلاصة بودكاست RSS: بنضيف مدة الحلقة (itunes:duration) وصورتها (itunes:image)
// ولينك الصوت (enclosure) فوق تحليل rssParse العام، بنفس ترتيب العناصر.
function parsePodcastFeed(xml) {
  const s = String(xml || '');
  const parsed = R.parseFeed(s);
  if (!parsed) return null;
  const blocks = [...s.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  const chanImg = (() => {
    const head = s.slice(0, Math.max(0, s.search(/<item[\s>]/i)));
    const m = /<itunes:image[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(head);
    return m ? R.decodeEntities(m[1] || m[2]) : '';
  })();
  const items = parsed.items.slice(0, 25).map((it, i) => { // الأحدث أولًا في خلاصات البودكاست؛ 25 كفاية للتنبيه والتهيئة
    const b = blocks[i] || '';
    const dur = (/<(?:itunes:)?duration>([^<]*)<\/(?:itunes:)?duration>/i.exec(b) || [])[1] || '';
    const imgM = /<itunes:image[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(b); const img = (imgM && (imgM[1] || imgM[2])) || '';
    const audio = (() => {
      for (const m of b.matchAll(/<enclosure\b[^>]*>/gi)) {
        const typeM = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]); const type = (typeM && (typeM[1] ?? typeM[2])) || '';
        const urlM = /\burl\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]); const url = (urlM && (urlM[1] ?? urlM[2])) || '';
        if (url && (/audio/i.test(type) || /\.(mp3|m4a|ogg|opus)(\?|$)/i.test(url))) return R.decodeEntities(url);
      }
      return '';
    })();
    return {
      id: String(it.id || it.link), title: it.title, link: it.link || audio,
      published: it.published, description: it.description,
      image: (img && R.decodeEntities(img)) || it.image || chanImg,
      duration: fmtDuration(dur), audio,
    };
  }).filter((it) => it.id && it.title);
  return { title: parsed.title, items };
}

// ---------- مشترك ----------
// قالب الرسالة: {channel} {title} {url} {author} {game} {viewers} {duration}
function renderAlert(tpl, platform, vars) {
  return String(tpl || DEFAULT_MESSAGES[platform] || '{title}\n{url}')
    .replace(/\{channel\}/g, vars.channel || '')
    .replace(/\{title\}/g, vars.title || '')
    .replace(/\{url\}|\{link\}/g, vars.url || '')
    .replace(/\{author\}/g, vars.author || '')
    .replace(/\{game\}|\{category\}/g, vars.game || '')
    .replace(/\{viewers\}/g, vars.viewers != null ? String(vars.viewers) : '')
    .replace(/\{duration\}/g, vars.duration || '')
    .slice(0, 1800);
}
// منشور «طازة» لو تاريخه معروف ولسه جوه النافذة؛ التاريخ المجهول (0) بيعدّي عشان
// منع التكرار والتهيئة الأولى هما اللي بيحموا من القديم أصلًا.
const isFresh = (published, now, freshMs) => !published || (now - published) <= freshMs;

module.exports = {
  PLATFORMS, DEFAULT_MESSAGES,
  kickSlug, parseKickChannel,
  redditTarget, parseRedditFeed, parseRedditJson,
  steamAppId, steamFeedUrl, parseSteamFeed,
  fmtDuration, parsePodcastFeed,
  renderAlert, isFresh,
};
