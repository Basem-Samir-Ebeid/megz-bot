// فلتر الأعضاء الجداد: أول X ساعة من دخول العضو، بنحذف رسائله اللي فيها روابط و/أو صور (حماية من السبام والروابط الخبيثة).
// بيشتغل من إعدادات الحماية في الداشبورد (nm_hours = 0 يعني مقفول). ملف مستقل: src/events/newmemberfilter.js
const { Events, PermissionFlagsBits: P } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');
const { log } = require('../log');

const LINK = /(https?:\/\/|discord\.gg\/|discord(app)?\.com\/invite\/|www\.[a-z0-9-]+\.[a-z]{2,})/i;
const warned = new Map(); // guild:user -> last notice time (عشان منكررش التنبيه)

function hasImage(msg) {
  for (const a of msg.attachments?.values?.() || []) {
    if (/^(image|video)\//.test(a.contentType || '') || /\.(png|jpe?g|gif|webp|bmp|mp4|mov)$/i.test(a.name || '')) return true;
  }
  for (const e of msg.embeds || []) if (e.image || e.thumbnail || e.video) return true;
  return false;
}

module.exports = {
  name: Events.MessageCreate,
  async execute(msg) {
    try {
      if (!msg.guild || msg.author.bot || msg.webhookId || !msg.member) return;
      const joined = msg.member.joinedTimestamp;
      if (!joined) return;
      const p = await cfg.get(msg.guild.id, 'protection');
      const hours = Number(p.nm_hours) || 0;
      if (hours <= 0) return;
      if (Date.now() - joined > hours * 3600e3) return;
      if (msg.member.permissions.has(P.ManageMessages)) return;
      if (!(await access.ok(msg.guild.id, 'protection'))) return;
      const links = p.nm_links !== false && LINK.test(msg.content || '');
      const images = p.nm_images === true && hasImage(msg);
      if (!links && !images) return;
      if (!msg.deletable) return;
      await msg.delete().catch(() => {});
      const why = links && images ? 'روابط وصور' : links ? 'روابط' : 'صور';
      const k = `${msg.guild.id}:${msg.author.id}`;
      if (Date.now() - (warned.get(k) || 0) > 60000) {
        warned.set(k, Date.now());
        const n = await msg.channel.send(`${msg.author}، الـ${why} ممنوعة على الأعضاء الجداد في أول ${hours} ساعة.`).catch(() => null);
        if (n) setTimeout(() => n.delete().catch(() => {}), 8000).unref();
        if (p.nm_timeout > 0 && msg.member.moderatable) await msg.member.timeout(p.nm_timeout * 60000, 'M̷e̷G̷z̷: فلتر الأعضاء الجداد').catch(() => {});
        log(msg.guild, embed(`**العضو:** ${msg.author.tag} (${msg.author.id})\n**النوع:** ${why}\n**الروم:** <#${msg.channel.id}>`, '🛡️ رسالة عضو جديد اتحذفت'), 'moderation', { actor: msg.author.id, summary: `فلتر الأعضاء الجداد: ${why}` });
      }
    } catch (e) { /* ignore */ }
  },
};
