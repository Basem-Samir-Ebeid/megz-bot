// MeGz: إذاعة القرآن الكريم — بث مستمر للمصحف كامل (سورة ورا سورة) في روم صوتية مخصصة.
// البث من mp3quran CDN (بيانات القرّاء في quranData.js)، وآخر سورة بتتحفظ في جدول quran_radio_state.
// الإذاعة بتفسح الطريق للموسيقى: لو نظام الموسيقى اشتغل في السيرفر، الإذاعة بتخرج وبترجع لوحدها لما الموسيقى تخلص.
const { Readable } = require('stream');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const { RECITERS, reciterOf, urlFor, surahName } = require('./quranData');

const V = () => require('discord-voip');

// ===== حالة كل سيرفر =====
const states = new Map(); // gid -> st
function newState(gid) {
  return {
    gid, conn: null, player: null,
    surah: 1, surahLoaded: false, reciter: 'alafasy', channelId: null, volume: 80, loop: true,
    active: false,       // نية التشغيل: الإذاعة شغالة أو المفروض تشتغل
    manualStop: false,   // إيقاف صريح بـ /quran stop — التيك بيحترمه لحد /quran play
    finishedKhatma: false, // ختمنا المصحف و loop مقفول: منرجعش نشتغل تلقائيًا
    yielded: false,      // خارجة مؤقتًا عشان الموسيقى
    guard: false,        // تجاهُل Idle الناتج عن إيقاف/تبديل مقصود
    busy: false, retries: 0, failChain: 0, retryAfter: 0,
  };
}
function stateOf(gid) {
  let st = states.get(gid);
  if (!st) { st = newState(gid); states.set(gid, st); }
  return st;
}

// ===== حفظ آخر سورة =====
let readyP = null;
function ensure() {
  if (!readyP) {
    readyP = db.q(`CREATE TABLE IF NOT EXISTS quran_radio_state (
      guild_id TEXT PRIMARY KEY, surah INT NOT NULL DEFAULT 1, updated_at TIMESTAMPTZ DEFAULT NOW()
    )`).catch((e) => { readyP = null; throw e; });
  }
  return readyP;
}
async function loadSurah(gid) {
  await ensure();
  const { rows } = await db.q('SELECT surah FROM quran_radio_state WHERE guild_id=$1', [gid]);
  const s = Number(rows[0]?.surah);
  return s >= 1 && s <= 114 ? s : 1;
}
async function saveSurah(gid, surah) {
  await ensure();
  await db.q(
    `INSERT INTO quran_radio_state(guild_id, surah, updated_at) VALUES($1,$2,NOW())
     ON CONFLICT (guild_id) DO UPDATE SET surah=$2, updated_at=NOW()`, [gid, surah]).catch(() => {});
}
async function ensureState(guild) {
  const st = stateOf(guild.id);
  if (!st.surahLoaded) { st.surah = await loadSurah(guild.id); st.surahLoaded = true; }
  return st;
}

// ===== هل الموسيقى شغالة في السيرفر؟ (نفس فحص zentrance) =====
function musicActive(guild) {
  try {
    const { useQueue } = require('discord-player');
    const qu = useQueue(guild.id);
    if (qu && (qu.isPlaying() || qu.tracks.size > 0 || qu.currentTrack)) return true;
  } catch { /* مفيش discord-player */ }
  return false;
}

// ===== المشغّل =====
function ensurePlayer(guild, st) {
  if (st.player) return st.player;
  const player = V().createAudioPlayer();
  player.on(V().AudioPlayerStatus.Idle, () => { onIdle(guild, st).catch((e) => console.error('[quranradio]', e.message)); });
  player.on('error', (e) => { onError(guild, st, e).catch((err) => console.error('[quranradio]', err.message)); });
  st.player = player;
  return player;
}

async function onIdle(guild, st) {
  if (st.guard) { st.guard = false; return; }
  if (states.get(guild.id) !== st || !st.active || st.manualStop) return;
  // السورة خلصت طبيعي: اللي بعدها
  st.retries = 0; st.failChain = 0;
  await advance(guild, st, 1);
}

async function onError(guild, st, e) {
  console.error(`[quranradio] خطأ تشغيل في ${guild.name || guild.id}:`, e.message);
  if (states.get(guild.id) !== st || !st.active || st.manualStop) return;
  await recover(guild, st);
}

// فشل في سورة: محاولة تانية مرة واحدة، بعدين تخطي للسورة اللي بعدها، وبعد 5 فشلات ورا بعض راحة 5 دقايق
async function recover(guild, st) {
  st.failChain++;
  if (st.failChain >= 5) {
    st.failChain = 0; st.retries = 0;
    st.retryAfter = Date.now() + 5 * 60000;
    console.error(`[quranradio] فشلات متكررة في ${guild.name || guild.id} — راحة 5 دقايق`);
    return;
  }
  if (st.retries < 1) {
    st.retries++;
    setTimeout(() => { if (st.active && !st.manualStop && states.get(guild.id) === st) startSurah(guild, st).catch(() => {}); }, 3000);
  } else {
    st.retries = 0;
    await advance(guild, st, 1);
  }
}

