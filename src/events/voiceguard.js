// 🎙️ حارس الصوت: البوت يقعد في روم صوتية محددة أو يتنقل بين كل الرومات للأكثر نشاطًا
// (وضع all)، يسمع لحظيًا (بلا تسجيل دائم)،
// يحوّل الكلام لنص عبر Gemini، ولو فيه شتيمة/إهانة: تحذير ثم العقوبة المختارة
// (طرد افتراضيًا، أو كتم مؤقت timeout بمدة، أو كتم صوتي في الروم بمدة).
//
// حدود صريحة:
// - النسخ الصوتي تقريبي (لهجات/ضوضاء/كلام متداخل) — عشان كده الافتراضي تحذير أولًا.
// - يحتاج AI_API_KEY (Gemini) في .env؛ من غيره الخدمة تقعد في الروم وتلوّج بس، بلا إجراءات.
// - تعارض الصوت: البوت له اتصال صوتي واحد لكل سيرفر؛ لو الموسيقى/إذاعة القرآن شغالة
//   في روم تانية، الحارس مش هيزاحمها (بيستنى/يتنازل) ويلوّج التعارض.
// - الخصوصية: المقطع في الذاكرة فقط لحد النسخ ثم يُرمى؛ النص المسموع بيتسجل في لوج
//   الإجراء فقط عند مخالفة، وتنبيه «الروم مراقب» يتبعت عند بدء المراقبة.
const { Events, PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const access = require('../access');
const db = require('../db');
const core = require('../voiceGuardCore');

let voiceLib = null; let prism = null; let voipLib = null;
// الاستماع يحتاج @discordjs/voice (فيها VoiceReceiver) + prism-media لفك Opus.
// البوت أصلًا على discord-voip للموسيقى/الإذاعة، ودي نسخة مقصوصة بلا مستقبِل صوت،
// فالمكتبتين دول لازم يتثبتوا صراحة (package.json) — من غيرهم الحارس مش هيدخل أي روم.
try { voiceLib = require('@discordjs/voice'); } catch { /* ناقصة: يتلوّج بوضوح تحت */ }
try { prism = require('prism-media'); } catch { /* فك Opus */ }
try { voipLib = require('discord-voip'); } catch { /* لفحص تعارض اتصال الموسيقى/الإذاعة */ }

const sessions = new Map(); // guildId -> { conn, channelId }
const strikes = new Map();  // guildId:userId -> { n, t }
const STRIKE_WINDOW_MS = 30 * 60 * 1000;
// كشف أثناء الكلام لا بعد نهايته: نوافذ قصيرة متداخلة تُنسخ بالتوازي،
// وأول لفظ محظور يظهر ينفّذ فورًا. الحد الواقعي: النسخ السحابي يحتاج
// حدًا أدنى من الصوت + زمن طلب، فالهدف أقرب ما يمكن للفوري لا صفر ثانية.
const PCM_BYTES_PER_SEC = 48000 * 2 * 2; // ستيريو 48kHz 16-bit
const SILENCE_END_MS = 300;              // كان 800: انتظار الصمت قبل أي معالجة
const FIRST_WINDOW_MS = 900;             // أول نافذة بعد بدء الكلام
const WINDOW_EVERY_MS = 1200;            // ثم نافذة كل 1.2 ثانية أثناء استمرار الكلام
const WINDOW_SECONDS = 3;                // طول النافذة المتداخلة (آخر 3 ثوانٍ)
const MIN_WINDOW_SECONDS = 0.4;          // أقل من كده ضوضاء/نقرة
const MAX_INFLIGHT_PER_SPEAKER = 3;      // توازٍ محدود: نافذة لاحقة تشمل الكلمة لو تخطينا واحدة
const MAX_INFLIGHT_GLOBAL = 8;           // حماية كوتا Gemini عند كذا متكلم
const CLAIM_WINDOW_MS = 10000;           // منع تكرار العقوبة على نفس الكلام في النوافذ المتداخلة
const claims = new Map();                // guildId:userId:word -> ms آخر تنفيذ
let inflightGlobal = 0;

async function ensureTable() {
  await db.q(`CREATE TABLE IF NOT EXISTS voice_guard_log (
    id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, channel_id TEXT,
    word TEXT, transcript TEXT, action TEXT, created_at TIMESTAMPTZ DEFAULT now())`);
  // كتم صوتي مؤقت: ميعاد فك الكتم محفوظ عشان يتنفذ حتى لو البوت عمل ريستارت.
  await db.q(`CREATE TABLE IF NOT EXISTS voice_guard_mutes (
    guild_id TEXT, user_id TEXT, unmute_at TIMESTAMPTZ,
    PRIMARY KEY (guild_id, user_id))`);
  // كولداون تنبيه «الروم مراقب» محفوظ في DB عشان الريستارت ما يصفّروش ويكرر التنبيه.
  await db.q(`CREATE TABLE IF NOT EXISTS voice_guard_notices (
    guild_id TEXT, channel_id TEXT, last_at TIMESTAMPTZ,
    PRIMARY KEY (guild_id, channel_id))`);
}

// سلسلة موديلات النسخ: gemini-2.5-flash-lite لم يعد متاحًا لمشاريع جديدة (404)،
// فعند 404 نجرب البديل التالي ونتذكر الموديل الناجح حتى لا يتكرر 404 كل مقطع.
// أخطاء البوابة المؤقتة 502/503/504 (503 = الموديل مشغول/غير متاح مؤقتًا) تُعاد
// مرة واحدة على نفس الموديل بعد وقفة قصيرة، ثم ننتقل للموديل التالي بدل رمي المقطع.
const MODEL_CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash'];
const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAY_MS = 400; // كان 1500: الوقفة الطويلة كانت جزءًا من التأخير المحسوس
let workingModel = null;
let rateLimitedUntil = 0; // 429: تهدئة قصيرة بدل إغراق الكوتا بنوافذ متداخلة
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// سبب فشل fetch الحقيقي: «fetch failed» وحدها لا تقول شيئًا؛ السبب في e.cause
// (ENOTFOUND = DNS/حظر، ECONNRESET = قطع اتصال، UND_ERR_CONNECT_TIMEOUT = مهلة اتصال...).
function fetchCause(e) {
  const c = e?.cause;
  const code = c?.code || (e?.name === 'TimeoutError' ? 'TIMEOUT' : null);
  const detail = String(c?.message || e?.message || e).slice(0, 120);
  return code ? `${code}: ${detail}` : detail;
}

async function transcribe(wav, { fast = true } = {}) {
  const key = process.env.AI_API_KEY;
  if (!key) return { text: null, error: 'AI_API_KEY غير مضبوط في .env بتاع البوت' };
  if (Date.now() < rateLimitedUntil) return { text: null, error: 'Gemini رد 429 (كوتا) — تهدئة قصيرة', rateLimited: true };
  const envModel = process.env.VOICE_GUARD_MODEL || null;
  // المسار السريع: أسرع موديل ناجح معروف أولًا، وبديل واحد فقط — النافذة
  // المتداخلة التالية تعيد المحاولة طبيعيًا، فلا داعي لسلسلة طويلة تؤخر الأكشن.
  const chain = [...new Set([workingModel, envModel, ...MODEL_CHAIN].filter(Boolean))].slice(0, fast ? 2 : 4);
  const payload = JSON.stringify({
    contents: [{ parts: [
      { text: 'انسخ الكلام حرفيًا كما قيل، بما فيه الشتائم كما هي بلا حذف أو تلطيف أو نجوم. لو مفيش كلام واضح ارجع فاضي. النص فقط.' },
      { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } },
    ] }],
    generationConfig: { maxOutputTokens: 128 },
    // بلا temperature: الموديلات الجديدة ألغت معاملات العيّنة.
  });
  let lastError = null;
  const trail = []; // إعادة محاولة/تبديل موديل: يظهر في اللوج، وفي رسالة الفشل النهائية
  const note = (msg) => { trail.push(msg); console.log(`[voiceguard] ${msg}`); };
  for (let mi = 0; mi < chain.length; mi++) {
    const model = chain[mi];
    const nextModel = chain[mi + 1] || null;
    // محاولتان لكل موديل في المسار العادي؛ السريع محاولة واحدة ثم البديل
    // (النافذة التالية بعد 1.2 ثانية هي إعادة المحاولة الطبيعية).
    // 404 ينتقل للبديل فورًا في الحالتين.
    for (let attempt = 0; attempt < (fast ? 1 : 2); attempt++) {
      let res;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          // المفتاح في هيدر لا في الرابط (نفس أسلوب شات AI العامل بـBearer).
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: payload,
          signal: AbortSignal.timeout(fast ? 10000 : 30000),
        });
      } catch (e) {
        lastError = `فشل شبكي في طلب Gemini (${fetchCause(e)})`;
        console.error('[voiceguard] Gemini fetch', model, lastError);
        if (attempt === 0 && !fast) {
          note(`إعادة محاولة النسخ على ${model} بعد فشل شبكي`);
          await sleep(RETRY_DELAY_MS); continue;
        }
        if (nextModel) note(`تبديل موديل النسخ: ${model} ← ${nextModel} بعد فشل شبكي متكرر`);
        break; // جرّب الموديل التالي في السلسلة
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        console.error('[voiceguard] Gemini', res.status, model, body.slice(0, 200));
        lastError = `Gemini رد ${res.status} (الموديل ${model})`;
        if (res.status === 404) {
          if (workingModel === model) workingModel = null;
          if (nextModel) note(`تبديل موديل النسخ: ${model} ← ${nextModel} بعد 404`);
          break;
        }
        if (TRANSIENT_STATUSES.has(res.status)) {
          if (attempt === 0 && !fast) {
            note(`إعادة محاولة النسخ على ${model} بعد ${res.status}`);
            await sleep(RETRY_DELAY_MS); continue;
          }
          if (nextModel) note(`تبديل موديل النسخ: ${model} ← ${nextModel} بعد ${res.status} متكرر`);
          break; // جرّب الموديل التالي بدل رمي المقطع
        }
        if (res.status === 429) {
          rateLimitedUntil = Date.now() + 20000;
          return { text: null, error: lastError, rateLimited: true };
        }
        return { text: null, error: lastError };
      }
      if (workingModel !== model) {
        workingModel = model;
        console.log(`[voiceguard] موديل النسخ الناجح: ${model}`);
      }
      const j = await res.json().catch(() => null);
      const text = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ').trim() || null;
      return { text, model, error: text ? null : 'النسخ رجع فاضي (مفيش كلام واضح أو الموديل ما سمعش)' };
    }
  }
  const suffix = trail.length ? ` — المحاولات: ${trail.join('؛ ')}` : '';
  return { text: null, error: (lastError || 'كل موديلات النسخ فشلت') + suffix };
}

