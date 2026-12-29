// 🎥 خدمة الستريم (BotRix-style) — جانب البوت: حضور شات Kick/YouTube،
// نقاط مشاهدة + ليفلات، أوفرلاي إيفنتس، طلبات أغاني، توقعات، طابور مشاهدين، TTS.
// الإعداد من الداشبورد في جدول stream_config (نفس الجداول اللي الداشبورد بيبني عليها).
//
// حدود صادقة (رسمي بس، من غير سكرابينج شات):
// - Kick: الـ API الرسمي (api.kick.com) بـ OAuth client-credentials
//   (KICK_CLIENT_ID/KICK_CLIENT_SECRET) بيجيب حالة اللايف. إرسال رسايل الشات
//   بيطلب توكن مستخدم للبرودكاستر نفسه (KICK_ACCESS_TOKEN) — من غيره قراءة بس.
//   قراءة شات Kick مش متاحة رسميًا بالبولينج (ويبهوكس/Pusher بس) فمش منفذة:
//   أوامر الشات بتشتغل من ديسكورد ويوتيوب. من غير مفاتيح رسمية بنرجع لفحص
//   اللايف الموجود أصلًا في تنبيهات المنصات (kick.com/api/v2 — غير رسمي،
//   ممكن Cloudflare يحجبه) عشان الخدمة تشتغل من غير أي مفاتيح.
// - YouTube: YOUTUBE_API_KEY (Data API v3) لكشف اللايف وقراءة الشات
//   (liveChatMessages) بفاصل >= 60 ثانية ووقت اللايف بس احترامًا للكوتا.
//   النشر في الشات بيطلب OAuth للبرودكاستر (YOUTUBE_ACCESS_TOKEN) — من غيره
//   الردود بتروح لروم ديسكورد المضبوط. حذف رسايل الشات المخالفة بيتحاول بس
//   لو التوكن موجود، وغير كده بتتبلّغ في روم ديسكورد (flag).
// - كشف الفولو الجديد مش متاح من غير ويبهوكس المنصات — !followage بيحسب من
//   أول مرة شفنا المشاهد في الشات (first_seen) مش من تاريخ الفولو الحقيقي.
// - كل حاجة اختيارية: من غير env الخدمة بتشتغل بأوامر ديسكورد بس، ومفيش كراش.
'use strict';
const db = require('./db');
const access = require('./access');
const core = require('./streamCore');
const { parseKickChannel, kickSlug } = require('./alertsParse');
const { findBanned } = require('./arabicFilter');
const { resolvePublic } = require('./safeFetch');

const ACTIVE_WINDOW_MS = 10 * 60000; // نشط في الشات آخر 10 دقايق = يستحق نقاط الدقيقة
const cfgCache = new Map(); // guild_id -> { v, t } (نفس نمط كاش الإعدادات 30 ثانية)
const active = new Map(); // guild_id -> Map key(platform:username) -> { platform, username, discordId, at }
const ttsLast = new Map(); // guild:user -> ts
const cmdLast = new Map(); // rate limit خفيف لأوامر ديسكورد
let tablesReady = null;