async function advance(guild, st, dir) {
  let next = st.surah + dir;
  if (next > 114) {
    if (dir > 0 && !st.loop) {
      // ختمنا المصحف والإعادة مقفولة: بنقف وبنرجع للفاتحة للمرة الجاية
      st.surah = 1;
      await saveSurah(guild.id, 1);
      st.finishedKhatma = true;
      await stopRadio(guild);
      console.log(`[quranradio] ${guild.name || guild.id}: ختم المصحف 🎉`);
      return;
    }
    next = 1;
  }
  if (next < 1) next = 114;
  st.surah = next;
  st.retries = 0;
  await saveSurah(guild.id, next);
  if (st.active && st.conn) await startSurah(guild, st);
}

async function joinRoom(guild, st) {
  const vc = guild.channels.cache.get(st.channelId);
  if (!vc) return false;
  const perms = vc.permissionsFor(guild.members.me);
  if (!perms?.has(['ViewChannel', 'Connect', 'Speak'])) {
    console.log(`[quranradio] مفيش صلاحية دخول/تكلم في روم ${vc.name || vc.id} (${guild.name || guild.id})`);
    st.retryAfter = Date.now() + 2 * 60000;
    return false;
  }
  const existing = V().getVoiceConnection(guild.id);
  if (existing) {
    if (String(existing.joinConfig?.channelId) === String(st.channelId)) {
      st.conn = existing;
      existing.subscribe(ensurePlayer(guild, st));
      return true;
    }
    return false; // البوت متوصل في روم تانية (موسيقى غالبًا) — منزاحمش
  }
  const conn = V().joinVoiceChannel({ channelId: vc.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
  st.conn = conn;
  conn.on(V().VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        V().entersState(conn, V().VoiceConnectionStatus.Signalling, 5000),
        V().entersState(conn, V().VoiceConnectionStatus.Connecting, 5000),
      ]);
    } catch {
      if (states.get(guild.id) === st && st.conn === conn) {
        st.conn = null;
        try { conn.destroy(); } catch { /* ignore */ }
      }
    }
  });
  try {
    await V().entersState(conn, V().VoiceConnectionStatus.Ready, 15000);
  } catch {
    st.conn = null;
    st.retryAfter = Date.now() + 60000;
    try { conn.destroy(); } catch { /* ignore */ }
    return false;
  }
  conn.subscribe(ensurePlayer(guild, st));
  return true;
}

async function startSurah(guild, st) {
  if (st.busy) return false;
  st.busy = true;
  try {
    if (!st.conn) { if (!(await joinRoom(guild, st))) return false; }
    const url = urlFor(st.reciter, st.surah);
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok || !res.body) throw new Error(`بث السورة رجع HTTP ${res.status}`);
    const resource = V().createAudioResource(Readable.fromWeb(res.body), { inlineVolume: true });
    if (resource.volume) resource.volume.setVolume(Math.min(100, Math.max(10, Number(st.volume) || 80)) / 100);
    st.guard = true; // أي Idle من المورد القديم أثناء التبديل بيتجاهل
    setTimeout(() => { st.guard = false; }, 100);
    ensurePlayer(guild, st).play(resource);
    console.log(`[quranradio] ${guild.name || guild.id}: 📻 سورة ${surahName(st.surah)} (${st.surah}/114) — ${reciterOf(st.reciter).name}`);
    return true;
  } catch (e) {
    console.error(`[quranradio] فشل تشغيل سورة ${st.surah} في ${guild.name || guild.id}:`, e.message);
    if (st.active && !st.manualStop) await recover(guild, st);
    return false;
  } finally {
    st.busy = false;
  }
}

async function stopRadio(guild) {
  const st = states.get(guild.id);
  if (!st) return false;
  st.active = false;
  st.yielded = false;
  st.guard = true;
  try { st.player?.stop(true); } catch { /* ignore */ }
  if (st.conn) { try { st.conn.destroy(); } catch { /* ignore */ } st.conn = null; }
  return true;
}

// الموسيقى بدأت: الإذاعة تخرج وتفتكر إنها كانت شغالة (active بتفضل true)
async function yieldToMusic(guild, st) {
  st.yielded = true;
  st.guard = true;
  try { st.player?.stop(true); } catch { /* ignore */ }
  if (st.conn) { try { st.conn.destroy(); } catch { /* ignore */ } st.conn = null; }
  console.log(`[quranradio] ${guild.name || guild.id}: الإذاعة وقفت مؤقتًا عشان الموسيقى`);
}

