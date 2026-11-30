// MeGz: مضاعف الخبرة حسب الروم + للبوسترز (بيتضرب مع مضاعف الرتب الموجود). بيلف levels.onMessage من غير تعديل ملفاته.
// الإعدادات من الداشبورد: خدمة «مضاعف الخبرة» (xpboost). المضاعف بيتحسب على XP الرسائل فقط.
const { AsyncLocalStorage } = require('async_hooks');
const { Events } = require('discord.js');
const cfg = require('../config');
const levels = require('../levels');

const als = new AsyncLocalStorage();
cfg.DEFAULTS.xpboost = { enabled: true, rooms: [], booster_mult: '1' };

const factor = (x, msg, cid) => {
  if (!x || x.enabled === false) return 1;
  let f = 1;
  for (const r of x.rooms || []) if (r.channel && (r.channel === cid || r.channel === msg.channel?.parentId)) { f *= Number(r.mult) || 1; break; }
  if (msg.member?.premiumSince) f *= Number(x.booster_mult) || 1;
  return Math.min(10, Math.max(0.1, f));
};

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute() {
    if (levels.__xpboost) return;
    levels.__xpboost = true;
    const origGet = cfg.get;
    cfg.get = async (gid, service) => {
      const v = await origGet(gid, service);
      const st = als.getStore();
      if (service !== 'levels' || !st || st.gid !== gid || st.f === 1) return v;
      return { ...v, xp_min: Math.max(1, Math.round(v.xp_min * st.f)), xp_max: Math.max(1, Math.round(v.xp_max * st.f)) };
    };
    const origMsg = levels.onMessage;
    levels.onMessage = async (msg, cid) => {
      let f = 1;
      try { f = factor(await origGet(msg.guild.id, 'xpboost'), msg, cid); } catch { /* */ }
      return als.run({ gid: msg.guild.id, f }, () => origMsg(msg, cid));
    };
  },
};
