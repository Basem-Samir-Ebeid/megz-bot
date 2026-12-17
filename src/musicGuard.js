// أدوات مشتركة للموسيقى: حدود الحماية (مدة المقطع/حجم القائمة)، صلاحيات DJ، واقتراحات البحث (autocomplete).
// بتتستخدم من أوامر الموسيقى ولوحة الأزرار وجسر الداشبورد (musicControl) عشان القواعد تبقى واحدة في كل مكان.
const { useMainPlayer, QueryType } = require('discord-player');
const { PermissionFlagsBits } = require('discord.js');
const cfg = require('./config');
const ops = require('./musicOps');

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

// فلترة نتائج بحث قبل التشغيل: بتشيل المحظور والأطول من الحد، وبتقصّ عند سعة القائمة.
// نتيجة عادية (مش قائمة تشغيل): أول نتيجة بس هي اللي بتتشغّل فبتتفحص لوحدها.
// بترجع { tracks, droppedLong, droppedCap, droppedBlocked, blocked }
function applyLimits(mc, q, tracks, isPlaylist) {
  const maxMS = limits(mc).maxMinutes * 60000;
  if (!isPlaylist) {
    const t = tracks?.[0];
    if (!t) return { tracks: [], droppedLong: 0, droppedCap: 0, droppedBlocked: 0, blocked: null };
    const reason = ops.blockedReason(t, mc);
    if (reason) return { tracks: [], droppedLong: 0, droppedCap: 0, droppedBlocked: 1, blocked: { track: t, reason } };
    if (tooLong(t, mc)) return { tracks: [], droppedLong: 1, droppedCap: 0, droppedBlocked: 0, blocked: null };
    if (freeSlots(mc, q) < 1) return { tracks: [], droppedLong: 0, droppedCap: 1, droppedBlocked: 0, blocked: null };
    return { tracks: [t], droppedLong: 0, droppedCap: 0, droppedBlocked: 0, blocked: null };
  }
  let droppedLong = 0; let droppedBlocked = 0; let blocked = null;
  const ok = [];
  for (const t of tracks || []) {
    const reason = ops.blockedReason(t, mc);
    if (reason) { droppedBlocked++; if (!blocked) blocked = { track: t, reason }; continue; }
    const ms = trackMS(t);
    if (ms > 0 && ms > maxMS) { droppedLong++; continue; }
    ok.push(t);
  }
  const take = ok.slice(0, freeSlots(mc, q));
  return { tracks: take, droppedLong, droppedCap: ok.length - take.length, droppedBlocked, blocked };
}

// سطر تنبيه بيتضاف لرسالة التشغيل لو في مقاطع اتشالت بالحدود/الحظر ('' لو مفيش)
function trimNote(lim, mc) {
  const { maxQueue, maxMinutes } = limits(mc);
  const notes = [];
  if (lim.droppedBlocked) notes.push(`🚫 ${lim.droppedBlocked} مقطع اتشال لأنه في قائمة الحظر`);
  if (lim.droppedLong) notes.push(`⏱️ ${lim.droppedLong} مقطع اتشال لأنه أطول من حد ${maxMinutes} دقيقة`);
  if (lim.droppedCap) notes.push(`📃 ${lim.droppedCap} مقطع اتشال لأن القائمة آخرها ${maxQueue} مقطع`);
  return notes.length ? `\n⚠️ ${notes.join(' · ')}` : '';
}

// تطبيع روابط يوتيوب قبل البحث: مستخرج discord-player-youtubei بيتحقق
// بريجيكس بيقبل watch?v= وyoutu.be بس، فبيرفض رابط قائمة نقي
// (youtube.com/playlist?list=...) وروابط shorts/live/embed قبل ما يوصل
// للمعالج أصلًا، ويرجع البحث بصفر نتائج بصمت. المعالج نفسه بيحل القائمة
// من list= وبيتجاهل v= في القوائم العادية، فبنحوّل الرابط لصيغة watch
// القياسية. روابط music/m.youtube وyoutu.be شغالة أصلًا وبتعدي زي ما هي.
function normalizeYoutubeQuery(query) {
  const raw = String(query || '').trim();
  let u;
  try { u = new URL(raw); } catch { return raw; }
  const host = u.hostname.replace(/^www\./, '');
  if (!['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) return raw;
  const list = u.searchParams.get('list');
  let v = u.searchParams.get('v');
  if (!v) {
    const m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})/) || (host === 'youtu.be' ? u.pathname.match(/^\/([\w-]{11})/) : null);
    if (m) v = m[1];
  }
  if (!v && !list) return raw;
  // قائمة من غير فيديو: v وهمي بصيغة صحيحة عشان التحقق يعدي،
  // والمعالج بيستخدم list= بس في القوائم غير الميكس.
  const out = new URL('https://www.youtube.com/watch');
  out.searchParams.set('v', v || 'aaaaaaaaaaa');
  if (list) out.searchParams.set('list', list);
  return out.toString();
}

