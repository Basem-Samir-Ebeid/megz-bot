'use strict';
// جلسات الموسيقى: الحفظ في DB + الاستئناف بعد إعادة التشغيل + صلاحيات DJ/المالك
// + التصويت على التخطي + التشغيل التلقائي (autoplay) + حالة لوحة روم الطلبات.
const { useMainPlayer, useQueue } = require('discord-player');
const { PermissionFlagsBits, Events } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const ops = require('./musicOps');
const botRole = require('./botRole');
const { embed } = require('./utils');

// عيلة الموسيقى (main/pop/rock/jazz) بتشارك نفس الجداول: المفتاح بقى
// (guild_id, bot_role) وbot_role = id البوت، فمفيش بوت بيكتب فوق حالة غيره
// ولا بدء بوت بيمسح جلسات غيره (تدقيق 2026-12-29). الترحيل idempotent:
// عمود جديد بقيمة 'main' للصفوف القديمة + تبديل المفتاح الأساسي من غير فقد
// بيانات، وبيتعمل تحت advisory lock عشان إقلاع العيلة المتزامن ما يتصادمش.
const myRole = () => botRole.me.id;
const MUSIC_TABLES = {
  music_state: 'state JSONB',
  music_sessions: 'session JSONB',
  music_request_panel: 'channel_id TEXT, message_id TEXT',
};
function migrateSql(table, cols) {
  return [
    `CREATE TABLE IF NOT EXISTS ${table} (
       guild_id TEXT, bot_role TEXT NOT NULL DEFAULT 'main', ${cols},
       updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, bot_role))`,
    `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS bot_role TEXT NOT NULL DEFAULT 'main'`,
    `UPDATE ${table} SET bot_role='main' WHERE bot_role IS NULL OR bot_role=''`,
    `DO $$ DECLARE pk text; cols text;
     BEGIN
       SELECT conname,
              (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                 FROM unnest(conkey) WITH ORDINALITY AS k(attnum, ord)
                 JOIN pg_attribute a ON a.attrelid = conrelid AND a.attnum = k.attnum)
         INTO pk, cols
         FROM pg_constraint
        WHERE conrelid = '${table}'::regclass AND contype = 'p';
       IF pk IS NOT NULL AND cols <> 'guild_id,bot_role' THEN
         EXECUTE format('ALTER TABLE ${table} DROP CONSTRAINT %I', pk);
         ALTER TABLE ${table} ADD PRIMARY KEY (guild_id, bot_role);
       ELSIF pk IS NULL THEN
         ALTER TABLE ${table} ADD PRIMARY KEY (guild_id, bot_role);
       END IF;
     END $$`,
  ];
}
async function migrateMusicTables(q = db.q) {
  // قفل استشاري على مستوى الجلسة حوالين الترحيل كله (اتصال واحد من الـpool)
  if (q === db.q && db.pool) {
    const client = await db.pool.connect();
    try {
      await client.query("SELECT pg_advisory_lock(hashtext('megz_music_tables'))");
      try { for (const [t, cols] of Object.entries(MUSIC_TABLES)) for (const sql of migrateSql(t, cols)) await client.query(sql); }
      finally { await client.query("SELECT pg_advisory_unlock(hashtext('megz_music_tables'))").catch(() => {}); }
    } finally { client.release(); }
    return;
  }
  for (const [t, cols] of Object.entries(MUSIC_TABLES)) for (const sql of migrateSql(t, cols)) await q(sql);
}

let tablesReady = null;
function ensureTables() {
  if (!tablesReady) {
    tablesReady = migrateMusicTables()
      .catch((e) => { tablesReady = null; console.error('[music-session] schema:', e.message); });
  }
  return tablesReady;
}

// ---------- الحفظ / التحميل ----------
const saveTimers = new Map();
function scheduleSave(gid, delay = 800) {
  if (saveTimers.has(gid)) return;
  saveTimers.set(gid, setTimeout(() => { saveTimers.delete(gid); save(gid).catch(() => {}); }, delay).unref?.());
}