// ---------- الجداول (نفس مواصفة الداشبورد المشتركة) ----------
async function ensureTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS stream_config(
        guild_id TEXT PRIMARY KEY, enabled BOOL DEFAULT false, kick_channel TEXT,
        youtube_channel_id TEXT, discord_channel_id TEXT, points_per_min INT DEFAULT 10,
        role_rewards JSONB DEFAULT '[]', overlay_token TEXT, tts_enabled BOOL DEFAULT false,
        songs_enabled BOOL DEFAULT true, updated_at TIMESTAMPTZ)`);
      await db.q(`CREATE TABLE IF NOT EXISTS stream_viewers(
        guild_id TEXT, platform TEXT, username TEXT, discord_id TEXT,
        points BIGINT DEFAULT 0, watch_minutes BIGINT DEFAULT 0, level INT DEFAULT 1,
        first_seen TIMESTAMPTZ, last_seen TIMESTAMPTZ,
        PRIMARY KEY(guild_id, platform, username))`);
      await db.q(`CREATE TABLE IF NOT EXISTS stream_events(
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, type TEXT, username TEXT, message TEXT,
        created_at TIMESTAMPTZ DEFAULT now())`);
      await db.q(`CREATE TABLE IF NOT EXISTS song_queue(
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, title TEXT, url TEXT, requested_by TEXT,
        status TEXT DEFAULT 'pending', created_at TIMESTAMPTZ DEFAULT now())`);
      await db.q(`CREATE TABLE IF NOT EXISTS predictions(
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, title TEXT, options JSONB,
        status TEXT DEFAULT 'open', winner INT, created_at TIMESTAMPTZ DEFAULT now(),
        closes_at TIMESTAMPTZ)`);
      // انحراف مقصود عن المواصفة: paid عشان البولر ميصرفش التوقع مرتين
      await db.q(`ALTER TABLE predictions ADD COLUMN IF NOT EXISTS paid BOOL DEFAULT false`);
      await db.q(`CREATE TABLE IF NOT EXISTS prediction_bets(
        prediction_id BIGINT, guild_id TEXT, discord_id TEXT, option_idx INT, points BIGINT,
        PRIMARY KEY(prediction_id, discord_id))`);
      await db.q(`CREATE TABLE IF NOT EXISTS viewer_queue(
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, username TEXT, discord_id TEXT,
        status TEXT DEFAULT 'waiting', created_at TIMESTAMPTZ DEFAULT now())`);
      await db.q(`CREATE TABLE IF NOT EXISTS stream_sessions(
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, platform TEXT, title TEXT,
        started_at TIMESTAMPTZ DEFAULT now(), ended_at TIMESTAMPTZ)`);
      await db.q(`CREATE INDEX IF NOT EXISTS stream_events_guild_idx ON stream_events(guild_id, id DESC)`).catch(() => {});
      await db.q(`CREATE INDEX IF NOT EXISTS stream_viewers_discord_idx ON stream_viewers(guild_id, discord_id)`).catch(() => {});
    })().catch((e) => { tablesReady = null; throw e; });
  }
  return tablesReady;
}

async function getConfig(gid) {
  const c = cfgCache.get(gid);
  if (c && Date.now() - c.t < 300000) return c.v; // تخفيض Neon: كاش 5 دقايق
  await ensureTables();
  const { rows } = await db.q('SELECT * FROM stream_config WHERE guild_id=$1', [gid]);
  const v = rows[0] || null;
  cfgCache.set(gid, { v, t: Date.now() });
  return v;
}
let enabledCache = { t: 0, v: null };
async function enabledConfigs() {
  // تخفيض Neon: كاش 5 دقايق — تفعيل/تعطيل الستريم من الداشبورد يظهر خلال 5 دقايق بالكتير
  if (enabledCache.v && Date.now() - enabledCache.t < 300000) return enabledCache.v;
  await ensureTables();
  const { rows } = await db.q('SELECT * FROM stream_config WHERE enabled=true');
  enabledCache = { t: Date.now(), v: rows };
  return rows;
}

async function addEvent(gid, type, username, message) {
  try {
    await db.q('INSERT INTO stream_events(guild_id,type,username,message) VALUES($1,$2,$3,$4)',
      [gid, type, username || null, message ? String(message).slice(0, 500) : null]);
    return true;
  } catch { return false; }
}
async function bannedWords(gid) { // بترمي لو القراءة فشلت — السياسة المجهولة مش سياسة فاضية
  const { rows } = await db.q('SELECT automod_words FROM guild_settings WHERE guild_id=$1', [gid]);
  return String(rows[0]?.automod_words || '').split(/[\s,،]+/).filter(Boolean);
}

// ---------- المشاهدين والنقاط ----------
async function touchViewer(gid, platform, username, discordId) {
  // مفتاح ثابت: صفوف ديسكورد بتتخزن برقم الحساب مش اليوزرنيم (قابل للتغيير وإعادة الاستخدام)
  const name = platform === 'discord' && discordId ? String(discordId)
    : String(username || '').trim().slice(0, 80);
  if (!name) return null;
  const { rows } = await db.q(
    `INSERT INTO stream_viewers(guild_id,platform,username,discord_id,first_seen,last_seen)
     VALUES($1,$2,$3,$4,now(),now())
     ON CONFLICT(guild_id,platform,username) DO UPDATE SET last_seen=now(),
       discord_id=COALESCE(stream_viewers.discord_id, EXCLUDED.discord_id)
     RETURNING *`, [gid, platform, name, discordId || null]);
  let m = active.get(gid);
  if (!m) { m = new Map(); active.set(gid, m); }
  m.set(`${platform}:${name.toLowerCase()}`, { platform, username: name, discordId: discordId || rows[0]?.discord_id || null, at: Date.now() });
  return rows[0];
}
async function viewerByDiscord(gid, discordId) {
  const { rows } = await db.q(
    `SELECT * FROM stream_viewers WHERE guild_id=$1 AND discord_id=$2
     ORDER BY (platform='discord') DESC, points DESC LIMIT 1`, [gid, discordId]);
  return rows[0] || null;
}

// منح رتبة مكافأة الليفل — عبر حارس الرتب الخطرة نفسه (access.guardRoleGrant)
async function grantLevelRole(client, cfg, viewer, level) {
  if (!client || !viewer?.discord_id) return;
  // صيغ مرنة من الداشبورد: [{level, role_id|roleId|role}] أو {level: roleId}
  const raw = cfg.role_rewards;
  const rewards = Array.isArray(raw) ? raw
    : raw && typeof raw === 'object' ? Object.entries(raw).map(([level, role_id]) => ({ level, role_id })) : [];
  const hit = rewards.find((r) => Number(r?.level) === level && (r?.role_id || r?.roleId || r?.role));
  if (!hit) return;
  hit.role_id = hit.role_id || hit.roleId || hit.role;
  const guild = client.guilds.cache.get(cfg.guild_id);
  if (!guild) return;
  if (!access.guardRoleGrant(guild, String(hit.role_id), 'stream level reward')) return;
  const member = await guild.members.fetch(viewer.discord_id).catch(() => null);
  if (member) await member.roles.add(String(hit.role_id)).catch(() => {});
}

// دقيقة مشاهدة: نقاط + دقيقة لكل نشط في الشات آخر 10 دقايق + اللي في طابور الانتظار
async function awardMinute(client, cfg) {
  const per = Math.max(0, Number(cfg.points_per_min) || 0);
  const now = Date.now();
  const targets = new Map(); // key -> {platform, username, discordId}
  for (const [k, v] of active.get(cfg.guild_id) || []) {
    if (now - v.at <= ACTIVE_WINDOW_MS) targets.set(k, v);
    else active.get(cfg.guild_id).delete(k);
  }
  const { rows: waiting } = await db.q(
    `SELECT DISTINCT ON (discord_id) username, discord_id FROM viewer_queue
     WHERE guild_id=$1 AND status='waiting' AND discord_id IS NOT NULL`, [cfg.guild_id]);
  for (const w of waiting) {
    const k = `discord:${w.discord_id}`;
    if (![...targets.values()].some((t) => t.discordId === w.discord_id)) {
      targets.set(k, { platform: 'discord', username: w.discord_id, discordId: w.discord_id });
    }
  }
  for (const t of targets.values()) {
    const { rows } = await db.q(
      `INSERT INTO stream_viewers(guild_id,platform,username,discord_id,points,watch_minutes,level,first_seen,last_seen)
       VALUES($1,$2,$3,$4,$5,1,$6,now(),now())
       ON CONFLICT(guild_id,platform,username) DO UPDATE SET
         points=stream_viewers.points+EXCLUDED.points,
         watch_minutes=stream_viewers.watch_minutes+1, last_seen=now(),
         discord_id=COALESCE(stream_viewers.discord_id, EXCLUDED.discord_id)
       RETURNING *`, [cfg.guild_id, t.platform, t.username, t.discordId || null, per, core.levelForPoints(per)]);
    const v = rows[0];
    if (!v) continue;
    const lvl = core.levelForPoints(Number(v.points));
    if (lvl > Number(v.level)) {
      await db.q('UPDATE stream_viewers SET level=$4 WHERE guild_id=$1 AND platform=$2 AND username=$3',
        [cfg.guild_id, t.platform, t.username, lvl]);
      await addEvent(cfg.guild_id, 'level_up', t.username, `وصل ليفل ${lvl} 🎉`);
      await grantLevelRole(client, cfg, v, lvl).catch(() => {});
    }
  }
  return targets.size;
}

// ---------- الجلسات (لايف/أوفلاين) ----------
async function openSession(cfg) {
  const { rows } = await db.q(
    `SELECT * FROM stream_sessions WHERE guild_id=$1 AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1`, [cfg.guild_id]);
  return rows[0] || null;
}
async function setLive(cfg, platform, live, title) {
  const { rows } = await db.q(
    `SELECT * FROM stream_sessions WHERE guild_id=$1 AND platform=$2 AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1`,
    [cfg.guild_id, platform]);
  const open = rows[0];
  if (live && !open) {
    await db.q('INSERT INTO stream_sessions(guild_id,platform,title) VALUES($1,$2,$3)', [cfg.guild_id, platform, title || null]);
    await addEvent(cfg.guild_id, 'live_start', platform, title || 'بدأ البث 🔴');
    return 'started';
  }
  if (!live && open) {
    await db.q('UPDATE stream_sessions SET ended_at=now() WHERE id=$1', [open.id]);
    await addEvent(cfg.guild_id, 'live_end', platform, 'انتهى البث');
    return 'ended';
  }
  return null;
}

// ---------- Kick (رسمي اختياري + فحص الموجود) ----------
let kickToken = null;
async function kickOfficial(slug) {
  const id = process.env.KICK_CLIENT_ID, secret = process.env.KICK_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (!kickToken || kickToken.expiresAt < Date.now() + 60000) {
    const r = await fetch('https://id.kick.com/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`Kick OAuth HTTP ${r.status}`);
    const j = await r.json();
    if (!j.access_token) throw new Error('Kick OAuth: رد من غير توكن');
    kickToken = { value: j.access_token, expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  }
  const r = await fetch(`https://api.kick.com/public/v1/channels?slug=${encodeURIComponent(slug)}`, {
    headers: { Authorization: `Bearer ${kickToken.value}` }, signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Kick API HTTP ${r.status}`);
  const j = await r.json();
  const ch = Array.isArray(j?.data) ? j.data[0] : j?.data;
  if (!ch) return { live: false, title: '', broadcasterId: null };
  const stream = ch.stream || {};
  return {
    live: !!(stream.is_live ?? ch.is_live ?? stream.isLive),
    title: String(ch.stream_title || stream.title || ''),
    broadcasterId: ch.broadcaster_user_id || ch.user_id || null,
  };
}
async function kickLive(cfg) {
  const slug = kickSlug(cfg.kick_channel || '');
  if (!slug) return null;
  try {
    const official = await kickOfficial(slug);
    if (official) return official;
  } catch (e) { console.error('[stream] kick official', e.message); }
  // من غير مفاتيح رسمية: نفس فحص تنبيهات المنصات الحالي (غير رسمي، أفضل جهد)
  const r = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Kick HTTP ${r.status}`);
  const ch = parseKickChannel(await r.json());
  return { live: !!ch?.live, title: ch?.live?.title || '', broadcasterId: null };
}
// إرسال لشات Kick: بس لو توكن البرودكاستر موجود (رسمي) — غير كده no-op صامت
async function kickSend(broadcasterId, content) {
  const token = process.env.KICK_ACCESS_TOKEN;
  if (!token || !broadcasterId) return false;
  const r = await fetch('https://api.kick.com/public/v1/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ broadcaster_user_id: broadcasterId, content: String(content).slice(0, 500), type: 'user' }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  return !!r?.ok;
}

// ---------- YouTube (رسمي، كوتا-واعي) ----------
const ytState = new Map(); // guild_id -> { liveChatId, pageToken, nextPollAt, uploadsId }
async function ytGet(path, params) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return null;
  const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('key', key);
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`YouTube ${path} HTTP ${r.status}`);
  return r.json();
}
// كشف اللايف من غير search.list الغالية (100 وحدة): uploads playlist + videos.list
// (~3 وحدات/فحص) وبندور على فيديو liveStreamingDetails شغال دلوقتي.
async function youtubeLive(cfg) {
  if (!process.env.YOUTUBE_API_KEY || !cfg.youtube_channel_id) return null;
  let st = ytState.get(cfg.guild_id) || {};
  if (st.channelId !== cfg.youtube_channel_id) st = { channelId: cfg.youtube_channel_id }; // قناة اتغيرت: ارمي الحالة القديمة
  if (!st.uploadsId) {
    const j = await ytGet('channels', { part: 'contentDetails', id: cfg.youtube_channel_id });
    st.uploadsId = j?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads || null;
    if (!st.uploadsId) return { live: false, title: '' };
  }
  const pl = await ytGet('playlistItems', { part: 'contentDetails', playlistId: st.uploadsId, maxResults: '5' });
  const ids = (pl?.items || []).map((i) => i.contentDetails?.videoId).filter(Boolean);
  if (!ids.length) return { live: false, title: '' };
  const vids = await ytGet('videos', { part: 'snippet,liveStreamingDetails', id: ids.join(',') });
  for (const v of vids?.items || []) {
    const d = v.liveStreamingDetails;
    if (d?.actualStartTime && !d.actualEndTime && d.activeLiveChatId) {
      st.liveChatId = d.activeLiveChatId;
      ytState.set(cfg.guild_id, st);
      return { live: true, title: v.snippet?.title || '', liveChatId: d.activeLiveChatId };
    }
  }
  st.liveChatId = null; st.pageToken = null;
  ytState.set(cfg.guild_id, st);
  return { live: false, title: '' };
}
async function youtubeSend(liveChatId, text) {
  const token = process.env.YOUTUBE_ACCESS_TOKEN;
  if (!token || !liveChatId) return false;
  const r = await fetch('https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ snippet: { liveChatId, type: 'textMessageEvent', textMessageDetails: { messageText: String(text).slice(0, 200) } } }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  return !!r?.ok;
}
async function youtubeDelete(messageId) {
  const token = process.env.YOUTUBE_ACCESS_TOKEN;
  if (!token || !messageId) return false;
  const r = await fetch(`https://www.googleapis.com/youtube/v3/liveChat/messages?id=${encodeURIComponent(messageId)}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  return !!r?.ok;
}

// ---------- أوامر مشتركة (ديسكورد + شات يوتيوب) ----------
// ctx: { guildId, platform, username, discordId, cfg } — بيرجع نص الرد أو null
async function handleCommand(ctx, parsed) {
  const { cfg } = ctx;
  const gid = cfg.guild_id;
  const viewer = ctx.discordId
    ? (await viewerByDiscord(gid, ctx.discordId)) || await touchViewer(gid, ctx.platform, ctx.username, ctx.discordId)
    : await touchViewer(gid, ctx.platform, ctx.username, null);
  switch (parsed.cmd) {
    case 'points': {
      const pts = Number(viewer?.points || 0);
      const lvl = core.levelForPoints(pts);
      return `⭐ ${ctx.username}: ${pts} نقطة | ليفل ${lvl} (باقي ${Math.max(0, core.pointsForLevel(lvl + 1) - pts)} على الليفل الجاي)`;
    }
    case 'watchtime':
      return `⏱️ ${ctx.username}: وقت المشاهدة ${core.fmtMinutes(Number(viewer?.watch_minutes || 0))}`;
    case 'followage': {
      if (!viewer?.first_seen) return `📅 ${ctx.username}: دي أول مرة نشوفك هنا!`;
      const days = Math.floor((Date.now() - new Date(viewer.first_seen).getTime()) / 864e5);
      return `📅 ${ctx.username}: معانا من ${days} يوم (من أول ظهور في الشات)`;
    }
    case 'uptime': {
      const s = await openSession(cfg);
      return s ? `🔴 البث شغال من ${core.fmtUptime(s.started_at)} على ${s.platform}${s.title ? ` — ${s.title}` : ''}`
        : '⚫ مفيش بث شغال دلوقتي';
    }
    case 'queue': {
      const { rows } = await db.q(
        `SELECT id FROM viewer_queue WHERE guild_id=$1 AND status='waiting'
         AND (($2::text IS NOT NULL AND discord_id=$2) OR username=$3) LIMIT 1`,
        [gid, ctx.discordId || null, ctx.username]);
      if (rows.length) return `🎮 ${ctx.username}: انت أصلًا في الطابور`;
      await db.q('INSERT INTO viewer_queue(guild_id,username,discord_id) VALUES($1,$2,$3)',
        [gid, ctx.username, ctx.discordId || null]);
      await addEvent(gid, 'queue_join', ctx.username, 'انضم لطابور المشاهدين 🎮');
      const { rows: c } = await db.q(
        `SELECT count(*)::int AS n FROM viewer_queue WHERE guild_id=$1 AND status='waiting'`, [gid]);
      return `🎮 ${ctx.username}: دخلت الطابور (رقم ${c[0].n})`;
    }
    case 'song': {
      if (cfg.songs_enabled === false) return '🎵 طلبات الأغاني مقفولة حاليًا';
      const arg = parsed.args;
      if (!arg) return '🎵 اكتب اسم الأغنية أو اللينك: !song <اسم/لينك>';
      let url = null; let title = arg.slice(0, 200);
      const urlMatch = /https?:\/\/\S+/i.exec(arg);
      if (urlMatch) {
        const check = core.checkSongUrl(urlMatch[0]);
        if (!check.ok) return '❌ اللينك ده مش مقبول';
        // SSRF guard: تحقق إن الهوست بيحلّل لـ IP عام (نفس safeFetch) — من غير جلب الرابط
        await resolvePublic(check.hostname).catch(() => { throw new Error('blocked-host'); });
        url = check.url;
        title = arg.replace(urlMatch[0], '').trim().slice(0, 200) || check.hostname;
      }
      await db.q('INSERT INTO song_queue(guild_id,title,url,requested_by) VALUES($1,$2,$3,$4)',
        [gid, title, url, ctx.username]);
      await addEvent(gid, 'song_added', ctx.username, title);
      return `🎵 اتضافت للقائمة: ${title}`;
    }
    case 'songs': {
      const { rows } = await db.q(
        `SELECT title, requested_by FROM song_queue WHERE guild_id=$1 AND status='pending' ORDER BY id LIMIT 10`, [gid]);
      if (!rows.length) return '🎵 قائمة الأغاني فاضية';
      return '🎵 اللي جاي:\n' + rows.map((r, i) => `${i + 1}. ${r.title} (${r.requested_by})`).join('\n');
    }
    case 'predict': {
      if (!ctx.discordId) return '🎯 الرهان محتاج حساب ديسكورد مرتبط (اكتب !predict من روم ديسكورد)';
      const m = /^(\d+)\s+(\d+)$/.exec(parsed.args);
      if (!m) return '🎯 الاستخدام: !predict <رقم الاختيار> <النقاط>';
      const optionIdx = Number(m[1]) - 1; // للمستخدم 1-based
      const amount = Number(m[2]);
      if (amount <= 0) return '❌ النقاط لازم تكون أكبر من صفر';
      return placeBet(cfg, ctx, optionIdx, amount);
    }
    case 'tts': {
      if (!cfg.tts_enabled) return '🔊 الـ TTS مقفول حاليًا';
      const key = `${gid}:${ctx.discordId || ctx.username}`;
      if (Date.now() - (ttsLast.get(key) || 0) < 30000) return '🔊 استنى شوية قبل طلب TTS تاني';
      const ok = core.ttsTextOk(parsed.args);
      if (!ok.ok) return ok.reason === 'long' ? '🔊 النص طويل (200 حرف max)' : '🔊 النص ده مش مقبول';
      let banned;
      try { banned = await bannedWords(gid); } catch { return '🔊 مش قادر أتحقق من النص دلوقتي، جرّب كمان شوية'; }
      if (banned.length && findBanned(ok.text, banned)) return '🔊 النص فيه كلمة محظورة';
      if (!(await addEvent(gid, 'tts', ctx.username, ok.text))) return '🔊 الطلب متسجلش، جرّب تاني';
      ttsLast.set(key, Date.now());
      return `🔊 اتبعت للأوفرلاي: ${ok.text}`;
    }
    case 'link':
      return '🔗 اربط حسابك من الداشبورد عشان نقاط الشات توصلك على ديسكورد';
    default:
      return null;
  }
}

// رهان توقع: خصم ذري (مفيش رصيد سالب) + تسجيل الرهان في ترانزاكشن واحدة
async function placeBet(cfg, ctx, optionIdx, amount) {
  try {
    return await db.withTransaction(async (client) => {
      const { rows: preds } = await client.query(
        `SELECT * FROM predictions WHERE guild_id=$1 AND status='open'
         AND (closes_at IS NULL OR closes_at > now()) ORDER BY id DESC LIMIT 1 FOR UPDATE`, [cfg.guild_id]);
      const pred = preds[0];
      if (!pred) return '🎯 مفيش توقع مفتوح دلوقتي';
      const options = (Array.isArray(pred.options) ? pred.options : []).map((o) => (o && typeof o === 'object' ? String(o.label || o.text || o.name || '') : String(o)));
      if (optionIdx < 0 || optionIdx >= options.length) {
        return `🎯 اختار رقم من 1 لـ ${options.length}: ${options.map((o, i) => `${i + 1}) ${o}`).join(' | ')}`;
      }
      const { rows: mine } = await client.query(
        'SELECT 1 FROM prediction_bets WHERE prediction_id=$1 AND discord_id=$2', [pred.id, ctx.discordId]);
      if (mine.length) return '🎯 انت راهنت أصلًا في التوقع ده';
      const { rows: debited } = await client.query(
        `UPDATE stream_viewers SET points=points-$3
         WHERE guild_id=$1 AND discord_id=$2 AND points>=$3
         AND (platform,username)=(SELECT platform,username FROM stream_viewers
           WHERE guild_id=$1 AND discord_id=$2 ORDER BY (platform='discord') DESC, points DESC LIMIT 1)
         RETURNING points`, [cfg.guild_id, ctx.discordId, amount]);
      if (!debited.length) return '❌ نقاطك مش كفاية للرهان ده';
      await client.query(
        'INSERT INTO prediction_bets(prediction_id,guild_id,discord_id,option_idx,points) VALUES($1,$2,$3,$4,$5)',
        [pred.id, cfg.guild_id, ctx.discordId, optionIdx, amount]);
      return `🎯 راهنت ${amount} نقطة على «${options[optionIdx]}» — باقي معاك ${debited[0].points}`;
    });
  } catch (e) {
    console.error('[stream] bet', e.message);
    return '❌ حصل خطأ، جرّب تاني';
  }
}

// صرف التوقعات المقفولة من الداشبورد (status=closed + winner) — pool split ذري
async function payoutClosedPredictions() {
  await ensureTables();
  const { rows: preds } = await db.q(
    `SELECT id, guild_id FROM predictions WHERE status='closed' AND COALESCE(paid,false)=false ORDER BY id LIMIT 20`);
  for (const p of preds) {
    await db.withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM predictions WHERE id=$1 AND status='closed' AND COALESCE(paid,false)=false FOR UPDATE`, [p.id]);
      const pred = rows[0];
      if (!pred) return; // اتصرف في نفس الوقت من مكان تاني
      const { rows: bets } = await client.query(
        'SELECT discord_id, option_idx, points FROM prediction_bets WHERE prediction_id=$1', [p.id]);
      const shares = core.payoutShares(bets, pred.winner);
      for (const [discordId, amount] of shares) {
        const { rows: upd } = await client.query(
          `UPDATE stream_viewers SET points=points+$3 WHERE guild_id=$1 AND discord_id=$2
           AND (platform,username)=(SELECT platform,username FROM stream_viewers
             WHERE guild_id=$1 AND discord_id=$2 ORDER BY (platform='discord') DESC, points DESC LIMIT 1)
           RETURNING username`, [pred.guild_id, discordId, amount]);
        if (!upd.length) {
          await client.query(
            `INSERT INTO stream_viewers(guild_id,platform,username,discord_id,points,level,first_seen,last_seen)
             VALUES($1,'discord',$2,$2,$3,$4,now(),now())
             ON CONFLICT(guild_id,platform,username) DO UPDATE SET points=stream_viewers.points+EXCLUDED.points`,
            [pred.guild_id, discordId, amount, core.levelForPoints(amount)]);
        }
      }
      await client.query('UPDATE predictions SET paid=true WHERE id=$1', [p.id]);
      const options = (Array.isArray(pred.options) ? pred.options : []).map((o) => (o && typeof o === 'object' ? String(o.label || o.text || o.name || '') : String(o)));
      const label = pred.winner != null && options[pred.winner] != null ? options[pred.winner] : 'استرداد';
      await client.query('INSERT INTO stream_events(guild_id,type,username,message) VALUES($1,$2,$3,$4)',
        [pred.guild_id, 'prediction_closed', null, `prediction:${p.id} انتهى التوقع «${pred.title || ''}» — ${label}`]);
    }).catch((e) => console.error('[stream] payout', p.id, e.message));
  }
  // إيفنت فتح التوقع للأوفرلاي (الداشبورد بيفتح، البوت بيعلن مرة واحدة)
  const { rows: open } = await db.q(
    `SELECT p.id, p.guild_id, p.title FROM predictions p WHERE p.status='open'
     AND NOT EXISTS (SELECT 1 FROM stream_events e WHERE e.guild_id=p.guild_id
       AND e.type='prediction_opened' AND e.message LIKE 'prediction:' || p.id || ' %')
     ORDER BY p.id LIMIT 20`);
  for (const p of open) {
    await addEvent(p.guild_id, 'prediction_opened', null, `prediction:${p.id} توقع جديد: ${p.title || ''} 🎯`);
  }
}