const ACTION_LABEL = { warn: 'تحذير', kick: 'طرد', timeout: 'كتم مؤقت', voice_mute: 'كتم صوتي في الروم' };

// تنفيذ عقوبة واحدة: يرجع { ok, why } — بلا ادعاء نجاح لو الصلاحيات/الرولات مانعة.
async function punish(guild, member, action, minutes, reason) {
  try {
    if (action === 'kick') {
      if (!member.kickable) return { ok: false, why: 'رول العضو أعلى من رول البوت أو مفيش صلاحية طرد (Kick Members)' };
      await member.kick(reason);
      return { ok: true };
    }
    if (action === 'timeout') {
      // timeout يحتاج Moderate Members وأعلى رول للبوت فوق العضو (member.moderatable).
      if (!member.moderatable) return { ok: false, why: 'رول العضو أعلى من رول البوت أو مفيش صلاحية كتم مؤقت (Moderate Members)' };
      await member.timeout(minutes * 60 * 1000, reason);
      return { ok: true };
    }
    if (action === 'voice_mute') {
      if (!member.voice?.channelId) return { ok: false, why: 'العضو مش في روم صوتية دلوقتي' };
      const me = guild.members.me;
      if (!me?.permissions?.has(PermissionFlagsBits.MuteMembers)) return { ok: false, why: 'مفيش صلاحية كتم صوتي (Mute Members) عند البوت' };
      if (member.roles.highest.position >= me.roles.highest.position && guild.ownerId !== me.id) {
        return { ok: false, why: 'رول العضو أعلى من أو يساوي رول البوت' };
      }
      await member.voice.setMute(true, reason);
      await db.q(`INSERT INTO voice_guard_mutes(guild_id,user_id,unmute_at) VALUES($1,$2,now()+($3||' minutes')::interval)
        ON CONFLICT (guild_id,user_id) DO UPDATE SET unmute_at=EXCLUDED.unmute_at`,
        [guild.id, member.id, String(minutes)]).catch(() => {});
      return { ok: true };
    }
    return { ok: false, why: 'إجراء غير معروف' };
  } catch (e) {
    return { ok: false, why: `خطأ من ديسكورد: ${String(e?.message || e).slice(0, 150)}` };
  }
}

