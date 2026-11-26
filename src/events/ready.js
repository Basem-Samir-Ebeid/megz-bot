const { Events, ActivityType, REST, Routes } = require('discord.js');
const db = require('../db');
const { endGiveaway } = require('../giveaway');
const { startHeartbeat } = require('../heartbeat');
const { startJobs } = require('../jobs');
const { startPaymentNotify } = require('../paymentNotify');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    await db.init();
    console.log(`✅ MeGz شغال كـ ${client.user.tag} | ${client.guilds.cache.size} سيرفر`);

    require('../invites').init(client);
    startHeartbeat(client);
    startPaymentNotify(client);
    startJobs(client);
    try { require('../commands/games').startContinuous(client); } catch (e) { console.error('[contgame]', e.message); }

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

    // فحص السحوبات المنتهية
    setInterval(async () => {
      try {
        const { rows } = await db.q('SELECT * FROM giveaways WHERE ended=FALSE AND ends_at<=NOW()');
        for (const g of rows) await endGiveaway(client, g);
      } catch (e) { console.error('[giveaway-loop]', e.message); }
    }, 15000);
  },
};
