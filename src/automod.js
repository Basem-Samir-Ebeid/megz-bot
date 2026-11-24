const { PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const sv = require('./services');
const access = require('./access');
const { embed } = require('./utils');
const { log } = require('./log');

const spam = new Map();
const repeats = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of spam) if (!v.length || now - v[v.length - 1] > 5000) spam.delete(k);
  for (const [k, v] of repeats) if (now - v.t > 30000) repeats.delete(k);
}, 60000).unref();

// بيرجع true لو الرسالة اتعاملت (اتحذفت)
async function handle(msg, s, cid) {
  const gid = msg.guild.id;
  if (msg.member.permissions.has(P.ManageMessages)) return false;
  if (!(await sv.isEnabled(gid, cid, 'automod')) || !(await access.ok(gid, 'automod'))) return false;
  const a = await cfg.get(gid, 'automod');
  if ((a.exempt_channels || []).includes(cid)) return false;
  if ((a.exempt_roles || []).some((r) => msg.member.roles.cache.has(r))) return false;

  const text = msg.content || '';
  let reason = null, forceTimeout = false;
  if (s.automod_links && /(https?:\/\/|discord\.gg\/|discord(app)?\.com\/invite\/)/i.test(text)) reason = 'الروابط ممنوعة هنا';
  if (!reason && s.automod_words) {
    const c = text.toLowerCase();
    if (s.automod_words.split(/[,،]/).map((w) => w.trim().toLowerCase()).filter(Boolean).some((w) => c.includes(w))) reason = 'رسالتك فيها كلمة ممنوعة';
  }
  if (!reason && a.mentions_on && msg.mentions.users.size + msg.mentions.roles.size >= a.mentions_limit) reason = 'منشنات كتير';
  if (!reason && a.emoji_on) {
    const n = (text.match(/\p{Extended_Pictographic}|<a?:\w+:\d+>/gu) || []).length;
    if (n >= a.emoji_limit) reason = 'إيموجي كتير';
  }
  if (!reason && a.caps_on && text.length >= 10) {
    const letters = text.replace(/[^A-Za-z]/g, '');
    if (letters.length >= 8 && (letters.replace(/[^A-Z]/g, '').length / letters.length) * 100 >= a.caps_percent) reason = 'حروف كبيرة كتير';
  }
  if (!reason && a.repeat_on && text.length > 3) {
    const k = `${gid}:${msg.author.id}`, r = repeats.get(k);
    if (r && r.text === text && Date.now() - r.t < 30000) { r.n++; r.t = Date.now(); } else repeats.set(k, { text, n: 1, t: Date.now() });
    if (repeats.get(k).n >= a.repeat_count) { reason = 'رسائل مكررة'; repeats.delete(k); }
  }
  if (!reason && s.automod_spam) {
    const k = `${gid}:${msg.author.id}`, now = Date.now();
    const arr = (spam.get(k) || []).filter((t) => now - t < 5000);
    arr.push(now); spam.set(k, arr);
    if (arr.length >= 6) { reason = 'سبام'; spam.delete(k); forceTimeout = true; }
  }
  if (!reason) return false;

  msg.delete().catch(() => {});
  const w = await msg.channel.send(`${msg.author}، ${reason} ⚠️`).catch(() => null);
  if (w) setTimeout(() => w.delete().catch(() => {}), 5000);

  let extra = '';
  if (forceTimeout || a.action === 'timeout') {
    await msg.member.timeout((forceTimeout ? 1 : a.timeout_minutes) * 60000, `AutoMod: ${reason}`).catch(() => {});
    extra = `\n**الإجراء:** تايم أوت`;
  } else if (a.action === 'warn') {
    await db.q('INSERT INTO warnings(guild_id,user_id,mod_id,reason) VALUES($1,$2,$3,$4)', [gid, msg.author.id, msg.client.user.id, `AutoMod: ${reason}`]);
    extra = `\n**الإجراء:** تحذير`;
  }
  log(msg.guild, embed(`**العضو:** ${msg.author}\n**السبب:** ${reason}\n**الروم:** ${msg.channel}${extra}`, '🤖 AutoMod'), 'moderation');
  return true;
}

module.exports = { handle };