async function act(guild, member, cfg, detection, transcript, channelId, timing = {}) {
  const actStartedAt = Date.now();
  const timingText = () => {
    const total = timing.windowStartedAt ? ((Date.now() - timing.windowStartedAt) / 1000).toFixed(1) : '?';
    const tx = timing.transcribeMs != null ? (timing.transcribeMs / 1000).toFixed(1) : '?';
    const actMs = ((Date.now() - actStartedAt) / 1000).toFixed(1);
    return ` ⏱️ نسخ ${tx}ث، إجراء ${actMs}ث، إجمالي من أول النافذة ${total}ث`;
  };
  const key = `${guild.id}:${member.id}`;
  const now = Date.now();
  const s = strikes.get(key);
  const prev = s && now - s.t < STRIKE_WINDOW_MS ? s.n : 0;
  const action = core.decide({ detection, strikes: prev, cfg });
  strikes.set(key, { n: prev + 1, t: now });
  const minutes = core.clampTimeoutMinutes(cfg);
  const durTxt = action === 'timeout' || action === 'voice_mute' ? ` لمدة ${core.formatDuration(minutes)}` : '';
  const logCh = cfg.log_channel ? guild.channels.cache.get(cfg.log_channel) : null;
  const sendLog = (t) => { if (logCh?.isTextBased?.()) logCh.send(t).catch(() => {}); };
  let outcome = action; // اللي اتنفذ فعليًا (للوج في DB)
  if (action === 'warn') {
    const next = ACTION_LABEL[core.punishmentAction(cfg)];
    member.send(`⚠️ تحذير من حارس الصوت في **${guild.name}**: اتسمعت إهانة («${detection.word}»). التكرار ممكن يؤدي لـ${next}.`).catch(() => {});
    sendLog(`🎙️ حارس الصوت: <@${member.id}> قال «${String(transcript).slice(0, 200)}» (لفظ: ${detection.word}) — الإجراء: تحذير${timingText()}`);
  } else {
    // DM لا يحجب العقوبة: الكتم يتنفذ فورًا والرسالة تمشي بالتوازي،
    // والطرد وحده ينتظر الرسالة بحد أقصى 700ms (لأنه يقطع إمكانية الإرسال بعده).
    const dm = member.send(`🎙️ حارس الصوت في **${guild.name}**: اتسمعت إهانة («${detection.word}») — العقوبة: ${ACTION_LABEL[action]}${durTxt}.`).catch(() => {});
    if (action === 'kick') await Promise.race([dm, sleep(700)]);
    const reason = `حارس الصوت: إهانة صوتية (${detection.word})`;
    let res = await punish(guild, member, action, minutes, reason);
    if (!res.ok && action !== 'kick' && cfg.fallback_to_kick === true) {
      // احتياطي صريح اختاره الأدمن فقط — مش طرد بديل صامت.
      const fb = await punish(guild, member, 'kick', minutes, reason);
      if (fb.ok) {
        outcome = 'kick_fallback';
        sendLog(`🎙️ حارس الصوت: <@${member.id}> قال «${String(transcript).slice(0, 200)}» (لفظ: ${detection.word}) — تعذر ${ACTION_LABEL[action]}${durTxt} (${res.why})، واتنفذ الاحتياطي المختار: طرد${timingText()}`);
      } else {
        outcome = `${action}_failed`;
        sendLog(`⚠️ حارس الصوت: تعذر ${ACTION_LABEL[action]}${durTxt} على <@${member.id}> (${res.why})، وتعذر الاحتياطي (طرد) كمان (${fb.why}).`);
      }
    } else if (res.ok) {
      sendLog(`🎙️ حارس الصوت: <@${member.id}> قال «${String(transcript).slice(0, 200)}» (لفظ: ${detection.word}) — الإجراء: ${ACTION_LABEL[action]}${durTxt}${timingText()}`);
    } else {
      outcome = `${action}_failed`;
      sendLog(`⚠️ حارس الصوت: تعذر ${ACTION_LABEL[action]}${durTxt} على <@${member.id}> — ${res.why}.`);
    }
  }
  await db.q('INSERT INTO voice_guard_log(guild_id,user_id,channel_id,word,transcript,action) VALUES($1,$2,$3,$4,$5,$6)',
    [guild.id, member.id, channelId, detection.word, String(transcript).slice(0, 500),
      action === 'timeout' || action === 'voice_mute' ? `${outcome}:${minutes}m` : outcome]).catch(() => {});
}

