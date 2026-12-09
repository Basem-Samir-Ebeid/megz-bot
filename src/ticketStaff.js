// MeGz Wave2/STAFF — أدوات طاقم التذاكر:
// (أ) ردود الداشبورد: الداشبورد بيكتب صفوف في dashboard_ticket_replies والبوت بينشرها هنا.
// (ب) روابط نسخ عامة: عند الإغلاق بنولّد رابط {DASHBOARD_URL}/transcripts/[token] —
//     التوكين نفسه مش بيتخزّن، بيتخزّن هاشه (SHA-256) بس في public_transcripts.
// (ج) إحصائيات الطاقم: أول رد + عدد المستلمة/المقفولة لكل موظف في ticket_staff_stats.
// الجداول بتتنشئ هنا كسولًا (CREATE TABLE IF NOT EXISTS) — db.js مش بيتمس.
const crypto = require('crypto');
const db = require('./db');
const cfg = require('./config');
const { embed } = require('./utils');

const dashboardBase = () => (process.env.DASHBOARD_URL || 'https://megz-dashboard.vercel.app').replace(/\/+$/, '');

// ================= جداول =================
let _ensured = null;
function ensure() {
  if (!_ensured) {
    _ensured = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS dashboard_ticket_replies (
        id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
        author_id TEXT, author_name TEXT, content TEXT NOT NULL,
        status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, error TEXT DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(), sent_at TIMESTAMPTZ)`);
      await db.q('CREATE INDEX IF NOT EXISTS dash_ticket_replies_pending_idx ON dashboard_ticket_replies (status, id)').catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS public_transcripts (
        id SERIAL PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, guild_id TEXT NOT NULL, channel_id TEXT,
        ticket_number INTEGER, html TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW(), expires_at TIMESTAMPTZ)`);
      await db.q(`CREATE TABLE IF NOT EXISTS ticket_staff_stats (
        guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
        handled INTEGER DEFAULT 0, closed INTEGER DEFAULT 0,
        first_responses INTEGER DEFAULT 0, first_response_seconds BIGINT DEFAULT 0,
        updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id))`);
      await db.q('ALTER TABLE ticket_staff_stats ADD COLUMN IF NOT EXISTS rating_sum BIGINT DEFAULT 0');
      await db.q('ALTER TABLE ticket_staff_stats ADD COLUMN IF NOT EXISTS rating_count INTEGER DEFAULT 0');
      await db.q('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS first_staff_reply_at TIMESTAMPTZ');
      await db.q('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS first_response_by TEXT');
    })().catch((e) => { _ensured = null; throw e; });
  }
  return _ensured;
}

