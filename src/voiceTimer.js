// ⏱️ مؤقّت وقت التشغيل في الروم الصوتي (زي Cesium): لما البوت يبقى في روم صوتي،
// حالة الروم (Voice Channel Status — النص اللي بيظهر تحت اسم الروم) بتعرض مدة
// وجوده المتواصلة HH:MM:SS وبتتحدّث كل دقيقة.
// ليه مش إعادة تسمية الروم؟ Discord بيحدّ إعادة التسمية لمرتين كل 10 دقايق لكل روم،
// وكمان بيغيّر اسم روم صاحب السيرفر. حالة الروم مفيهاش الحد ده عمليًا.
// التوجل من الداشبورد: voice_timer في خدمة البوت (music/quranradio/voiceguard)، الافتراضي شغال.
const config = require('./config');
const botRole = require('./botRole');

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

async function setStatus(client, channelId, status) {
  try {
    await client.rest.put(`/channels/${channelId}/voice-status`, { body: { status } });
    return true;
  } catch { return false; } // تجميلي — الفشل (صلاحيات/ريت ليمت) مش خطأ
}

// sessions: guildId -> { channelId, joinedAt }
const sessions = new Map();

async function tick(client, now = Date.now()) {
  const service = SERVICE_BY_ROLE[botRole.me.role] || 'music';
  for (const guild of client.guilds.cache.values()) {
    const chId = guild.members?.me?.voice?.channelId || null;
    const prev = sessions.get(guild.id);
    if (!chId) {
      if (prev) { sessions.delete(guild.id); await setStatus(client, prev.channelId, null); }
      continue;
    }
    if (!prev || prev.channelId !== chId) {
      if (prev) await setStatus(client, prev.channelId, null);
      sessions.set(guild.id, { channelId: chId, joinedAt: now });
    }
    const cfg = await config.get(guild.id, service).catch(() => ({}));
    if (cfg.voice_timer === false) {
      if (prev?.shown) { prev.shown = false; await setStatus(client, chId, null); }
      continue;
    }
    const s = sessions.get(guild.id);
    s.shown = await setStatus(client, chId, statusText(botRole.me.name, s.joinedAt, now));
  }
}

function startVoiceTimer(client) {
  const run = () => tick(client).catch((e) => console.error('[voice-timer]', e.message));
  run();
  const t = setInterval(run, 60000);
  if (t.unref) t.unref();
  return t;
}

module.exports = { startVoiceTimer, fmtElapsed, statusText, _tick: tick, _sessions: sessions, SERVICE_BY_ROLE };