// مهلة صريحة لأي عملية شبكة (بحث/تشغيل): من غيرها طلب يوتيوب معلّق
// (حجب شبكة الشغل مثلًا) بيوقف الخدمة كلها من غير رسالة ولا نهاية.
function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} خد وقت طويل (أكتر من ${Math.round(ms / 1000)} ثانية) واتوقف — جرّب تاني`)), ms); }),
  ]);
}
const SEARCH_TIMEOUT_MS = 20000;
const PLAY_TIMEOUT_MS = 40000;

// بحث + فلترة (حظر/مدة/سعة) من غير تشغيل — لكل مسارات الطلب.
async function prepareQuery(player, query, requestedBy, mc, q) {
  let error = null;
  const res = await withTimeout(player.search(normalizeYoutubeQuery(query), { requestedBy }), SEARCH_TIMEOUT_MS, 'البحث')
    .catch((e) => { error = e; return null; });
  const playlist = res?.playlist || null;
  const lim = applyLimits(mc, q, res?.tracks || [], !!playlist);
  return { res, playlist, lim, tracks: lim.tracks, error };
}

// تشغيل طلب (أغنية أو قائمة) بعد تطبيق الحظر والحدود. بيرمي Error برسالة
// عربية جاهزة للعرض لو مفيش حاجة مسموحة، وبيرجع { queue, track, playlist, lim }.
async function playFiltered({ player, vc, query, requestedBy, nodeOptions, mc, queue }) {
  const { playlist, lim, tracks, error } = await prepareQuery(player, query, requestedBy, mc, queue);
  if (!tracks.length) {
    if (lim.blocked) throw new Error(ops.blockedMessage(lim.blocked.track, lim.blocked.reason));
    if (lim.droppedLong) throw new Error(`⏱️ المقطع أطول من حد ${limits(mc).maxMinutes} دقيقة المضبوط في إعدادات الموسيقى.`);
    if (lim.droppedCap) throw new Error(`📃 قائمة الانتظار ممتلئة (الحد ${limits(mc).maxQueue} مقطع).`);
    throw new Error(error ? `البحث فشل: ${String(error.message || error).slice(0, 200)}` : 'مالقيتش نتيجة للطلب ده.');
  }
  const res = await withTimeout(player.play(vc, tracks[0], { requestedBy, nodeOptions }), PLAY_TIMEOUT_MS, 'بدء التشغيل');
  if (tracks.length > 1 && res.queue) res.queue.addTrack(tracks.slice(1));
  return { queue: res.queue, track: tracks[0], playlist, lim };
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
    const mc = await musicCfg(i.guild.id).catch(() => ({}));
    const choices = (res?.tracks || []).filter((t) => !ops.blockedReason(t, mc)).slice(0, 10).map((t) => ({
      name: `${t.title} — ${t.author}${t.duration ? ` (${t.duration})` : ''}`.slice(0, 100),
      value: String(t.url).slice(0, 100),
    }));
    acCache.set(key, { v: choices, t: Date.now() });
    if (acCache.size > 200) acCache.clear();
    return await i.respond(choices);
  } catch { /* الاقتراحات رفاهية: أي خطأ بيعدّي بصمت */ }
}

const musicCfg = (gid) => cfg.get(gid, 'music').catch(() => ({}));

module.exports = { withTimeout, SEARCH_TIMEOUT_MS, PLAY_TIMEOUT_MS, limits, trackMS, tooLong, usedSlots, freeSlots, applyLimits, trimNote, normalizeYoutubeQuery, prepareQuery, playFiltered, djError, djErrorForBridge, autocomplete, musicCfg };
