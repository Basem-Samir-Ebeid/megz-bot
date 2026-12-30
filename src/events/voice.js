const { Events } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const tv = require('../tempvoice');

module.exports = {
  name: Events.VoiceStateUpdate,
  async execute(o, n) {
    const guild = n.guild;
    const c = await cfg.get(guild.id, 'tempvoice');
    const hubs = [...(c.hubs || [])];
    if (c.hub_channel) hubs.push({ channel: c.hub_channel, name_template: c.name_template, user_limit: c.user_limit, delete_delay: 0, send_panel: false });

    // دخول روم الإنشاء → عمل روم مؤقت
    const hub = n.channelId && hubs.find((h) => h.channel === n.channelId);
    if (hub && n.member && !n.member.user.bot && await access.ok(guild.id, 'tempvoice')) {
      try { await tv.create(guild, n.member, hub); } catch (e) { console.error('[tempvoice]', e.message); }
    }

    // خروج من روم مؤقت → حذفه لو فضي (بعد التأخير)
    if (o.channelId && o.channelId !== n.channelId) {
      const row = await tv.rowOf(o.channelId);
      if (row) {
        const check = async () => {
          const ch = guild.channels.cache.get(o.channelId);
          if (ch && ch.members.size === 0) {
            await ch.delete('M̷e̷G̷z̷: روم مؤقت فاضي').catch(() => {});
            await db.q('DELETE FROM temp_voice WHERE channel_id=$1', [o.channelId]);
          }
        };
        if (row.delay > 0) setTimeout(check, Math.min(row.delay, 600) * 1000); else await check();
      }
    }
  },
};