// فك الكتم الصوتي المنتهي (بيشتغل دوريًا وبيغطي ما بعد الريستارت).
async function sweepMutes(client) {
  const rows = await db.q('SELECT guild_id,user_id FROM voice_guard_mutes WHERE unmute_at<=now() LIMIT 50')
    .then((r) => r?.rows || []).catch(() => []);
  for (const row of rows) {
    const guild = client.guilds.cache.get(row.guild_id);
    const member = guild?.members.cache.get(row.user_id);
    if (member?.voice?.channelId && member.voice.serverMute) {
      await member.voice.setMute(false, 'حارس الصوت: انتهت مدة الكتم الصوتي').catch(() => {});
    }
    await db.q('DELETE FROM voice_guard_mutes WHERE guild_id=$1 AND user_id=$2', [row.guild_id, row.user_id]).catch(() => {});
  }
}

const diagAt = new Map(); // guildId:kind -> ms (ضد إغراق روم اللوج بنفس التشخيص)
function diag(guild, cfg, kind, msg) {
  console.error(`[voiceguard] ${guild.name}: ${msg}`);
  const k = `${guild.id}:${kind}`;
  if (Date.now() - (diagAt.get(k) || 0) < 5 * 60 * 1000) return;
  diagAt.set(k, Date.now());
  const logCh = cfg?.log_channel ? guild.channels.cache.get(cfg.log_channel) : null;
  if (logCh?.isTextBased?.()) logCh.send(`⚠️ حارس الصوت (تشخيص): ${msg}`).catch(() => {});
}

