const db = require('./db');
const { embed } = require('./utils');

function pick(pool, n) {
  const arr = [...pool], out = [];
  while (out.length < n && arr.length) out.push(arr.splice(Math.floor(Math.random() * arr.length), 1)[0]);
  return out;
}

async function endGiveaway(client, g) {
  const { rows } = await db.q('SELECT user_id FROM giveaway_entries WHERE giveaway_id=$1', [g.id]);
  const winners = pick(rows.map((r) => r.user_id), g.winners);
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
  await ch.send(winners.length
    ? `🎉 مبروك ${text}! كسبتوا **${g.prize}**`
    : `😢 السحب على **${g.prize}** انتهى من غير مشاركين.`).catch(() => {});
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
