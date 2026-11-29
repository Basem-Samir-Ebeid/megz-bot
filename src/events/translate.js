// الترجمة: ريأكشن علم على رسالة = ترجمتها، وترجمة تلقائية لرومات محددة.
// بيستخدم نقطة ترجمة جوجل العامة من غير مفتاح (غير رسمية: ممكن تقف). مقفولة افتراضيًا.
const { Events } = require('discord.js');
const cfg = require('../config');
const access = require('../access');

const FLAGS = { '🇬🇧': 'en', '🇺🇸': 'en', '🇸🇦': 'ar', '🇪🇬': 'ar', '🇦🇪': 'ar', '🇫🇷': 'fr', '🇩🇪': 'de', '🇪🇸': 'es', '🇹🇷': 'tr', '🇷🇺': 'ru', '🇮🇹': 'it', '🇵🇹': 'pt', '🇧🇷': 'pt', '🇯🇵': 'ja', '🇰🇷': 'ko', '🇨🇳': 'zh-CN', '🇮🇳': 'hi', '🇳🇱': 'nl', '🇮🇩': 'id' };
const MAXLEN = 1000;
const cool = new Map(), done = new Map(), failWarn = { t: 0 };
setInterval(() => { const n = Date.now(); for (const [k, v] of cool) if (v < n) cool.delete(k); for (const [k, v] of done) if (v < n) done.delete(k); }, 60000).unref();

async function translate(text, to) {
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=' + encodeURIComponent(to) + '&q=' + encodeURIComponent(text);
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  if (!Array.isArray(j) || !Array.isArray(j[0])) throw new Error('unexpected response');
  const out = j[0].map((x) => (x && x[0]) || '').join('').trim();
  return { text: out, from: typeof j[2] === 'string' ? j[2] : '' };
}
function clean(s) { return String(s || '').replace(/<a?:\w+:\d+>/g, '').replace(/\s+/g, ' ').trim(); }
function logFail(e) { if (Date.now() - failWarn.t > 3600000) { failWarn.t = Date.now(); console.error('[translate] فشل الترجمة (ممكن نقطة جوجل العامة وقفت):', e.message); } }
async function conf(gid) {
  const c = await cfg.get(gid, 'translate');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'translate').catch(() => true))) return null;
  return c;
}
const short = (s) => s.length > 1900 ? s.slice(0, 1900) + '…' : s;

async function onReaction(reaction, user) {
  try {
    if (user.bot) return;
    const lang = FLAGS[reaction.emoji?.name];
    if (!lang) return;
    if (reaction.partial) await reaction.fetch().catch(() => {});
    let m = reaction.message; if (m.partial) m = await m.fetch().catch(() => null);
    if (!m || !m.guild) return;
    const c = await conf(m.guild.id); if (!c || c.flag_enabled === false) return;
    if ((c.ignore_channels || []).includes(m.channelId)) return;
    const text = clean(m.content); if (!text) return;
    const k = user.id; if ((cool.get(k) || 0) > Date.now()) return;
    const dk = m.id + lang; if (done.has(dk)) return;
    cool.set(k, Date.now() + (Number(c.flag_cooldown) || 10) * 1000);
    done.set(dk, Date.now() + 10 * 60000);
    const r = await translate(text.slice(0, MAXLEN), lang);
    if (!r.text || r.from === lang) return;
    await m.reply({ embeds: [{ description: short(r.text), footer: { text: `${reaction.emoji.name} ${r.from || '?'} → ${lang} | طلب: ${user.username}` }, color: 0x4285f4 }], allowedMentions: { parse: [], repliedUser: false } });
  } catch (e) { logFail(e); }
}

async function onMessage(m) {
  try {
    if (!m.guild || m.author?.bot) return;
    const text = clean(m.content);
    if (text.length < 4 || /^https?:\/\/\S+$/.test(text)) return;
    const c0 = await cfg.get(m.guild.id, 'translate');
    const rule = c0.enabled && (c0.auto || []).find((x) => x.channel === m.channelId && x.lang);
    if (!rule) return;
    if (!(await access.ok(m.guild.id, 'translate').catch(() => true))) return;
    const r = await translate(text.slice(0, MAXLEN), rule.lang);
    if (!r.text || r.from === rule.lang || r.text.toLowerCase() === text.toLowerCase()) return;
    await m.reply({ embeds: [{ description: short(r.text), footer: { text: `🌐 ${r.from || '?'} → ${rule.lang}` }, color: 0x4285f4 }], allowedMentions: { parse: [], repliedUser: false } });
  } catch (e) { logFail(e); }
}

module.exports = [
  { name: Events.MessageReactionAdd, execute: onReaction },
  { name: Events.MessageCreate, execute: onMessage },
];
module.exports._t = { translate, FLAGS };