// عدّ أخطاء فك تشفير DAVE: إطارات صمت/انتقال مفاتيح بتوصل غير مشفرة أحيانًا
// (DecryptionFailed/UnencryptedWhenPassthroughDisabled) وهي جزئية وانتقالية،
// فما نعلنهاش من أول مرة — بس لو اتكررت بلا صوت ناجح نلوّج ونسترد بإعادة دخول.
const decryptStats = new Map(); // guildId -> { errors, lastSuccessAt, lastRecoveryAt }
const DECRYPT_ERROR_THRESHOLD = 15;
const DECRYPT_RECOVERY_COOLDOWN_MS = 10 * 60 * 1000;
function decryptStat(guildId) {
  let st = decryptStats.get(guildId);
  if (!st) { st = { errors: 0, lastSuccessAt: 0, lastRecoveryAt: 0 }; decryptStats.set(guildId, st); }
  return st;
}
function noteDecryptError(guild, cfg, err) {
  const st = decryptStat(guild.id);
  st.errors += 1;
  const noSuccess = Date.now() - st.lastSuccessAt > 60 * 1000;
  if (st.errors < DECRYPT_ERROR_THRESHOLD || !noSuccess) return;
  diag(guild, cfg, 'decrypt', `أخطاء فك تشفير DAVE اتكررت ${st.errors} مرة بلا صوت ناجح (${String(err?.message || err).slice(0, 120)}) — بنعيد دخول الروم للاسترداد`);
  st.errors = 0;
  if (Date.now() - st.lastRecoveryAt < DECRYPT_RECOVERY_COOLDOWN_MS) return;
  st.lastRecoveryAt = Date.now();
  const cur = sessions.get(guild.id);
  if (cur) { try { cur.conn.destroy(); } catch { /* ignore */ } sessions.delete(guild.id); }
  setTimeout(() => { if (clientRef) syncGuild(clientRef, guild).catch(() => {}); }, 5000).unref?.();
}

