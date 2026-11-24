const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const { embed } = require('../utils');
const { log } = require('../log');
const sv = require('../services');

const spam = new Map();
const xpCooldown = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of spam) if (!v.length || now - v[v.length - 1] > 5000) spam.delete(k);
  for (const [k, v] of xpCooldown) if (v < now) xpCooldown.delete(k);
}, 60000).unref();

const needXp = (l) => 5 * l * l + 50 * l + 100;

module.exports = {
  name: Events.MessageCreate,
  async execute(msg) {
    if (!msg.guild || msg.author.bot || !msg.member) return;
    const s = await db.getSettings(msg.guild.id);
    const cid = sv.chanId(msg.channel, msg.channelId);

    // ===== AutoMod =====
    if (!msg.member.permissions.has(P.ManageMessages) && await sv.isEnabled(msg.guild.id, cid, 'automod')) {
      let reason = null;
      if (s.automod_links && /(https?:\/\/|discord\.gg\/|discord(app)?\.com\/invite\/)/i.test(msg.content)) reason = 'الروابط ممنوعة هنا';
      if (!reason && s.automod_words) {
        const c = msg.content.toLowerCase();
        if (s.automod_words.split(/[,،]/).map((w) => w.trim().toLowerCase()).filter(Boolean).some((w) => c.includes(w)))
          reason = 'رسالتك فيها كلمة ممنوعة';
      }
      if (!reason && s.automod_spam) {
        const key = `${msg.guild.id}:${msg.author.id}`;
        const now = Date.now();
        const arr = (spam.get(key) || []).filter((t) => now - t < 5000);
        arr.push(now);
        spam.set(key, arr);
        if (arr.length >= 6) {
          reason = 'سبام';
          spam.delete(key);
          msg.member.timeout(60000, 'AutoMod: spam').catch(() => {});
        }
      }
      if (reason) {
        msg.delete().catch(() => {});
        const w = await msg.channel.send(`${msg.author}، ${reason} ⚠️`).catch(() => null);
        if (w) setTimeout(() => w.delete().catch(() => {}), 5000);
        log(msg.guild, embed(`**العضو:** ${msg.author} \n**السبب:** ${reason}\n**الروم:** ${msg.channel}`, '🤖 AutoMod'));
        return;
      }
    }

    // ===== XP =====
    if (!(await sv.isEnabled(msg.guild.id, cid, 'levels'))) return;
    const key = `${msg.guild.id}:${msg.author.id}`;
    if ((xpCooldown.get(key) || 0) > Date.now()) return;
    xpCooldown.set(key, Date.now() + 60000);

    const u = await db.getUser(msg.guild.id, msg.author.id);
    let { xp, level } = u;
    xp += 15 + Math.floor(Math.random() * 11);
    let up = false;
    while (xp >= needXp(level)) { xp -= needXp(level); level++; up = true; }
    await db.q('UPDATE users SET xp=$3, level=$4 WHERE guild_id=$1 AND user_id=$2', [msg.guild.id, msg.author.id, xp, level]);
    if (up) msg.channel.send(`🎉 ${msg.author} وصلت للفل **${level}**!`).catch(() => {});
  },
};
