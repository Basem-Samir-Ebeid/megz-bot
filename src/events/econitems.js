// اقتصاد العملات — العمق: أزرار المتجر/المخزون + سويبر الرتب المؤقتة + مضاعف XP قسائم المتجر.
// ملف مستقل: src/events/econitems.js — بيسجّل handlers في buttons map بنفس نمط zlottery/zcolorreq،
// وبيلف levels.onMessage بنفس نمط zxpboost (من غير تعديل أي ملف موجود).
const { Events } = require('discord.js');
const { AsyncLocalStorage } = require('async_hooks');
const db = require('../db');
const cfg = require('../config');
const { ok, err, EPH } = require('../utils');
const econ = require('../features/econitems');
const { buttons } = require('../buttons');

const boostCache = new Map(); // `${gid}:${uid}` -> { mult, t }

async function applyRoleOutcome(i, outcome) {
  if (!outcome || outcome.kind !== 'role') return '';
  try {
    const role = i.guild.roles.cache.get(outcome.role_id);
    if (!role) return '\n⚠️ الرتبة المرتبطة بالصنف مش موجودة، بلّغ الإدارة.';
    const member = await i.guild.members.fetch(i.user.id).catch(() => null);
    if (!member) return '';
    if (!member.roles.cache.has(outcome.role_id)) await member.roles.add(outcome.role_id, 'استخدام صنف من متجر العملات');
    return `\n🎭 خدت رتبة ${role}${outcome.hours > 0 ? ` لمدة ${outcome.hours} ساعة` : ' بشكل دائم'}.`;
  } catch { return '\n⚠️ البوت مش قادر يدّي الرتبة (لازم رتبته تكون أعلى منها)، بلّغ الإدارة.'; }
}

function outcomeText(outcome) {
  if (!outcome) return '';
  if (outcome.kind === 'coins') return ` وكسبت **${Number(outcome.amount).toLocaleString()}** عملة 🎉`;
  if (outcome.kind === 'item') return ` وكسبت **${outcome.prize.name}** — اتضاف لمخزونك 🎉`;
  if (outcome.kind === 'xpboost') return ` — XP الرسائل بقى ×${outcome.mult} لمدة ${outcome.hours} ساعة ⚡`;
  return '';
}

buttons.estore = async (i) => {
  const itemId = Number(i.customId.split(':')[1]);
  try {
    const r = await econ.buyItem(i.guild.id, i.user.id, itemId, 1, i.member?.roles?.cache?.keys());
    return i.reply({ embeds: [ok(`اشتريت **${r.item.name}** بـ **${Number(r.total).toLocaleString()}** عملة.${r.item.consumable ? ' استخدمه بـ `/use` أو من `/inventory`.' : ''}`)], flags: EPH });
  } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
};

buttons.euse = async (i) => {
  const itemId = Number(i.customId.split(':')[1]);
  try {
    const it = await econ.getItem(i.guild.id, itemId);
    if (it?.effect === 'role' && it.role_id && !i.guild.roles.cache.has(it.role_id))
      return i.reply({ embeds: [err('رتبة الصنف ده مش موجودة في السيرفر، بلّغ الإدارة.')], flags: EPH });
    const r = await econ.useItem(i.guild.id, i.user.id, itemId);
    let extra = (r.outcomes || [r.outcome]).map(outcomeText).join('');
    for (const o of r.outcomes || [r.outcome]) extra += await applyRoleOutcome(i, o);
    return i.reply({ embeds: [ok(`استخدمت **${r.item.name}**${extra}`)], flags: EPH });
  } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
};

// سويبر الرتب المؤقتة من أصناف المتجر (نفس منطق انتهاء عروض متجر النقاط)
async function sweepRoles(client) {
  const grants = await econ.dueRoleGrants();
  for (const g of grants) {
    try {
      const guild = client.guilds.cache.get(g.guild_id);
      if (guild && !(await econ.hasOtherGrant(g.guild_id, g.user_id, g.role_id, g.id))) {
        const m = await guild.members.fetch(g.user_id).catch(() => null);
        if (m && m.roles.cache.has(g.role_id)) await m.roles.remove(g.role_id, 'انتهت مدة رتبة صنف المتجر').catch(() => {});
      }
      await econ.markGrantDone(g.id);
    } catch (e) { console.error('[econitems] role sweep', e.message); }
  }
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    econ.ensure().catch((e) => console.error('[econitems] schema', e.message));

    let busy = false;
    setInterval(async () => {
      if (busy) return; busy = true;
      try { await sweepRoles(client); } catch (e) { console.error('[econitems]', e.message); }
      busy = false;
    }, 5 * 60000);

    // مضاعف XP قسائم المتجر: بيلف levels.onMessage وبيضرب xp_min/xp_max عبر cfg.get (نمط zxpboost)
    try {
      const levels = require('../levels');
      if (!levels.__econboost) {
        levels.__econboost = true;
        const als = new AsyncLocalStorage();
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
          try {
            const key = `${msg.guild.id}:${msg.author.id}`;
            const c = boostCache.get(key);
            if (c && Date.now() - c.t < 30000) f = c.mult;
            else {
              f = await econ.activeBoost(msg.guild.id, msg.author.id);
              boostCache.set(key, { mult: f, t: Date.now() });
            }
          } catch { /* */ }
          if (f === 1) return origMsg(msg, cid);
          return als.run({ gid: msg.guild.id, f }, () => origMsg(msg, cid));
        };
      }
    } catch (e) { console.error('[econitems] xpboost wrap', e.message); }

    console.log('[econitems] ready');
  },
};