function listen(guild, conn, cfg) {
  const receiver = conn.receiver;
  receiver.speaking.on('start', (userId) => {
    try {
      cfg = sessions.get(guild.id)?.cfg || cfg; // أحدث إعدادات من آخر مزامنة
      const speakingStartedAt = Date.now();
      // جلب العضو بالتوازي مع الاشتراك في الصوت: انتظار fetch قبل الاشتراك
      // كان يضيّع أول الكلام ويؤخر كل شيء لو العضو مش في الكاش.
      const memberPromise = (async () => {
        let member = guild.members.cache.get(userId);
        if (!member) member = await guild.members.fetch(userId).catch(() => null);
        if (!member) { diag(guild, cfg, 'member', `مش قادر أجيب بيانات العضو ${userId} من ديسكورد`); return null; }
        const exempt = core.isExempt({
          bot: member.user.bot, isOwner: guild.ownerId === userId,
          isAdmin: member.permissions.has(PermissionFlagsBits.Administrator),
          roleIds: [...member.roles.cache.keys()],
        }, cfg);
        if (exempt) {
          if (process.env.VOICE_GUARD_DEBUG === '1') diag(guild, cfg, `exempt:${userId}`, `<@${userId}> اتكلم بس مستثنى (مالك/أدمن/رول مستثنى) — مفيش إجراء`);
          return null;
        }
        return member;
      })();
      // prism-media محتاج مكتبة Opus فعلية (@discordjs/opus أو opusscript)؛
      // من غيرها إنشاء الـDecoder بيرمي وبيوقع العملية كلها (ريستارت + تكرار تنبيه).
      let decoder;
      try {
        decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
      } catch (e) {
        diag(guild, cfg, 'opus', `مكتبة فك Opus ناقصة (${String(e?.message || e).slice(0, 120)}) — شغّل npm install في مجلد البوت وبعدين ريستارت`);
        return;
      }
      const opus = receiver.subscribe(userId, { end: { behavior: voiceLib.EndBehaviorType.AfterSilence, duration: SILENCE_END_MS } });
      // بافر PCM منزلق: نحتفظ بآخر ~6 ثوانٍ فقط (النافذة 3 ثوانٍ + هامش)،
      // فالكلام الطويل لا يتراكم ولا ينتظر نهاية مقطع 15 ثانية كما قبل.
      let chunks = []; let baseBytes = 0; let totalBytes = 0;
      let ended = false; let inflight = 0; let timer = null;
      const snapshot = (endBytes) => {
        const windowBytes = Math.min(endBytes, WINDOW_SECONDS * PCM_BYTES_PER_SEC);
        const startBytes = endBytes - windowBytes;
        const parts = []; let pos = baseBytes;
        for (const c of chunks) {
          const cEnd = pos + c.length;
          if (cEnd > startBytes && pos < endBytes) {
            parts.push(c.subarray(Math.max(0, startBytes - pos), Math.min(c.length, endBytes - pos)));
          }
          pos = cEnd;
          if (pos >= endBytes) break;
        }
        return { pcm: Buffer.concat(parts), startBytes };
      };
      const prune = () => {
        const keepFrom = totalBytes - 6 * PCM_BYTES_PER_SEC;
        while (chunks.length && baseBytes + chunks[0].length <= keepFrom) {
          baseBytes += chunks[0].length; chunks.shift();
        }
      };
      // معالجة نافذة واحدة بالتوازي مع باقي النوافذ: أول كشف ينفّذ فورًا،
      // والمطالبة (claim) تمنع تكرار العقوبة على نفس الكلام المتداخل.
      const processWindow = async (isFinal) => {
        const endBytes = totalBytes;
        if (endBytes < MIN_WINDOW_SECONDS * PCM_BYTES_PER_SEC) return;
        if (inflight >= MAX_INFLIGHT_PER_SPEAKER || inflightGlobal >= MAX_INFLIGHT_GLOBAL) return; // النافذة التالية تشمل الكلمة
        const member = await memberPromise;
        if (!member) return;
        const { pcm, startBytes } = snapshot(endBytes);
        // مونو 16kHz + قص صمت: أصغر طلب ممكن بجودة نسخ كافية.
        const mono = core.trimSilenceMono(core.downmixMono16k(pcm));
        if (mono.length < MIN_WINDOW_SECONDS * 16000 * 2) return;
        const st = decryptStat(guild.id);
        st.errors = 0; st.lastSuccessAt = Date.now();
        const wav = core.pcmToWav(mono, 16000, 1);
        const windowStartedAt = speakingStartedAt + (startBytes / PCM_BYTES_PER_SEC) * 1000;
        const txStartedAt = Date.now();
        inflight += 1; inflightGlobal += 1;
        let result;
        try {
          result = await transcribe(wav, { fast: true });
        } catch (e) {
          result = { text: null, error: String(e?.message || e).slice(0, 150) };
        } finally {
          inflight -= 1; inflightGlobal -= 1;
        }
        const transcribeMs = Date.now() - txStartedAt;
        const { text, error } = result;
        if (!text) {
          // فشل نافذة متداخلة لا يُعلن كل مرة (النافذة التالية تعيد المحاولة)؛
          // الإعلان عند النافذة الأخيرة فقط، و429 مهدّأ أصلًا.
          if (isFinal && !result.rateLimited) diag(guild, cfg, 'transcribe', `سمعت <@${userId}> بس النسخ فشل: ${error || 'سبب غير معروف'}`);
          return;
        }
        const detection = core.detect(text, cfg);
        if (!detection) {
          if (process.env.VOICE_GUARD_DEBUG === '1') diag(guild, cfg, `nodetect:${userId}`, `اتنسخ من <@${userId}>: «${String(text).slice(0, 150)}» — مفيش لفظ ممنوع (ألفاظ إضافية محمّلة: ${String(cfg.extra_words || 'لا شيء').slice(0, 200)})`);
          return;
        }
        // مطالبة ذرية قبل التنفيذ: نوافذ متداخلة كثيرة قد ترى نفس الشتيمة،
        // واحدة فقط تنفّذ. المقايضة: تكرار نفس اللفظ خلال 10 ثوانٍ يُحسب مرة.
        const claimKey = `${guild.id}:${userId}:${detection.word}`;
        const now = Date.now();
        if (now - (claims.get(claimKey) || 0) < CLAIM_WINDOW_MS) return;
        claims.set(claimKey, now);
        if (claims.size > 500) { for (const [k, t] of claims) if (now - t > CLAIM_WINDOW_MS) claims.delete(k); }
        console.log(`[voiceguard] كشف «${detection.word}» من ${userId} — نسخ ${(transcribeMs / 1000).toFixed(1)}ث، من أول النافذة ${((now - windowStartedAt) / 1000).toFixed(1)}ث`);
        await act(guild, member, cfg, detection, text, conn.joinConfig.channelId, { windowStartedAt, transcribeMs });
      };
      const scheduleWindow = (delay) => {
        if (ended) return;
        timer = setTimeout(() => {
          processWindow(false).catch((e) => diag(guild, cfg, 'segment', `خطأ أثناء معالجة نافذة صوتية: ${String(e?.message || e).slice(0, 150)}`));
          scheduleWindow(WINDOW_EVERY_MS);
        }, delay);
        timer.unref?.();
      };
      scheduleWindow(FIRST_WINDOW_MS);
      const finish = () => {
        if (ended) return; ended = true;
        if (timer) clearTimeout(timer);
        // نافذة أخيرة فورية عند الصمت (300ms) بدل انتظار نهاية مقطع طويل.
        processWindow(true).catch((e) => diag(guild, cfg, 'segment', `خطأ أثناء معالجة مقطع صوتي: ${String(e?.message || e).slice(0, 150)}`));
      };
      opus.on('error', (e) => {
        // خطأ فك تشفير DAVE: عدّه وتخطَّ الإطار بدل إعلان مخيف أو موت المجرى.
        if (/decrypt/i.test(String(e?.message || e))) { noteDecryptError(guild, cfg, e); return; }
        diag(guild, cfg, 'opus-stream', `خطأ في استقبال الصوت: ${String(e?.message || e).slice(0, 120)}`);
      });
      decoder.on('error', (e) => diag(guild, cfg, 'decoder', `خطأ في فك الصوت: ${String(e?.message || e).slice(0, 120)}`));
      // كتابة يدوية بدل pipe: إطار غير قابل للفك يتخطى بدل ما يموت مجرى Opus كله.
      opus.on('data', (chunk) => { try { decoder.write(chunk); } catch { /* إطار تالف: تخطي */ } });
      opus.on('end', () => { try { decoder.end(); } catch { finish(); } });
      decoder.on('data', (d) => { chunks.push(d); totalBytes += d.length; prune(); });
      decoder.on('end', finish);
    } catch (e) {
      diag(guild, cfg, 'speaking', `خطأ في معالج الكلام: ${String(e?.message || e).slice(0, 150)}`);
    }
  });
}
const lastActivity = new Map(); // guildId:channelId -> ms (آخر دخول/حركة صوتية معروفة)
const lastNotice = new Map();   // guildId:channelId -> ms (ضد تكرار تنبيه «الروم مراقب»)
const NOTICE_COOLDOWN_MS = 30 * 60 * 1000;
let clientRef = null;
const syncTimers = new Map();

