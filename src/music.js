const { Player } = require('discord-player');
const { DefaultExtractors } = require('@discord-player/extractor');
const { embed, err } = require('./utils');
const cfg = require('./config');
const panel = require('./musicPanel');

// إشارة «جاهزية المصادر»: بتتحلّ لما إعداد المستخرجات يخلّص (بنجاح أو فشل أو مهلة).
// musicControl بيستناها قبل استرجاع القوائم المحفوظة بدل الاعتماد على حجم مخزن
// المستخرجات — لأن المستخرج بيظهر في المخزن قبل ما تفعيله يخلّص فعليًا.
let resolveMusicReady;
const musicReady = new Promise((r) => { resolveMusicReady = r; });

// تسجيل مستخرج يوتيوب بمهلة أمان.
// تفعيل مكتبة discord-player-youtubei بيبني جلسة Innertube وبيستنى رد يوتيوب،
// والمستخرج بيبقى متسجّل وظاهر في مخزن discord-player من أول لحظة — قبل ما الجلسة
// تجهز. أي محاولة بحث/تشغيل في الفترة دي بتضرب خطأ داخلي في المكتبة نفسها:
//   TypeError: Cannot read properties of undefined (reading 'cookie')
//   at getInnertube (discord-player-youtubei) — لأن دوال البحث الداخلية بتنادي
//   getInnertube() من غير وسيط، ودي بتقرأ options.cookie من غير فحص.
// فلو التفعيل علّق (شبكة بطيئة/محجوبة من الاستضافة) بنشيل المستخرج من المخزن بعد
// المهلة عشان التشغيل يكمّل بباقي المصادر وأي مقطع يوتيوب يفشل فشلًا عاديًا ويتخطى
// بدل ما يوقع العملية. ولو التفعيل فشل أو علّق بنفضل نعيد المحاولة في الخلفية
// بتراجع متزايد (٣٠ ثانية، دقيقة، وبعدين كل دقيقتين) لحد ما تنجح — على بعض
// الأجهزة/الشبكات التفعيل بيقع بشكل مستمر ومحاولة واحدة مش كفاية — وبنسجّل سبب
// الفشل الحقيقي (نص الخطأ اللي جاي من المكتبة) مع كل محاولة عشان يبان في الكونسول.
// حالة مصدر يوتيوب الصريحة — الأوامر التفاعلية بتسأل عنها قبل أي بحث بدل ما
// تستنتج الجاهزية من وجود المستخرج في المخزن (هو بيظهر هناك قبل ما تفعيله يخلّص).
// idle: لسه مفيش محاولة · activating: أول محاولة تفعيل شغالة · ready: جاهز للبحث
// والتشغيل · unavailable: التفعيل فشل/علّق ومفيش محاولة شغالة دلوقتي ·
// retrying: محاولة الخلفية شغالة.
let ytState = 'idle';
let ytAttempt = null; // Promise<boolean> لنتيجة محاولة التفعيل الجارية
const YT_UNAVAILABLE_MSG = 'مصدر يوتيوب لسه بيجهّز أو مش متاح دلوقتي، جرّب تاني بعد ثواني.';

