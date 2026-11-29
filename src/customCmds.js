const { EmbedBuilder } = require('discord.js');
const cfg = require('./config');
const access = require('./access');
const msgs = require('./message');

const cooldowns = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of cooldowns) if (v < n) cooldowns.delete(k); }, 60000).unref();

// يرجّع true لو الرسالة كانت أمر مخصص واتنفّذ
async function handle(msg) {
  const c = await cfg.get(msg.guild.id, 'customcmds');
  const cmds = c.commands;
  if (!Array.isArray(cmds) || !cmds.length || !msg.content) return false;
  const prefix = String(c.prefix || '!').trim() || '!';
  if (!msg.content.startsWith(prefix)) return false;
  const name = msg.content.slice(prefix.length).trim().split(/\s+/)[0]?.toLowerCase();
  if (!name) return false;
  const cmd = cmds.find((x) => String(x.name || '').trim().toLowerCase().replace(/^\W+/, '') === name);
  if (!cmd) return false;
  if (!(await access.ok(msg.guild.id, 'customcmds', msg.author.id))) return false;
  if (cmd.roles_mode === 'only' && (cmd.roles || []).length && !(cmd.roles || []).some((r) => msg.member.roles.cache.has(r))) return false;
  const replies = String(cmd.response || '').split('\n').map((x) => x.trim()).filter(Boolean);
  if (!replies.length) return false;
  const key = `${msg.guild.id}:${msg.author.id}:${name}`;
  if ((cooldowns.get(key) || 0) > Date.now()) return true;
  cooldowns.set(key, Date.now() + Math.max(0, Number(cmd.cooldown) || 0) * 1000);
  const text = msgs.fill(replies[Math.floor(Math.random() * replies.length)], msgs.memberVars(msg.member));
  const payload = { allowedMentions: { parse: [], repliedUser: false } };
  if (cmd.as_embed) {
    const e = new EmbedBuilder().setColor(msgs.colorOf(cmd.embed_color)).setDescription(text.slice(0, 4000));
    if (cmd.embed_title) e.setTitle(msgs.fill(cmd.embed_title, msgs.memberVars(msg.member)).slice(0, 256));
    payload.embeds = [e];
  } else payload.content = text.slice(0, 2000);
  if (cmd.delete_trigger) { msg.delete().catch(() => {}); msg.channel.send(payload).catch(() => {}); }
  else msg.reply(payload).catch(() => {});
  return true;
}

module.exports = { handle };
