// MeGz: طبقة الصوت الموحّدة — مصدر الحقيقة الوحيد لحالة اتصال البوت الصوتي في كل سيرفر.
//
// ليه الطبقة دي موجودة: البوت كان بيتصل بالصوت من مجموعتين مختلفتين في نفس المكتبة —
// نظام الموسيقى (discord-player) بيدخل بمجموعة = رقم البوت (client.user.id)، والدخلة
// والأذان المخصوص كانوا بيدخلوا بالمجموعة الافتراضية «default». كل مجموعة ليها كائن
// اتصال منفصل، لكن الاتنين بيتشاركوا نفس محوّل الجيتواي بتاع السيرفر، فدخول أي طرف
// كان بيبوّظ جلسة الطرف التاني (توكن الصوت بيتلغي) وخروج أي طرف (destroy) كان بيقطع
// الاتصال عن الاتنين. النتيجة: /play يضيف الأغنية والقائمة تشتغل في اتصال ميت من غير
// ما البوت يدخل الروم أصلًا، والدخلة تشتغل مرة وتفشل مرة حسب سباق الحالات.
//
// القاعدة من دلوقتي: مجموعة واحدة للبوت كله = مجموعة discord-player نفسها، وكل كود
// بيتصل بالصوت أو بيسأل عن حالته بيعدّي على الدوال اللي هنا بس.

// جلسات التشغيل المباشر (دخلة/أذان مخصوص) المسجّلة لكل سيرفر:
// guildId -> { owner: 'entrance'|'adhan', conn, player, userId?, stopped, keepConn }
const sessions = new Map();

