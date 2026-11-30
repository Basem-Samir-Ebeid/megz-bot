// MeGz: سلسلة /daily (streak). بيلف أمر /daily الموجود من غير ما يعدّل ملفه.
// كل يوم متتالي بتستلم فيه المكافأة بيزيد العداد، وبتاخد بونص عملات (10 لكل يوم، لحد 100). لو فوّت أكتر من يومين العداد يرجع 1.
const { Events, EmbedBuilder } = require('discord.js');
const db = require('../db');

const BONUS_STEP = 10, BONUS_MAX = 100, WINDOW = 48 * 36e5;
let ready = false;
async function ensure() {
  if (ready) return;
  await db.q(`CREATE TABLE IF NOT EXISTS daily_streaks (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, streak INTEGER DEFAULT 0,
    best INTEGER DEFAULT 0, last_claim TIMESTAMPTZ, PRIMARY KEY (guild_id, user_id))`);
  ready = true;
}
const lastDaily = async (g, u) => {
  const { rows: [r] } = await db.q('SELECT last_daily FROM users WHERE guild_id=$1 AND user_id=$2', [g, u]);
  return r?.last_daily ? new Date(r.last_daily).getTime() : 0;
};

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    const cmd = client.commands?.get('daily');
    if (!cmd || cmd.__streak) return;
    cmd.__streak = true;
    const orig = cmd.execute.bind(cmd);
    cmd.execute = async (i) => {
      let before = 0;
      try { await ensure(); await db.getUser(i.guild.id, i.user.id); before = await lastDaily(i.guild.id, i.user.id); } catch { /* */ }
      await orig(i);
      try {
        const after = await lastDaily(i.guild.id, i.user.id);
        if (!after || after === before) return; // مفيش استلام (لسه في الانتظار)
        const g = i.guild.id, u = i.user.id;
        const { rows: [s] } = await db.q('SELECT * FROM daily_streaks WHERE guild_id=$1 AND user_id=$2', [g, u]);
        const keep = s?.last_claim && after - new Date(s.last_claim).getTime() < WINDOW;
        const streak = keep ? s.streak + 1 : 1;
        const best = Math.max(streak, s?.best || 0);
        await db.q(`INSERT INTO daily_streaks(guild_id,user_id,streak,best,last_claim) VALUES($1,$2,$3,$4,to_timestamp($5/1000.0))
          ON CONFLICT (guild_id,user_id) DO UPDATE SET streak=$3, best=$4, last_claim=to_timestamp($5/1000.0)`, [g, u, streak, best, after]);
        const bonus = streak > 1 ? Math.min(streak - 1, BONUS_MAX / BONUS_STEP) * BONUS_STEP : 0;
        if (bonus) await db.q('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [g, u, bonus]);
        const e = new EmbedBuilder().setColor(0xe67e22)
          .setDescription(`🔥 سلسلة الحضور: **${streak}** ${streak === 1 ? 'يوم' : 'يوم متتالي'}${bonus ? `\n🎁 بونص السلسلة: **+${bonus}** عملة` : '\nاستلم بكرة عشان تكمّل السلسلة وتاخد بونص!'}\n🏆 أفضل سلسلة: ${best}`);
        await i.followUp({ embeds: [e] });
      } catch (err) { console.error('[daily-streak]', err.message); }
    };
  },
};