// ===== التيك الدوري (بيتنده من jobs.js كل 30 ثانية) =====
async function reconcile(guild) {
  const gid = guild.id;
  const st = stateOf(gid);
  if (!(await access.ok(gid, 'quranradio'))) {
    if (st.conn || st.active) await stopRadio(guild);
    return;
  }
  const c = await cfg.get(gid, 'quranradio');
  if (!c.channel) {
    if (st.conn || st.active) await stopRadio(guild);
    return;
  }
  if (!st.surahLoaded) { st.surah = await loadSurah(gid); st.surahLoaded = true; }
  // تطبيق الإعدادات الحية
  const reciterChanged = !!RECITERS[c.reciter] && st.reciter !== c.reciter;
  if (RECITERS[c.reciter]) st.reciter = c.reciter;
  st.volume = Math.min(100, Math.max(10, Number(c.volume) || 80));
  st.loop = c.loop !== false;
  const channelChanged = !!st.channelId && st.channelId !== String(c.channel);
  st.channelId = String(c.channel);

  if (musicActive(guild)) {
    if (st.conn) await yieldToMusic(guild, st);
    return;
  }
  if (st.yielded) st.yielded = false;

  const shouldPlay = st.active || (c.autoplay !== false && !st.manualStop && !st.finishedKhatma);
  if (!shouldPlay) {
    if (st.conn) await stopRadio(guild);
    return;
  }
  st.active = true;

  if (channelChanged && st.conn) {
    st.guard = true;
    try { st.player?.stop(true); } catch { /* ignore */ }
    try { st.conn.destroy(); } catch { /* ignore */ }
    st.conn = null;
  }
  if (!st.conn) {
    if (Date.now() < st.retryAfter) return;
    await startSurah(guild, st);
    return;
  }
  if (reciterChanged) await startSurah(guild, st);
}

async function tick(client) {
  await ensure();
  for (const guild of client.guilds.cache.values()) {
    try { await reconcile(guild); } catch (e) { console.error(`[quranradio] ${guild.id}:`, e.message); }
  }
}

// ===== واجهة الأوامر (/quran) =====
async function playCmd(guild) {
  const c = await cfg.get(guild.id, 'quranradio');
  if (!c.channel) return { error: 'لسه مفيش روم صوتية للإذاعة — حددها من الداشبورد (إذاعة القرآن الكريم).' };
  const st = await ensureState(guild);
  if (RECITERS[c.reciter]) st.reciter = c.reciter;
  st.volume = Math.min(100, Math.max(10, Number(c.volume) || 80));
  st.loop = c.loop !== false;
  st.channelId = String(c.channel);
  st.manualStop = false;
  st.finishedKhatma = false;
  st.active = true;
  if (musicActive(guild)) return { queued: true, surah: st.surah, reciter: st.reciter };
  if (!st.conn && Date.now() < st.retryAfter) st.retryAfter = 0;
  const started = await startSurah(guild, st);
  if (!started && !st.conn) return { error: 'مقدرتش أدخل الروم الصوتية — اتأكد من صلاحياتي (عرض/دخول/تكلم).' };
  return { surah: st.surah, reciter: st.reciter };
}

async function stopCmd(guild) {
  const st = await ensureState(guild);
  st.manualStop = true;
  st.finishedKhatma = false;
  await stopRadio(guild);
  st.manualStop = true; // stopRadio بتصفّر active بس؛ الإيقاف اليدوي يفضل لحد play
  return { surah: st.surah, reciter: st.reciter };
}

async function skipCmd(guild, dir) {
  const st = await ensureState(guild);
  st.finishedKhatma = false;
  let next = st.surah + dir;
  if (next > 114) next = 1;
  if (next < 1) next = 114;
  st.surah = next;
  st.retries = 0;
  await saveSurah(guild.id, next);
  if (st.active && st.conn && !musicActive(guild)) await startSurah(guild, st);
  return { surah: st.surah, reciter: st.reciter, playing: !!st.conn };
}

async function jumpCmd(guild, n) {
  const st = await ensureState(guild);
  st.finishedKhatma = false;
  st.surah = Math.min(114, Math.max(1, Number(n) || 1));
  st.retries = 0;
  await saveSurah(guild.id, st.surah);
  if (st.active && st.conn && !musicActive(guild)) await startSurah(guild, st);
  return { surah: st.surah, reciter: st.reciter, playing: !!st.conn };
}

async function statusCmd(guild) {
  const c = await cfg.get(guild.id, 'quranradio');
  const st = await ensureState(guild);
  return {
    playing: !!(st.conn && st.active),
    yielded: !!st.yielded,
    surah: st.surah,
    reciter: RECITERS[c.reciter] ? c.reciter : st.reciter,
    channelId: c.channel || null,
    autoplay: c.autoplay !== false,
  };
}

module.exports = { tick, playCmd, stopCmd, skipCmd, jumpCmd, statusCmd, musicActive, RECITERS, surahName };