// هل الاستعلام ده محتاج يوتيوب؟ أي حاجة غير رابط SoundCloud مباشر (بحث نصي أو
// روابط YouTube/Spotify/Apple) بتعدّي على مستخرج يوتيوب بشكل أو بآخر.
function queryNeedsYoutube(query) {
  const q = String(query || '').trim();
  if (!q) return true;
  if (/^https?:\/\/(www\.)?(soundcloud\.com|snd\.sc)\//i.test(q)) return false;
  return true;
}

// انتظار قصير ومحدود لجاهزية يوتيوب للأوامر التفاعلية: لو جاهز بنرجع فورًا، ولو
// التفعيل لسه شغال بنستنى مهلة قصيرة (ثوانٍ بسيطة — مش هنعلّق المستخدم لحد آخر
// مهلة التفعيل) وبعدها بنرجع false، ولو مفيش محاولة شغالة أصلًا بنرجع false فورًا.
async function awaitYoutubeReady(timeoutMs = 3000) {
  if (ytState === 'ready') return true;
  if (!ytAttempt || ytState === 'unavailable' || ytState === 'idle') return false;
  const grace = Math.min(Math.max(Number(timeoutMs) || 0, 0), 10000);
  if (!grace) return false;
  let timer;
  const r = await Promise.race([
    ytAttempt,
    new Promise((res) => { timer = setTimeout(() => res('wait'), grace); }),
  ]);
  clearTimeout(timer);
  return r === true;
}

const YT_ACTIVATE_TIMEOUT_MS = 45000;
// تراجع محاولات الخلفية: أول محاولة بعد ٣٠ ثانية، التانية بعد دقيقة، وبعدين كل
// دقيقتين على طول لحد ما التفعيل ينجح. الجدولة متسلسلة: محاولة جديدة مبتتبعتش
// غير بعد ما اللي قبلها تخلّص (بنجاح أو فشل أو مهلة)، فمفيش محاولتين شغالين سوا.
const YT_RETRY_DELAYS_MS = [30000, 60000, 120000];
let ytAttemptNo = 0;    // رقم محاولة التفعيل الحالية (بيتطبع في اللوج)
let ytRetryCount = 0;   // عدد محاولات الخلفية اللي اتنفذت
let ytRetryTimer = null;

// وصف خطأ التفعيل الحقيقي زي ما جه من المكتبة: الاسم + الرسالة + الكود لو موجود.
// من غير الدالة دي الخطأ كان بيضيع في معالج الرفض ومبيبانش منه غير «فشل التفعيل».
function describeYtError(e) {
  if (!e) return 'خطأ غير معروف (من غير كائن خطأ)';
  const head = e.name && e.name !== 'Error' ? `${e.name}: ` : '';
  const msg = e.message || String(e);
  return head + msg + (e.code ? ` (code: ${e.code})` : '');
}

function scheduleYtRetry(player, YoutubeExtractor) {
  if (ytState === 'ready' || ytRetryTimer) return;
  const delayMs = YT_RETRY_DELAYS_MS[Math.min(ytRetryCount, YT_RETRY_DELAYS_MS.length - 1)];
  ytRetryTimer = setTimeout(() => {
    ytRetryTimer = null;
    if (ytState === 'ready') return;
    ytRetryCount++;
    // محاولات الخلفية بمهلة أطول (٩٠ ثانية): مش بتوقف أي حاجة، فبنسيبها تاخد وقتها.
    registerYoutube(player, YoutubeExtractor, true, 90000).catch(() => {});
  }, delayMs);
  ytRetryTimer.unref?.();
}

async function registerYoutube(player, YoutubeExtractor, isRetry = false, timeoutMs = YT_ACTIVATE_TIMEOUT_MS) {
  ytState = isRetry ? 'retrying' : 'activating';
  const myAttempt = ++ytAttemptNo;
  let settleAttempt;
  ytAttempt = new Promise((r) => { settleAttempt = r; });
  let attemptError = null;
  let timer;
  const attempt = player.extractors.register(YoutubeExtractor, {}).then(
    (r) => (r ? 'ok' : 'failed'),
    (e) => { attemptError = e; return 'failed'; },
  );
  const timeout = new Promise((res) => { timer = setTimeout(() => res('timeout'), timeoutMs); });
  const result = await Promise.race([attempt, timeout]);
  clearTimeout(timer);
  if (result === 'ok') {
    ytState = 'ready';
    if (ytRetryTimer) { clearTimeout(ytRetryTimer); ytRetryTimer = null; }
    settleAttempt(true);
    if (isRetry) console.log(`[music] مصدر YouTube بقى جاهز (نجحت محاولة الخلفية رقم ${ytRetryCount})`);
    return true;
  }
  ytState = 'unavailable';
  settleAttempt(false);
  if (result === 'timeout') {
    console.error(`[music] تفعيل مصدر YouTube علّق أكتر من ${timeoutMs / 1000} ثانية (محاولة ${myAttempt}) — هشيله مؤقتًا من المخزن عشان ميعطّلش التشغيل`);
    await player.extractors.unregister(YoutubeExtractor.identifier).catch(() => {});
    // لو المحاولة المعلّقة وقعت بخطأ بعد المهلة، سجّله — غالبًا هو ده سبب التعليق.
    attempt.then((res) => {
      if (res === 'failed' && attemptError) {
        console.error(`[music] YouTube activation failed (attempt ${myAttempt}, after timeout): ${describeYtError(attemptError)}`);
      }
    });
  } else {
    console.error(`[music] YouTube activation failed (attempt ${myAttempt}): ${attemptError ? describeYtError(attemptError) : 'register() لم يُرجع مستخرجًا'}`);
  }
  // أي فشل (أولي أو خلفية) بيجدول المحاولة اللي بعدها بالتراجع — لحد ما تنجح.
  scheduleYtRetry(player, YoutubeExtractor);
  return false;
}

async function initMusic(client) {
  try {
    const fs = require('fs');
    const { execFileSync } = require('child_process');
    let bin = process.env.FFMPEG_PATH || '';
    if (!bin) { try { bin = require('ffmpeg-static') || ''; } catch { /* ffmpeg-static مش متثبت */ } }
    if (!bin || !fs.existsSync(bin)) {
      console.error('[music] ⚠️ ملف ffmpeg مش موجود (' + (bin || 'بدون مسار') + '). غالبًا سكربت تثبيت ffmpeg-static اتمنع. بجرب ffmpeg بتاع النظام.');
      bin = 'ffmpeg';
    }
    try {
      const v = execFileSync(bin, ['-version'], { timeout: 5000 }).toString().split('\n')[0];
      process.env.FFMPEG_PATH = bin;
      console.log('🎞️ ffmpeg شغال:', v);
    } catch (e) {
      console.error('[music] ❌ ffmpeg مش شغال، مفيش صوت من غيره:', e.message);
    }
  } catch (e) { console.error('[music] فحص ffmpeg فشل:', e.message); }

  const player = new Player(client);
  player.on('error', (e) => console.error('[music:player]', e.message));
  player.extractors.on?.('error', (e) => console.error('[music:extractor]', e?.message || e));

  try {
    require('@snazzah/davey');
    let dv = '?';
    try { dv = JSON.parse(require('fs').readFileSync(require('path').join(require('path').dirname(require.resolve('@snazzah/davey')), 'package.json'), 'utf8')).version; } catch { /* ignore */ }
    console.log('🔐 DAVE (davey) متحمّل، نسخة', dv);
    if (dv !== '?' && !/^0\.1\./.test(dv)) console.error('[music] ⚠️ davey ' + dv + ' مش متوافق مع discord-player 7.2 (الصوت بيطلع صامت). شغّل: npm install @snazzah/davey@0.1.9 --save-exact');
  } catch { console.error('[music] @snazzah/davey مش متثبت: الصوت مش هيشتغل. شغّل: npm install @snazzah/davey'); }

  const ev = player.events;
  ev.on('error', (q, e) => console.error('[music:error]', e.message));
  ev.on('playerError', (q, e) => {
    console.error('[music:playerError]', e.message);
    q.metadata?.channel?.send({ embeds: [err('حصل خطأ في تشغيل المقطع، هتخطاه.')] }).catch(() => {});
  });
  ev.on('playerStart', async (q, t) => {
    const mc = await cfg.get(q.guild.id, 'music').catch(() => ({}));
    q.metadata?.channel?.send({
      embeds: [embed(`**[${t.title}](${t.url})**\n${t.author} · ${t.duration}`, '🎶 دلوقتي شغال').setThumbnail(t.thumbnail || null)],
      components: mc.auto_panel === false ? [] : panel.rows(),
    }).catch(() => {});
  });
  ev.on('emptyQueue', (q) => q.metadata?.channel?.send({ embeds: [embed('✅ القائمة خلصت.')] }).catch(() => {}));

  try {
    const { YoutubeExtractor } = require('discord-player-youtubei');
    await registerYoutube(player, YoutubeExtractor);
  } catch (e) {
    ytState = 'unavailable';
    console.error('[music] مصدر YouTube مش شغال:', e.message);
  }
  try {
    await player.extractors.loadMulti(DefaultExtractors);
  } catch (e) {
    console.error('[music] فشل تحميل المصادر:', e.message);
  }
  // Spotify / SoundCloud صراحةً (تشغيل مُجسَّر من غير أي مفاتيح API): لو المصدر
  // متسجل بالفعل من DefaultExtractors بنتخطاه، ولو مش موجود بنسجّله لوحده.
  try {
    const ext = require('@discord-player/extractor');
    for (const [label, Ext] of [['Spotify', ext.SpotifyExtractor], ['SoundCloud', ext.SoundCloudExtractor]]) {
      if (!Ext) continue;
      const already = [...player.extractors.store.values()].some((e) => e?.constructor === Ext || (Ext.identifier && e?.identifier === Ext.identifier));
      if (already) continue;
      try { await player.extractors.register(Ext, {}); console.log(`[music] مصدر ${label} اتسجّل`); }
      catch (e) { console.error(`[music] مصدر ${label} فشل تسجيله:`, e.message); }
    }
  } catch (e) { console.error('[music] فحص مصادر Spotify/SoundCloud:', e.message); }
  resolveMusicReady();
  console.log('🎵 نظام الموسيقى جاهز');
}

module.exports = {
  initMusic,
  ready: musicReady,
  awaitYoutubeReady,
  youtubeState: () => ytState,
  queryNeedsYoutube,
  YT_UNAVAILABLE_MSG,
};