// ================= توكينات الروابط العامة (منطق نقي) =================
const genToken = () => crypto.randomBytes(32).toString('base64url'); // 43 حرف — غير قابل للتخمين
const hashToken = (token) => crypto.createHash('sha256').update(String(token || '')).digest('hex');
function tokenMatches(storedHash, token) {
  if (!storedHash || !token) return false;
  const a = Buffer.from(String(storedHash), 'utf8');
  const b = Buffer.from(hashToken(token), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// مدة الصلاحية: من إعدادات التذاكر transcript_expire_days (افتراضي 30، 0 = بدون انتهاء، سقف 365)
function expiryFor(nowMs, days) {
  const d = Math.max(0, Math.min(365, Number(days ?? 30) || 0));
  return d === 0 ? null : new Date(nowMs + d * 864e5);
}
const isExpired = (row, nowMs = Date.now()) => !!row?.expires_at && new Date(row.expires_at).getTime() <= nowMs;

// ================= (أ) نشر ردود الداشبورد =================
// آلة حالات الرد: pending → sending → sent | failed (إعادة محاولة لحد 3 مرات بفاصل دقيقة)
// المنطق النقي هنا، والتنفيذ بـ SQL ذرّي تحت.
const REPLY_MAX_ATTEMPTS = 3;
function replyClaimable(row, nowMs = Date.now()) {
  if (!row) return false;
  if (row.status === 'pending') return true;
  if (row.status === 'failed' && (row.attempts || 0) < REPLY_MAX_ATTEMPTS) {
    return nowMs - new Date(row.updated_at || row.created_at).getTime() >= 60000;
  }
  return false;
}
const replyNextState = (ok) => (ok ? 'sent' : 'failed');

async function sweepReplies(client) {
  await ensure();
  const { rows } = await db.q(
    `UPDATE dashboard_ticket_replies SET status='sending', attempts=attempts+1, updated_at=NOW()
     WHERE id IN (SELECT id FROM dashboard_ticket_replies
       WHERE status='pending' OR (status='failed' AND attempts < $1 AND updated_at < NOW() - interval '1 minute')
       ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED) RETURNING *`, [REPLY_MAX_ATTEMPTS]);
  for (const r of rows) {
    let okSend = false; let error = '';
    try {
      const guild = client.guilds.cache.get(r.guild_id);
      const ch = guild?.channels.cache.get(r.channel_id) || await guild?.channels.fetch(r.channel_id).catch(() => null);
      if (!ch?.isTextBased?.()) throw new Error('روم التذكرة مش موجود');
      // التذكرة ممكن تكون اتقفلت/اتحذفت بين الكتابة والنشر — بننشر بس لو لسه مفتوحة
      const { rows: [t] } = await db.q("SELECT status FROM tickets WHERE guild_id=$1 AND channel_id=$2 ORDER BY id DESC LIMIT 1", [r.guild_id, r.channel_id]);
      if (!t || t.status !== 'open') throw new Error('التذكرة مش مفتوحة');
      await ch.send({
        embeds: [embed(String(r.content).slice(0, 4000), `📩 رد من لوحة التحكم — ${r.author_name || 'موظف الدعم'}`)],
        allowedMentions: { parse: [] },
      });
      okSend = true;
    } catch (e) { error = String(e.message || e).slice(0, 300); }
    await db.q('UPDATE dashboard_ticket_replies SET status=$2, error=$3, sent_at=CASE WHEN $2=\'sent\' THEN NOW() ELSE sent_at END, updated_at=NOW() WHERE id=$1',
      [r.id, replyNextState(okSend), error]).catch(() => {});
  }
  return rows.length;
}

// ================= (ب) النسخ العامة =================
// بينشر نسخة HTML برابط عام. بيرجع الرابط أو null (الإلغاء/إيقاف الميزة/فشل).
// buildHtml: دالة من tickets.js بتبني الـ HTML من القناة قبل ما تتمسح/تتقفل نهائيًا.
async function publishPublicTranscript({ guild, channel, config: c, ticket: t, buildHtml }) {
  if (c?.public_transcripts_enabled !== true) return null; // اختياري لكل سيرفر (opt-in)
  await ensure();
  const buf = await buildHtml().catch(() => null);
  if (!buf) return null;
  const html = buf.toString('utf8');
  if (html.length > 2 * 1024 * 1024) return null; // سقف أمان للتخزين
  const token = genToken();
  const expires = expiryFor(Date.now(), c.transcript_expire_days);
  await db.q('INSERT INTO public_transcripts(token_hash, guild_id, channel_id, ticket_number, html, expires_at) VALUES($1,$2,$3,$4,$5,$6)',
    [hashToken(token), guild.id, channel.id, t.number ?? null, html, expires]);
  return { url: `${dashboardBase()}/transcripts/${token}`, expires_at: expires };
}

async function pruneTranscripts() {
  await ensure();
  const r = await db.q('DELETE FROM public_transcripts WHERE expires_at IS NOT NULL AND expires_at < NOW()');
  return r.rowCount || 0;
}

// ================= (ج) إحصائيات الطاقم =================
async function bumpStats(guildId, userId, patch) {
  await ensure();
  await db.q(`INSERT INTO ticket_staff_stats(guild_id, user_id, handled, closed, first_responses, first_response_seconds, rating_sum, rating_count, updated_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,NOW())
    ON CONFLICT (guild_id, user_id) DO UPDATE SET
      handled = ticket_staff_stats.handled + $3, closed = ticket_staff_stats.closed + $4,
      first_responses = ticket_staff_stats.first_responses + $5,
      first_response_seconds = ticket_staff_stats.first_response_seconds + $6,
      rating_sum = ticket_staff_stats.rating_sum + $7, rating_count = ticket_staff_stats.rating_count + $8, updated_at = NOW()`,
  [guildId, userId, patch.handled || 0, patch.closed || 0, patch.firstResponses || 0, patch.firstResponseSeconds || 0, patch.ratingSum || 0, patch.ratingCount || 0]);
}

// Hook: استلام تذكرة
async function onClaim(guildId, userId) {
  await bumpStats(guildId, userId, { handled: 1 }).catch((e) => console.error('[ticketstats:claim]', e.message));
}

// Hook: إغلاق تذكرة — بيتحسب للمستلم الحالي (claimed_by) لو موجود
async function onClose(ticketRow) {
  if (ticketRow?.claimed_by) {
    await bumpStats(ticketRow.guild_id, ticketRow.claimed_by, { closed: 1 }).catch((e) => console.error('[ticketstats:close]', e.message));
  }
}

// زمن أول رد بالثواني (منطق نقي)
function firstResponseSeconds(createdAt, firstAt) {
  const a = new Date(createdAt).getTime(); const b = new Date(firstAt).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.round((b - a) / 1000);
}

// Hook: أي رسالة في روم تذكرة — لو كاتبها طاقم ومش صاحب التذكرة ولسه مفيش أول رد، بنسجّله.
// isStaffFn بييجي من zticketsauto (بيستخدم tickets.isStaff) عشان منعملش require دائري.
async function noteStaffMessage(message, isStaffFn) {
  try {
    await ensure();
    const { rows: [t] } = await db.q("SELECT * FROM tickets WHERE channel_id=$1 AND status='open'", [message.channelId]);
    if (!t || t.owner_id === message.author.id || t.first_staff_reply_at) return false;
    const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
    if (!member || !(await isStaffFn(member, t))) return false;
    const now = new Date();
    const { rowCount } = await db.q('UPDATE tickets SET first_staff_reply_at=$2, first_response_by=$3 WHERE id=$1 AND first_staff_reply_at IS NULL',
      [t.id, now, message.author.id]);
    if (!rowCount) return false; // سبقنا حد تاني
    await bumpStats(t.guild_id, message.author.id, {
      firstResponses: 1,
      firstResponseSeconds: firstResponseSeconds(t.created_at, now),
    });
    return true;
  } catch (e) { console.error('[ticketstats:firstreply]', e.message); return false; }
}

async function statsFor(guildId, limit = 15) {
  await ensure();
  const { rows } = await db.q('SELECT * FROM ticket_staff_stats WHERE guild_id=$1 ORDER BY closed DESC, handled DESC LIMIT $2', [guildId, limit]);
  return rows;
}

// تلخيص صف إحصائيات لعرض /ticketstats (منطق نقي)
function summarizeRow(r) {
  const avg = r.first_responses > 0 ? Math.round(Number(r.first_response_seconds || 0) / r.first_responses) : null;
  return { userId: r.user_id, handled: r.handled || 0, closed: r.closed || 0, firstResponses: r.first_responses || 0, avgFirstResponseSeconds: avg };
}

// Hook: تقييم تذكرة — بيتحسب للعضو اللي كان مستلمها
async function onRate(ticketRow) {
  if (ticketRow?.claimed_by && ticketRow?.rating) {
    await bumpStats(ticketRow.guild_id, ticketRow.claimed_by, { ratingSum: Number(ticketRow.rating) || 0, ratingCount: 1 }).catch((e) => console.error('[ticketstats:rate]', e.message));
  }
}

module.exports = { ensure, sweepReplies, publishPublicTranscript, pruneTranscripts, onClaim, onClose, onRate, noteStaffMessage, statsFor, dashboardBase };
module.exports._test = { genToken, hashToken, tokenMatches, expiryFor, isExpired, replyClaimable, replyNextState, REPLY_MAX_ATTEMPTS, firstResponseSeconds, summarizeRow };
