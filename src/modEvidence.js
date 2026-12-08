// MeGz Wave2/STAFF — «إلغاء الحذف» (Undelete): كاش ذاكرة للرسائل الحديثة،
// وعند حذف رسالة الـ modlog بيضمّن محتواها المحذوف (من الكاش) بدل ما يضيع.
// الخصوصية: نص الرسالة بس — محتوى المرفقات مش بيتحفظ ولا بيتنشر (أسماء/روابط المرفقات لأ).
// إعدادات (خدمة moderation): undelete_enabled (افتراضي true)، undelete_cache_size
// (لكل روم، افتراضي 200)، undelete_ttl_minutes (افتراضي 30)، undelete_persist
// (افتراضي false — حفظ في DB بجدول deleted_messages)، deleted_retention_hours (افتراضي 24).
const db = require('./db');

// ================= كاش ذاكرة نقي (TTL + حد لكل روم + إخلاء الأقدم) =================
class MessageCache {
  constructor({ maxPerChannel = 200, ttlMs = 30 * 60000, now = () => Date.now() } = {}) {
    this.maxPerChannel = Math.max(10, maxPerChannel);
    this.ttlMs = Math.max(60000, ttlMs);
    this.now = now;
    this.byChannel = new Map(); // channelId -> Map(messageId -> entry) بترتيب الإدخال
  }

  put(entry) {
    if (!entry?.id || !entry?.channelId) return;
    let ch = this.byChannel.get(entry.channelId);
    if (!ch) { ch = new Map(); this.byChannel.set(entry.channelId, ch); }
    ch.delete(entry.id); // إعادة إدخال (تعديل) بيحرّكها لآخر القائمة
    ch.set(entry.id, { ...entry, cachedAt: this.now() });
    while (ch.size > this.maxPerChannel) ch.delete(ch.keys().next().value); // إخلاء الأقدم
  }

  get(channelId, messageId) {
    const e = this.byChannel.get(channelId)?.get(messageId);
    if (!e) return null;
    if (this.now() - e.cachedAt > this.ttlMs) { this.byChannel.get(channelId).delete(messageId); return null; }
    return e;
  }

  // حذف جماعي (MessageDeleteBulk): بيرجع اللي لقاه قبل ما يشيله
  takeMany(channelId, ids) {
    const out = [];
    for (const id of ids) { const e = this.get(channelId, id); if (e) out.push(e); this.byChannel.get(channelId)?.delete(id); }
    return out;
  }

  sweepExpired() {
    const t = this.now(); let removed = 0;
    for (const [cid, ch] of this.byChannel) {
      for (const [id, e] of ch) if (t - e.cachedAt > this.ttlMs) { ch.delete(id); removed++; }
      if (!ch.size) this.byChannel.delete(cid);
    }
    return removed;
  }

  get size() { let n = 0; for (const ch of this.byChannel.values()) n += ch.size; return n; }
}

// كاش مشترك واحد للعملية كلها (بيتضبط حجمه من أول إعدادات سيرفر بتتقري — الحدود عامة مش لكل سيرفر)
let shared = null;
function cacheFor(mc = {}) {
  if (!shared) {
    shared = new MessageCache({
      maxPerChannel: Number(mc.undelete_cache_size) || 200,
      ttlMs: (Number(mc.undelete_ttl_minutes) || 30) * 60000,
    });
  }
  return shared;
}

// تحويل رسالة ديسكورد لمدخل كاش (نص بس — من غير أي محتوى مرفقات)
function entryOf(m) {
  if (!m?.id || !m.channelId || !m.guildId) return null;
  return {
    id: m.id, channelId: m.channelId, guildId: m.guildId,
    authorId: m.author?.id || null, authorTag: m.author?.tag || null,
    content: String(m.content || '').slice(0, 4000),
    createdAt: m.createdTimestamp || Date.now(),
    attachmentCount: m.attachments?.size || 0, // عدد بس — لا أسماء ولا روابط
  };
}

const clip = (t, n = 900) => (String(t ?? '').length > n ? `${String(t).slice(0, n)}…` : String(t ?? ''));

// نص إمبد الحذف من مدخل كاش (بيستخدمه حدث الحذف لما رسالة ديسكورد نفسها partial)
function deleteLogText(e) {
  return `**الكاتب:** <@${e.authorId}> (${e.authorTag || e.authorId})\n**الروم:** <#${e.channelId}>\n**المحتوى المحذوف:** ${clip(e.content) || '_(رسالة من غير نص)_'}${e.attachmentCount ? `\n📎 كان فيها ${e.attachmentCount} مرفق (المحتوى مش محفوظ)` : ''}`;
}

// ================= حفظ اختياري في DB =================
let _ensured = null;
function ensureDb() {
  if (!_ensured) {
    _ensured = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS deleted_messages (
        id TEXT PRIMARY KEY, guild_id TEXT, channel_id TEXT, author_id TEXT, author_tag TEXT,
        content TEXT, attachment_count INTEGER DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q('CREATE INDEX IF NOT EXISTS deleted_messages_guild_idx ON deleted_messages (guild_id, created_at DESC)').catch(() => {});
    })().catch((e) => { _ensured = null; throw e; });
  }
  return _ensured;
}

async function persistDeleted(e, retentionHours = 24) {
  await ensureDb();
  await db.q(`INSERT INTO deleted_messages(id, guild_id, channel_id, author_id, author_tag, content, attachment_count)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
  [e.id, e.guildId, e.channelId, e.authorId, e.authorTag, e.content, e.attachmentCount || 0]);
  await db.q(`DELETE FROM deleted_messages WHERE guild_id=$1 AND created_at < NOW() - ($2 || ' hours')::interval`,
    [e.guildId, String(Math.max(1, Math.min(720, Number(retentionHours) || 24)))]).catch(() => {});
}

module.exports = { MessageCache, cacheFor, entryOf, deleteLogText, persistDeleted, clip };
module.exports._test = { MessageCache, entryOf, deleteLogText, clip };
