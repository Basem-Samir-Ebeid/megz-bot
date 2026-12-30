// ⏱️ مؤقّت وقت التشغيل في الروم الصوتي: لما البوت يبقى في روم صوتي، حالة الروم
// (Voice Channel Status — النص اللي بيظهر تحت اسم الروم) بتعرض مدة وجوده
// المتواصلة بصيغة HH:MM:SS بس (من غير إيموجي ولا اسم بوت)، وبتتحدّث كل 5 ثوانٍ.
// ملحوظة مكان العرض: العدّاد الأخضر اللي بيظهر على يمين اسم الروم في الموبايل
// (زي سيرفر WONKA) ده عدّاد مدة مكالمة أصلي من عميل Discord نفسه، مش حالة
// الروم، والبوت ما يقدرش يتحكم في مكانه أو لونه؛ وكبسولة حد الأعضاء بتزاحمه
// في نفس المكان. حالة الروم مكانها تحت الاسم دايمًا، فالتايمر وحده أقرب شكل.
// ليه مش إعادة تسمية الروم؟ Discord بيحدّ إعادة التسمية لمرتين كل 10 دقايق لكل روم،
// وكمان بيغيّر اسم روم صاحب السيرفر. حالة الروم مفيهاش الحد ده عمليًا.
// التوجل من الداشبورد: voice_timer في خدمة البوت (music/quranradio/voiceguard)، الافتراضي شغال.
const config = require('./config');
const botRole = require('./botRole');
let errors = null; try { errors = require('./errors'); } catch { /* */ }

const SERVICE_BY_ROLE = { main: 'music', music: 'music', quran: 'quranradio', voice: 'voiceguard' };

