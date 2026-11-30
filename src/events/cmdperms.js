// صلاحيات الأوامر: رتب/رومات مسموحة أو ممنوعة لكل أمر. بيلف execute بتاع الأوامر (من غير تعديل ملفات تانية).
// مقفولة افتراضيًا (enabled=false). أي خطأ في الفحص = الأمر يشتغل عادي.
const { Events, PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const cfg = require('../config');

const WRAPPED = Symbol('cmdperms');
const EPH = MessageFlags?.Ephemeral ?? 64;

async function verdict(i, name) {
  const c = await cfg.get(i.guild.id, 'cmdperms');
  if (!c.enabled || !Array.isArray(c.rules) || !c.rules.length) return null;
  if (i.memberPermissions?.has(P.Administrator)) return null;
  const roles = i.member?.roles?.cache ? [...i.member.roles.cache.keys()] : (Array.isArray(i.member?.roles) ? i.member.roles : []);
  const ch = [i.channelId, i.channel?.parentId, i.channel?.parent?.parentId].filter(Boolean);
  for (const r of c.rules) {
    const cmd = String(r.command || '').trim().replace(/^\//, '').toLowerCase();
    if (!cmd || (cmd !== '*' && cmd !== name)) continue;
    const ar = r.allow_roles || [], dr = r.deny_roles || [], ac = r.allow_channels || [], dc = r.deny_channels || [];
    const bad = (dr.length && dr.some((x) => roles.includes(x)))
      || (dc.length && dc.some((x) => ch.includes(x)))
      || (ar.length && !ar.some((x) => roles.includes(x)))
      || (ac.length && !ac.some((x) => ch.includes(x)));
    if (bad) return String(r.message || 'مش مسموحلك تستخدم الأمر ده هنا.').slice(0, 200);
  }
  return null;
}

function wrapAll(client) {
  let n = 0;
  for (const cmd of client.commands?.values?.() || []) {
    if (!cmd || typeof cmd.execute !== 'function' || cmd.execute[WRAPPED]) continue;
    const orig = cmd.execute;
    const name = String(cmd.data?.name || '').toLowerCase();
    const w = async function (i, ...rest) {
      if (i.guild) {
        let msg = null;
        try { msg = await verdict(i, name); } catch (e) { console.error('[cmdperms]', e.message); }
        if (msg) return i.reply({ content: '🔐 ' + msg, flags: EPH }).catch(() => {});
      }
      return orig.call(this, i, ...rest);
    };
    w[WRAPPED] = true;
    cmd.execute = w; n++;
  }
  return n;
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: (client) => { try { wrapAll(client); setInterval(() => { try { wrapAll(client); } catch { /* */ } }, 5 * 60000).unref(); } catch (e) { console.error('[cmdperms]', e.message); } } },
];
module.exports._t = { wrapAll, verdict };
