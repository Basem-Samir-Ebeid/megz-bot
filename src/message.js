const { EmbedBuilder } = require('discord.js');

// بيستبدل [name] و {name} بالقيم
const fill = (text, vars = {}) => String(text ?? '').replace(/\[(\w+)\]|\{(\w+)\}/g, (m, a, b) => {
  const k = a || b;
  return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m;
});
const colorOf = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? parseInt(c.slice(1), 16) : 0x7c5cff);
const url = (u) => (/^https?:\/\//.test(u || '') ? u : null);

function isEmpty(msg) {
  return !msg || (!String(msg.content || '').trim() && !(msg.embeds || []).some((e) => e && (e.title || e.description || e.image || e.thumbnail || e.footer)));
}

// msg: { content, embeds:[{title,description,color,image,thumbnail,footer}] }
function build(msg, vars = {}) {
  if (isEmpty(msg)) return null;
  const embeds = [];
  for (const e of (msg.embeds || []).slice(0, 3)) {
    if (!e || !(e.title || e.description || e.image || e.thumbnail || e.footer)) continue;
    const b = new EmbedBuilder().setColor(colorOf(e.color));
    if (e.title) b.setTitle(fill(e.title, vars).slice(0, 256));
    if (e.description) b.setDescription(fill(e.description, vars).slice(0, 4000));
    if (url(fill(e.image, vars))) b.setImage(fill(e.image, vars));
    if (url(fill(e.thumbnail, vars))) b.setThumbnail(fill(e.thumbnail, vars));
    if (e.footer) b.setFooter({ text: fill(e.footer, vars).slice(0, 2048) });
    embeds.push(b);
  }
  const content = fill(msg.content, vars).slice(0, 2000);
  if (!content && !embeds.length) return null;
  return { content: content || undefined, embeds, allowedMentions: { parse: ['users'] } };
}

// متغيرات العضو الشائعة
function memberVars(m) {
  const created = Math.floor(m.user.createdTimestamp / 1000);
  const joined = m.joinedTimestamp ? Math.floor(m.joinedTimestamp / 1000) : created;
  return {
    user: `<@${m.id}>`, userName: m.user.username, displayName: m.displayName,
    globalName: m.user.globalName || m.user.username, totalBoosts: m.guild.premiumSubscriptionCount || 0,
    userCreatedDate: `<t:${created}:D>`, userCreatedDays: Math.floor((Date.now() - m.user.createdTimestamp) / 864e5),
    serverName: m.guild.name, memberCount: m.guild.memberCount,
    joinedDate: `<t:${joined}:D>`, joinedDays: Math.floor((Date.now() - (m.joinedTimestamp || m.user.createdTimestamp)) / 864e5),
  };
}

module.exports = { fill, build, isEmpty, memberVars, colorOf };
