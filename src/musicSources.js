// ============================================================
// مصادر الموسيقى الإضافية — كتالوج اللي المركّب فعلًا بيقدر يشغّله
// ------------------------------------------------------------
// فحص فعلي (2026-12-07) على النسخة المتثبتة:
// - discord-player 7.2.0 + @discord-player/extractor 7.2.0.
// - DefaultExtractors (اللي src/music.js بيحمّلها بـ loadMulti)
//   بتشمل: YouTube (بيتستبدل بـ discord-player-youtubei المسجّل
//   صراحةً)، Spotify، SoundCloud، AppleMusic، Vimeo،
//   Reverbnation، Attachment (روابط ملفات/مرفقات مباشرة).
// - Spotify و Apple Music «مُجسَّرين» (bridged): البحث بيتم من
//   غير أي مفتاح API، والتشغيل الفعلي بيتحوّل لمصدر تاني (YouTube)
//   تلقائيًا — ده سلوك المكتبة نفسها، مش محتاج أي إعداد مدفوع.
// - src/music.js (wave-1) بيسجّل Spotify و SoundCloud صراحةً فوق
//   DefaultExtractors كمان، فالمصادر دي شغالة بالفعل من غير تعديل.
// الموديول ده بيدّي قايمة المصادر + مفاتيح إيقاف اختيارية يقدر
// التكامل يقرأها من إعدادات 'music' (sources_off: ['vimeo',…]) —
// سطر التوصيل الاختياري في INTEGRATION.md.
// ============================================================
'use strict';

const SOURCES = [
  { id: 'youtube', label: 'YouTube', how: 'discord-player-youtubei (مسجّل صراحةً في music.js)', needsKey: false, bridged: false },
  { id: 'spotify', label: 'Spotify', how: 'SpotifyExtractor — بحث بلا مفتاح، تشغيل مُجسَّر عبر YouTube', needsKey: false, bridged: true },
  { id: 'soundcloud', label: 'SoundCloud', how: 'SoundCloudExtractor', needsKey: false, bridged: false },
  { id: 'applemusic', label: 'Apple Music', how: 'AppleMusicExtractor — بحث بلا مفتاح، تشغيل مُجسَّر', needsKey: false, bridged: true },
  { id: 'vimeo', label: 'Vimeo', how: 'VimeoExtractor', needsKey: false, bridged: false },
  { id: 'reverbnation', label: 'Reverbnation', how: 'ReverbnationExtractor', needsKey: false, bridged: false },
  { id: 'attachment', label: 'روابط/مرفقات مباشرة', how: 'AttachmentExtractor — روابط ملفات صوتية مباشرة', needsKey: false, bridged: false },
];

// المصادر المفعّلة بعد تطبيق sources_off من إعدادات الموسيقى
function enabledSources(conf) {
  const off = new Set(((conf && conf.sources_off) || []).map((x) => String(x).toLowerCase()));
  return SOURCES.filter((s) => !off.has(s.id));
}

// مصدر مقطع بعينه: track.source بتاعة discord-player أولًا
// (youtube/spotify/soundcloud/apple_music/arbitrary)، وبعدها دومين الرابط
// (vimeo/reverbnation/ملف مباشر). null = مصدر مش معروف فما يتحظرش.
const SOURCE_ALIASES = { apple_music: 'applemusic', apple: 'applemusic', arbitrary: 'attachment', file: 'attachment' };
function sourceOfTrack(track) {
  if (!track) return null;
  const src = String(track.source || '').trim().toLowerCase();
  if (src) return SOURCE_ALIASES[src] || src;
  const url = String(track.url || '').toLowerCase();
  if (/youtube\.com|youtu\.be/.test(url)) return 'youtube';
  if (/open\.spotify\.com|spotify\.com/.test(url)) return 'spotify';
  if (/soundcloud\.com/.test(url)) return 'soundcloud';
  if (/music\.apple\.com/.test(url)) return 'applemusic';
  if (/vimeo\.com/.test(url)) return 'vimeo';
  if (/reverbnation\.com/.test(url)) return 'reverbnation';
  if (/\.(mp3|ogg|wav|m4a|flac|opus|webm)(\?|$)/.test(url)) return 'attachment';
  return null;
}
const sourceLabel = (id) => SOURCES.find((x) => x.id === id)?.label || id;
// هل مصدر المقطع مقفول في إعدادات السيرفر (music.sources_off)؟
function blockedSource(track, conf) {
  const off = new Set(((conf && conf.sources_off) || []).map((x) => SOURCE_ALIASES[String(x).toLowerCase()] || String(x).toLowerCase()));
  if (!off.size) return null;
  const id = sourceOfTrack(track);
  return id && off.has(id) ? id : null;
}

// فحص حي اختياري: أسماء الـ extractors المسجّلة فعليًا في مشغّل شغال
function registeredIds(player) {
  try { return [...player.extractors.store.values()].map((e) => e.identifier || e.constructor?.name || '?'); }
  catch { return []; }
}

module.exports = { SOURCES, enabledSources, registeredIds, sourceOfTrack, sourceLabel, blockedSource };
