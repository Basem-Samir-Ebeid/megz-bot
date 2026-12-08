// صلاحيات الأوامر: رتب/رومات مسموحة أو ممنوعة لكل أمر. بيلف execute بتاع الأوامر (من غير تعديل ملفات تانية).
// مقفولة افتراضيًا (enabled=false). أي خطأ في الفحص = الأمر يشتغل عادي.
const { Events, PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const cfg = require('../config');

const WRAPPED = Symbol('cmdperms');
const EPH = MessageFlags?.Ephemeral ?? 64;

// تطبيع اسم أمر للمقارنة: «music play» و «music.play» و «/music play» شكل واحد
const norm = (s) => String(s || '').trim().replace(/^\//, '').toLowerCase().replace(/\s+/g, '.');

// names: كل الأسماء اللي الأمر الحالي معروف بيها — للأوامر المجمّعة دي بتشمل
// الاسم القديم (play) والمسار الجديد (music.play) واسم المجموعة (music)،
// فالقواعد المحفوظة من قبل الدمج بتفضل شغالة زي ما هي.
// أوامر كانت فروع ورجعت مستقلة بأمر المالك (play رجع /play لوحده 2026-12-08):
// القواعد المحفوظة بمسارها أيام الدمج (music.play أو music play — التطبيع
// بيخليهم شكل واحد) أو باسم المجموعة (music) لازم تفضل تطابقها زي ما كانت.
const LEGACY_NAMES = { play: ['music.play', 'music'] };
async function verdict(i, names) {
  const c = await cfg.get(i.guild.id, 'cmdperms');
  if (!c.enabled || !Array.isArray(c.rules) || !c.rules.length) return null;
  if (i.memberPermissions?.has(P.Administrator)) return null;
  const nameSet = new Set([].concat(names || []).map(norm).filter(Boolean));
  const roles = i.member?.roles?.cache ? [...i.member.roles.cache.keys()] : (Array.isArray(i.member?.roles) ? i.member.roles : []);
  const ch = [i.channelId, i.channel?.parentId, i.channel?.parent?.parentId].filter(Boolean);
  for (const r of c.rules) {
    const cmd = norm(r.command);
    if (!cmd || (cmd !== '*' && !nameSet.has(cmd))) continue;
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
        // أوامر مجمّعة: بنبني قايمة الأسماء المرشحة من الفرع المستخدم فعليًا
        let names = [name, ...(LEGACY_NAMES[name] || [])];
        if (cmd.grouped && typeof cmd.resolve === 'function') {
          try {
            const r = cmd.resolve(i);
            if (r) {
              const path = String(r.path); const dots = path.replace(/ /g, '.');
              names = [r.oldName, name, `${name}.${dots}`, `${name} ${path}`];
              if (dots !== r.oldName) names.push(`${r.oldName}.${dots.slice(r.oldName.length + 1)}`); // playlist.create
            }
          } catch { /* */ }
        }
        try { msg = await verdict(i, names); } catch (e) { console.error('[cmdperms]', e.message); }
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
