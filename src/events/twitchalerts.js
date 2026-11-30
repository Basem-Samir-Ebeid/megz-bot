// تنبيهات تويتش: لما ستريمر يبدأ بث لايف بينزل تنبيه في روم (عنوان البث واللعبة ولينك). من غير مفتاح API:
// بيستخدم نقطة تويتش العامة بتاعة الموقع (غير رسمية). لو تويتش غيّرتها ممكن تتوقف، وبيتبعت تنبيه للمالك.
// مقفولة افتراضيًا. ملف مستقل: src/events/twitchalerts.js
const { Events, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');

const EVERY = 2 * 60 * 1000, MAX_SUBS = 10, FRESH_MS = 30 * 60 * 1000;
const GQL = 'https://gql.twitch.tv/gql', CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
let ready = null;
function init() {
  if (!ready) ready = db.q('CREATE TABLE IF NOT EXISTS twitch_seen (guild_id TEXT, login TEXT, stream_id TEXT, PRIMARY KEY (guild_id, login))').catch((e) => { ready = null; throw e; });
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 12 * 3600 * 1000);
  console.error('[twitchalerts]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ تنبيهات تويتش: مشكلة')] }); } catch { /* */ }
}
async function active(gid) {
  const c = await cfg.get(gid, 'twitchalerts');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'twitchalerts').catch(() => true))) return null;
  return c;
}
const loginOf = (input) => {
  const s = String(input || '').trim();
  const m = /twitch\.tv\/([A-Za-z0-9_]{3,25})/i.exec(s) || /^@?([A-Za-z0-9_]{3,25})$/.exec(s);
  return m ? m[1].toLowerCase() : null;
};

// بيرجّع { login: null | { id, title, game, viewers, createdAt, name, thumb } } لعدد قنوات في طلب واحد
async function status(logins) {
  const q = 'query{' + logins.map((l, i) => `u${i}:user(login:"${l}"){displayName stream{id title viewersCount createdAt game{displayName}}}`).join(' ') + '}';
  const r = await fetch(GQL, { method: 'POST', headers: { 'Client-ID': CLIENT_ID, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }), signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  if (!j || !j.data) throw new Error('رد غير متوقع من تويتش');
  const out = {};
  logins.forEach((l, i) => {
    const u = j.data['u' + i];
    out[l] = u && u.stream ? { id: String(u.stream.id), title: u.stream.title || '', game: u.stream.game?.displayName || '', viewers: u.stream.viewersCount || 0, createdAt: new Date(u.stream.createdAt).getTime(), name: u.displayName || l } : (u ? { offline: true, name: u.displayName } : { missing: true });
  });
  return out;
}

let failStreak = 0;
async function sweep(client) {
  const jobs = []; // { guild, c, sub, login }
  for (const guild of client.guilds.cache.values()) {
    const c = await active(guild.id).catch(() => null); if (!c) continue;
    for (const sub of (c.channels || []).slice(0, MAX_SUBS)) {
      const login = loginOf(sub.channel);
      if (!login) { await notifyOwner(guild, `تنبيهات تويتش: مقدرتش أفهم القناة «${sub.name || sub.channel}». اكتب اسم القناة أو لينكها (twitch.tv/اسم).`); continue; }
      jobs.push({ guild, c, sub, login });
    }
  }
  if (!jobs.length) return;
  await init();
  const logins = [...new Set(jobs.map((j) => j.login))];
  const st = {};
  try {
    for (let i = 0; i < logins.length; i += 20) Object.assign(st, await status(logins.slice(i, i + 20)));
    failStreak = 0;
  } catch (e) {
    failStreak++; console.error('[twitchalerts] fetch', e.message);
    if (failStreak === 5) for (const g of new Set(jobs.map((j) => j.guild))) await notifyOwner(g, 'تنبيهات تويتش: مقدرتش أوصل لتويتش بقالي فترة (النقطة العامة ممكن تكون اتغيّرت). التنبيهات واقفة لحد ما ترجع.');
    return;
  }
  for (const { guild, sub, login } of jobs) {
    const s = st[login]; if (!s) continue;
    if (s.missing) { await notifyOwner(guild, `تنبيهات تويتش: القناة «${login}» مش موجودة على تويتش.`); continue; }
    if (s.offline) continue;
    const { rows: [seen] } = await db.q('SELECT stream_id FROM twitch_seen WHERE guild_id=$1 AND login=$2', [guild.id, login]);
    if (seen && seen.stream_id === s.id) continue;
    await db.q('INSERT INTO twitch_seen(guild_id,login,stream_id) VALUES($1,$2,$3) ON CONFLICT (guild_id,login) DO UPDATE SET stream_id=EXCLUDED.stream_id', [guild.id, login, s.id]);
    if (Date.now() - s.createdAt > FRESH_MS) continue; // بث قديم شغال من قبل ما نفعّل: مش بننشره
    const out = sub.post_channel && guild.channels.cache.get(sub.post_channel);
    if (!out || !out.isTextBased() || !out.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages])) { await notifyOwner(guild, `تنبيهات تويتش: مفيش صلاحية أو روم نشر صالح للقناة «${sub.name || login}».`); continue; }
    const url = `https://twitch.tv/${login}`;
    const text = String(sub.message || '🔴 **{streamer}** بدأ بث لايف!\n{title}\n{url}').replace(/\{streamer\}/g, sub.name || s.name).replace(/\{title\}/g, s.title).replace(/\{game\}/g, s.game).replace(/\{url\}/g, url).slice(0, 1800);
    const role = sub.role && guild.roles.cache.get(sub.role);
    const e = embed(`${s.game ? `🎮 ${s.game}\n` : ''}👀 ${s.viewers}`, s.title.slice(0, 250) || s.name).setURL(url).setImage(`https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-640x360.jpg?t=${Math.floor(Date.now() / 60000)}`);
    await out.send({ content: `${role ? `<@&${role.id}> ` : ''}${text}`, embeds: [e], allowedMentions: { roles: role ? [role.id] : [] } }).catch((er) => notifyOwner(guild, 'تنبيهات تويتش: فشل النشر: ' + String(er?.message || er).slice(0, 120)));
  }
}

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: (client) => {
    const run = () => sweep(client).catch((e) => console.error('[twitchalerts] sweep', e.message));
    setTimeout(run, 50000).unref(); setInterval(run, EVERY).unref();
  },
}];
module.exports._t = { sweep, status, loginOf, init };
