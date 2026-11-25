const { Events, ActivityType, REST, Routes } = require('discord.js');
const db = require('../db');
const { endGiveaway } = require('../giveaway');
const { startHeartbeat } = require('../heartbeat');
const { startJobs } = require('../jobs');
const { startPaymentNotify } = require('../paymentNotify');
const { startSubReminder } = require('../subReminder');
const { startBridge } = require('../bridge');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    await db.init();
    console.log(`✅ MeGz شغال كـ ${client.user.tag} | ${client.guilds.cache.size} سيرفر`);

    require('../invites').init(client);
    startHeartbeat(client);
    startPaymentNotify(client);
    startSubReminder(client);
    startBridge(client);
    startJobs(client);

    client.user.setPresence({ activities: [{ name: '/help | MeGz', type: ActivityType.Playing }], status: 'online' });

    // نشر الأوامر
    try {
      const body = [...client.commands.values()].map((c) => c.data.toJSON());
      const rest = new REST().setToken(process.env.DISCORD_TOKEN);
      const route = process.env.GUILD_ID
        ? Routes.applicationGuildCommands(client.user.id, process.env.GUILD_ID)
        : Routes.applicationCommands(client.user.id);
      await rest.put(route, { body });
      console.log(`✅ تم نشر ${body.length} أمر`);
    } catch (e) {
      console.error('❌ فشل نشر الأوامر:', e.message);
    }

    // فك الحظر المؤقت المنتهي
    setInterval(async () => {
      try {
        const { rows } = await db.q('SELECT guild_id,user_id FROM tempbans WHERE expires_at<=NOW()');
        for (const r of rows) {
          const g = client.guilds.cache.get(r.guild_id);
          if (g) await g.members.unban(r.user_id, 'انتهاء الحظر المؤقت').catch(() => {});
          await db.q('DELETE FROM tempbans WHERE guild_id=$1 AND user_id=$2', [r.guild_id, r.user_id]);
        }
      } catch (e) { console.error('[tempban-loop]', e.message); }
    }, 30000).unref();

    // فحص السحوبات المنتهية
    setInterval(async () => {
      try {
        const { rows } = await db.q('SELECT * FROM giveaways WHERE ended=FALSE AND ends_at<=NOW()');
        for (const g of rows) await endGiveaway(client, g);
      } catch (e) { console.error('[giveaway-loop]', e.message); }
    }, 15000);
  },
};
