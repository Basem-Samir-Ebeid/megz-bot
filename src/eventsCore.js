// قلب خدمة الأحداث (events): ماكينة حالات RSVP + قائمة الانتظار + الترقية التلقائية،
// وطبقة DB فوقها، وsweep التذكيرات/التكرار اللي بيشتغل من jobs.js.
// الماكينة النقية (computeRsvp) من غير أي require عشان تتجرب في الـ harness.

const STATUSES = ['going', 'maybe', 'no', 'waitlist'];

/**
 * حالة RSVP كقوائم مرتبة: { going:[], maybe:[], no:[], waitlist:[] }.
 * applyStatus بيطبّق اختيار عضو ويرجّع الحالة الجديدة + مين اترقّى من الانتظار.
 * القواعد: going محدودة بالسعة (capacity<=0 = بلا حدود)، الزيادة بتروح waitlist،
 * أي فراغ في going بيترقّى أول واحد في الانتظار تلقائيًا (ممكن أكتر من واحد لو السعة كبرت).
 */
function applyStatus(lists, userId, status, capacity) {
  const cap = Number(capacity) > 0 ? Number(capacity) : Infinity;
  const next = {
    going: lists.going.filter((u) => u !== userId),
    maybe: lists.maybe.filter((u) => u !== userId),
    no: lists.no.filter((u) => u !== userId),
    waitlist: lists.waitlist.filter((u) => u !== userId),
  };
  let userStatus = status;
  if (status === 'going') {
    if (next.going.length < cap) next.going.push(userId);
    else { next.waitlist.push(userId); userStatus = 'waitlist'; }
  } else if (status === 'maybe' || status === 'no') {
    next[status].push(userId);
  } else if (status === 'leave') {
    userStatus = null; // شال نفسه خالص
  }
  const promoted = [];
  while (next.going.length < cap && next.waitlist.length) {
    const u = next.waitlist.shift();
    next.going.push(u);
    promoted.push(u);
  }
  return { lists: next, userStatus, promoted };
}

function listsFromRows(rows) {
  const lists = { going: [], maybe: [], no: [], waitlist: [] };
  for (const r of rows) if (lists[r.status]) lists[r.status].push(r.user_id);
  return lists;
}

// ============ طبقة DB (بتاخد دالة q عشان تتجرب بـ fake) ============
async function initDb(q) {
  await q(`CREATE TABLE IF NOT EXISTS events (
    id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT,
    host_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT DEFAULT '',
    starts_at TIMESTAMPTZ NOT NULL, capacity INT DEFAULT 0,
    recurring TEXT, reminder_minutes INT DEFAULT 30,
    reminded BOOLEAN DEFAULT FALSE, started BOOLEAN DEFAULT FALSE,
    status TEXT DEFAULT 'open', created_at TIMESTAMPTZ DEFAULT NOW())`);
  await q(`CREATE TABLE IF NOT EXISTS event_rsvps (
    id SERIAL PRIMARY KEY, event_id INT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL, status TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(event_id, user_id))`);
  await q('CREATE INDEX IF NOT EXISTS idx_event_rsvps_event ON event_rsvps(event_id, id)');
  await q('CREATE INDEX IF NOT EXISTS idx_events_due ON events(guild_id, status, starts_at)');
}

async function getEvent(q, eventId) {
  const { rows } = await q('SELECT * FROM events WHERE id=$1', [eventId]);
  return rows[0] || null;
}

async function getLists(q, eventId) {
  const { rows } = await q('SELECT user_id, status FROM event_rsvps WHERE event_id=$1 ORDER BY id', [eventId]);
  return listsFromRows(rows);
}

/** بيحفظ اختيار RSVP وبيطبّق الترقية. بيرجع { event, lists, userStatus, promoted }. */
async function setRsvp(q, eventId, userId, status) {
  const event = await getEvent(q, eventId);
  if (!event) return null;
  if (event.status !== 'open') return { event, closed: true };
  const before = await getLists(q, eventId);
  const { lists, userStatus, promoted } = applyStatus(before, userId, status, event.capacity);
  await q('DELETE FROM event_rsvps WHERE event_id=$1 AND user_id=$2', [eventId, userId]);
  if (userStatus) {
    await q('INSERT INTO event_rsvps(event_id,user_id,status) VALUES($1,$2,$3)', [eventId, userId, userStatus]);
  }
  for (const u of promoted) {
    await q("UPDATE event_rsvps SET status='going' WHERE event_id=$1 AND user_id=$2", [eventId, u]);
  }
  return { event, lists, userStatus, promoted };
}