function roomsOf(guild) {
  const rooms = [];
  for (const ch of guild.channels.cache.values()) {
    if (!ch?.isVoiceBased?.() || ch.id === guild.afkChannelId) continue;
    const members = [...(ch.members?.values?.() || [])].filter((m) => !m.user.bot).length;
    rooms.push({ id: ch.id, members, lastActivity: lastActivity.get(`${guild.id}:${ch.id}`) || 0 });
  }
  return rooms;
}

const syncLocks = new Map(); // guildId -> Promise (منع syncs متزامنة تتسابق على الاتصال/التنبيه)
function syncGuild(client, guild) {
  const prev = syncLocks.get(guild.id) || Promise.resolve();
  const run = prev.then(() => syncGuildInner(client, guild)).catch(() => {});
  syncLocks.set(guild.id, run);
  return run;
}

async function syncGuildInner(client, guild) {
  const cfg = { ...core.DEFAULTS, ...(await config.get(guild.id, 'voiceguard', 60000).catch(() => ({}))) };
  const cur = sessions.get(guild.id);
  const allMode = cfg.mode === 'all';
  if (!cfg.enabled || (!allMode && !cfg.channel)) {
    if (cur) { cur.conn.destroy(); sessions.delete(guild.id); }
    return;
  }
  // بوابة الاشتراك: لو حارس الصوت خدمة مدفوعة والسيرفر مش مشترك، ما يشتغلش
  if (!(await access.ok(guild.id, 'voiceguard').catch(() => true))) {
    if (cur) { cur.conn.destroy(); sessions.delete(guild.id); }
    return;
  }
  if (!voiceLib || !prism?.opus?.Decoder) {
    // تنبيه مرة واحدة في روم اللوج بدل الفشل الصامت: الحل npm install في مجلد البوت.
    console.error('[voiceguard] @discordjs/voice أو prism-media غير مثبّتة — شغّل npm install في مجلد البوت');
    const k = `missing:${guild.id}`;
    if (cfg.log_channel && Date.now() - (lastNotice.get(k) || 0) > NOTICE_COOLDOWN_MS) {
      lastNotice.set(k, Date.now());
      const logCh = guild.channels.cache.get(cfg.log_channel);
      if (logCh?.isTextBased?.()) logCh.send('⚠️ حارس الصوت مفعّل بس مكتبات الاستماع (@discordjs/voice + prism-media) مش مثبّتة على جهاز البوت. شغّل `npm install` في مجلد البوت وبعدين ريستارت.').catch(() => {});
    }
    return;
  }
  // الروم المطلوبة: محددة في وضع single، أو الأكثر نشاطًا في وضع all (تنقّل لا تزامن:
  // اتصال صوتي واحد فقط لكل سيرفر، فالبوت يراقب روم واحدة في كل لحظة).
  const targetId = allMode
    ? core.pickRoom(roomsOf(guild), cfg, cur?.channelId || null, cur?.joinedAt || 0, Date.now())
    : cfg.channel;
  if (!targetId) { // كل الرومات فاضية/مستثناة: اخرج واستنى نشاط
    if (cur) { cur.conn.destroy(); sessions.delete(guild.id); }
    return;
  }
  const channel = guild.channels.cache.get(targetId);
  if (!channel?.isVoiceBased?.()) return;
  const existing = voiceLib.getVoiceConnection(guild.id);
  // الموسيقى/الإذاعة على discord-voip وسجل اتصالاتها منفصل عن @discordjs/voice،
  // فلازم نفحص المكتبتين وإلا الحارس يسرق الاتصال من الموسيقى.
  const voipExisting = voipLib?.getVoiceConnection?.(guild.id);
  if (voipExisting) {
    if (cur) { cur.conn.destroy(); sessions.delete(guild.id); }
    console.log(`[voiceguard] ${guild.name}: الاتصال الصوتي مشغول (موسيقى/إذاعة)، الحارس مستني`);
    return;
  }
  if (existing && (!cur || existing !== cur.conn)) {
    // الموسيقى/إذاعة القرآن مستخدمة الاتصال — الحارس يتنازل ومش بيزاحمها.
    if (cur) sessions.delete(guild.id);
    console.log(`[voiceguard] ${guild.name}: الاتصال الصوتي مشغول (موسيقى/إذاعة)، الحارس مستني`);
    return;
  }
  if (cur && cur.channelId === targetId) { cur.cfg = cfg; return; }
  if (cur) cur.conn.destroy();
  const conn = voiceLib.joinVoiceChannel({
    channelId: targetId, guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator, selfDeaf: false, selfMute: true,
    // DAVE E2EE إلزامي (إطفاؤه = رفض اتصال 4017) — صراحةً true، وسماحية أعلى
    // لأخطاء فك التشفير الانتقالية عند دخول/خروج الأعضاء بدل قطع الاستقبال.
    daveEncryption: true,
    decryptionFailureTolerance: 100,
  });
  sessions.set(guild.id, { conn, channelId: targetId, joinedAt: Date.now(), cfg });
  listen(guild, conn, cfg);
  const noticeKey = `${guild.id}:${targetId}`;
  if (cfg.notice && cfg.log_channel && Date.now() - (lastNotice.get(noticeKey) || 0) > NOTICE_COOLDOWN_MS) {
    lastNotice.set(noticeKey, Date.now());
    // تأكيد الكولداون من DB (بيعدي الريستارت): لو آخر تنبيه من أقل من الكولداون، ما نكررش.
    const recent = await db.q(`SELECT 1 FROM voice_guard_notices WHERE guild_id=$1 AND channel_id=$2 AND last_at > now() - ($3 || ' milliseconds')::interval`,
      [guild.id, targetId, String(NOTICE_COOLDOWN_MS)]).then((r) => (r?.rows || []).length > 0).catch(() => false);
    if (!recent) {
      await db.q(`INSERT INTO voice_guard_notices(guild_id,channel_id,last_at) VALUES($1,$2,now())
        ON CONFLICT (guild_id,channel_id) DO UPDATE SET last_at=now()`, [guild.id, targetId]).catch(() => {});
      const logCh = guild.channels.cache.get(cfg.log_channel);
      if (logCh?.isTextBased?.()) logCh.send(`🎙️ حارس الصوت شغال في <#${targetId}>${allMode ? ' (وضع كل الرومات: بيتنقل للروم الأكثر نشاطًا)' : ''}: الروم مراقب لحظيًا ضد الشتائم (بلا تسجيل دائم).`).catch(() => {});
    }
  }
  if (!process.env.AI_API_KEY) console.error('[voiceguard] AI_API_KEY غير مضبوط — المراقبة بلا نسخ/إجراءات');
  if (!prism?.opus?.Decoder) console.error('[voiceguard] prism-media غير متاح — فك الصوت مش شغال');
}

