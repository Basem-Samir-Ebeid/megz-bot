// أدوات مشتركة للموسيقى: حدود الحماية (مدة المقطع/حجم القائمة)، صلاحيات DJ، واقتراحات البحث (autocomplete).
// بتتستخدم من أوامر الموسيقى ولوحة الأزرار وجسر الداشبورد (musicControl) عشان القواعد تبقى واحدة في كل مكان.
const { useMainPlayer, QueryType } = require('discord-player');
const { PermissionFlagsBits } = require('discord.js');
const cfg = require('./config');

const DEF_MAX_QUEUE = 200;
const DEF_MAX_MINUTES = 60;

function limits(mc) {
  const maxQueue = Math.floor(Number(mc?.max_queue)) || DEF_MAX_QUEUE;
  const maxMinutes = Math.floor(Number(mc?.max_track_minutes)) || DEF_MAX_MINUTES;
  return { maxQueue: Math.max(1, maxQueue), maxMinutes: Math.max(1, maxMinutes) };
}

// مدة المقطع بالمللي ثانية. 0 = بث مباشر أو مدة غير معروفة، وده بيعدّي من فلتر المدة دايمًا.
function trackMS(t) {
  if (!t) return 0;
  if (Number.isFinite(t.durationMS) && t.durationMS > 0) return t.durationMS;
  const parts = String(t.duration || '').split(':').map((x) => Number(x));
  if (!parts.length || parts.some((x) => !Number.isFinite(x))) return 0;
  return parts.reduce((a, x) => a * 60 + x, 0) * 1000;
}

function tooLong(t, mc) {
  const ms = trackMS(t);
  return ms > 0 && ms > limits(mc).maxMinutes * 60000;
}

// المقاطع المشغولة فعليًا = اللي شغال دلوقتي + اللي في القائمة
const usedSlots = (q) => (q ? q.tracks.size + (q.currentTrack ? 1 : 0) : 0);
const freeSlots = (mc, q) => Math.max(0, limits(mc).maxQueue - usedSlots(q));

// فلترة نتائج بحث قبل التشغيل: بتشيل المقاطع الأطول من الحد، وبتقصّ عند سعة القائمة.
// نتيجة عادية (مش قائمة تشغيل): أول نتيجة بس هي اللي بتتشغّل فبتتفحص لوحدها.
// بترجع { tracks, droppedLong, droppedCap }
function applyLimits(mc, q, tracks, isPlaylist) {
  const maxMS = limits(mc).maxMinutes * 60000;
  if (!isPlaylist) {
    const t = tracks?.[0];
    if (!t) return { tracks: [], droppedLong: 0, droppedCap: 0 };
    if (tooLong(t, mc)) return { tracks: [], droppedLong: 1, droppedCap: 0 };
    if (freeSlots(mc, q) < 1) return { tracks: [], droppedLong: 0, droppedCap: 1 };
    return { tracks: [t], droppedLong: 0, droppedCap: 0 };
  }
  let droppedLong = 0;
  const okDur = [];
  for (const t of tracks || []) {
    const ms = trackMS(t);
    if (ms > 0 && ms > maxMS) { droppedLong++; continue; }
    okDur.push(t);
  }
  const take = okDur.slice(0, freeSlots(mc, q));
  return { tracks: take, droppedLong, droppedCap: okDur.length - take.length };
}

// سطر تنبيه بيتضاف لرسالة التشغيل لو في مقاطع اتشالت بالحدود ('' لو مفيش)
function trimNote(lim, mc) {
  const { maxQueue, maxMinutes } = limits(mc);
  const notes = [];
  if (lim.droppedLong) notes.push(`⏱️ ${lim.droppedLong} مقطع اتشال لأنه أطول من حد ${maxMinutes} دقيقة`);
  if (lim.droppedCap) notes.push(`📃 ${lim.droppedCap} مقطع اتشال لأن القائمة آخرها ${maxQueue} مقطع`);
  return notes.length ? `\n⚠️ ${notes.join(' · ')}` : '';
}

// ===== قاعدة DJ (بتتطبق في الأوامر ولوحة الأزرار وجسر الداشبورد) =====
// - وضع DJ مقفول (dj_mode) أو مفيش رتبة مضبوطة (dj_role_id) → الكل مسموح.
// - الإدارة (Administrator أو Manage Guild) مسموحة دايمًا.
// - صاحب رتبة DJ مسموح دايمًا.
// - التخطي (kind='skip') بس: اللي طلب الأغنية الشغالة يقدر يخطّيها كمان.
// - باقي التحكم (kind='control': stop/clear/remove/skipto): DJ أو إدارة بس، صاحب الأغنية لأ.
// بترجع null لو مسموح، أو رسالة الرفض بالعربي.
function djError(member, mc, kind, requesterId) {
  if (!mc?.dj_mode || !mc?.dj_role_id) return null;
  if (!member) return 'وضع DJ شغّال ومعرفتش أتحقق من صلاحياتك.';
  const perms = member.permissions;
  if (perms?.has(PermissionFlagsBits.Administrator) || perms?.has(PermissionFlagsBits.ManageGuild)) return null;
  if (member.roles?.cache?.has(String(mc.dj_role_id))) return null;
  if (kind === 'skip' && requesterId && String(requesterId) === String(member.id)) return null;
  return kind === 'skip'
    ? '🎧 وضع DJ شغّال: التخطي لرتبة DJ أو الإدارة أو صاحب الأغنية بس.'
    : '🎧 وضع DJ شغّال: التحكم ده لرتبة DJ أو الإدارة بس.';
}

// نسخة جسر الداشبورد: العضو مش معانا في التفاعل، فبنجيبه من السيرفر بـ created_by
async function djErrorForBridge(guild, userId, mc, kind, requesterId) {
  if (!mc?.dj_mode || !mc?.dj_role_id) return null;
  const member = await guild.members.fetch(String(userId)).catch(() => null);
  return djError(member, mc, kind, requesterId);
}

// ===== Autocomplete: اقتراحات YouTube أثناء الكتابة في /play و /search و /playnext =====
const acCache = new Map();
async function autocomplete(i) {
  try {
    const query = String(i.options.getFocused() || '').trim();
    if (query.length < 2 || /^https?:\/\//i.test(query)) return await i.respond([]);
    const key = query.toLowerCase();
    const hit = acCache.get(key);
    if (hit && Date.now() - hit.t < 30000) return await i.respond(hit.v);
    const res = await useMainPlayer().search(query, { requestedBy: i.user, searchEngine: QueryType.YOUTUBE_SEARCH }).catch(() => null);
    const choices = (res?.tracks || []).slice(0, 10).map((t) => ({
      name: `${t.title} — ${t.author}${t.duration ? ` (${t.duration})` : ''}`.slice(0, 100),
      value: String(t.url).slice(0, 100),
    }));
    acCache.set(key, { v: choices, t: Date.now() });
    if (acCache.size > 200) acCache.clear();
    return await i.respond(choices);
  } catch { /* الاقتراحات رفاهية: أي خطأ بيعدّي بصمت */ }
}

const musicCfg = (gid) => cfg.get(gid, 'music').catch(() => ({}));

module.exports = { limits, trackMS, tooLong, usedSlots, freeSlots, applyLimits, trimNote, djError, djErrorForBridge, autocomplete, musicCfg };