// نص الأمبد (بيانات خام — الأمر بيحوّلها لـ EmbedBuilder) عشان تتجرب من غير discord.js.
function embedData(event, lists) {
  const fmt = (arr, max = 20) => (arr.length
    ? arr.slice(0, max).map((u) => `<@${u}>`).join('، ') + (arr.length > max ? ` … و${arr.length - max} كمان` : '')
    : '—');
  const ts = Math.floor(new Date(event.starts_at).getTime() / 1000);
  const capLine = Number(event.capacity) > 0 ? `\n👥 الأماكن: ${lists.going.length}/${event.capacity}` : '';
  return {
    title: `📅 ${event.title}`,
    description: `${event.description ? `${event.description}\n\n` : ''}🕒 <t:${ts}:F> (<t:${ts}:R>)${capLine}${event.recurring === 'weekly' ? '\n🔁 بيتكرر أسبوعيًا' : ''}`,
    fields: [
      { name: `✅ حاضر (${lists.going.length})`, value: fmt(lists.going), inline: false },
      { name: `🤔 ربما (${lists.maybe.length})`, value: fmt(lists.maybe), inline: false },
      { name: `❌ مش جاي (${lists.no.length})`, value: fmt(lists.no), inline: false },
      ...(lists.waitlist.length ? [{ name: `⏳ قائمة الانتظار (${lists.waitlist.length})`, value: fmt(lists.waitlist), inline: false }] : []),
    ],
    footer: `المضيف: ${event.host_id} · حدث #${event.id}${event.status !== 'open' ? ` · ${event.status === 'cancelled' ? 'ملغي' : 'منتهي'}` : ''}`,
  };
}

// ============ Sweep (بيتنادى من jobs.js) ============
async function tick(client) {
  const db = require('./db');
  const cfg = require('./config');
  const access = require('./access');
  const { EmbedBuilder } = require('discord.js');
  const { embedData: ed } = module.exports;
  await initDb(db.q);
  const now = Date.now();

  // 1) تذكيرات قبل البدء
  const { rows: due } = await db.q(
    `SELECT * FROM events WHERE status='open' AND reminded=FALSE
       AND starts_at > NOW() AND starts_at <= NOW() + (reminder_minutes || ' minutes')::interval
     ORDER BY starts_at LIMIT 25`);
  for (const ev of due) {
    const { rows: got } = await db.q('UPDATE events SET reminded=TRUE WHERE id=$1 AND reminded=FALSE RETURNING id', [ev.id]);
    if (!got.length) continue;
    const c = await cfg.get(ev.guild_id, 'events').catch(() => null);
    if (!c?.enabled || !(await access.ok(ev.guild_id, 'events').catch(() => false))) continue;
    const lists = await getLists(db.q, ev.id);
    const targets = [...lists.going, ...lists.waitlist];
    if (!targets.length) continue;
    const mins = Math.max(1, Math.round((new Date(ev.starts_at).getTime() - now) / 60000));
    const e = new EmbedBuilder().setColor(0x7c5cff).setTitle(`⏰ فاضل ${mins} دقيقة على: ${ev.title}`)
      .setDescription(`الحدث هيبدأ <t:${Math.floor(new Date(ev.starts_at).getTime() / 1000)}:R> في سيرفرك. جهّز نفسك!`);
    for (const uid of targets.slice(0, 50)) {
      const u = await client.users.fetch(uid).catch(() => null);
      if (u) await u.send({ embeds: [e] }).catch(() => {});
    }
  }

  // 2) أحداث بدأت: نعلّمها، ولو متكررة أسبوعيًا نولّد النسخة الجاية (RSVP من الصفر)
  const { rows: started } = await db.q(
    "SELECT * FROM events WHERE status='open' AND started=FALSE AND starts_at <= NOW() ORDER BY starts_at LIMIT 25");
  for (const ev of started) {
    const { rows: got } = await db.q('UPDATE events SET started=TRUE WHERE id=$1 AND started=FALSE RETURNING id', [ev.id]);
    if (!got.length) continue;
    if (ev.recurring === 'weekly') {
      const nextStart = new Date(new Date(ev.starts_at).getTime() + 7 * 864e5);
      const { rows: [nx] } = await db.q(
        `INSERT INTO events(guild_id,channel_id,host_id,title,description,starts_at,capacity,recurring,reminder_minutes)
         VALUES($1,$2,$3,$4,$5,$6,$7,'weekly',$8) RETURNING id`,
        [ev.guild_id, ev.channel_id, ev.host_id, ev.title, ev.description || '', nextStart, ev.capacity, ev.reminder_minutes]);
      // إعلان النسخة الجاية في نفس الروم بأزرار RSVP جديدة
      try {
        const ch = client.channels.cache.get(ev.channel_id);
        if (ch?.send) {
          const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
          const data = ed({ ...ev, id: nx.id, starts_at: nextStart, status: 'open' }, { going: [], maybe: [], no: [], waitlist: [] });
          const emb = new EmbedBuilder().setColor(0x7c5cff).setTitle(data.title).setDescription(data.description)
            .addFields(data.fields).setFooter({ text: data.footer });
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`ev:rsvp:going:${nx.id}`).setLabel('حاضر').setEmoji('✅').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`ev:rsvp:maybe:${nx.id}`).setLabel('ربما').setEmoji('🤔').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`ev:rsvp:no:${nx.id}`).setLabel('مش جاي').setEmoji('❌').setStyle(ButtonStyle.Danger));
          const msg = await ch.send({ embeds: [emb], components: [row] });
          await db.q('UPDATE events SET message_id=$1 WHERE id=$2', [msg.id, nx.id]);
        }
      } catch (e) { console.error('[events:recur]', e.message); }
    }
  }
}

module.exports = { STATUSES, applyStatus, listsFromRows, initDb, getEvent, getLists, setRsvp, embedData, tick };
