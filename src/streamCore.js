// 🎥 منطق نقي لخدمة الستريم (BotRix-style): نقاط/ليفل/توقعات/أوامر شات.
// من غير DB ولا Discord ولا شبكة — عشان يتختبر مباشرة في test/stream.test.js.
'use strict';

// الليفل من النقاط: level = floor(sqrt(points/100)) + 1
// (100 نقطة = ليفل 2، 400 = 3، 900 = 4 ... منحنى بيبطأ مع الوقت)
function levelForPoints(points) {
  const p = Math.max(0, Number(points) || 0);
  return Math.floor(Math.sqrt(p / 100)) + 1;
}
// نقاط بداية الليفل اللي بعده (للعرض: «باقي X على الليفل الجاي»)
function pointsForLevel(level) {
  const l = Math.max(1, Math.floor(Number(level) || 1));
  return (l - 1) * (l - 1) * 100;
}

// توزيع مكافأة التوقع: الفايزين بيقسموا إجمالي الـ pool بنسبة رهان كل واحد.
// - مفيش فايز (winner=null) أو محدش راهن على الاختيار الفايز: استرداد كامل لكل واحد.
// - الكسور (floor) بتتوزع 1 نقطة على أكبر الرهانات الفايزة لحد ما الـ pool يخلص،
//   عشان مجموع المدفوع = الـ pool بالظبط ومفيش نقاط بتتخلق أو بتضيع.
// bets: [{ discord_id, option_idx, points }] — بيرجع Map discord_id -> payout
function payoutShares(bets, winner) {
  const out = new Map();
  const list = (bets || []).filter((b) => b && Number(b.points) > 0);
  const pool = list.reduce((s, b) => s + Number(b.points), 0);
  if (!pool) return out;
  const winners = winner == null ? [] : list.filter((b) => Number(b.option_idx) === Number(winner));
  if (!winners.length) { // استرداد كامل
    for (const b of list) out.set(String(b.discord_id), (out.get(String(b.discord_id)) || 0) + Number(b.points));
    return out;
  }
  const winTotal = winners.reduce((s, b) => s + Number(b.points), 0);
  let paid = 0;
  const ranked = [...winners].sort((a, b) =>
    Number(b.points) - Number(a.points) || String(a.discord_id).localeCompare(String(b.discord_id)));
  for (const b of ranked) {
    const share = Math.floor((pool * Number(b.points)) / winTotal);
    out.set(String(b.discord_id), (out.get(String(b.discord_id)) || 0) + share);
    paid += share;
  }
  let rest = pool - paid;
  for (let i = 0; rest > 0 && ranked.length; i = (i + 1) % ranked.length) {
    const id = String(ranked[i].discord_id);
    out.set(id, out.get(id) + 1);
    rest -= 1;
  }
  return out;
}

// أوامر الشات (بريفكس !) + ألياسات عربي. !queue = الانضمام لطابور المشاهدين،
// و!songs = عرض قائمة الأغاني المعلّقة (تمييز مقصود عن !queue).
const ALIASES = {
  points: 'points', 'نقاطي': 'points', 'نقاط': 'points',
  uptime: 'uptime', 'مدة': 'uptime', 'المدة': 'uptime', 'لايف': 'uptime',
  queue: 'queue', 'طابور': 'queue', 'دور': 'queue', 'الدور': 'queue',
  song: 'song', 'أغنية': 'song', 'اغنية': 'song', 'طلب': 'song',
  songs: 'songs', 'أغاني': 'songs', 'اغاني': 'songs', 'قائمة': 'songs',
  followage: 'followage', 'متابعة': 'followage', 'منذ': 'followage',
  watchtime: 'watchtime', 'مشاهدة': 'watchtime', 'ساعاتي': 'watchtime',
  predict: 'predict', 'توقع': 'predict', 'رهان': 'predict',
  tts: 'tts', 'نطق': 'tts', 'صوت': 'tts', 'قول': 'tts',
  link: 'link', 'ربط': 'link',
};
// بيرجع { cmd, args } أو null لو مش أمر ستريم معروف.
function parseStreamCommand(content) {
  const s = String(content || '').trim();
  if (!s.startsWith('!')) return null;
  const m = /^!(\S+)\s*([\s\S]*)$/.exec(s);
  if (!m) return null;
  const cmd = ALIASES[m[1].toLowerCase()] || ALIASES[m[1]];
  if (!cmd) return null;
  return { cmd, args: (m[2] || '').trim() };
}

// تحقق شكلي من رابط أغنية (من غير أي fetch): http/https بس، من غير بيانات
// دخول مضمّنة، والهوست مش IP خاص/محلي. التحقق من الـ DNS (resolvePublic من
// safeFetch) بيحصل في stream.js قبل الحفظ — الرابط نفسه مبيتجابش من السيرفر.
const { isPrivateIp } = require('./safeFetch');
function checkSongUrl(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch { return { ok: false, reason: 'invalid' }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'protocol' };
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return { ok: false, reason: 'host' };
  if (/^[\d.]+$/.test(host) || host.includes(':')) { // IP حرفي
    if (isPrivateIp(host)) return { ok: false, reason: 'private-ip' };
  }
  return { ok: true, url: url.href, hostname: host };
}

// فلتر ألفاظ أساسي للـ TTS (إنجليزي) — العربي بيعدي على arabicFilter.findBanned
// مع كلمات السيرفر المحظورة (automod_words) في stream.js.
const BASIC_BANNED = ['fuck', 'shit', 'bitch', 'nigger', 'nigga', 'faggot', 'cunt', 'whore', 'slut'];
function ttsTextOk(text) {
  const s = String(text || '').trim();
  if (!s) return { ok: false, reason: 'empty' };
  if (s.length > 200) return { ok: false, reason: 'long' };
  if (/https?:\/\//i.test(s)) return { ok: false, reason: 'link' };
  const lower = ` ${s.toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  if (BASIC_BANNED.some((w) => lower.includes(` ${w} `))) return { ok: false, reason: 'profanity' };
  return { ok: true, text: s };
}

function fmtMinutes(min) {
  const m = Math.max(0, Math.floor(Number(min) || 0));
  if (m < 60) return `${m} دقيقة`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} ساعة و${m % 60} دقيقة` : `${h} ساعة`;
}
function fmtUptime(startedAt, now = Date.now()) {
  const ms = Math.max(0, now - new Date(startedAt).getTime());
  return fmtMinutes(Math.floor(ms / 60000)) || '0 دقيقة';
}

module.exports = { levelForPoints, pointsForLevel, payoutShares, parseStreamCommand, checkSongUrl, ttsTextOk, fmtMinutes, fmtUptime, ALIASES };
