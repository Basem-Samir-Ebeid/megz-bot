// اعترافات مجهولة + عدّ + سلسلة كلمات. كله بيشتغل على رومات محددة من الداشبورد (مقفول افتراضيًا).
const { Events } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS confess_counter (guild_id TEXT PRIMARY KEY, n INTEGER DEFAULT 0)');
      await db.q('CREATE TABLE IF NOT EXISTS counting_state (guild_id TEXT, channel_id TEXT, count INTEGER DEFAULT 0, last_user TEXT, best INTEGER DEFAULT 0, PRIMARY KEY (guild_id, channel_id))');
      await db.q('CREATE TABLE IF NOT EXISTS wordchain_state (guild_id TEXT, channel_id TEXT, last_word TEXT, last_user TEXT, used TEXT[] DEFAULT \'{}\', PRIMARY KEY (guild_id, channel_id))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const locks = new Map();
function locked(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  next.finally(() => { if (locks.get(key) === next) locks.delete(key); }).catch(() => {});
  return next;
}
const cool = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of cool) if (v < n) cool.delete(k); }, 60000).unref();
const flash = (m, text) => m.channel.send({ content: text, allowedMentions: { users: [m.author.id] } }).then((x) => setTimeout(() => x.delete().catch(() => {}), 6000).unref()).catch(() => {});

// ---------- اعترافات ----------
async function confess(m, c) {
  const text = String(m.content || '').trim();
  const roles = m.member?.roles?.cache;
  await m.delete().catch(() => {});
  if (!text) return;
  if (roles && (c.blocked_roles || []).some((r) => roles.has(r))) return flash(m, '🚫 مش مسموحلك تكتب اعترافات.');
  const k = 'cf' + m.guild.id + m.author.id;
  if ((cool.get(k) || 0) > Date.now()) return flash(m, '⏳ استنى شوية قبل الاعتراف الجاي.');
  const max = Number(c.max_len) || 1000;
  if (text.length > max) return flash(m, `✂️ الاعتراف أطول من ${max} حرف.`);
  cool.set(k, Date.now() + (Number(c.cooldown) || 0) * 1000);
  await init();
  const r = await db.q('INSERT INTO confess_counter (guild_id, n) VALUES ($1,1) ON CONFLICT (guild_id) DO UPDATE SET n = confess_counter.n + 1 RETURNING n', [m.guild.id]);
  const n = r.rows[0].n;
  const sent = await m.channel.send({ embeds: [{ title: `🤫 اعتراف #${n}`, description: text, color: 0x2b2d31 }], allowedMentions: { parse: [] } });
  if (c.staff_log) {
    const lc = await m.guild.channels.fetch(c.staff_log).catch(() => null);
    if (lc) await lc.send({ content: `اعتراف #${n} كتبه <@${m.author.id}> (${m.author.username})`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  return sent;
}

// ---------- عدّ ----------
async function counting(m, c) {
  await init();
  const gid = m.guild.id, ch = m.channelId;
  const t = m.content.trim();
  const mt = /^(\d{1,9})(\s|$)/.exec(t);
  if (!mt) return; // كلام عادي مسموح
  const num = Number(mt[1]);
  return locked('c' + ch, async () => {
    await db.q('INSERT INTO counting_state (guild_id, channel_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [gid, ch]);
    const st = (await db.q('SELECT * FROM counting_state WHERE guild_id=$1 AND channel_id=$2', [gid, ch])).rows[0];
    if (num === st.count + 1 && st.last_user !== m.author.id) {
      await db.q('UPDATE counting_state SET count=$3, last_user=$4, best=GREATEST(best,$3) WHERE guild_id=$1 AND channel_id=$2', [gid, ch, num, m.author.id]);
      return m.react('✅').catch(() => {});
    }
    const why = st.last_user === m.author.id && num === st.count + 1 ? 'مينفعش تعد مرتين ورا بعض' : `الرقم الصح كان ${st.count + 1}`;
    await m.react('❌').catch(() => {});
    if (c.counting_reset !== false) {
      await db.q('UPDATE counting_state SET count=0, last_user=NULL WHERE guild_id=$1 AND channel_id=$2', [gid, ch]);
      return m.channel.send({ content: `💥 <@${m.author.id}> كسر السلسلة عند **${st.count}** (${why}). الأعلى: **${st.best}**. ابدأوا من 1.`, allowedMentions: { users: [m.author.id] } }).catch(() => {});
    }
    await m.delete().catch(() => {});
    return flash(m, `❌ ${why}.`);
  });
}

// ---------- سلسلة كلمات ----------
function norm(w) {
  return String(w || '').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}]/gu, '');
}
const lastCh = (w) => { const a = [...w]; let x = a[a.length - 1]; return x; };

async function wordchain(m, c) {
  await init();
  const raw = m.content.trim();
  if (!raw || /\s/.test(raw)) { await m.delete().catch(() => {}); return flash(m, '✋ كلمة واحدة بس.'); }
  const w = norm(raw);
  if ([...w].length < 2) { await m.delete().catch(() => {}); return flash(m, '✋ الكلمة لازم حرفين على الأقل.'); }
  const gid = m.guild.id, ch = m.channelId;
  return locked('w' + ch, async () => {
    await db.q('INSERT INTO wordchain_state (guild_id, channel_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [gid, ch]);
    const st = (await db.q('SELECT * FROM wordchain_state WHERE guild_id=$1 AND channel_id=$2', [gid, ch])).rows[0];
    let err = null;
    if (st.last_user === m.author.id) err = 'استنى حد تاني يكمل.';
    else if (st.last_word && [...w][0] !== lastCh(st.last_word)) err = `الكلمة لازم تبدأ بحرف **${lastCh(st.last_word)}**.`;
    else if ((st.used || []).includes(w)) err = 'الكلمة دي اتقالت قبل كده.';
    if (err) { await m.delete().catch(() => {}); return flash(m, '❌ ' + err); }
    let used = [...(st.used || []), w]; if (used.length > 1500) used = used.slice(-500);
    await db.q('UPDATE wordchain_state SET last_word=$3, last_user=$4, used=$5 WHERE guild_id=$1 AND channel_id=$2', [gid, ch, w, m.author.id, used]);
    return m.react('✅').catch(() => {});
  });
}

async function onMessage(m) {
  try {
    if (!m.guild || m.author?.bot || m.system) return;
    const cf = await cfg.get(m.guild.id, 'confessions');
    if (cf.enabled && cf.channel && cf.channel === m.channelId && await access.ok(m.guild.id, 'confessions').catch(() => true)) return await confess(m, cf);
    const g = await cfg.get(m.guild.id, 'chatgames');
    if (!g.enabled) return;
    if (g.counting_channel !== m.channelId && g.wordchain_channel !== m.channelId) return;
    if (!(await access.ok(m.guild.id, 'chatgames').catch(() => true))) return;
    if (g.counting_channel === m.channelId) return await counting(m, g);
    return await wordchain(m, g);
  } catch (e) { console.error('[chatgames]', e.message); }
}

module.exports = [{ name: Events.MessageCreate, execute: onMessage }];
module.exports._t = { norm, init };