async function save(gid) {
  await ensureTables();
  const q = useQueue(gid);
  if (!q || !q.currentTrack) { await clearSession(gid); return; }
  let positionMs = 0;
  try { positionMs = q.node.getTimestamp()?.current?.value ?? q.node.streamTime ?? 0; } catch { /* ignore */ }
  let filters = [];
  try { filters = q.filters?.ffmpeg?.getFiltersEnabled?.() || []; } catch { /* ignore */ }
  const session = ops.serializeSession({
    voiceChannelId: q.channel?.id || null,
    textChannelId: q.metadata?.channel?.id || null,
    ownerId: q.metadata?.ownerId || q.currentTrack.requestedBy?.id || null,
    current: q.currentTrack,
    queue: q.tracks.toArray(),
    positionMs, volume: q.node.volume, repeatMode: q.repeatMode,
    filters, paused: q.node.isPaused(), savedAt: new Date().toISOString(),
  });
  await db.q(`INSERT INTO music_sessions(guild_id, bot_role, session, updated_at) VALUES($1,$2,$3,NOW())
              ON CONFLICT (guild_id, bot_role) DO UPDATE SET session=EXCLUDED.session, updated_at=NOW()`,
  [gid, myRole(), JSON.stringify(session)]);
}

async function clearSession(gid) {
  await ensureTables();
  await db.q('DELETE FROM music_sessions WHERE guild_id=$1 AND bot_role=$2', [gid, myRole()]).catch(() => {});
}

async function loadAllSessions() {
  await ensureTables();
  const { rows } = await db.q('SELECT guild_id, session FROM music_sessions WHERE bot_role=$1', [myRole()]);
  return rows.map((r) => ({ gid: r.guild_id, session: r.session }));
}

// ---------- المالك و DJ ----------
function ensureOwner(q, userId) {
  if (!q || !userId) return;
  try {
    if (!q.metadata?.ownerId) q.setMetadata({ ...(q.metadata || {}), ownerId: userId });
  } catch { /* ignore */ }
}

function isAdmin(member) {
  try { return !!member?.permissions?.has?.(PermissionFlagsBits.Administrator) || !!member?.permissions?.has?.(PermissionFlagsBits.ManageGuild); }
  catch { return false; }
}

function isDJ(member, mc) {
  if (!member) return false;
  if (isAdmin(member)) return true;
  const roleId = mc?.dj_role_id;
  return !!(roleId && member.roles?.cache?.has?.(roleId));
}

function sessionOwnerId(q) { return q?.metadata?.ownerId || q?.currentTrack?.requestedBy?.id || null; }

// هل العضو يقدر يتحكم (إيقاف/تخطي/صوت/فلاتر/نقل...)؟
// من غير dj_mode: الكل يقدر. مع dj_mode: DJ أو الأدمن أو مالك الجلسة بس.
function canControl(member, q, mc) {
  if (!mc?.dj_mode) return true;
  if (!member) return false;
  if (isDJ(member, mc)) return true;
  return sessionOwnerId(q) === member.id;
}

const DJ_DENY_MSG = '🎧 وضع DJ مفعّل: الأمر ده متاح بس لـ DJ أو مالك الجلسة.';

// ---------- التصويت على التخطي ----------
const voteState = new Map(); // gid -> { trackUrl, voters:Set }
function resetVotes(gid) { voteState.delete(gid); }

function listenerCount(q) {
  try {
    const members = q.channel?.members;
    if (!members) return 1;
    return Math.max(1, [...members.values()].filter((m) => !m.user.bot).length);
  } catch { return 1; }
}

// بيرجع { skipped, votes, needed, bypass }
async function requestSkip(q, member, mc) {
  const gid = q.guild.id;
  if (canControl(member, q, mc)) { resetVotes(gid); q.node.skip(); return { skipped: true, bypass: true, votes: 0, needed: 0 }; }
  const url = q.currentTrack?.url || '';
  let st = voteState.get(gid);
  if (!st || st.trackUrl !== url) { st = { trackUrl: url, voters: new Set() }; voteState.set(gid, st); }
  st.voters.add(member.id);
  const needed = ops.voteSkipNeeded(listenerCount(q));
  if (st.voters.size >= needed) { resetVotes(gid); q.node.skip(); return { skipped: true, bypass: false, votes: st.voters.size, needed }; }
  return { skipped: false, bypass: false, votes: st.voters.size, needed };
}

