// ============================================================
// مسابقة الموسيقى (Music Quiz) — محرك نقي + جلسة لعب
// ------------------------------------------------------------
// ليه مش بنشغّل مقاطع صوتية؟ فحصنا مكدّس الموسيقى (src/music.js):
// discord-player 7.2 بيبني قائمة تشغيل صوتية كاملة (queue/metadata/DJ)
// ومفيش مسار نظيف لتشغيل «مقطع ١٠ ثواني وبعدين وقف» من غير ما يلوّث
// جلسة الموسيقى الجارية في السيرفر. فالشكل المُسلَّم: مسابقة تلميحات
// (سطر كلمات قصير / عنوان مخربط) والتخمين في الشات — نفس نمط
// src/events/contest.js (جولات مؤقّتة + نقاط سرعة + gameDeck من غير تكرار).
// النقاط: عملات (users.balance) + XP اختياري من إعدادات الخدمة.
// ============================================================
'use strict';

const BANK = require('./data/musicquiz.json').songs;

// ---------- أدوات نقية ----------
function normalizeAnswer(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '') // تشكيل عربي
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^a-z0-9؀-ۿ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(ال)/, '');
}

// خلط حروف كل كلمة في العنوان (بيحافظ على المسافات وطول الكلمات)
function scrambleTitle(title, rng = Math.random) {
  return String(title || '').split(' ').map((w) => {
    if (w.length < 3) return w;
    const a = [...w];
    for (let tries = 0; tries < 8; tries++) {
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      if (a.join('') !== w) break;
    }
    return a.join('');
  }).join(' ');
}

function isCorrect(guess, song) {
  const g = normalizeAnswer(guess);
  if (!g) return false;
  const targets = [song.title, ...(song.aliases || [])].map(normalizeAnswer).filter(Boolean);
  return targets.some((t) => g === t);
}

// نقاط الجولة: صح بسرعة = أكتر. قاعدة 100 + بونص سرعة لحد 100 (نفس contest)
function scoreFor(elapsedMs, limitMs, correct) {
  if (!correct || !(limitMs > 0)) return 0;
  const f = Math.max(0, Math.min(1, 1 - Math.max(0, elapsedMs) / limitMs));
  return 100 + Math.round(100 * f);
}

// نوع تلميح الجولة: بيتبدّل — زوجي = كلمات، فردي = عنوان مخربط
function clueFor(song, roundNo, rng = Math.random) {
  if (roundNo % 2 === 0) return { kind: 'lyric', text: song.clue };
  return { kind: 'scramble', text: scrambleTitle(song.title, rng) };
}

function deckKeys() { return BANK.map((s) => s.title); }
function songByKey(key) { return BANK.find((s) => s.title === key) || null; }

module.exports = { BANK, normalizeAnswer, scrambleTitle, isCorrect, scoreFor, clueFor, deckKeys, songByKey };