function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(sec)}`;
}
function statusText(joinedAt, now = Date.now()) {
  return fmtElapsed(now - joinedAt);
}
// حالة كتبها إنسان/بوت آخر لا نكتب فوقها: اللي نعتبره بتاعنا هو صيغة التايمر
// الحالية أو الصيغة القديمة «⏱️ HH:MM:SS • اسم».
const OWN_STATUS = /^(\d{2,}:\d{2}:\d{2}|⏱️?\s*\d{2,}:\d{2}:\d{2}\s*•.*)$/;
// معدل التحديث: Discord ما بينشرش حد الـbucket الخاص بمسار voice-status،
// والتحديث كل ثانية لكل روم مخاطرة 429 بلا فايدة بصرية كبيرة؛ 5 ثوانٍ أسرع
// معدل آمن عمليًا، ومع تراجع تلقائي عند 429 (احترام retry_after).
const TICK_MS = 5000;
const cooldownUntil = new Map(); // channelId -> timestamp (بعد 429)

const SET_VOICE_STATUS = 1n << 48n; // SET_VOICE_CHANNEL_STATUS (مش موجود في discord.js القديم عندنا)
const warned = new Set();
async function setStatus(client, channelId, status, guild = null, now = Date.now()) {
  if (status && (cooldownUntil.get(channelId) || 0) > now) return false; // في تراجع 429
  try {
    await client.rest.put(`/channels/${channelId}/voice-status`, { body: { status } });
    warned.delete(channelId); // نجاح بعد فشل: لو وقع تاني بعدين يتسجل من جديد
    return true;
  } catch (e) {
    if (e.status === 429 || e.code === 429) {
      const retry = Number(e.retryAfter ?? e.rawError?.retry_after ?? 30);
      cooldownUntil.set(channelId, now + Math.max(30, retry) * 1000);
      return false;
    }
    // السبب الشائع: رول البوت ما فيهاش صلاحية Set Voice Channel Status (البوتات اتدعت قبل الميزة).
    // إصلاح ذاتي: لو البوت يقدر يدير الرولات، يضيف الصلاحية لروله الخاص ويعيد المحاولة مرة.
    if (status && guild && (e.code === 50013 || e.status === 403)) {
      try {
        const me = guild.members.me;
        const role = me?.roles?.botRole || me?.roles?.cache?.find((r) => r.managed);
        if (role && !(BigInt(role.permissions.bitfield) & SET_VOICE_STATUS)) {
          await role.setPermissions(BigInt(role.permissions.bitfield) | SET_VOICE_STATUS, 'MeGz voice timer');
          await client.rest.put(`/channels/${channelId}/voice-status`, { body: { status } });
          console.log('[voice-timer] أضفت صلاحية Set Voice Channel Status لرول البوت والمؤقّت اشتغل');
          return true;
        }
      } catch { /* مفيش Manage Roles أو الرول أعلى من البوت */ }
    }
    if (status && !warned.has(channelId)) {
      warned.add(channelId);
      const msg = `[voice-timer] فشل وضع حالة الروم ${channelId}: ${e.code || e.status || ''} ${e.message} — ادّي رول البوت صلاحية «Set Voice Channel Status» في إعدادات السيرفر`;
      console.error(msg);
      errors?.report?.('voice-timer', new Error(msg));
    }
    return false;
  }
}

// sessions: guildId -> { channelId, joinedAt }
const sessions = new Map();

async function tick(client, now = Date.now()) {
  const service = SERVICE_BY_ROLE[botRole.me.role] || 'music';
  for (const guild of client.guilds.cache.values()) {
    if (!guild.members?.me) await guild.members.fetchMe?.().catch(() => null);
    const chId = guild.members?.me?.voice?.channelId || guild.voiceStates?.cache?.get(client.user?.id)?.channelId || null;
    const prev = sessions.get(guild.id);
    if (!chId) {
      if (prev) { sessions.delete(guild.id); await setStatus(client, prev.channelId, null, guild, now); }
      continue;
    }
    if (!prev || prev.channelId !== chId) {
      if (prev) await setStatus(client, prev.channelId, null, guild, now);
      sessions.set(guild.id, { channelId: chId, joinedAt: now });
    }
    const cfg = await Promise.race([
      config.get(guild.id, service).catch(() => ({})),
      new Promise((r) => setTimeout(() => r({}), 3000)),
    ]);
    if (cfg.voice_timer === false) {
      if (prev?.shown) { prev.shown = false; prev.lastText = null; await setStatus(client, chId, null, guild, now); }
      continue;
    }
    const s = sessions.get(guild.id);
    const text = statusText(s.joinedAt, now);
    if (text === s.lastText && s.shown) continue; // مفيش تغيير: ما نضربش API
    // حماية حالة إنسان/بوت آخر: لو حالة الروم الحالية مش بتاعتنا، سيبها.
    const existing = guild.channels?.cache?.get?.(chId)?.status;
    if (existing && existing !== s.lastText && !OWN_STATUS.test(existing)) { s.shown = false; continue; }
    s.shown = await setStatus(client, chId, text, guild, now);
    if (s.shown) s.lastText = text;
    if (s.shown && !s.logged) { s.logged = true; console.log(`[voice-timer] المؤقّت ظاهر في روم ${chId}: ${text}`); }
    if (!s.shown) s.logged = false;
  }
}

function startVoiceTimer(client) {
  let running = false;
  const run = () => {
    if (running) return; running = true;
    tick(client).catch((e) => console.error('[voice-timer]', e.message)).finally(() => { running = false; });
  };
  run();
  // دخول/خروج البوت نفسه: تحديث فوري بدل انتظار الدقيقة (وكمان بيغطي الدخول بعد ready)
  client.on?.('voiceStateUpdate', (oldS, newS) => {
    if (newS?.id === client.user?.id || oldS?.id === client.user?.id) run();
  });
  const t = setInterval(run, TICK_MS);
  if (t.unref) t.unref();
  return t;
}

module.exports = { startVoiceTimer, fmtElapsed, statusText, _tick: tick, _sessions: sessions, SERVICE_BY_ROLE, SET_VOICE_STATUS, TICK_MS, OWN_STATUS, _cooldownUntil: cooldownUntil };
