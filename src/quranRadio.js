// MeGz: إذاعة القرآن الكريم — بث مستمر للمصحف كامل (سورة ورا سورة) في روم صوتية مخصصة.
// البث من mp3quran CDN (بيانات القرّاء في quranData.js)، وآخر سورة بتتحفظ في جدول quran_radio_state.
// الإذاعة بتفسح الطريق للموسيقى: لو نظام الموسيقى اشتغل في السيرفر، الإذاعة بتخرج وبترجع لوحدها لما الموسيقى تخلص.
const { Readable } = require('stream');
const fs = require('fs');
const path = require('path');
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
    schedBlocked: false, // خارجة عشان بره نافذة الجدولة
    guard: false,        // تجاهُل Idle الناتج عن إيقاف/تبديل مقصود
    adhanHold: false,    // الأذان شغال: الإذاعة واقفة مؤقتًا والتيك ميلمسهاش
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

// ===== المصدر المحلي + جدولة التشغيل =====
const BOT_ROOT = path.resolve(__dirname, '..'); // فولدر البوت (أب src/)

// 'HH:MM' → دقائق من منتصف الليل، أو null لو الصيغة غلط
function parseHHMM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

// دقائق دلوقتي بتوقيت القاهرة — بغض النظر عن توقيت جهاز البوت
function cairoMinutes(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  let h = 0, min = 0;
  for (const p of parts) {
    if (p.type === 'hour') h = Number(p.value) % 24;
    if (p.type === 'minute') min = Number(p.value);
  }
  return h * 60 + min;
}

// هل إحنا جوه نافذة [start, end)؟ النوافذ اللي بتعدّي نص الليل (start > end) مدعومة.
// صيغة غلط أو بداية = نهاية → بنعتبرها «من غير تقييد» (true) عشان الإذاعة متتعطلش بخطأ كتابة
function inScheduleWindow(start, end, nowMin) {
  const s = parseHHMM(start), e = parseHHMM(end);
  if (s === null || e === null || s === e) return true;
  if (s < e) return nowMin >= s && nowMin < e;
  return nowMin >= s || nowMin < e;
}
// فترات الجدولة: الشكل الجديد schedule_periods = [{start, end}, ...] — والقديم فترة واحدة schedule_start/end
function schedulePeriods(c) {
  if (Array.isArray(c?.schedule_periods) && c.schedule_periods.length)
    return c.schedule_periods.filter((p) => p && (p.start || p.end));
  if (c?.schedule_start || c?.schedule_end) return [{ start: c.schedule_start, end: c.schedule_end }];
  return [];
}
const periodsText = (c) => schedulePeriods(c).map((p) => `${p.start}–${p.end}`).join('، ') || '—';
function scheduleAllows(c, now = new Date()) {
  if (!c || !c.schedule_enabled) return true;
  const periods = schedulePeriods(c);
  if (!periods.length) return true;
  const m = cairoMinutes(now);
  return periods.some((p) => inScheduleWindow(p.start, p.end, m));
}