// ---------- شات يوتيوب: قراءة + أوامر + فلاج مخالفات ----------
async function pollYoutubeChat(client, cfg) {
  const st = ytState.get(cfg.guild_id);
  if (st && st.channelId !== cfg.youtube_channel_id) { ytState.delete(cfg.guild_id); return; }
  if (!st?.liveChatId || Date.now() < (st.nextPollAt || 0)) return;
  const params = { liveChatId: st.liveChatId, part: 'snippet,authorDetails', maxResults: '200' };
  if (st.pageToken) params.pageToken = st.pageToken;
  const j = await ytGet('liveChat/messages', params);
  if (!j) return;
  st.pageToken = j.nextPageToken || st.pageToken;
  // كوتا-واعي: 60 ثانية على الأقل، أو اللي يوتيوب بيقترحه لو أكبر
  st.nextPollAt = Date.now() + Math.max(60000, Number(j.pollingIntervalMillis) || 0);
  ytState.set(cfg.guild_id, st);
  let banned;
  try { banned = await bannedWords(cfg.guild_id); } catch { return; } // سياسة مجهولة: منعالجش الدفعة
  for (const item of j.items || []) {
    const text = item.snippet?.displayMessage || '';
    const username = item.authorDetails?.displayName || 'viewer';
    if (!text) continue;
    await touchViewer(cfg.guild_id, 'youtube', username, null).catch(() => {});
    if (banned.length && findBanned(text, banned)) {
      // حذف رسمي بس لو توكن البرودكاستر موجود — غير كده فلاج في روم ديسكورد
      const deleted = await youtubeDelete(item.id);
      await flagToDiscord(client, cfg, `🚩 شات يوتيوب: ${username}: «${text.slice(0, 200)}»${deleted ? ' (اتحذفت)' : ' (محتاجة مراجعة — مفيش توكن حذف)'}`);
      continue;
    }
    const parsed = core.parseStreamCommand(text);
    if (!parsed || !['points', 'uptime', 'queue', 'song', 'songs', 'watchtime', 'followage'].includes(parsed.cmd)) continue;
    const reply = await handleCommand(
      { cfg, platform: 'youtube', username, discordId: null }, parsed).catch((e) => { console.error('[stream] yt cmd', e.message); return null; });
    if (reply && !(await youtubeSend(st.liveChatId, reply))) {
      await flagToDiscord(client, cfg, reply); // من غير توكن نشر: الرد بيروح ديسكورد
    }
  }
}
async function flagToDiscord(client, cfg, text) {
  if (!client || !cfg.discord_channel_id) return;
  const ch = client.channels.cache.get(cfg.discord_channel_id);
  if (ch?.isTextBased()) await ch.send({ content: String(text).slice(0, 1900), allowedMentions: { parse: [] } }).catch(() => {});
}

