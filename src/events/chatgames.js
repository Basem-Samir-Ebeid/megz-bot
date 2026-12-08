// اعترافات مجهولة + عدّ + سلسلة كلمات. كله بيشتغل على رومات محددة من الداشبورد (مقفول افتراضيًا).
// العدّ (ITEM 10): رومات عدّ متعددة بحالة مستقلة لكل روم (counting_state بمفتاح guild+channel)،
// أوضاع لكل روم (decimal/binary/roman/hex من src/countingModes.js)، نقاط لكل عدّ صح (counting_points)،
// مكافآت عملات عند أرقام محددة (milestones — بنفس نمط الاقتصاد: users.balance + guild_coin_ledger)،
// ورتبة بطل الشهر (counting_monthly + دالة championSweep للجدولة الشهرية).
const { Events } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const modes = require('../countingModes');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS confess_counter (guild_id TEXT PRIMARY KEY, n INTEGER DEFAULT 0)');
      await db.q('CREATE TABLE IF NOT EXISTS counting_state (guild_id TEXT, channel_id TEXT, count INTEGER DEFAULT 0, last_user TEXT, best INTEGER DEFAULT 0, PRIMARY KEY (guild_id, channel_id))');
      await db.q('CREATE TABLE IF NOT EXISTS wordchain_state (guild_id TEXT, channel_id TEXT, last_word TEXT, last_user TEXT, used TEXT[] DEFAULT \'{}\', PRIMARY KEY (guild_id, channel_id))');
      await db.q('CREATE TABLE IF NOT EXISTS counting_points (guild_id TEXT, user_id TEXT, points INTEGER DEFAULT 0, correct INTEGER DEFAULT 0, PRIMARY KEY (guild_id, user_id))');
      await db.q('CREATE TABLE IF NOT EXISTS counting_monthly (guild_id TEXT, user_id TEXT, month TEXT, points INTEGER DEFAULT 0, PRIMARY KEY (guild_id, user_id, month))');
      await db.q('CREATE TABLE IF NOT EXISTS counting_champion (guild_id TEXT PRIMARY KEY, user_id TEXT, month TEXT)');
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

// ---------- إعدادات رومات العدّ ----------
// بيرجع قائمة [{ channel, mode }] من: counting_channels (قائمة {channel, mode} أو IDs نصية)
// + الروم القديم counting_channel (توافق خلفي) بوضعه من counting_mode أو خريطة counting_modes.
function countingChannels(c = {}) {
  const out = [];
  const seen = new Set();
  const push = (channel, mode) => {
    if (!channel || seen.has(channel)) return;
    seen.add(channel);
    out.push({ channel, mode: modes.normMode(mode) });
  };
  for (const e of (Array.isArray(c.counting_channels) ? c.counting_channels : [])) {
    if (typeof e === 'string') push(e, c.counting_modes?.[e]);
    else if (e && e.channel) push(e.channel, e.mode || c.counting_modes?.[e.channel]);
  }
  if (c.counting_channel) push(c.counting_channel, c.counting_mode || c.counting_modes?.[c.counting_channel]);
  return out;
}

const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
function prevMonthKey(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return monthKey(x);
}

