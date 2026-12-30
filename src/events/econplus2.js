// اقتصاد العملات — العمق الثاني: فلوس الشات على الرسائل + سويبر دخل الرتب الدوري.
// ملف مستقل: src/events/econplus2.js (بيتحمّل تلقائيًا زي باقي الأحداث).
const { Events } = require('discord.js');
const cfg = require('../config');
const sv = require('../services');
const access = require('../access');
const plus = require('../features/econplus2');

module.exports = [
  {
    name: Events.MessageCreate,
    async execute(msg) {
      if (!msg.guild || msg.author.bot || !msg.member) return;
      const ec = await cfg.get(msg.guild.id, 'economy').catch(() => null);
      if (!ec?.chat_money_enabled) return;
      const cid = sv.chanId(msg.channel, msg.channelId);
      if ((ec.chat_money_ignore_channels || []).includes(cid)) return;
      if ((ec.chat_money_ignore_roles || []).some((r) => msg.member.roles.cache.has(r))) return;
      if (!(await sv.isEnabled(msg.guild.id, cid, 'economy'))) return;
      if (!(await access.ok(msg.guild.id, 'economy').catch(() => false))) return;
      const r = await plus.chatMoney(msg, ec).catch((e) => { console.error('[econplus2] chat money', e.message); return null; });
      // ميزة الحيوان: XP إضافي صغير (بمستوى الحيوان، سقف 10) مع كل دفعة فلوس شات —
      // بس لو خدمة المستويات شغالة في الروم ده، وبنفس كولداون فلوس الشات فمش بيكسر توازن XP.
      if (r?.pet && r.pet.hunger > 0 && (await sv.isEnabled(msg.guild.id, cid, 'levels').catch(() => false))) {
        try {
          const lv = await cfg.get(msg.guild.id, 'levels');
          await require('../levels').applyGain(msg.guild.id, msg.member, {
            amount: Math.min(10, Number(r.pet.level) || 1), kind: 'pet_bonus', lv, channel: msg.channel, track: 'text',
          });
        } catch (e) { console.error('[econplus2] pet xp', e.message); }
      }
    },
  },
  {
    name: Events.ClientReady,
    once: true,
    execute(client) {
      plus.ensure().catch((e) => console.error('[econplus2] schema', e.message));
      let busy = false;
      const sweep = async () => {
        if (busy) return; busy = true;
        try { await plus.roleIncomeSweep(client); } catch (e) { console.error('[econplus2]', e.message); }
        busy = false;
      };
      setTimeout(sweep, 60000).unref?.();
      setInterval(sweep, 10 * 60000);
      console.log('[econplus2] ready');
    },
  },
];
