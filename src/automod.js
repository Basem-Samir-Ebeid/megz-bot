const { PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const sv = require('./services');
const access = require('./access');
const { embed } = require('./utils');
const { log } = require('./log');

const spam = new Map();
const repeats = new Map();
const violations = new Map(); // guild:user -> timestamps within 10-min window
const attachSpam = new Map(); // guild:user -> attachment timestamps within 10s
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function registerViolation(gid, uid) {
  const k = `${gid}:${uid}`, now = Date.now();
  const arr = (violations.get(k) || []).filter((x) => now - x < 600000);
  arr.push(now); violations.set(k, arr);
  return arr.length;
}
function allowedDomains(a) {
  const raw = a.allowed_domains ?? a.allow_domains ?? [];
  const list = Array.isArray(raw) ? raw : String(raw).split(/[,\s]+/);
  return list.map((d) => String(d).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]).filter(Boolean);
}
function linkHosts(text) {
  const hosts = [];
  for (const m of text.matchAll(/https?:\/\/([^\s/]+)/gi)) hosts.push(m[1].toLowerCase().replace(/^www\./, ''));
  if (/discord\.gg\//i.test(text)) hosts.push('discord.gg');
  if (/discord(app)?\.com\/invite\//i.test(text)) hosts.push('discord.com');
  return hosts;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of spam) if (!v.length || now - v[v.length - 1] > 5000) spam.delete(k);
  for (const [k, v] of repeats) if (now - v.t > 30000) repeats.delete(k);
  for (const [k, v] of violations) { const a = v.filter((x) => now - x < 600000); if (a.length) violations.set(k, a); else violations.delete(k); }
  for (const [k, v] of attachSpam) { const a = v.filter((x) => now - x < 10000); if (a.length) attachSpam.set(k, a); else attachSpam.delete(k); }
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
  if (s.automod_links && /(https?:\/\/|discord\.gg\/|discord(app)?\.com\/invite\/)/i.test(text)) {
    const allow = allowedDomains(a);
    const hosts = linkHosts(text);
    const exempt = allow.length && hosts.length && hosts.every((h) => allow.some((d) => h === d || h.endsWith('.' + d)));
    if (!exempt) reason = 'الروابط ممنوعة هنا';
  }
  if (!reason && s.automod_words) {
    const words = s.automod_words.split(/[,،]/).map((w) => w.trim()).filter(Boolean);
    if (words.some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(w)}([^\\p{L}\\p{N}]|$)`, 'iu').test(text))) reason = 'رسالتك فيها كلمة ممنوعة';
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
  if (!reason && msg.attachments.size) {
    const k = `${gid}:${msg.author.id}`, now = Date.now();
    const arr = (attachSpam.get(k) || []).filter((x) => now - x < 10000);
    for (let n = 0; n < msg.attachments.size; n++) arr.push(now);
    attachSpam.set(k, arr);
    if (arr.length > 4) { reason = 'سبام مرفقات'; attachSpam.delete(k); }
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

  const vcount = registerViolation(gid, msg.author.id);
  let extra = '';
  if (forceTimeout || a.action === 'timeout') {
    await msg.member.timeout((forceTimeout ? 1 : a.timeout_minutes) * 60000, `AutoMod: ${reason}`).catch(() => {});
    extra = `\n**الإجراء:** تايم أوت`;
  } else if (vcount >= 3) {
    let timed = false;
    if (msg.member?.moderatable) timed = await msg.member.timeout(10 * 60000, 'AutoMod: تكرار المخالفات').then(() => true, () => false);
    extra = timed ? `\n**الإجراء:** تايم أوت 10 دقائق (مخالفة متكررة #${vcount})` : `\n**المخالفة:** #${vcount}`;
    if (!timed && vcount === 3) msg.author.send(`⚠️ تحذير من **${msg.guild.name}**: تكرار المخالفات في الأوتومود (${reason}).`).catch(() => {});
  } else if (vcount === 2) {
    msg.author.send(`⚠️ تحذير من **${msg.guild.name}**: رسالتك اتحذفت بواسطة الأوتومود (${reason}). تكرار المخالفة ممكن يؤدي لتايم أوت.`).catch(() => {});
    extra = `\n**الإجراء:** تحذير خاص (مخالفة #2)`;
    if (a.action === 'warn') {
      await db.q('INSERT INTO warnings(guild_id,user_id,mod_id,reason) VALUES($1,$2,$3,$4)', [gid, msg.author.id, msg.client.user.id, `AutoMod: ${reason}`]);
    }
  } else if (a.action === 'warn') {
    await db.q('INSERT INTO warnings(guild_id,user_id,mod_id,reason) VALUES($1,$2,$3,$4)', [gid, msg.author.id, msg.client.user.id, `AutoMod: ${reason}`]);
    extra = `\n**الإجراء:** تحذير`;
  }
  log(msg.guild, embed(`**العضو:** ${msg.author}\n**السبب:** ${reason}\n**الروم:** ${msg.channel}${extra}`, '🤖 AutoMod'), 'moderation');
  return true;
}

module.exports = { handle };
