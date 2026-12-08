// MeGz: إحصائيات استخدام الأوامر. بيسجّل كل استخدام لأمر سلاش (لكل سيرفر ويوم) عشان يظهر رسم في صفحة الإحصائيات.
// بيلف أوامر البوت من غير تعديل ملفاتها، والتسجيل في الخلفية فمبيبطّأش الأوامر.
const { Events } = require('discord.js');
const db = require('../db');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    try {
      await db.q(`CREATE TABLE IF NOT EXISTS command_usage (guild_id TEXT NOT NULL, command TEXT NOT NULL, day DATE NOT NULL DEFAULT CURRENT_DATE,
        uses INTEGER DEFAULT 0, PRIMARY KEY (guild_id, command, day))`);
    } catch (e) { console.error('[cmdstats]', e.message); return; }
    let n = 0;
    for (const cmd of client.commands?.values?.() || []) {
      if (cmd.__usage || typeof cmd.execute !== 'function') continue;
      cmd.__usage = true;
      const orig = cmd.execute.bind(cmd);
      const name = cmd.data?.name;
      cmd.execute = (i, ...rest) => {
        if (i?.guildId && name) {
          // أوامر مجمّعة: بنسجّل باسم الأمر الأصلي (play مش music) عشان إحصائيات
          // الداشبورد تفضل متصلة ببيانات ما قبل الدمج
          let rec = name;
          if (cmd.grouped && typeof cmd.resolve === 'function') {
            try { rec = cmd.resolve(i)?.oldName || name; } catch { /* */ }
          }
          db.q(`INSERT INTO command_usage(guild_id,command,day,uses) VALUES($1,$2,CURRENT_DATE,1)
            ON CONFLICT (guild_id,command,day) DO UPDATE SET uses = command_usage.uses + 1`, [i.guildId, rec]).catch(() => {});
        }
        return orig(i, ...rest);
      };
      n++;
    }
    console.log(`[cmdstats] tracking ${n} commands`);
  },
};
