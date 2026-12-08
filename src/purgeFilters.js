// فلاتر التصفية (purge) — منطق نقي من غير أي اعتماديات، بيشتغل على رسائل
// ديسكورد الحقيقية وعلى fixtures في الاختبارات (duck-typed):
// { id, author:{id,bot}, content, attachments, embeds, pinned, createdTimestamp }
// attachments ممكن تكون Collection/Map أو Array أو Object.

const FOURTEEN_DAYS = 14 * 864e5;
// هامش أمان 5 دقائق: رسالة على حدود الـ 14 يوم بتروح للمسح الفردي بدل الـ bulk
const BULK_MAX_AGE = FOURTEEN_DAYS - 5 * 60e3;

const LINK_RE = /(https?:\/\/|www\.)\S+/i;
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg)(\?|#|$)/i;

function attList(msg) {
  const a = msg.attachments;
  if (!a) return [];
  if (Array.isArray(a)) return a;
  if (typeof a.values === 'function') return [...a.values()];
  if (typeof a === 'object') return Object.values(a);
  return [];
}

const hasLink = (msg) => LINK_RE.test(String(msg.content || ''));
const hasEmbed = (msg) => Array.isArray(msg.embeds) && msg.embeds.length > 0;
const isBot = (msg) => Boolean(msg.author && msg.author.bot);

function hasImage(msg) {
  return attList(msg).some((a) => {
    if (!a) return false;
    if (a.contentType && String(a.contentType).toLowerCase().startsWith('image/')) return true;
    return IMG_EXT_RE.test(String(a.name || a.url || a.proxyURL || ''));
  });
}
const hasAttachment = (msg) => attList(msg).length > 0;
function containsText(msg, text) {
  if (!text) return true;
  return String(msg.content || '').toLowerCase().includes(String(text).toLowerCase());
}

// الفئات اللي الرسالة بتنتمي لها (لملخص ما تم مسحه — الرسالة ممكن تكون في أكتر من فئة)
function categorize(msg) {
  const cats = [];
  if (hasLink(msg)) cats.push('links');
  if (hasImage(msg)) cats.push('images');
  if (hasEmbed(msg)) cats.push('embeds');
  if (isBot(msg)) cats.push('bots');
  return cats;
}

const TYPES = ['all', 'links', 'images', 'embeds', 'bots', 'text'];

// بيبني predicate من اختيارات الفلتر:
// { userId, type: all|links|images|embeds|bots|text, text,
//   before: ts (الرسالة أقدم منه), after: ts (الرسالة أحدث منه), keepPinned }
function buildFilter(opts = {}) {
  const type = TYPES.includes(opts.type) ? opts.type : 'all';
  const text = opts.text ? String(opts.text) : null;
  return (msg) => {
    if (!msg) return false;
    if (opts.keepPinned && msg.pinned) return false;
    if (opts.userId && msg.author?.id !== opts.userId) return false;
    if (opts.before != null && !(msg.createdTimestamp < opts.before)) return false;
    if (opts.after != null && !(msg.createdTimestamp > opts.after)) return false;
    if (type === 'links' && !hasLink(msg)) return false;
    if (type === 'images' && !hasImage(msg)) return false;
    if (type === 'embeds' && !hasEmbed(msg)) return false;
    if (type === 'bots' && !isBot(msg)) return false;
    if (type === 'text' && !containsText(msg, text)) return false;
    // نص إضافي مع أي نوع تاني = AND
    if (type !== 'text' && text && !containsText(msg, text)) return false;
    return true;
  };
}

const isBulkDeletable = (msg, now = Date.now()) => now - msg.createdTimestamp < BULK_MAX_AGE;

// بيقسّم الرسائل: bulk (أحدث من 14 يوم) و old (لازم مسح فردي)
function partitionByAge(messages, now = Date.now()) {
  const bulk = [], old = [];
  for (const m of messages) (isBulkDeletable(m, now) ? bulk : old).push(m);
  return { bulk, old };
}

module.exports = {
  FOURTEEN_DAYS, BULK_MAX_AGE, TYPES,
  attList, hasLink, hasImage, hasEmbed, hasAttachment, isBot, containsText,
  categorize, buildFilter, isBulkDeletable, partitionByAge,
};
