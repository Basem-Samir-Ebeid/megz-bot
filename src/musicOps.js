'use strict';
// منطق موسيقى نقي (من غير أي require خارجي) — بيُستخدم من الأوامر والجلسات،
// وقابل للاختبار مباشرة في harness/music.test.js.
//
// ملاحظة عن الفلاتر: مسار الصوت في البوت هو discord-player 7.2، وهو اللي بيبني
// بث ffmpeg فعليًا (FFmpegStream) وبيطبّق الفلاتر كـ ffmpeg audio filters (-af)
// عن طريق q.filters.ffmpeg.toggle(name). أسماء الفلاتر هنا هي أسماء مكتبة
// discord-player نفسها (QueueFilters) — لاحظ إن 8D بحرف كبير في المكتبة.
// تبديل الفلتر في discord-player بيعيد إنشاء البث من نفس موضع التشغيل الحالي
// (filtersUpdate) فالموضع بيتحفظ تلقائيًا؛ applyFilter في musicSession بيتأكد
// من الموضع قبل/بعد وبيعمل seek تصحيحي لو الموضع رجع لورا بشكل واضح.

// خريطة الفلاتر المعروضة للمستخدم: مفتاح واجهة → اسم مكتبة discord-player + وصف عربي.
// af = معادل ffmpeg التقريبي للتوثيق (المكتبة بتستخدم تمثيلها الداخلي).
const FILTERS = {
  bassboost: { dp: 'bassboost', label: 'Bassboost 🔊', af: 'bass=g=20,dynaudnorm=f=200' },
  nightcore: { dp: 'nightcore', label: 'Nightcore ⚡', af: 'aresample=48000,asetrate=48000*1.25' },
  '8d': { dp: '8D', label: '8D 🎧', af: 'apulsator=hz=0.09' },
  karaoke: { dp: 'karaoke', label: 'Karaoke 🎤', af: 'stereotools=mlev=0.03' },
  vaporwave: { dp: 'vaporwave', label: 'Vaporwave 🌆', af: 'aresample=48000,asetrate=48000*0.8' },
  lofi: { dp: 'lofi', label: 'Lo-Fi 📻', af: 'aresample=48000,asetrate=48000*0.9,lowpass=f=1200' },
};
const FILTER_KEYS = Object.keys(FILTERS);

// خطة تبديل نقية: كل ضغطة تبدّل الفلتر المطلوب بس وتسيب الباقي شغال،
// فممكن دمج لحد MAX_FILTERS معًا. فلاتر السرعة (nightcore/vaporwave/lofi)
// كلها بتغيّر asetrate، فاختيار واحد منها يستبدل أي فلتر سرعة تاني بدل
// ما يركبوا فوق بعض بنتيجة مش متوقعة. 'off' يقفل الكل.
const MAX_FILTERS = 3;
const SPEED_FILTERS = ['nightcore', 'vaporwave', 'lofi'];
function planFilterToggle(enabledDpNames, requestedKey) {
  const enabled = Array.isArray(enabledDpNames) ? [...new Set(enabledDpNames)] : [];
  if (!requestedKey || requestedKey === 'off') return { disable: [...enabled], enable: [] };
  const def = FILTERS[requestedKey];
  if (!def) return { disable: [], enable: [], invalid: true };
  if (enabled.includes(def.dp)) return { disable: [def.dp], enable: [] };
  const disable = SPEED_FILTERS.includes(requestedKey)
    ? enabled.filter((n) => SPEED_FILTERS.some((k) => FILTERS[k].dp === n))
    : [];
  if (enabled.length - disable.length >= MAX_FILTERS) return { disable: [], enable: [], limit: true, max: MAX_FILTERS };
  return { disable, enable: [def.dp] };
}

// بناء وسيط -af بترتيب ثابت (ترتيب FILTER_KEYS) مهما كان ترتيب التفعيل،
// عشان تركيب الفلاتر يبقى متوقع: سرعة/نغمة، ثم bass، ثم 8D، ثم karaoke
// حسب ترتيب التعريف الحالي. (للتوثيق/الاختبار — المسار الفعلي بالمكتبة.)
function buildFilterArg(keys) {
  const wanted = new Set(keys || []);
  const graphs = FILTER_KEYS.filter((k) => wanted.has(k)).map((k) => FILTERS[k].af);
  return graphs.length ? ['-af', graphs.join(',')] : [];
}