// ---------- البولرز ----------
async function tickLive(client) {
  for (const cfg of await enabledConfigs()) {
    await db.q(`UPDATE stream_sessions SET ended_at=now() WHERE guild_id=$1 AND ended_at IS NULL AND started_at < now() - interval '24 hours'`, [cfg.guild_id]).catch(() => {});
    if (!cfg.kick_channel) await setLive(cfg, 'kick', false).catch(() => {});
    if (!cfg.youtube_channel_id) await setLive(cfg, 'youtube', false).catch(() => {});
    if (cfg.kick_channel) {
      await kickLive(cfg).then((r) => r && setLive(cfg, 'kick', r.live, r.title))
        .catch((e) => console.error('[stream] kick', cfg.guild_id, e.message));
    }
    if (cfg.youtube_channel_id && process.env.YOUTUBE_API_KEY) {
      await youtubeLive(cfg).then((r) => r && setLive(cfg, 'youtube', r.live, r.title))
        .catch((e) => console.error('[stream] youtube', cfg.guild_id, e.message));
      await pollYoutubeChat(client, cfg).catch((e) => console.error('[stream] yt chat', cfg.guild_id, e.message));
    }
  }
}
async function tickMinute(client) {
  const cfgs = await enabledConfigs();
  for (const cfg of cfgs) {
    if (await openSession(cfg)) await awardMinute(client, cfg).catch((e) => console.error('[stream] award', e.message));
  }
  // مفيش سيرفرات مفعّلة الستريم: منضربش استعلامات صرف التوقعات على الفاضي
  if (cfgs.length) await payoutClosedPredictions().catch((e) => console.error('[stream] payout tick', e.message));
}
let started = false;
function start(client) {
  if (started) return;
  started = true;
  ensureTables().catch((e) => console.error('[stream] tables', e.message));
  const live = () => tickLive(client).catch((e) => console.error('[stream] live tick', e.message));
  const minute = () => tickMinute(client).catch((e) => console.error('[stream] minute tick', e.message));
  setTimeout(live, 20000).unref();
  setInterval(live, 60000).unref(); // كشف لايف + شات يوتيوب (الشات نفسه >=60s من جوه)
  setInterval(minute, 60000).unref(); // نقاط الدقيقة + صرف التوقعات
}

