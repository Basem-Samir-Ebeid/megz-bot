const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const db = require('../db');

const STEP = { daily: 864e5, weekly: 7 * 864e5 };

async function sendOne(client, r) {
  const guild = client.guilds.cache.get(r.guild_id);
  if (!guild) throw new Error('البوت مش في السيرفر');
  const ch = await guild.channels.fetch(r.channel_id).catch(() => null);
  if (!ch || !ch.isTextBased()) throw new Error('الروم مش موجود');
  const perms = ch.permissionsFor(guild.members.me);
  if (!perms?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages])) throw new Error('مفيش صلاحية كتابة في الروم');
  const opts = { allowedMentions: { parse: [] } };
  if (r.content) opts.content = String(r.content).slice(0, 2000);
  const e = r.embed;
  if (e && (e.title || e.description)) {
    const b = new EmbedBuilder().setColor(parseInt(String(e.color || '6c63ff').replace('#', ''), 16) || 0x6c63ff);
    if (e.title) b.setTitle(String(e.title).slice(0, 256));
    if (e.description) b.setDescription(String(e.description).slice(0, 4000));
    opts.embeds = [b];
  }
  if (!opts.content && !opts.embeds) throw new Error('الرسالة فاضية');
  await ch.send(opts);
}

async function tick(client) {
  // نحجز الرسايل المستحقة (سقف تأخير ساعتين: لو البوت كان واقف مدة أطول بنعدّيها)
  const { rows } = await db.q(
    `UPDATE scheduled_messages SET status='running' WHERE id IN (
       SELECT id FROM scheduled_messages WHERE status='active' AND run_at <= NOW() ORDER BY run_at LIMIT 10 FOR UPDATE SKIP LOCKED) RETURNING *`);
  for (const r of rows) {
    const late = Date.now() - new Date(r.run_at).getTime() > 2 * 3600e3;
    let result = '', failed = false;
    try {
      if (late && r.repeat === 'none') throw new Error('فاتت ميعادها (البوت كان واقف)');
      if (!late) await sendOne(client, r);
      result = late ? 'اتعدّت (البوت كان واقف)' : 'اتبعتت';
    } catch (e) { failed = true; result = String(e.message || e).slice(0, 200); console.error('[scheduled]', e.message); }
    const step = STEP[r.repeat];
    if (step) {
      let next = new Date(r.run_at).getTime();
      do { next += step; } while (next <= Date.now());
      await db.q("UPDATE scheduled_messages SET status='active', run_at=$2, last_run=NOW(), result=$3 WHERE id=$1", [r.id, new Date(next), result]);
    } else {
      await db.q('UPDATE scheduled_messages SET status=$2, last_run=NOW(), result=$3 WHERE id=$1', [r.id, failed ? 'error' : 'done', result]);
    }
  }
}

function init(client) {
  db.q(`CREATE TABLE IF NOT EXISTS scheduled_messages (
    id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, content TEXT DEFAULT '', embed JSONB, run_at TIMESTAMPTZ,
    repeat TEXT DEFAULT 'none', status TEXT DEFAULT 'active', result TEXT DEFAULT '', last_run TIMESTAMPTZ,
    created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`)
    .then(() => db.q("UPDATE scheduled_messages SET status='active' WHERE status='running'"))
    .catch((e) => console.error('[scheduled] schema:', e.message));
  let busy = false;
  setInterval(async () => {
    if (busy) return; busy = true;
    try { await tick(client); } catch (e) { console.error('[scheduled]', e.message); }
    busy = false;
  }, 60000); // تخفيض Neon: الرسايل المجدولة كل دقيقة
}

module.exports = { init };
