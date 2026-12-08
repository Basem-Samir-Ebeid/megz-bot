const { Events } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const sv = require('../services');
const access = require('../access');
const automod = require('../automod');
const levels = require('../levels');
const stats = require('../stats');
const msgs = require('../message');
const customCmds = require('../customCmds');
const { embed } = require('../utils');

const replyCooldown = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of replyCooldown) if (v < n) replyCooldown.delete(k); }, 60000).unref();

// وضع الصيانة (من لوحة المالك): لو الرسالة أمر مخصص، بنرد برسالة الصيانة ومنفّذش الأمر.
// بيرجع true لو الرسالة اتعالجت هنا (أمر مخصص وقت الصيانة) — مالك البوت مستثنى.
const maintCooldown = new Map();
async function maintenanceGate(msg) {
  const p = await access.platform().catch(() => null);
  if (!p?.maintenance_on) return false;
  if (String(p.notify_user_id || '') === msg.author.id) return false;
  if ((await access.userOverride(msg.author.id, '*').catch(() => null)) === 'allow') return false;
  const c = await cfg.get(msg.guild.id, 'customcmds').catch(() => null);
  const cmds = c?.commands;
  if (!Array.isArray(cmds) || !cmds.length || !msg.content) return false;
  const prefix = String(c.prefix || '!').trim() || '!';
  if (!msg.content.startsWith(prefix)) return false;
  const name = msg.content.slice(prefix.length).trim().split(/\s+/)[0]?.toLowerCase();
  if (!name || !cmds.some((x) => String(x.name || '').trim().toLowerCase().replace(/^\W+/, '') === name)) return false;
  const key = `${msg.guild.id}:${msg.author.id}`;
  if ((maintCooldown.get(key) || 0) > Date.now()) return true; // الأمر بيتمنع، بس منكررش الرد
  maintCooldown.set(key, Date.now() + 30000);
  await msg.reply({ embeds: [embed(`🛠️ ${String(p.maintenance_msg || '').trim() || 'البوت في صيانة حاليًا، هنرجع قريب.'}`)], allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
  return true;
}

module.exports = {
  name: Events.MessageCreate,
  async execute(msg) {
    if (!msg.guild || msg.author.bot || !msg.member) return;
    const s = await db.getSettings(msg.guild.id);
    const cid = sv.chanId(msg.channel, msg.channelId);
    stats.msg(msg.guild.id, cid);
    stats.memberMsg(msg.guild.id, msg.author.id);

    if (await automod.handle(msg, s, cid)) return;

    // وضع الصيانة: الأوامر المخصصة بتتوقف برسالة الصيانة
    if (await maintenanceGate(msg).catch(() => false)) return;

    // ألياسات الأوامر المخصصة (بريفكس)
    if (await require('../aliases').handle(msg).catch((e) => { console.error('[aliases]', e.message); return false; })) return;

    // الأوامر المخصصة (بريفكس)
    if (await customCmds.handle(msg).catch((e) => { console.error('[customcmds]', e.message); return false; })) return;

    // الرد التلقائي
    const ar = await cfg.get(msg.guild.id, 'autoreply');
    if (ar.rules?.length && msg.content && await access.ok(msg.guild.id, 'autoreply')) {
      const text = msg.content.toLowerCase().trim();
      for (const r of ar.rules) {
        const triggers = String(r.trigger || '').split(/[,،\n]/).map((x) => x.toLowerCase().trim()).filter(Boolean);
        const replies = String(r.response || '').split('\n').map((x) => x.trim()).filter(Boolean);
        if (!triggers.length || !replies.length) continue;
        const hit = triggers.some((t) => (r.mode === 'exact' ? text === t : r.mode === 'starts' ? text.startsWith(t) : text.includes(t)));
        if (!hit) continue;
        const inList = (mode, list, has) => (mode === 'only' ? list.length === 0 || has : mode === 'except' ? !(list.length && has) : true);
        if (!inList(r.channels_mode, r.channels || [], (r.channels || []).includes(cid))) continue;
        if (!inList(r.roles_mode, r.roles || [], (r.roles || []).some((x) => msg.member.roles.cache.has(x)))) continue;
        const key = `${msg.guild.id}:${triggers[0]}`;
        if ((replyCooldown.get(key) || 0) > Date.now()) break;
        replyCooldown.set(key, Date.now() + 5000);
        const text2 = msgs.fill(replies[Math.floor(Math.random() * replies.length)], msgs.memberVars(msg.member));
        if (r.delete_trigger) msg.delete().catch(() => {});
        const payload = { content: text2.slice(0, 2000), allowedMentions: { parse: [], repliedUser: false } };
        (r.delete_trigger ? msg.channel.send(payload) : msg.reply(payload)).catch(() => {});
        break;
      }
    }

    await levels.onMessage(msg, cid);
  },
};
