const crypto = require('node:crypto');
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

    // نشر الأوامر — بس عند تغيّرها: بنقارن هاش sha256 للبيانات بالمحفوظ في bot_meta وبنتخطى الـ REST PUT لو متطابق.
    // FORCE_COMMAND_DEPLOY=1 بيفرض إعادة النشر. بعد كل نشر ناجح بنحفظ الهاش + ميتاداتا الأوامر كاملة (الداشبورد بيقراها من bot_meta).
    try {
      const body = [...client.commands.values()].map((c) => c.data.toJSON());
      const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
      await db.q('CREATE TABLE IF NOT EXISTS bot_meta (key TEXT PRIMARY KEY, value JSONB, updated_at TIMESTAMPTZ DEFAULT now())');
      let storedHash = null;
      try {
        const { rows } = await db.q("SELECT value FROM bot_meta WHERE key='commands_hash'");
        const v = rows[0]?.value;
        storedHash = typeof v === 'string' ? v : (v?.hash || null);
      } catch { storedHash = null; } // فشل القراءة مش سبب لتعطيل النشر
      if (storedHash === hash && process.env.FORCE_COMMAND_DEPLOY !== '1') {
        console.log(`⏭️ الأوامر لم تتغير (hash مطابق) — تخطي النشر (${body.length} أمر)`);
      } else {
        const rest = new REST().setToken(process.env.DISCORD_TOKEN);
        const route = process.env.GUILD_ID
          ? Routes.applicationGuildCommands(client.user.id, process.env.GUILD_ID)
          : Routes.applicationCommands(client.user.id);
        await rest.put(route, { body });
        console.log(`✅ تم نشر ${body.length} أمر`);
        const meta = body.map((c) => ({
          name: c.name,
          description: c.description || '',
          options: (c.options || []).map((o) => ({ name: o.name, description: o.description || '', type: o.type, required: !!o.required })),
        }));
        await db.q("INSERT INTO bot_meta(key,value) VALUES('commands_hash',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [JSON.stringify(hash)]);
        await db.q("INSERT INTO bot_meta(key,value) VALUES('commands',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [JSON.stringify(meta)]);
      }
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
