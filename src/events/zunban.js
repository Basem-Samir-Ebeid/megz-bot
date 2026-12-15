// MeGz: فك الحظر المؤقت تلقائي. أمر /tempban (واللوحة) بيسجّل المدة في جدول tempbans، والملف ده بيفك الحظر لما المدة تخلص.
// بيعمل الجدول لو مش موجود، وبيراجع كل 5 دقايق. لو فك الحظر فشل لسبب مؤقت بيحاول تاني في الدورة الجاية.
const { Events } = require('discord.js');
const db = require('../db');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    try {
      await db.q(`CREATE TABLE IF NOT EXISTS tempbans (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, PRIMARY KEY (guild_id, user_id))`);
    } catch (e) { console.error('[tempban]', e.message); return; }
    let busy = false;
    const run = async () => {
      if (busy) return; busy = true;
      try {
        const { rows } = await db.q('SELECT guild_id, user_id FROM tempbans WHERE expires_at <= NOW() ORDER BY expires_at LIMIT 20');
        for (const r of rows) {
          const guild = client.guilds.cache.get(r.guild_id);
          if (!guild) continue; // البوت مش في السيرفر، هنحاول لما يرجع
          let done = true;
          try { await guild.members.unban(r.user_id, 'انتهت مدة الحظر المؤقت'); }
          catch (e) { if (e.code !== 10026) done = false; } // 10026 = مش محظور أصلًا
          if (done) await db.q('DELETE FROM tempbans WHERE guild_id=$1 AND user_id=$2', [r.guild_id, r.user_id]);
          else console.error('[tempban] unban failed', r.user_id);
        }
      } catch (e) { console.error('[tempban]', e.message); }
      busy = false;
    };
    setTimeout(run, 5000);
    setInterval(run, 5 * 60000).unref?.();
  },
};