// ---------- الفلاتر ----------
// discord-player بيعيد إنشاء بث ffmpeg من نفس الموضع عند تبديل الفلاتر،
// ولو الموضع رجع بنعمل seek تصحيحي بالـ seek المدعوم أصلًا في q.node.
async function applyFilter(q, key) {
  const ff = q.filters?.ffmpeg;
  if (!ff || typeof ff.toggle !== 'function') throw new Error('فلاتر الصوت مش متاحة في النسخة دي.');
  const before = (() => { try { return q.node.streamTime || 0; } catch { return 0; } })();
  const enabled = typeof ff.getFiltersEnabled === 'function' ? ff.getFiltersEnabled() : [];
  const plan = ops.planFilterToggle(enabled, key);
  if (plan.invalid) throw new Error('فلتر غير معروف.');
  if (plan.limit) throw new Error(`🎚️ أقصى عدد فلاتر مع بعض ${plan.max} — اقفل فلتر الأول.`);
  for (const n of plan.disable) await ff.toggle(n);
  for (const n of plan.enable) await ff.toggle(n);
  const after = (() => { try { return q.node.streamTime || 0; } catch { return 0; } })();
  if (before > 5000 && after < before - 5000) { try { await q.node.seek(before); } catch { /* ignore */ } }
  scheduleSave(q.guild.id);
  return typeof ff.getFiltersEnabled === 'function' ? ff.getFiltersEnabled() : [];
}

// ---------- إعادة ترتيب القائمة الفعلية ----------
function rebuildQueue(q, newTracks) {
  const arr = (newTracks || []).filter(Boolean);
  q.tracks.clear();
  if (arr.length) q.addTrack(arr);
  scheduleSave(q.guild.id);
}

// ---------- التشغيل التلقائي ----------
// مفيش مصدر "مقاطع مرتبطة" في discord-player — البديل الموثّق: بحث YouTube
// بصيغة "<المغني> mix" وأخذ أول نتيجة مختلفة عن آخر مقطع (انظر snippets/music.md).
async function autoplayNext(q) {
  const gid = q.guild.id;
  const count = q.metadata?.autoplayCount || 0;
  if (count >= 25) return false; // سقف أمان ضد حلقات لا نهائية
  const last = q.metadata?.lastTrack;
  if (!last?.author && !last?.title) return false;
  const player = useMainPlayer();
  const mc = await cfg.get(gid, 'music').catch(() => ({}));
  const queries = [`${last.author} mix`, `${last.title} mix`, `${last.author} songs`];
  for (const query of queries) {
    const res = await player.search(query, {}).catch(() => null);
    const next = (res?.tracks || []).find((t) => t.url && t.url !== last.url && !ops.blockedReason(t, mc));
    if (!next) continue;
    try { q.setMetadata({ ...q.metadata, autoplayCount: count + 1 }); } catch { /* ignore */ }
    try {
      await q.node.play(next);
      return true;
    } catch { /* نجرب الاستعلام اللي بعده */ }
  }
  return false;
}