function scheduleSync(guild) {
  if (!clientRef || syncTimers.has(guild.id)) return;
  syncTimers.set(guild.id, setTimeout(() => {
    syncTimers.delete(guild.id);
    syncGuild(clientRef, guild).catch(() => {});
  }, 3000).unref?.());
}

module.exports = [
  {
    name: Events.ClientReady,
    once: true,
    async execute(client) {
      clientRef = client;
      await ensureTable().catch(() => {});
      const tick = async () => { for (const g of client.guilds.cache.values()) await syncGuild(client, g).catch(() => {}); };
      await tick();
      setInterval(tick, 30000).unref?.();
      await sweepMutes(client).catch(() => {});
      setInterval(() => sweepMutes(client).catch(() => {}), 60000).unref?.();
    },
  },
  {
    // نشاط صوتي جديد (دخول/تنقل/فك كتم): حدّث آخر نشاط وجدول مزامنة سريعة
    // عشان وضع «كل الرومات» يلحق الروم النشطة بدل انتظار الدورة الدورية.
    name: Events.VoiceStateUpdate,
    execute(oldState, newState) {
      const guild = newState.guild;
      if (!guild || newState.member?.user?.bot) return;
      if (newState.channelId) lastActivity.set(`${guild.id}:${newState.channelId}`, Date.now());
      if (oldState.channelId !== newState.channelId || (oldState.selfMute && !newState.selfMute)) scheduleSync(guild);
    },
  },
];