// ---------- قوائم الحظر (أغاني/فنانين/كلمات) ----------
// تطبيع للمقارنة: حروف صغيرة، من غير تشكيل/تطويل، توحيد ة/ه وى/ي والهمزات،
// وشيل علامات الترقيم. كده «عمرو دياب» و«عمرو دياب!» و«AMR DIAB» يتقارنوا صح.
function normalizeMusicText(v) {
  return String(v || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}
// قائمة من الداشبورد: سطر أو فاصلة (عربية/إنجليزية) لكل عنصر، بحد أمان.
function parseBlockList(v) {
  const raw = Array.isArray(v) ? v : String(v || '').split(/[\n,،;؛]+/);
  const seen = new Set(); const out = [];
  for (const item of raw) {
    const term = String(item || '').trim().slice(0, 200);
    const key = normalizeMusicText(term) || term.toLowerCase();
    if (!term || seen.has(key)) continue;
    seen.add(key); out.push(term);
    if (out.length >= 200) break;
  }
  return out;
}
// بيرجع { kind:'song'|'artist'|'word', term } لو المقطع محظور، أو null.
// الأغاني: عنوان أو رابط. الفنانين: اسم الفنان أو العنوان. الكلمات: العنوان.
function blockedReason(track, mc) {
  if (!track || !mc) return null;
  // music.sources_off (كان وهميًا — تدقيق 2026-12-29): مصدر مقفول من
  // الداشبورد = المقطع محظور في كل مسارات التشغيل اللي بتعدي هنا
  const srcOff = require('./musicSources').blockedSource(track, mc);
  if (srcOff) return { kind: 'source', term: require('./musicSources').sourceLabel(srcOff) };
  const title = normalizeMusicText(track.title);
  const author = normalizeMusicText(track.author);
  const url = String(track.url || '').toLowerCase();
  const hit = (terms, haystacks, kind) => {
    for (const term of parseBlockList(terms)) {
      const n = normalizeMusicText(term);
      if (n && haystacks.some((h) => h && h.includes(n))) return { kind, term };
      if (kind === 'song' && /^https?:\/\//i.test(term) && url.includes(term.toLowerCase())) return { kind, term };
    }
    return null;
  };
  return hit(mc.blocked_songs, [title], 'song')
    || hit(mc.blocked_artists, [author, title], 'artist')
    || hit(mc.blocked_words, [title], 'word');
}
const BLOCK_KIND_AR = { song: 'الأغنية دي', artist: 'الفنان ده', word: 'الكلمة دي في العنوان', source: 'مصدر التشغيل ده مقفول في السيرفر' };
function blockedMessage(track, reason) {
  const what = BLOCK_KIND_AR[reason?.kind] || 'المقطع ده';
  return `🚫 مش هقدر أشغّل **${track?.title || 'المقطع ده'}** لأن ${what} (${reason?.term || ''}) في قائمة الحظر بتاعة السيرفر.`;
}

// ---------- عمليات القائمة (نقية، بتشتغل على arrays من كائنات شبه المقطع) ----------
const clampIdx = (i, len) => Number.isInteger(i) && i >= 0 && i < len;

function moveTrack(tracks, from, to) {
  const a = [...tracks];
  if (!clampIdx(from, a.length) || !clampIdx(to, a.length) || from === to) return a;
  const [t] = a.splice(from, 1);
  a.splice(to, 0, t);
  return a;
}

function swapTracks(tracks, i, j) {
  const a = [...tracks];
  if (!clampIdx(i, a.length) || !clampIdx(j, a.length)) return a;
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}

// مدة المقطع في discord-player بتيجي كنص "3:45" أو "1:02:03" — نحوّلها لثواني للفرز.
function durationSeconds(d) {
  if (typeof d === 'number') return d;
  const parts = String(d || '').split(':').map((x) => Number(x));
  if (parts.some((x) => Number.isNaN(x)) || !parts.length) return 0;
  return parts.reduce((acc, x) => acc * 60 + x, 0);
}

function sortTracks(tracks, key) {
  const a = [...tracks];
  const byTitle = (x, y) => String(x.title || '').localeCompare(String(y.title || ''), 'ar');
  const byReq = (x, y) => String(x.requestedBy?.username || x.requestedBy?.id || '').localeCompare(String(y.requestedBy?.username || y.requestedBy?.id || ''));
  if (key === 'title') a.sort(byTitle);
  else if (key === 'duration') a.sort((x, y) => durationSeconds(x.durationMs ?? x.duration) - durationSeconds(y.durationMs ?? y.duration));
  else if (key === 'duration-desc') a.sort((x, y) => durationSeconds(y.durationMs ?? y.duration) - durationSeconds(x.durationMs ?? x.duration));
  else if (key === 'requester') a.sort(byReq);
  return a;
}

function reverseTracks(tracks) { return [...tracks].reverse(); }

// حذف مدى شامل الطرفين (0-based). بيرجع { tracks, removed }.
function removeRange(tracks, from, to) {
  const a = [...tracks];
  if (!clampIdx(from, a.length)) return { tracks: a, removed: [] };
  const end = Math.min(to, a.length - 1);
  if (end < from) return { tracks: a, removed: [] };
  const removed = a.splice(from, end - from + 1);
  return { tracks: a, removed };
}

// Fisher-Yates مع rng قابل للحقن عشان الاختبار يبقى حتميًا.
function shuffleTracks(tracks, rng = Math.random) {
  const a = [...tracks];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// تقسيم أي قائمة لصفحات عرض.
function paginate(items, page = 0, perPage = 10) {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { items: items.slice(p * perPage, p * perPage + perPage), page: p, pages, total };
}

// ---------- الكلمات ----------
function cleanTrackTitle(rawTitle, rawAuthor) {
  let title = String(rawTitle || '').replace(/\[[^\]]*\]|\([^)]*\)/gi, '').trim();
  let artist = String(rawAuthor || '').replace(/\s*-\s*Topic$/i, '').trim();
  const dash = title.indexOf(' - ');
  if (dash > 0) { artist = title.slice(0, dash).trim(); title = title.slice(dash + 3).trim(); }
  return { artist, title };
}

// تقسيم نص الكلمات لصفحات ≤ limit حرف من غير قطع سطر في النص.
function splitLyrics(text, limit = 3900) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= limit) return [clean];
  const pages = [];
  let rest = clean;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit * 0.4) cut = limit;
    pages.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pages.push(rest);
  return pages;
}

