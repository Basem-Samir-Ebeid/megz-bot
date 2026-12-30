// محلّل RSS 2.0 / Atom + أدوات نقية لخدمة خلاصات RSS — Node built-ins بس، من غير أي مكتبات خارجية.
// كل الدوال هنا نقية (من غير DB ولا Discord) عشان تتختبر في الـ harness مباشرة.
'use strict';

// ---------- نصوص / كيانات XML ----------
function decodeEntities(t) {
  return String(t == null ? '' : t)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(Number(n)); } catch { return ''; } })
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&'); // &amp; أخيرًا عشان منفكّش كيان متعشّش مرتين
}
function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
// محتوى أول وسم بالاسم ده جوه بلوك (بيتعامل مع CDATA والوسوم اللي فيها namespace prefix اختياري)
function tag(block, name) {
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_-]+:)?${name}>`, 'i');
  const m = re.exec(block || '');
  return m ? decodeEntities(m[1]).trim() : '';
}
function tagAttr(block, name, attr) {
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${name}\\b[^>]*\\b${attr}\\s*=\\s*"([^"]*)"`, 'i');
  const m = re.exec(block || '');
  if (m) return decodeEntities(m[1]).trim();
  const re2 = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${name}\\b[^>]*\\b${attr}\\s*=\\s*'([^']*)'`, 'i');
  const m2 = re2.exec(block || '');
  return m2 ? decodeEntities(m2[1]).trim() : '';
}
function firstImg(html) {
  const m = /<img\b[^>]*\bsrc\s*=\s*"([^"]+)"/i.exec(html || '') || /<img\b[^>]*\bsrc\s*=\s*'([^']+)'/i.exec(html || '');
  return m ? decodeEntities(m[1]) : '';
}
const toMs = (s) => { const t = Date.parse(String(s || '')); return Number.isFinite(t) ? t : 0; };
const cleanUrl = (u) => { const s = String(u || '').trim(); return /^https?:\/\/\S+$/i.test(s) ? s : ''; };

// ---------- تحليل الخلاصة ----------
function parseRssItem(block) {
  const descRaw = tag(block, 'description') || tag(block, 'encoded'); // content:encoded
  const guid = tag(block, 'guid');
  const link = cleanUrl(tag(block, 'link'));
  const enclosure = /image/i.test(tagAttr(block, 'enclosure', 'type')) ? cleanUrl(tagAttr(block, 'enclosure', 'url')) : '';
  const media = cleanUrl(tagAttr(block, 'content', 'url')) || cleanUrl(tagAttr(block, 'thumbnail', 'url'));
  const title = decodeEntities(tag(block, 'title'));
  return {
    id: guid || link || (title + '|' + tag(block, 'pubDate')),
    title,
    link,
    published: toMs(tag(block, 'pubDate') || tag(block, 'date')), // dc:date
    description: stripTags(descRaw).slice(0, 1000),
    image: media || enclosure || firstImg(descRaw),
    author: tag(block, 'creator') || tag(block, 'author'),
  };
}
function parseAtomEntry(block) {
  // لينك المقال: rel="alternate" أو أول لينك من غير rel
  let link = '';
  for (const m of String(block).matchAll(/<link\b[^>]*>/gi)) {
    const rel = (/\brel\s*=\s*"([^"]*)"/i.exec(m[0]) || [])[1] || '';
    const href = cleanUrl((/\bhref\s*=\s*"([^"]*)"/i.exec(m[0]) || [])[1] || '');
    if (href && (rel === 'alternate' || rel === '')) { link = href; break; }
  }
  const bodyRaw = tag(block, 'summary') || tag(block, 'content');
  const title = decodeEntities(tag(block, 'title'));
  const authorBlock = (/<author>([\s\S]*?)<\/author>/i.exec(block) || [])[1] || '';
  return {
    id: tag(block, 'id') || link || (title + '|' + tag(block, 'updated')),
    title,
    link,
    published: toMs(tag(block, 'published') || tag(block, 'updated')),
    description: stripTags(bodyRaw).slice(0, 1000),
    image: firstImg(bodyRaw),
    author: tag(authorBlock, 'name'),
  };
}
// بيرجع { format:'rss'|'atom', title, link, items:[...] } أو null لو مش خلاصة صالحة
function parseFeed(xml) {
  const s = String(xml || '');
  if (!s.trim()) return null;
  if (/<feed[\s>]/i.test(s) && /<entry[\s>]/i.test(s)) {
    const head = s.slice(0, s.search(/<entry[\s>]/i));
    const items = [...s.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)].map((m) => parseAtomEntry(m[1])).filter((i) => i.id);
    return { format: 'atom', title: decodeEntities(tag(head, 'title')), link: '', items };
  }
  if (/<rss[\s>]/i.test(s) || /<channel[\s>]/i.test(s)) {
    const chEnd = s.search(/<item[\s>]/i);
    const head = chEnd >= 0 ? s.slice(0, chEnd) : s;
    const items = [...s.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => parseRssItem(m[1])).filter((i) => i.id);
    return { format: 'rss', title: decodeEntities(tag(head, 'title')), link: cleanUrl(tag(head, 'link')), items };
  }
  if (/<rdf:RDF/i.test(s)) { // RDF/RSS 1.0: items بره الـ channel
    const items = [...s.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => parseRssItem(m[1])).filter((i) => i.id);
    return { format: 'rss', title: decodeEntities(tag(s, 'title')), link: '', items };
  }
  return null;
}

