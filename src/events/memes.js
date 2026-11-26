// خدمة الميمز: ميم مضحك بيتنشر تلقائيًا في روم مخصص بمواعيد انت تحددها. مقفولة افتراضيًا.
// المصدر: meme-api.com (ريديت). بنرفض أي ميم NSFW أو سبويلر، ومبنكررش ميم اتنشر قبل كده في نفس السيرفر.
const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');

const DEFAULT_SUBS = ['egyptian_memes', 'ArabMemes', 'arabfunny', 'memes', 'wholesomememes', 'dankmemes'];
const LATE_MS = 10 * 60 * 1000; // لو البوت كان واقع أكتر من 10 دقايق عن الميعاد منسيبوش ينزل متأخر
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS meme_seen (guild_id TEXT, post_id TEXT, seen_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, post_id))');
      await db.q('CREATE TABLE IF NOT EXISTS meme_state (guild_id TEXT PRIMARY KEY, last_key TEXT, last_at BIGINT)');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 12 * 3600 * 1000);
  console.error('[memes]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ الميمز: مشكلة')] }); } catch { /* */ }
}
async function active(gid) {
  const c = await cfg.get(gid, 'memes');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'memes').catch(() => true))) return null;
  return c;
}

function localNow(tz) {
  let f;
  try { f = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  catch { f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
function parseTimes(s) {
  return [...new Set(String(s || '').split(/[,،\s]+/).map((x) => /^(\d{1,2}):(\d{2})$/.exec(x)).filter(Boolean)
    .map((m) => [Number(m[1]), Number(m[2])]).filter(([h, mi]) => h < 24 && mi < 60).map(([h, mi]) => h * 60 + mi))].sort((a, b) => a - b).slice(0, 12);
}
const okImg = (u) => /^https:\/\/(i\.redd\.it|i\.imgur\.com|preview\.redd\.it)\/[^\s]+\.(jpe?g|png|gif|webp)(\?.*)?$/i.test(u || '');

async function pickMeme(gid, subs) {
  const list = subs.sort(() => Math.random() - 0.5);
  for (const sub of list) {
    let j;
    try {
      const r = await fetch(`https://meme-api.com/gimme/${encodeURIComponent(sub)}/20`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      j = await r.json();
    } catch { continue; }
    for (const m of (j.memes || []).sort(() => Math.random() - 0.5)) {
      if (!m || m.nsfw || m.spoiler || !okImg(m.url) || !m.postLink) continue;
      const id = String(m.postLink).split('/').pop();
      const { rows } = await db.q('INSERT INTO meme_seen(guild_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING 1', [gid, id]);
      if (rows.length) return m;
    }
  }
  return null;
}

async function postOne(guild, c, out) {
  const subs = String(c.subreddits || '').split(/[,،\s]+/).map((x) => x.replace(/^r\//i, '').trim()).filter((x) => /^[A-Za-z0-9_]{2,30}$/.test(x)).slice(0, 8);
  const m = await pickMeme(guild.id, subs.length ? subs : DEFAULT_SUBS);
  if (!m) { await notifyOwner(guild, 'الميمز: مقدرتش ألاقي ميم جديد دلوقتي (المصدر مش بيرد أو كل اللي لقيته اتنشر قبل كده). هحاول في الميعاد الجاي.'); return false; }
  const e = embed(String(m.title || '😂').slice(0, 250), '😂 ميم').setImage(m.url);
  const role = c.mention_role && guild.roles.cache.get(c.mention_role);
  try {
    await out.send({ content: role ? `<@&${role.id}>` : undefined, embeds: [e], allowedMentions: { roles: role ? [role.id] : [] } });
    db.q("DELETE FROM meme_seen WHERE guild_id=$1 AND seen_at < NOW() - INTERVAL '120 days'", [guild.id]).catch(() => {});
    return true;
  } catch (er) { await notifyOwner(guild, 'الميمز: فشل النشر: ' + String(er?.message || er)); return false; }
}

async function sweepGuild(guild) {
  const c = await active(guild.id); if (!c) return;
  const out = c.channel && guild.channels.cache.get(c.channel);
  if (!out || !out.isTextBased() || !out.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) {
    await notifyOwner(guild, 'الميمز: روم الميمز مش متحدد أو البوت مش قادر يبعت فيه (محتاج View وSend وEmbed Links).'); return;
  }
  await init();
  const { rows: [st] } = await db.q('SELECT last_key,last_at FROM meme_state WHERE guild_id=$1', [guild.id]);
  const save = (key) => db.q('INSERT INTO meme_state(guild_id,last_key,last_at) VALUES($1,$2,$3) ON CONFLICT (guild_id) DO UPDATE SET last_key=$2,last_at=$3', [guild.id, key, Date.now()]);
  if (c.mode === 'interval') {
    const every = Math.max(30, Math.min(10080, Number(c.interval_minutes) || 240)) * 60000;
    if (!st) { await save('start'); return; } // أول تفعيل: ابدأ العد من دلوقتي
    if (Date.now() - Number(st.last_at) < every) return;
    await save('i'); await postOne(guild, c, out); return;
  }
  const times = parseTimes(c.times || '12:00, 20:00');
  const { day, min } = localNow(c.timezone);
  const due = times.filter((t) => t <= min && min - t <= LATE_MS / 60000).pop();
  if (due === undefined) return;
  const key = `${day}|${due}`;
  if (st && st.last_key === key) return;
  await save(key); await postOne(guild, c, out);
}

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: (client) => {
    const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('memes sweep', e.message)); };
    setTimeout(run, 50000).unref(); setInterval(run, 60000).unref();
  },
}];
module.exports.sweepGuild = sweepGuild; module.exports.parseTimes = parseTimes;