// ---------- الاستئناف بعد إعادة التشغيل ----------
async function resumeGuild(client, gid, session) {
  const guild = client.guilds.cache.get(gid);
  if (!guild) { await clearSession(gid); return; }
  const mc = await cfg.get(gid, 'music').catch(() => ({}));
  const plan = ops.buildResumePlan(session, mc);
  if (plan.action === 'skip') { await clearSession(gid); return; }
  const vc = guild.channels.cache.get(session.voiceChannelId);
  if (!vc || !vc.isVoiceBased?.()) { await clearSession(gid); return; }
  const player = useMainPlayer();
  const saved = [session.current, ...(session.queue || [])].filter((t) => t?.url).slice(0, 51);
  const tracks = [];
  for (const s of saved) {
    const r = await player.search(s.url, {}).catch(() => null);
    if (r?.tracks?.[0] && !ops.blockedReason(r.tracks[0], mc)) tracks.push(r.tracks[0]);
  }
  if (!tracks.length) { await clearSession(gid); return; }
  const textCh = session.textChannelId ? guild.channels.cache.get(session.textChannelId) : null;
  const res = await player.play(vc, tracks[0], {
    nodeOptions: {
      metadata: { channel: textCh || null, ownerId: session.ownerId || null },
      volume: session.volume || Number(mc.default_volume) || 50,
      selfDeaf: true,
      leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000,
      leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000,
    },
  }).catch(() => null);
  if (!res?.queue) { await clearSession(gid); return; }
  const q = res.queue;
  if (tracks.length > 1) q.addTrack(tracks.slice(1));
  try { if (session.repeatMode) q.setRepeatMode(session.repeatMode); } catch { /* ignore */ }
  try { if (session.filters?.length) await q.filters.ffmpeg.setFilters(session.filters); } catch { /* ignore */ }
  if (plan.seekMs > 5000) { try { await q.node.seek(plan.seekMs); } catch { /* ignore */ } }
  if (plan.action === 'paused') {
    try { q.node.pause(); } catch { /* ignore */ }
    if (textCh?.isTextBased?.()) {
      await textCh.send({ embeds: [embed(`⏸️ تمت استعادة جلسة الموسيقى موقوفة مؤقتًا من **${session.current.title}**.\nاستخدم /resume أو أزرار اللوحة للمتابعة.`, '🎵 استعادة جلسة')] }).catch(() => {});
    }
  } else if (textCh?.isTextBased?.()) {
    await textCh.send({ embeds: [embed(`▶️ تم استئناف جلسة الموسيقى تلقائيًا: **${session.current.title}**`, '🎵 استئناف الجلسة')] }).catch(() => {});
  }
  await save(gid).catch(() => {});
}

async function resumeAll(client) {
  try {
    await db.init().catch(() => {}); // التأكد إن جداول الأساس موجودة (idempotent)
    const sessions = await loadAllSessions();
    for (const { gid, session } of sessions) {
      await resumeGuild(client, gid, session).catch((e) => console.error('[music-resume]', gid, e.message));
    }
    if (sessions.length) console.log(`[music] تمت محاولة استئناف ${sessions.length} جلسة محفوظة`);
  } catch (e) { console.error('[music-resume]', e.message); }
}

// ---------- لوحة روم الطلبات ----------
async function getPanelRow(gid) {
  await ensureTables();
  const { rows } = await db.q('SELECT * FROM music_request_panel WHERE guild_id=$1 AND bot_role=$2', [gid, myRole()]);
  return rows[0] || null;
}
async function setPanelRow(gid, channelId, messageId) {
  await ensureTables();
  await db.q(`INSERT INTO music_request_panel(guild_id,bot_role,channel_id,message_id,updated_at) VALUES($1,$2,$3,$4,NOW())
              ON CONFLICT (guild_id, bot_role) DO UPDATE SET channel_id=EXCLUDED.channel_id, message_id=EXCLUDED.message_id, updated_at=NOW()`,
  [gid, myRole(), channelId, messageId]);
}
async function clearPanelRow(gid) {
  await ensureTables();
  await db.q('DELETE FROM music_request_panel WHERE guild_id=$1 AND bot_role=$2', [gid, myRole()]).catch(() => {});
}

// ---------- التهيئة ----------
function init(client) {
  ensureTables();
  // حفظ دوري للمواضع (كل 20 ثانية) لكل الجلسات الشغالة
  setInterval(() => {
    try {
      for (const g of client.guilds.cache.values()) {
        const q = useQueue(g.id);
        if (q?.currentTrack) scheduleSave(g.id, 10);
      }
    } catch { /* ignore */ }
  }, 20000).unref?.();
  // Events.ClientReady بدل 'ready' الحرفية: الاسم اتغيّر لـclientReady في discord.js الحديثة
  // (تحذير إهمال)، والثابت بيحلّ للاسم الصح حسب الإصدار المركّب.
  client.once(Events.ClientReady, () => { setTimeout(() => resumeAll(client).catch(() => {}), 3000).unref?.(); });
}

module.exports = {
  init, ensureTables, migrateMusicTables, migrateSql, MUSIC_TABLES, myRole,
  save, scheduleSave, clearSession, loadAllSessions,
  ensureOwner, isDJ, isAdmin, canControl, sessionOwnerId, DJ_DENY_MSG,
  requestSkip, resetVotes, listenerCount, applyFilter, rebuildQueue,
  autoplayNext, resumeAll, getPanelRow, setPanelRow, clearPanelRow,
};
