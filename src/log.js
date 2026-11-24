const db = require('./db');

async function log(guild, embed) {
  try {
    const s = await db.getSettings(guild.id);
    if (!s.log_channel) return;
    const ch = guild.channels.cache.get(s.log_channel);
    if (ch) await ch.send({ embeds: [embed.setTimestamp()] });
  } catch (e) { /* ignore */ }
}

module.exports = { log };