// مسار ملف السورة محليًا: <local_dir>/<reciter>/<NNN>.mp3 (أو <N>.mp3) — بيرجع المسار لو الملف موجود، وإلا null
function localSurahPath(c, reciter, surah) {
  const dirRaw = String(process.env.QURAN_DIR || c?.local_dir || 'quran').trim() || 'quran'; // QURAN_DIR: مشاركة ملفات المصحف مع مجلد الأساسي
  const base = path.isAbsolute(dirRaw) ? dirRaw : path.resolve(BOT_ROOT, dirRaw);
  const n = Math.min(114, Math.max(1, Number(surah) || 1));
  for (const name of [`${String(n).padStart(3, '0')}.mp3`, `${n}.mp3`]) {
    const p = path.join(base, String(reciter || 'alafasy'), name);
    try { if (fs.existsSync(p) && fs.statSync(p).isFile()) return p; } catch { /* ignore */ }
  }
  return null;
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
    // المصدر: ملف محلي لو الإعداد «local» والملف موجود — وإلا بث CDN (وغياب الملف المحلي بيتلجّ)
    const c = await cfg.get(guild.id, 'quranradio').catch(() => ({}));
    let resource;
    const localPath = c.source === 'local' ? localSurahPath(c, st.reciter, st.surah) : null;
    if (c.source === 'local' && !localPath)
      console.log(`[quranradio] local miss → CDN: ${st.reciter}/${st.surah} (الملف المحلي مش موجود)`);
    if (localPath) {
      resource = V().createAudioResource(localPath, { inlineVolume: true });
    } else {
      const url = urlFor(st.reciter, st.surah);
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!res.ok || !res.body) throw new Error(`بث السورة رجع HTTP ${res.status}`);
      resource = V().createAudioResource(Readable.fromWeb(res.body), { inlineVolume: true });
    }
    if (resource.volume) resource.volume.setVolume(Math.min(2000, Math.max(10, Number(st.volume) || 80)) / 100);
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
  if (st.adhanHold) return; // الأذان بياخد الصوت دلوقتي — الإذاعة ترجع بعده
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
  st.volume = Math.min(2000, Math.max(10, Number(c.volume) || 80));
  // تطبيق مستوى الصوت على السورة الشغالة حاليًا (مش بس عند بداية سورة جديدة)
  try { st.player?.state?.resource?.volume?.setVolume(st.volume / 100); } catch { /* ignore */ }
  st.loop = c.loop !== false;
  const channelChanged = !!st.channelId && st.channelId !== String(c.channel);
  st.channelId = String(c.channel);

  // بوابة الجدولة: بره النافذة الإذاعة بتخرج من الروم وبتفضل فاكرة نية التشغيل (active زي ما هي)
  if (!scheduleAllows(c)) {
    if (!st.schedBlocked)
      console.log(`[quranradio] ${guild.name || guild.id}: بره وقت الجدولة (${periodsText(c)} بتوقيت القاهرة) — الإذاعة واقفة`);
    st.schedBlocked = true;
    if (st.conn) {
      st.guard = true;
      try { st.player?.stop(true); } catch { /* ignore */ }
      try { st.conn.destroy(); } catch { /* ignore */ }
      st.conn = null;
    }
    return;
  }
  if (st.schedBlocked) {
    st.schedBlocked = false;
    console.log(`[quranradio] ${guild.name || guild.id}: دخلنا وقت الجدولة (${periodsText(c)})`);
  }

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
  if (!scheduleAllows(c))
    return { error: `الإذاعة مجدولة: بتشتغل في الفترات دي بس (${periodsText(c)} بتوقيت القاهرة)، وإحنا بره الوقت دلوقتي — هتشتغل لوحدها أول ما فترة تفتح.`, scheduled: true, schedule_periods: schedulePeriods(c) };
  const st = await ensureState(guild);
  if (RECITERS[c.reciter]) st.reciter = c.reciter;
  st.volume = Math.min(2000, Math.max(10, Number(c.volume) || 80));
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
    source: c.source === 'local' ? 'local' : 'online',
    localFile: c.source === 'local' ? localSurahPath(c, RECITERS[c.reciter] ? c.reciter : st.reciter, st.surah) : null,
    schedule: c.schedule_enabled ? { periods: schedulePeriods(c), inside: scheduleAllows(c) } : null,
  };
}

// ===== الأذان على نفس بوت القرآن =====
// بيوقف الإذاعة مؤقتًا (pause من غير ما يفقد مكانه) ويرجعها بعد الأذان.
// بيرجع { held, channelId } — held=false لو الإذاعة مش شغالة أصلًا.
function pauseForAdhan(guild) {
  const st = stateOf(guild.id);
  const held = !!(st.conn && st.active);
  st.adhanHold = true;
  if (held) { try { st.player?.pause(true); } catch { /* ignore */ } }
  return { held, channelId: st.channelId || st.conn?.joinConfig?.channelId || null };
}
function resumeAfterAdhan(guild) {
  const st = stateOf(guild.id);
  st.adhanHold = false;
  // الأذان اشترك بمشغّله على نفس الاتصال — نرجّع اشتراك مشغّل الإذاعة ونكمّل
  try { if (st.conn && st.player) st.conn.subscribe(st.player); } catch { /* ignore */ }
  try { if (st.player?.state?.status === V().AudioPlayerStatus.Paused) st.player.unpause(); } catch { /* التيك هيصلّح */ }
}
const adhanHeld = (guild) => !!stateOf(guild.id).adhanHold;

module.exports = { tick, playCmd, stopCmd, skipCmd, jumpCmd, statusCmd, musicActive, pauseForAdhan, resumeAfterAdhan, adhanHeld, RECITERS, surahName, parseHHMM, cairoMinutes, inScheduleWindow, scheduleAllows, schedulePeriods, localSurahPath };
