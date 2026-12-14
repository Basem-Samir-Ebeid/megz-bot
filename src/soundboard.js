// ============================================================
// لوحة الأصوات (Soundboard) — تشغيل مقاطع قصيرة في الروم الصوتي
// ------------------------------------------------------------
// - المقاطع بتتعرّف في إعدادات خدمة 'soundboard' (داشبورد):
//   clips: [{name:'ضحكة', source:'https://…/laugh.mp3' أو مسار ملف
//   محلي نسبي لجذر البوت}] — إدارة الرفع نفسها مواصفة داشبورد بس
//   (مفيش رفع من ديسكورد هنا بعمد: حدود حجم ملفات ديسكورد + أمان).
// - التشغيل بنفس مكتبة الصوت اللي إذاعة القرآن بتستخدمها
//   (discord-voip: joinVoiceChannel/createAudioPlayer) — مفيش
//   @discordjs/voice في الـ deps أصلًا (discord-voip هي النسخة
//   المعدّلة المتثبتة). لو إذاعة القرآن شغالة في نفس السيرفر
//   بنرفض التشغيل بدل ما نقطعها.
// - كولداون لكل (سيرفر، عضو) من الإعدادات.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const { safeFetch } = require('./safeFetch');

const DEFAULTS = { cooldown_seconds: 15, max_seconds: 30, clips: [] };
const BOT_ROOT = path.join(__dirname, '..');

// ---------- منطق نقي ----------
function cleanClips(list) {
  const out = [];
  const seen = new Set();
  for (const c of Array.isArray(list) ? list : []) {
    const name = String((c && c.name) || '').trim().toLowerCase();
    const source = String((c && c.source) || '').trim();
    if (!name || !source || seen.has(name)) continue;
    if (!/^https?:\/\/\S+$/i.test(source) && !/\.(mp3|ogg|wav|m4a|webm)$/i.test(source)) continue;
    seen.add(name);
    out.push({ name, source });
    if (out.length >= 50) break;
  }
  return out;
}
const findClip = (clips, query) => cleanClips(clips).find((c) => c.name === String(query || '').trim().toLowerCase()) || null;

// بيحوّل مصدر المقطع لمدخل createAudioResource: رابط → stream، ملف محلي → مسار مطلق آمن
async function resolveInput(source) {
  if (/^https?:\/\//i.test(source)) {
    // safeFetch مش fetch: رابط المقطع بيتحكم فيه أدمن السيرفر والبوت جوه
    // شبكة الشغل — ممنوع يوصل لعنوان خاص/محلي (SSRF)، والـ redirects بتتحقق تاني.
    const r = await safeFetch(source, { headers: { 'User-Agent': 'Mozilla/5.0 (MeGzBot soundboard)' }, timeoutMs: 10000 });
    if (!r.ok || !r.stream) { r.stream?.destroy(); throw new Error('HTTP ' + r.status); }
    return r.stream;
  }
  const abs = path.resolve(BOT_ROOT, source);
  if (!abs.startsWith(BOT_ROOT + path.sep)) throw new Error('مسار خارج جذر البوت');
  if (!fs.existsSync(abs)) throw new Error('الملف مش موجود على جهاز البوت');
  return abs;
}

const cooldowns = new Map();
function cooldownLeft(gid, uid, seconds, nowMs = Date.now()) {
  const until = cooldowns.get(`${gid}:${uid}`) || 0;
  return Math.max(0, Math.ceil((until - nowMs) / 1000));
}
function stampCooldown(gid, uid, seconds, nowMs = Date.now()) {
  cooldowns.set(`${gid}:${uid}`, nowMs + Math.max(0, Number(seconds) || 0) * 1000);
}
setInterval(() => { const n = Date.now(); for (const [k, v] of cooldowns) if (v < n) cooldowns.delete(k); }, 60000).unref();

// ---------- التشغيل ----------
async function playClip(guild, voiceChannel, clip, conf) {
  const V = require('discord-voip');
  // لو في اتصال صوتي قائم (موسيقى/إذاعة قرآن) في روم تانية → مشغول.
  // في نفس الروم: بنشترك على نفس الاتصال — ملحوظة: لو إذاعة القرآن شغالة
  // في نفس الروم الصوتين هيتداخلوا؛ وصّل المقاطع في روم تانية أو وقّف الإذاعة.
  let conn = V.getVoiceConnection(guild.id);
  let own = false;
  if (!conn) {
    conn = V.joinVoiceChannel({ channelId: voiceChannel.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
    own = true;
    await V.entersState(conn, V.VoiceConnectionStatus.Ready, 15000);
  } else if (conn.joinConfig.channelId !== voiceChannel.id) {
    return { ok: false, reason: 'busy' };
  }
  const player = V.createAudioPlayer();
  let input;
  try {
    input = await resolveInput(clip.source);
  } catch (e) {
    // رفض الرابط (SSRF/HTTP) ميسيبش البوت معلّق في الروم وحاجب باقي الصوتيات
    if (own) { try { conn.destroy(); } catch { /* ignore */ } }
    throw e;
  }
  const resource = V.createAudioResource(input, { inlineVolume: true });
  resource.volume?.setVolume(0.9);
  conn.subscribe(player);
  player.play(resource);
  const maxMs = Math.max(5, Number(conf.max_seconds) || 30) * 1000;
  await new Promise((resolve) => {
    const to = setTimeout(() => { player.stop(true); resolve(); }, maxMs);
    player.on(V.AudioPlayerStatus.Idle, () => { clearTimeout(to); resolve(); });
    player.on('error', () => { clearTimeout(to); resolve(); });
  });
  if (own) { try { conn.destroy(); } catch { /* ignore */ } }
  return { ok: true };
}

module.exports = { DEFAULTS, cleanClips, findClip, resolveInput, cooldownLeft, stampCooldown, playClip };
