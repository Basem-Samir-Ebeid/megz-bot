// ⏱️ مؤقّت وقت التشغيل في الروم الصوتي (زي Cesium): لما البوت يبقى في روم صوتي،
// حالة الروم (Voice Channel Status — النص اللي بيظهر تحت اسم الروم) بتعرض مدة
// وجوده المتواصلة HH:MM:SS وبتتحدّث كل دقيقة.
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
function statusText(name, joinedAt, now = Date.now()) {
  return `⏱️ ${fmtElapsed(now - joinedAt)} • ${name}`;
}

const SET_VOICE_STATUS = 1n << 48n; // SET_VOICE_CHANNEL_STATUS (مش موجود في discord.js القديم عندنا)
const warned = new Set();
async function setStatus(client, channelId, status, guild = null) {
  try {
    await client.rest.put(`/channels/${channelId}/voice-status`, { body: { status } });
    warned.delete(channelId); // نجاح بعد فشل: لو وقع تاني بعدين يتسجل من جديد
    return true;
  } catch (e) {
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
      if (prev) { sessions.delete(guild.id); await setStatus(client, prev.channelId, null, guild); }
      continue;
    }
    if (!prev || prev.channelId !== chId) {
      if (prev) await setStatus(client, prev.channelId, null, guild);
      sessions.set(guild.id, { channelId: chId, joinedAt: now });
    }
    const cfg = await Promise.race([
      config.get(guild.id, service).catch(() => ({})),
      new Promise((r) => setTimeout(() => r({}), 3000)),
    ]);
    if (cfg.voice_timer === false) {
      if (prev?.shown) { prev.shown = false; await setStatus(client, chId, null, guild); }
      continue;
    }
    const s = sessions.get(guild.id);
    const text = statusText(botRole.me.name, s.joinedAt, now);
    s.shown = await setStatus(client, chId, text, guild);
    if (s.shown && !s.logged) { s.logged = true; console.log(`[voice-timer] المؤقّت ظاهر في روم ${chId}: ${text}`); }
    if (!s.shown) s.logged = false;
  }
}

function startVoiceTimer(client) {
  const run = () => tick(client).catch((e) => console.error('[voice-timer]', e.message));
  run();
  // دخول/خروج البوت نفسه: تحديث فوري بدل انتظار الدقيقة (وكمان بيغطي الدخول بعد ready)
  client.on?.('voiceStateUpdate', (oldS, newS) => {
    if (newS?.id === client.user?.id || oldS?.id === client.user?.id) run();
  });
  const t = setInterval(run, 60000);
  if (t.unref) t.unref();
  return t;
}

module.exports = { startVoiceTimer, fmtElapsed, statusText, _tick: tick, _sessions: sessions, SERVICE_BY_ROLE, SET_VOICE_STATUS };