// ---------- التصويت على التخطي ----------
// أغلبية المستمعين (غير البوتات) في الروم: floor(n/2)+1، وبحد أدنى 1.
function voteSkipNeeded(listenerCount) {
  const n = Math.max(1, Number(listenerCount) || 1);
  return Math.floor(n / 2) + 1;
}

// ---------- تسلسل الجلسة (للحفظ في DB) ----------
function trackToPlain(t) {
  if (!t) return null;
  return {
    title: t.title || '', url: t.url || '', author: t.author || '',
    duration: t.duration || '', durationMs: t.durationMS ?? t.durationMs ?? null,
    thumbnail: t.thumbnail || null,
    requestedById: t.requestedBy?.id || null,
    requestedByName: t.requestedBy?.username || t.requestedBy?.globalName || null,
  };
}

// بيبني كائن الجلسة القابل للحفظ من أجزاء نقية (بيتغذى من musicSession).
function serializeSession(parts) {
  return {
    voiceChannelId: parts.voiceChannelId || null,
    textChannelId: parts.textChannelId || null,
    ownerId: parts.ownerId || null,
    current: trackToPlain(parts.current),
    queue: (parts.queue || []).slice(0, 200).map(trackToPlain).filter((t) => t && t.url),
    positionMs: Math.max(0, Math.floor(parts.positionMs || 0)),
    volume: parts.volume ?? null,
    repeatMode: parts.repeatMode ?? 0,
    filters: Array.isArray(parts.filters) ? parts.filters : [],
    paused: !!parts.paused,
    savedAt: parts.savedAt || null,
  };
}

// خطة الاستئناف النقية: بتقرر من الجلسة المحفوظة والإعدادات إيه اللي يحصل.
// action: 'play' (استئناف فوري) | 'paused' (استعادة موقوفة) | 'skip' (متعملش حاجة)
function buildResumePlan(session, mc) {
  if (!session || !session.current || !session.current.url || !session.voiceChannelId) return { action: 'skip', reason: 'no-session' };
  const auto = !!(mc && (mc.stay247 || mc.resume_auto));
  if (auto && !session.paused) return { action: 'play', seekMs: session.positionMs || 0 };
  return { action: 'paused', seekMs: session.positionMs || 0 };
}

module.exports = {
  FILTERS, FILTER_KEYS, MAX_FILTERS, planFilterToggle, buildFilterArg,
  normalizeMusicText, parseBlockList, blockedReason, blockedMessage,
  moveTrack, swapTracks, sortTracks, reverseTracks, removeRange, shuffleTracks,
  durationSeconds, paginate, cleanTrackTitle, splitLyrics, voteSkipNeeded,
  trackToPlain, serializeSession, buildResumePlan,
};
