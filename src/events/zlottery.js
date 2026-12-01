// MeGz: يانصيب أسبوعي بعملات السيرفر. البوت بينشر رسالة فيها زرار «اشترِ تذكرة»، وفي ميعاد السحب بيختار فايز (كل تذكرة = فرصة)
// والجايزة = كل اللي اتدفع في التذاكر. بعد السحب بيبدأ جولة جديدة لوحده. الإعدادات من الداشبورد (خدمة «اليانصيب الأسبوعي»).
const crypto = require('crypto');
const { Events, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const { buttons } = require('../buttons');

cfg.DEFAULTS.lottery = { enabled: false, channel: null, price: 100, max_per_user: 10, draw_day: '5', draw_hour: '20' };
const TZ = 'Africa/Cairo';
let ready = false;
async function ensure() {
  if (ready) return;
  await db.q(`CREATE TABLE IF NOT EXISTS lottery_rounds (id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, price INTEGER NOT NULL,
    max_per_user INTEGER NOT NULL, ends_at TIMESTAMPTZ NOT NULL, status TEXT DEFAULT 'open', winner_id TEXT, pot BIGINT DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW())`);
  await db.q(`CREATE TABLE IF NOT EXISTS lottery_tickets (round_id INTEGER NOT NULL, user_id TEXT NOT NULL, n INTEGER DEFAULT 0, PRIMARY KEY (round_id, user_id))`);
  ready = true;
}

const fmtParts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function nextDraw(day, hour, from = Date.now()) {
  const start = Math.ceil((from + 36e5) / 36e5) * 36e5; // أول ساعة كاملة بعد دلوقتي (على الأقل ساعة)
  for (let t = start, i = 0; i < 24 * 8; i++, t += 36e5) {
    const p = Object.fromEntries(fmtParts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    if (DAYS[p.weekday] === day && Number(p.hour) === hour) return new Date(t);
  }
  return new Date(from + 7 * 864e5);
}

const num = (v, d, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const getConf = async (gid) => {
  const c = await cfg.get(gid, 'lottery');
  return { on: c.enabled === true, channel: c.channel, price: num(c.price, 100, 1, 1e6), max: num(c.max_per_user, 10, 1, 1000), day: num(c.draw_day, 5, 0, 6), hour: num(c.draw_hour, 20, 0, 23) };
};

async function stats(roundId) {
  const { rows: [s] } = await db.q('SELECT COALESCE(SUM(n),0)::int AS tickets, COUNT(*)::int AS players FROM lottery_tickets WHERE round_id=$1', [roundId]);
  return s;
}
const panel = async (r) => {
  const s = await stats(r.id);
  const e = new EmbedBuilder().setColor(0xf1c40f).setTitle('🎰 اليانصيب الأسبوعي')
    .setDescription(`اشترِ تذكرة بـ **${r.price}** عملة، وكل تذكرة بتزوّد فرصتك.\nالجايزة = كل العملات اللي اتدفعت في التذاكر.\n\n🏆 الجايزة الحالية: **${(s.tickets * r.price).toLocaleString()}** عملة\n🎟️ التذاكر: **${s.tickets}** · 👥 المشاركين: **${s.players}**\n📌 أقصى عدد تذاكر للشخص: ${r.max_per_user}\n⏰ السحب: <t:${Math.floor(new Date(r.ends_at).getTime() / 1000)}:F> (<t:${Math.floor(new Date(r.ends_at).getTime() / 1000)}:R>)`);
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`lot:buy:${r.id}`).setLabel(`🎟️ اشترِ تذكرة (${r.price})`).setStyle(ButtonStyle.Success));
  return { embeds: [e], components: [row] };
};

const editTimers = new Map();
function refresh(client, r) {
  if (editTimers.has(r.id)) return;
  editTimers.set(r.id, setTimeout(async () => {
    editTimers.delete(r.id);
    try {
      const { rows: [cur] } = await db.q("SELECT * FROM lottery_rounds WHERE id=$1 AND status='open'", [r.id]);
      if (!cur) return;
      const ch = await client.channels.fetch(cur.channel_id).catch(() => null);
      const msg = ch && await ch.messages.fetch(cur.message_id).catch(() => null);
      if (msg) await msg.edit(await panel(cur));
    } catch { /* */ }
  }, 8000));
}

async function startRound(client, gid, c) {
  const ch = await client.channels.fetch(c.channel).catch(() => null);
  if (!ch?.send) return;
  const { rows: [r] } = await db.q('INSERT INTO lottery_rounds(guild_id,channel_id,price,max_per_user,ends_at) VALUES($1,$2,$3,$4,$5) RETURNING *', [gid, ch.id, c.price, c.max, nextDraw(c.day, c.hour)]);
  const msg = await ch.send(await panel(r)).catch(() => null);
  if (!msg) { await db.q("UPDATE lottery_rounds SET status='failed' WHERE id=$1", [r.id]); return; }
  await db.q('UPDATE lottery_rounds SET message_id=$2 WHERE id=$1', [r.id, msg.id]);
}

async function draw(client, r) {
  const { rows: [lock] } = await db.q("UPDATE lottery_rounds SET status='drawing' WHERE id=$1 AND status='open' RETURNING *", [r.id]);
  if (!lock) return;
  const { rows } = await db.q('SELECT user_id, n FROM lottery_tickets WHERE round_id=$1 AND n>0', [r.id]);
  const total = rows.reduce((a, x) => a + x.n, 0);
  let winner = null, pot = 0;
  if (total > 0) {
    let pick = crypto.randomInt(total);
    for (const x of rows) { if (pick < x.n) { winner = x.user_id; break; } pick -= x.n; }
    pot = total * r.price;
    await db.getUser(r.guild_id, winner);
    await db.q('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [r.guild_id, winner, pot]);
  }
  await db.q("UPDATE lottery_rounds SET status='done', winner_id=$2, pot=$3 WHERE id=$1", [r.id, winner, pot]);
  const ch = await client.channels.fetch(r.channel_id).catch(() => null);
  if (ch?.send) {
    const e = new EmbedBuilder().setColor(winner ? 0x2ecc71 : 0x95a5a6).setTitle('🎰 نتيجة اليانصيب')
      .setDescription(winner ? `🎉 الفايز: <@${winner}>\n🏆 الجايزة: **${pot.toLocaleString()}** عملة\n🎟️ عدد التذاكر: ${total} (المشاركين: ${rows.length})` : 'مفيش حد اشترى تذاكر الجولة دي. بنبدأ جولة جديدة!');
    await ch.send({ content: winner ? `<@${winner}>` : undefined, embeds: [e], allowedMentions: { users: winner ? [winner] : [] } }).catch(() => {});
    const msg = r.message_id && await ch.messages.fetch(r.message_id).catch(() => null);
    if (msg) await msg.edit({ components: [] }).catch(() => {});
  }
}

// ترانزاكشن الشراء على اتصال مخصوص (pool صغير مستقل) عشان الخصم والتسجيل يحصلوا مع بعض
let buyPool;
async function buy(r, uid, gid) {
  if (!buyPool) buyPool = new (require('pg').Pool)({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: false }, max: 2 });
  const c = await buyPool.connect();
  try {
    await c.query('BEGIN');
    const { rows: [t] } = await c.query('INSERT INTO lottery_tickets(round_id,user_id,n) VALUES($1,$2,1) ON CONFLICT (round_id,user_id) DO UPDATE SET n=lottery_tickets.n+1 WHERE lottery_tickets.n < $3 RETURNING n', [r.id, uid, r.max_per_user]);
    if (!t) { await c.query('ROLLBACK'); return { cap: true }; }
    const { rowCount } = await c.query('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, r.price]);
    if (!rowCount) { await c.query('ROLLBACK'); return { poor: true }; }
    await c.query('COMMIT');
    return { n: t.n };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

buttons.lot = async (i) => {
  const [, act, id] = i.customId.split(':');
  if (act !== 'buy' || !i.guildId) return;
  await ensure();
  const { rows: [r] } = await db.q("SELECT * FROM lottery_rounds WHERE id=$1 AND guild_id=$2 AND status='open'", [Number(id), i.guildId]);
  if (!r || new Date(r.ends_at) <= new Date()) return i.reply({ content: 'الجولة دي خلصت.', flags: 64 });
  await db.getUser(i.guildId, i.user.id);
  // شراء ذري في ترانزاكشن واحدة: التذكرة بتتسجل والفلوس بتتخصم مع بعض (يا الاتنين يا ولا حاجة)، والحد الأقصى بيتطبق على الصف المقفول
  const b = await buy(r, i.user.id, i.guildId);
  if (b.cap) return i.reply({ content: `وصلت للحد الأقصى (${r.max_per_user} تذاكر).`, flags: 64 });
  if (b.poor) return i.reply({ content: `رصيدك مش كفاية. التذكرة بـ ${r.price} عملة.`, flags: 64 });
  const mine = b.n;
  const s = await stats(r.id);
  refresh(i.client, r);
  return i.reply({ content: `🎟️ اشتريت تذكرة! عندك **${mine}** (فرصتك ${Math.round((mine / s.tickets) * 100)}%).`, flags: 64 });
};

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    try { await ensure(); } catch (e) { console.error('[lottery]', e.message); return; }
    let busy = false;
    const tick = async () => {
      if (busy) return; busy = true;
      try {
        const { rows: due } = await db.q("SELECT * FROM lottery_rounds WHERE status='open' AND ends_at <= NOW() ORDER BY id LIMIT 10");
        for (const r of due) await draw(client, r).catch((e) => console.error('[lottery] draw', e.message));
        for (const guild of client.guilds.cache.values()) {
          const c = await getConf(guild.id).catch(() => null);
          if (!c?.on || !c.channel) continue;
          const { rowCount } = await db.q("SELECT 1 FROM lottery_rounds WHERE guild_id=$1 AND status IN ('open','drawing')", [guild.id]);
          if (!rowCount) await startRound(client, guild.id, c).catch((e) => console.error('[lottery] start', e.message));
        }
      } catch (e) { console.error('[lottery]', e.message); }
      busy = false;
    };
    setTimeout(tick, 10000);
    setInterval(tick, 60000).unref?.();
  },
  _t: { nextDraw },
};