// ---------- أوامر ديسكورد (بريفكس، في الروم المضبوط) ----------
async function handleDiscordMessage(msg) {
  if (!msg.guild || msg.author.bot || !msg.content?.startsWith('!')) return false;
  const parsed = core.parseStreamCommand(msg.content);
  if (!parsed) return false;
  const cfg = await getConfig(msg.guild.id).catch(() => null);
  if (!cfg?.enabled) return false; // الخدمة مقفولة في السيرفر ده: سيب الرسالة لباقي البوت
  if (!cfg.discord_channel_id || msg.channelId !== cfg.discord_channel_id) return false; // fail-closed: لازم روم مضبوط
  const key = `${msg.guild.id}:${msg.author.id}`;
  if (Date.now() - (cmdLast.get(key) || 0) < 2000) return true;
  cmdLast.set(key, Date.now());
  await touchViewer(msg.guild.id, 'discord', msg.author.username, msg.author.id).catch(() => {});
  let reply;
  try {
    reply = await handleCommand(
      { cfg, platform: 'discord', username: msg.author.username, discordId: msg.author.id }, parsed);
  } catch (e) {
    reply = e.message === 'blocked-host' ? '❌ اللينك ده مش مقبول' : null;
    if (!reply) console.error('[stream] discord cmd', e.message);
  }
  if (reply) await msg.reply({ content: reply.slice(0, 1900), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
  return true;
}

// إبطال كاش إعدادات الستريم عند وصول megz_config من الداشبورد
function invalidateConfig(gid) {
  if (gid) cfgCache.delete(String(gid));
  else cfgCache.clear();
}

module.exports = {
  start, handleDiscordMessage, ensureTables, getConfig, touchViewer, awardMinute, invalidateConfig,
  setLive, openSession, payoutClosedPredictions, handleCommand, kickSend, youtubeSend,
  _test: { tickLive, tickMinute },
};
