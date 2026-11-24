const db = require('./db');
const cfg = require('./config');
const msgs = require('./message');
const { embed } = require('./utils');

function pick(pool, n) {
  const arr = [...pool], out = [];
  while (out.length < n && arr.length) out.push(arr.splice(Math.floor(Math.random() * arr.length), 1)[0]);
  return out;
}

async function weightedPick(client, g, ids, n) {
  const gc = await cfg.get(g.guild_id, 'giveaways');
  const chances = (gc.win_chances || []).filter((c) => c.role);
  if (!chances.length) return pick(ids, n);
  const guild = client.guilds.cache.get(g.guild_id);
  const weight = (id) => {
    const m = guild?.members.cache.get(id);
    let w = 1;
    for (const c of chances) if (m?.roles.cache.has(c.role)) w = Math.max(w, Number(c.percent) / 10 || 1);
    return w;
  };
  const pool = [...ids], out = [];
  while (out.length < n && pool.length) {
    const total = pool.reduce((a, id) => a + weight(id), 0);
    let r = Math.random() * total, k = 0;
    for (; k < pool.length - 1; k++) { r -= weight(pool[k]); if (r <= 0) break; }
    out.push(pool.splice(k, 1)[0]);
  }
  return out;
}

async function endGiveaway(client, g) {
  const { rows } = await db.q('SELECT user_id FROM giveaway_entries WHERE giveaway_id=$1', [g.id]);
  const winners = await weightedPick(client, g, rows.map((r) => r.user_id), g.winners);
  await db.q('UPDATE giveaways SET ended=TRUE WHERE id=$1', [g.id]);

  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  if (!ch) return winners;
  const text = winners.length ? winners.map((w) => `<@${w}>`).join('، ') : 'مفيش مشاركين';
  const msg = await ch.messages.fetch(g.message_id).catch(() => null);
  if (msg) {
    await msg.edit({
      embeds: [embed(`🎁 **${g.prize}**\n🏆 الفائزين: ${text}`, '🎉 انتهى السحب').setFooter({ text: `ID: ${g.id}` })],
      components: [],
    }).catch(() => {});
  }
  const gc = await cfg.get(g.guild_id, 'giveaways');
  const custom = winners.length ? msgs.build(gc.end_msg, { prize: g.prize, winners: text, winnersCount: winners.length, starEmoji: '🎉' }) : null;
  await ch.send(custom || {
    content: winners.length ? `🎉 مبروك ${text}! كسبتوا **${g.prize}**` : `😢 السحب على **${g.prize}** انتهى من غير مشاركين.`,
    allowedMentions: { parse: ['users'] },
  }).catch(() => {});
  if (gc.dm_winners || !msgs.isEmpty(gc.winner_msg)) {
    for (const w of winners) {
      client.users.fetch(w).then((u) => u.send(msgs.build(gc.winner_msg, { user: `<@${w}>`, userName: u.username, prize: g.prize, winners: text }) || `🎉 كسبت **${g.prize}**!`)).catch(() => {});
    }
  }
  return winners;
}

async function reroll(client, g) {
  const { rows } = await db.q('SELECT user_id FROM giveaway_entries WHERE giveaway_id=$1', [g.id]);
  const [w] = pick(rows.map((r) => r.user_id), 1);
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  if (ch) await ch.send(w ? `🔄 فائز جديد: <@${w}> — مبروك على **${g.prize}**!` : 'مفيش مشاركين.').catch(() => {});
  return w;
}

module.exports = { endGiveaway, reroll };