// ---------- فلتر الكلمات المفتاحية ----------
function parseKeywords(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split(/[,،\n]+/);
  return arr.map((x) => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 20);
}
function matchesKeywords(item, keywords) {
  const ks = parseKeywords(keywords);
  if (!ks.length) return true;
  const hay = `${item.title || ''}\n${item.description || ''}`.toLowerCase();
  return ks.some((k) => hay.includes(k));
}

// ---------- منع التكرار (نقي: بيشتغل على Set) ----------
// بيرجع العناصر الجديدة بس بترتيب الأقدم→الأحدث للنشر، وبيضيف مفاتيحها للـ Set
function dedupNew(items, seenSet) {
  const out = [];
  for (const it of [...(items || [])].reverse()) {
    const key = String(it.id || it.link || '');
    if (!key || seenSet.has(key)) continue;
    seenSet.add(key);
    out.push(it);
  }
  return out;
}

// ---------- أمان رابط الخلاصة (SSRF بسيط) ----------
function isSafeFeedUrl(u) {
  let url;
  try { url = new URL(String(u || '').trim()); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const h = url.hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1'); // IPv6 literal: URL.hostname بيحتفظ بالأقواس
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
  if (/^127\./.test(h) || h === '::1' || h === '::' || /^fe[89ab][0-9a-f]:/.test(h) || /^f[cd][0-9a-f]{2}:/.test(h) || /^0\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return false;
  const m = /^172\.(\d+)\./.exec(h); if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return false;
  if (/^169\.254\./.test(h)) return false;
  return true;
}

// ---------- توجيه الخلاصة (routing نقي) ----------
// قناة النشر: قناة الخلاصة نفسها، وإلا القناة الافتراضية للخدمة، وإلا null (تخطّي)
function resolveChannelId(feed, cfg) {
  return (feed && feed.channel) || (cfg && cfg.channel) || null;
}
// مفتاح الخلاصة الثابت لمنع التكرار: للخلاصات العادية الرابط نفسه، ولحسابات X اسم المستخدم
// (كده تبديل مرآة RSSHub ميعيدش نشر نفس التغريدات)
function feedKey(feed) {
  if (feed && feed.xUser) return `x:${String(feed.xUser).toLowerCase()}`;
  return `rss:${String((feed && feed.url) || '').trim()}`;
}

// ---------- Backoff بعد الفشل (نمط عدّاد فشل يوتيوب) ----------
// تأخير متصاعد: poll, ×2, ×4 ... بسقف 6 ساعات
function backoffMs(fails, pollMinutes) {
  const base = Math.max(1, Number(pollMinutes) || 15) * 60000;
  const f = Math.max(0, Math.min(10, Number(fails) || 0));
  return Math.min(base * Math.pow(2, f), 6 * 3600 * 1000);
}

// ---------- X (تويتر) عبر مرايا RSSHub العامة ----------
// اتحقّق بالـ curl يوم 2026-12-07: المرآتين دول ردّوا 200 بخلاصة RSS حقيقية وحديثة،
// وباقي المرايا/نيتر المشهورة كانت واقعة أو محجوبة (التفاصيل في snippets/rss.md).
const X_MIRRORS = ['https://hub.slarker.me', 'https://rsshub.woodland.cafe'];
function xFeedUrls(username, mirrors) {
  const u = String(username || '').trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9_]{1,15}$/.test(u)) return [];
  const list = (Array.isArray(mirrors) && mirrors.length ? mirrors : X_MIRRORS).map((m) => String(m).replace(/\/+$/, ''));
  return list.map((m) => `${m}/twitter/user/${encodeURIComponent(u)}`);
}
// بيحوّل إعدادات الخدمة لقايمة خلاصات موحّدة: خلاصات RSS العادية + حسابات X (بأول مرآة، والباقي بدائل وقت الجلب)
function expandFeeds(cfg) {
  const out = [];
  for (const f of (cfg && cfg.feeds) || []) {
    if (!f || f.enabled === false) continue;
    const url = String(f.url || '').trim();
    if (!isSafeFeedUrl(url)) continue;
    out.push({ kind: 'rss', url, urls: [url], channel: f.channel || null, role: f.role || null, keywords: f.keywords || '', template: f.template || '', name: f.name || '', xUser: null });
  }
  for (const x of (cfg && cfg.x_users) || []) {
    if (!x) continue;
    const entry = typeof x === 'string' ? { username: x } : x;
    if (entry.enabled === false) continue;
    const urls = xFeedUrls(entry.username, cfg && cfg.x_mirrors);
    if (!urls.length) continue;
    out.push({ kind: 'x', url: urls[0], urls, channel: entry.channel || null, role: entry.role || null, keywords: entry.keywords || '', template: entry.template || '', name: entry.name || `𝕏 @${String(entry.username).replace(/^@/, '')}`, xUser: String(entry.username).replace(/^@/, '') });
  }
  return out.slice(0, 30);
}

// ---------- قالب الرسالة ----------
function renderTemplate(tpl, vars) {
  const dflt = '📰 **{feed}** نشر جديد:\n**{title}**\n{url}';
  return String(tpl || dflt)
    .replace(/\{feed\}/g, vars.feed || '').replace(/\{title\}/g, vars.title || '')
    .replace(/\{url\}|\{link\}/g, vars.url || '').replace(/\{author\}/g, vars.author || '')
    .replace(/\{description\}/g, vars.description || '')
    .slice(0, 1800);
}

module.exports = {
  decodeEntities, stripTags, parseFeed, parseKeywords, matchesKeywords,
  dedupNew, isSafeFeedUrl, resolveChannelId, feedKey, backoffMs,
  X_MIRRORS, xFeedUrls, expandFeeds, renderTemplate,
};