function voip() { return require('discord-voip'); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// مجموعة الاتصالات الموحّدة: هي نفسها اللي discord-player بيستخدمها افتراضيًا
// (في كود المكتبة: group ?? client.user.id) فأي اتصال نعمله هنا بيبقى هو نفس كائن
// اتصال المشغّل — لا اتصالين متنافسين ولا عمى متبادل بين الأنظمة.
function group(guild) {
  return guild?.client?.user?.id || 'default';
}

// الاتصال الصوتي الحالي للبوت في السيرفر (من المجموعة الموحّدة) أو null
function getConn(guild) {
  try {
    const c = voip().getVoiceConnection(guild.id, group(guild));
    return c && c.state.status !== 'destroyed' ? c : null;
  } catch { return null; }
}

function connChannelId(guild) {
  return getConn(guild)?.joinConfig?.channelId || null;
}

// الروم اللي البوت قاعد فيها فعليًا: من حالة ديسكورد أولًا (هي المرجع وقت السباقات)
// وبعدين من إعدادات الاتصال نفسه
function botChannelId(guild) {
  return guild?.members?.me?.voice?.channelId || connChannelId(guild) || null;
}

function queueOf(guild) {
  try { return require('discord-player').useQueue(guild.id); } catch { return null; }
}

// موسيقى شغالة أو جاهزة للتشغيل (مقطع حالي أو قائمة منتظرة — الإيقاف المؤقت بيتحسب شغال)
function isMusicActive(guild) {
  const q = queueOf(guild);
  return !!(q && (q.currentTrack || q.tracks.size > 0 || (q.isPlaying && q.isPlaying())));
}

// آخر قيمة معروفة لإعداد stay247 لكل سيرفر — بتتحدّث من كل مكان بيبني خيارات
// القائمة من إعدادات الموسيقى (music.js و music2.js و musicControl.js). طبقة
// الصوت محتاجاها عشان تميّز بين «قائمة واقفة قصدًا بـ stay247» (جلسة موسيقى
// حقيقية) و«هيكل قائمة ميت في مهلة ما بعد انتهاء التشغيل» (مش جلسة).
const stay247ByGuild = new Map();
function setStay247(guildId, on) { stay247ByGuild.set(guildId, !!on); }
function stay247Of(guildId) { return !!stay247ByGuild.get(guildId); }

// البوت قاعد في روم بجلسة موسيقى حقيقية: في محتوى (مقطع حالي/منتظر) أو إيقاف
// مؤقت أو وقوف مقصود بـ stay247. هيكل القائمة الفاضي اللي لسه في مهلة الخروج
// بعد انتهاء آخر أغنية (leaveOnEnd/leaveOnEmptyCooldown) مش جلسة — كان بيتحسب
// جلسة قبل كده فالدخلة كانت بتتنازل في صمت لحد ما المهلة تخلّص (٦٠ ثانية)،
// وأحداث الدخول/التنقّل في الفترة دي كانت بتضيع بدل ما تتعالج.
function isMusicParked(guild) {
  const q = queueOf(guild);
  if (!q || !q.channel) return false;
  let paused = false;
  try { paused = !!(q.node && q.node.isPaused && q.node.isPaused()); } catch { paused = false; }
  return !!(q.currentTrack || q.tracks.size > 0 || paused || stay247Of(guild.id));
}

// بيشيل هيكل قائمة ميت (روم محفوظة بس مفيش محتوى ولا إيقاف مؤقت ولا stay247):
// الهيكل ده لو فضل، اتصاله هيتدمّر من تنضيف الدخلة والقائمة الشبح هتفضل معلّقة.
// بيرجع true لو شال هيكل فعلًا. مبيتندهش إلا بعد ما كل فحوصات التنازل تعدّي،
// فمفيش أي جلسة حقيقية (موسيقى/أذان/دخلة) بتتلمس.
function dropHuskQueue(guild) {
  const q = queueOf(guild);
  if (!q || !q.channel || isMusicActive(guild) || isMusicParked(guild)) return false;
  try { q.delete(); } catch { /* ignore */ }
  return true;
}

function musicOwns(guild) { return isMusicActive(guild) || isMusicParked(guild); }

// حالة التشغيل على اتصال مباشر: 'playing' | 'idle' (بتشمل التخزين المؤقت كتشغيل)
function connPlayback(conn) {
  const v = voip();
  const p = conn?.state?.subscription?.player;
  if (!p) return 'idle';
  if (p.state.status === v.AudioPlayerStatus.Playing || p.state.status === v.AudioPlayerStatus.Buffering) return 'playing';
  return 'idle';
}

// ===== سجل الجلسات المباشرة =====
function startSession(guildId, s) { sessions.set(guildId, s); }
function getSession(guildId) { return sessions.get(guildId) || null; }
function endSession(guildId, s) { if (sessions.get(guildId) === s) sessions.delete(guildId); }
// بيوقّف مقطع الجلسة الحالية فورًا (المشغّل بيروح Idle فدالة التشغيل تلفّ وتخلّص)
function stopSession(guildId) {
  const s = sessions.get(guildId);
  if (!s) return false;
  s.stopped = true;
  try { s.player?.stop(true); } catch { /* ignore */ }
  return true;
}

// بيستنى اتصال بعينه يبقى Ready: بيستسلم بدري لو الاتصال اتدمّر، أو لو فضل
// Disconnected أكتر من ثانيتين (دي حالة فشل اكتشاف الـIP المشهورة: الاتصال مش
// هيجهز من نفسه، والاستسلام بدري بيدّي محاولة الإعادة فرصة أسرع). ولو stuckMs
// متظبطة (مسار الدخلة) بيستسلم بدري كمان لو الاتصال علّق في المصافحة
// (Connecting/Signalling) من غير ما يوصل Ready — على شبكات معيّنة المصافحة
// العالقة عمرها ما بتكمل، واتصال جديد نضيف أسرع من استناها لآخر المهلة.
async function waitReady(conn, timeoutMs, stuckMs) {
  const v = voip();
  const t0 = Date.now();
  let discAt = null;
  for (;;) {
    const st = conn.state.status;
    if (st === v.VoiceConnectionStatus.Ready) return conn;
    if (st === v.VoiceConnectionStatus.Destroyed) throw new Error('الاتصال اتدمّر أثناء الدخول');
    if (st === v.VoiceConnectionStatus.Disconnected) {
      discAt = discAt || Date.now();
      if (Date.now() - discAt > 2000) throw new Error('الاتصال انقطع أثناء الدخول (اكتشاف IP فشل غالبًا)');
    } else discAt = null;
    if (stuckMs && (st === v.VoiceConnectionStatus.Connecting || st === v.VoiceConnectionStatus.Signalling) && Date.now() - t0 >= stuckMs) {
      throw new Error('الاتصال علّق في المصافحة (Connecting/Signalling) من غير ما يجهز');
    }
    if (Date.now() - t0 >= timeoutMs) throw new Error('مهلة دخول الروم الصوتية خلصت والاتصال لسه مش جاهز');
    await wait(100);
  }
}

// دخول روم صوتية بشكل يعتمد عليه: بيستنى الاتصال يبقى Ready فعليًا، ولو المحاولة
// وقعت (فشل اكتشاف IP «socket closed» أو مهلة) بيدمّر الاتصال العالق وبيعيد
// المحاولة مرة واحدة باتصال جديد نضيف — الاتصال اللي علّق في Connecting بيحتفظ
// بجلسة صوت ميتة وبيمنع أي اتصال بعده من إنه يجهز، فتدميره قبل الإعادة شرط.
// بيرجع الاتصال الجاهز أو بيرمي خطأ آخر محاولة.
async function ensureJoin(guild, channel, opts = {}) {
  const timeoutMs = opts.timeoutMs || 10000;
  const stuckMs = opts.stuckMs || 0;
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let conn = getConn(guild);
    if (conn && String(conn.joinConfig.channelId) !== String(channel.id) && conn.state.status === 'ready') {
      // اتصال جاهز في روم تانية: بننقله بنفس الكائن (rejoin) بدل تدمير وبناء من الصفر
      try { conn.rejoin({ channelId: channel.id, selfDeaf: true }); } catch { try { conn.destroy(); } catch { /* ignore */ } conn = null; }
    }
    if (!conn) {
      conn = voip().joinVoiceChannel({ channelId: channel.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true, group: group(guild) });
    }
    try {
      await waitReady(conn, timeoutMs, stuckMs);
      return conn;
    } catch (e) {
      lastErr = e;
      console.error(`[voice] فشلت محاولة دخول الروم (${attempt}/2) في سيرفر ${guild.id}: ${e.message}`);
      if (attempt === 1) { try { conn.destroy(); } catch { /* ignore */ } await wait(600); }
    }
  }
  throw lastErr || new Error('تعذر دخول الروم الصوتية');
}

