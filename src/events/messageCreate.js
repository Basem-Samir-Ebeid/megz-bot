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

const replyCooldown = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of replyCooldown) if (v < n) replyCooldown.delete(k); }, 60000).unref();

module.exports = {
  name: Events.MessageCreate,
  async execute(msg) {
    if (!msg.guild || msg.author.bot || !msg.member) return;
    const s = await db.getSettings(msg.guild.id);
    const cid = sv.chanId(msg.channel, msg.channelId);
    stats.msg(msg.guild.id, cid);

    if (await automod.handle(msg, s, cid)) return;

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