// إضافة عملات بنفس نمط الاقتصاد (quiz/trivia): رصيد users + قيد في guild_coin_ledger (القيد اختياري الفشل)
async function creditCoins(gid, uid, amount, ref) {
  const amt = Math.floor(Number(amount) || 0);
  if (amt <= 0) return false;
  await db.q('INSERT INTO users(guild_id,user_id,balance) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET balance=users.balance+$3', [gid, uid, amt]);
  try { await db.q('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, amt, 'counting_milestone', ref || null]); }
  catch (e) { console.warn('[counting] ledger failed:', e.message); }
  return true;
}

// نقاط العدّ: all-time (counting_points) + شهرية (counting_monthly — أساس رتبة البطل)
async function awardPoints(gid, uid, per) {
  const p = Math.floor(Number(per) || 0);
  if (p <= 0) return;
  await db.q(`INSERT INTO counting_points (guild_id, user_id, points, correct) VALUES ($1,$2,$3,1)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET points = counting_points.points + $3, correct = counting_points.correct + 1`, [gid, uid, p]);
  await db.q(`INSERT INTO counting_monthly (guild_id, user_id, month, points) VALUES ($1,$2,$3,$4)
    ON CONFLICT (guild_id, user_id, month) DO UPDATE SET points = counting_monthly.points + $4`, [gid, uid, monthKey(), p]);
}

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
async function counting(m, c, mode = 'decimal') {
  await init();
  const gid = m.guild.id, ch = m.channelId;
  const parsed = modes.parseMessage(m.content, mode);
  if (!parsed.ok) return; // كلام عادي مسموح (في الأوضاع غير العشرية: أي نص مش رقم صارم بالنظام ده)
  const num = parsed.value;
  return locked('c' + ch, async () => {
    await db.q('INSERT INTO counting_state (guild_id, channel_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [gid, ch]);
    const st = (await db.q('SELECT * FROM counting_state WHERE guild_id=$1 AND channel_id=$2', [gid, ch])).rows[0];
    if (num === st.count + 1 && st.last_user !== m.author.id) {
      await db.q('UPDATE counting_state SET count=$3, last_user=$4, best=GREATEST(best,$3) WHERE guild_id=$1 AND channel_id=$2', [gid, ch, num, m.author.id]);
      await m.react('✅').catch(() => {});
      // نقاط (فشلها مش لازم يوقّع العدّ)
      await awardPoints(gid, m.author.id, c.counting_points_per == null ? 1 : c.counting_points_per).catch((e) => console.error('[counting:points]', e.message));
      // مكافأة مرحلية عند رقم مضبوط في الإعدادات
      const ms = (Array.isArray(c.counting_milestones) ? c.counting_milestones : []).find((x) => Number(x?.at) === num && Number(x?.coins) > 0);
      if (ms) {
        await creditCoins(gid, m.author.id, ms.coins, `${ch}:${num}`).catch((e) => console.error('[counting:milestone]', e.message));
        await m.channel.send({ content: `🎉 <@${m.author.id}> وصل بالعدّ لـ **${modes.formatCount(num, mode)}** وخد مكافأة **${Number(ms.coins).toLocaleString()}** عملة! اللي بعده: **${modes.formatNext(num, mode)}**`, allowedMentions: { users: [m.author.id] } }).catch(() => {});
      } else {
        const every = Number(c.counting_progress_every ?? 50);
        if (every > 0 && num % every === 0) {
          await m.channel.send({ content: `🔢 العدّ وصل **${modes.formatCount(num, mode)}** (الأعلى: **${modes.formatCount(Math.max(st.best, num), mode)}**). اللي بعده: **${modes.formatNext(num, mode)}**`, allowedMentions: { parse: [] } }).catch(() => {});
        }
      }
      return;
    }
    const why = st.last_user === m.author.id && num === st.count + 1 ? 'مينفعش تعد مرتين ورا بعض' : `الرقم الصح كان ${modes.formatCount(st.count + 1, mode)}`;
    await m.react('❌').catch(() => {});
    if (c.counting_reset !== false) {
      await db.q('UPDATE counting_state SET count=0, last_user=NULL WHERE guild_id=$1 AND channel_id=$2', [gid, ch]);
      return m.channel.send({ content: `💥 <@${m.author.id}> كسر السلسلة عند **${modes.formatCount(st.count, mode)}** (${why}). الأعلى: **${modes.formatCount(st.best, mode)}**. ابدأوا من ${modes.formatNext(0, mode)}.`, allowedMentions: { users: [m.author.id] } }).catch(() => {});
    }
    await m.delete().catch(() => {});
    return flash(m, `❌ ${why}.`);
  });
}

// ---------- رتبة بطل العدّ الشهري ----------
// سويب شهري: بطل الشهر اللي فات (من counting_monthly) بياخد الرتبة المضبوطة، وبتتشال من البطل اللي قبله.
// بيتنادى من jobs (سلكها موثّق في INTEGRATION.md) — آمن للتشغيل المتكرر: لو البطل ما اتغيرش مش بيعمل حاجة.
async function championSweep(client, now = new Date()) {
  await init();
  const month = prevMonthKey(now);
  let changed = 0;
  for (const guild of client.guilds.cache.values()) {
    try {
      const c = await cfg.get(guild.id, 'chatgames');
      const roleId = c.counting_champion_role;
      if (!c.enabled || !roleId) continue;
      if (!(await access.ok(guild.id, 'chatgames').catch(() => true))) continue;
      const top = (await db.q('SELECT user_id, points FROM counting_monthly WHERE guild_id=$1 AND month=$2 ORDER BY points DESC, user_id ASC LIMIT 1', [guild.id, month])).rows[0];
      if (!top) continue;
      const prev = (await db.q('SELECT user_id FROM counting_champion WHERE guild_id=$1', [guild.id])).rows[0];
      if (prev?.user_id === top.user_id) continue;
      const role = guild.roles.cache.get(roleId) || (await guild.roles.fetch(roleId).catch(() => null));
      if (!role) continue;
      if (prev?.user_id) {
        const old = await guild.members.fetch(prev.user_id).catch(() => null);
        if (old) await old.roles.remove(role).catch(() => {});
      }
      const winner = await guild.members.fetch(top.user_id).catch(() => null);
      if (!winner) continue;
      await winner.roles.add(role).catch(() => {});
      await db.q('INSERT INTO counting_champion (guild_id, user_id, month) VALUES ($1,$2,$3) ON CONFLICT (guild_id) DO UPDATE SET user_id=EXCLUDED.user_id, month=EXCLUDED.month', [guild.id, top.user_id, month]);
      changed++;
      if (c.counting_champion_announce !== false) {
        const first = countingChannels(c)[0];
        const ch = first && guild.channels.cache.get(first.channel);
        if (ch) await ch.send({ content: `👑 بطل العدّ لشهر **${month}** هو <@${top.user_id}> بـ **${top.points}** نقطة! استلم رتبة البطل.`, allowedMentions: { users: [top.user_id] } }).catch(() => {});
      }
    } catch (e) { console.error('[counting:champion]', guild.id, e.message); }
  }
  return changed;
}

// ---------- سلسلة كلمات ----------
function norm(w) {
  return String(w || '').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627').replace(/\u0649/g, '\u064a').replace(/\u0629/g, '\u0647').replace(/[^\p{L}\p{N}]/gu, '');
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
    const countCh = countingChannels(g).find((e) => e.channel === m.channelId);
    if (!countCh && g.wordchain_channel !== m.channelId) return;
    if (!(await access.ok(m.guild.id, 'chatgames').catch(() => true))) return;
    if (countCh) return await counting(m, g, countCh.mode);
    return await wordchain(m, g);
  } catch (e) { console.error('[chatgames]', e.message); }
}

module.exports = [{ name: Events.MessageCreate, execute: onMessage }];
module.exports._t = { norm, init, countingChannels, monthKey, prevMonthKey, creditCoins, awardPoints, championSweep, counting };