function destroyConn(guild) {
  const c = getConn(guild);
  if (c) { try { c.destroy(); } catch { /* ignore */ } }
}

// بيستنى اتصال السيرفر يبقى Ready وفي الروم المطلوبة (بيستخدم بعد player.play
// لأن المشغّل بيرجع بنجاح بمجرد إضافة المقطع حتى لو الاتصال لسه بيتبني أو ميت).
// بيرجع null عند المهلة، أو بدري لو الاتصال الوحيد الموجود عالق في Disconnected
// (فشل اكتشاف IP — مش هيجهز لوحده)
async function waitConnReady(guild, channelId, timeoutMs = 6000) {
  const v = voip();
  const t0 = Date.now();
  let discAt = null;
  for (;;) {
    const conn = getConn(guild);
    if (conn && conn.state.status === v.VoiceConnectionStatus.Ready && String(conn.joinConfig.channelId) === String(channelId)) return conn;
    // الصوت بيتدفق فعليًا من مشغّل الاتصال (Playing/Buffering) في الروم المطلوبة
    // حتى لو حالة الاتصال لسه مبلغتش Ready عند البولينج: ده نجاح فعلي مش فشل —
    // رفضه كان بيعتبر تشغيل شغال «فشل دخول» فيمسح القائمة ويعيد من الصفر
    if (conn && String(conn.joinConfig.channelId) === String(channelId) && connPlayback(conn) === 'playing') return conn;
    if (conn && conn.state.status === v.VoiceConnectionStatus.Disconnected) {
      discAt = discAt || Date.now();
      if (Date.now() - discAt > 2000) return null;
    } else discAt = null;
    if (Date.now() - t0 >= timeoutMs) return null;
    await wait(200);
  }
}

const JOIN_FAIL_MSG = 'مقدرتش أدخل الروم الصوتية — جرّب تاني.';

// تشغيل عبر discord-player باتصال متحقَّق منه:
// - أي مقطع دخلة شغال بيتنازل فورًا وبيسيب الاتصال للموسيقى (استيلاء نضيف).
// - بعد player.play بنتأكد إن الاتصال بقى Ready في الروم المطلوبة؛ المشغّل نفسه
//   بيعتبر الإضافة نجاح حتى لو الاتصال ميت، فمن غير الفحص ده الأغنية بتتعلّق في
//   قائمة وهمية والبوت مبيظهرش في الروم.
// - لو الاتصال مجهزش: بنفضّي القائمة والاتصال العالق وبنعيد المحاولة مرة واحدة.
// - الفشل النهائي بيرمي خطأ JOIN_FAIL_MSG (code: VOICE_JOIN_FAILED) بعد تنضيف
//   القائمة — مفيش قائمة وهمية بتفضل معلّقة، والقرار عند اللي نادانا يقول للمستخدم.
async function playViaPlayer(guild, channel, playFn) {
  const s = getSession(guild.id);
  if (s && s.owner === 'entrance') { s.keepConn = true; stopSession(guild.id); }
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let res = null;
    try { res = await playFn(); } catch (e) { lastErr = e; }
    if (res) {
      // أول محاولة بتاخد مهلة أطول (١٠ ثواني): على شبكة بطيئة المصافحة ممكن
      // تتأخر، وقطعها بدري كان بيدمّر اتصال كان هيجهز وبيعتب التشغيل فشل
      const conn = await waitConnReady(guild, channel.id, attempt === 1 ? 10000 : 6000);
      if (conn) return res;
      console.error(`[voice] التشغيل اتضاف بس الاتصال مجهزش في سيرفر ${guild.id} (محاولة ${attempt}/2)`);
    } else if (lastErr) {
      console.error(`[voice] player.play فشل في سيرفر ${guild.id} (محاولة ${attempt}/2): ${lastErr.message}`);
    }
    if (attempt === 1) {
      const q = queueOf(guild);
      if (q) { try { q.delete(); } catch { /* ignore */ } }
      destroyConn(guild);
      await wait(600);
    }
  }
  const q = queueOf(guild);
  if (q) { try { q.delete(); } catch { /* ignore */ } }
  destroyConn(guild);
  const e = new Error(JOIN_FAIL_MSG);
  e.code = 'VOICE_JOIN_FAILED';
  throw e;
}

module.exports = {
  group, getConn, connChannelId, botChannelId,
  queueOf, isMusicActive, isMusicParked, musicOwns, connPlayback,
  setStay247, stay247Of, dropHuskQueue,
  startSession, getSession, endSession, stopSession,
  ensureJoin, destroyConn, waitConnReady, playViaPlayer, JOIN_FAIL_MSG, wait,
};
