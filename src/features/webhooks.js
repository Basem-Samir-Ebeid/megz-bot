const crypto = require('crypto');
const { Events } = require('discord.js');
const db = require('../db');
const { safeFetch, discardBody } = require('../safeFetch');

// ويبهوكات المطورين: الداشبورد بيحط أحداث في webhook_outbox (مثل announcement)،
// والبوت هنا كل 20 ثانية بيوصّلها للويبهوكات النشطة المشتركة في الحدث، موقّعة
// بـ HMAC-SHA256 في هيدر X-MeGz-Signature. أحداث دخول/خروج الأعضاء بتتبعت
// مباشرة (من غير outbox). الصف بيتمسح بعد المعالجة سواء نجحت أو فشلت.
let tablesReady = null;
function ensureTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS webhooks (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, url TEXT, events TEXT, secret TEXT,
        active BOOLEAN DEFAULT true, created_at TIMESTAMPTZ DEFAULT now())`);
      await db.q(`CREATE TABLE IF NOT EXISTS webhook_outbox (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, event TEXT, payload JSONB,
        created_at TIMESTAMPTZ DEFAULT now())`);
    })().catch((e) => { tablesReady = null; throw e; });
  }
  return tablesReady;
}

function subscribed(hook, event) {
  const list = String(hook.events || '*').split(/[,\s]+/).filter(Boolean);
  return list.includes('*') || list.includes(event);
}

async function deliver(hook, event, guildId, data) {
  const body = JSON.stringify({ event, guild_id: guildId, data, sent_at: new Date().toISOString() });
  const sig = crypto.createHmac('sha256', String(hook.secret || '')).update(body).digest('hex');
  try {
    // safeFetch مش fetch: رابط الويبهوك بيتحكم فيه أدمن السيرفر والبوت جوه
    // شبكة الشغل — ممنوع يوصل لعنوان خاص/محلي (SSRF)، والـ redirects بتتحقق تاني.
    const res = await safeFetch(hook.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MeGz-Signature': sig, 'X-MeGz-Event': event },
      body,
      timeoutMs: 8000,
    });
    await discardBody(res.stream);
    if (!res.ok) console.error('[webhooks] delivery failed', hook.id, event, res.status);
    return res.ok;
  } catch (e) {
    console.error('[webhooks] delivery error', hook.id, event, e.message);
    return false;
  }
}

async function dispatch(guildId, event, data) {
  await ensureTables();
  const { rows } = await db.q('SELECT * FROM webhooks WHERE guild_id=$1 AND active=true', [guildId]);
  for (const hook of rows) if (subscribed(hook, event)) await deliver(hook, event, guildId, data);
}

let polling = false;
async function pollOutbox() {
  if (polling) return; polling = true;
  try {
    await ensureTables();
    const { rows } = await db.q(
      "SELECT * FROM webhook_outbox WHERE created_at < NOW() - interval '3 seconds' ORDER BY id LIMIT 20");
    for (const row of rows) {
      try { await dispatch(row.guild_id, row.event, row.payload || {}); }
      catch (e) { console.error('[webhooks] outbox dispatch', row.id, e.message); }
      // بيتمسح بعد المعالجة في الحالتين (نجاح أو فشل — الفشل متسجل في اللوج)
      await db.q('DELETE FROM webhook_outbox WHERE id=$1', [row.id]).catch(() => {});
    }
  } catch (e) { console.error('[webhooks] poll:', e.message); }
  polling = false;
}

function init(client) {
  ensureTables().catch((e) => console.error('[webhooks] schema:', e.message));
  setInterval(pollOutbox, 20000).unref();
  client.on(Events.GuildMemberAdd, (m) => {
    if (m.user?.bot) return;
    dispatch(m.guild.id, 'member.join', { user_id: m.id, username: m.user?.username || null, joined_at: m.joinedAt?.toISOString() || null })
      .catch((e) => console.error('[webhooks] member.join:', e.message));
  });
  client.on(Events.GuildMemberRemove, (m) => {
    dispatch(m.guild.id, 'member.leave', { user_id: m.id, username: m.user?.username || null })
      .catch((e) => console.error('[webhooks] member.leave:', e.message));
  });
}

module.exports = { init };
