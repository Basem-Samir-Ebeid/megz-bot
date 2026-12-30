// ============================================================
// MeGz Wrapped — كروت متعددة الصفحات (تنقّل بأزرار + مشاركة)
// تصميم MeGz أصلي (أوبسيديان/زمردي/دهبي)، عناوين ثنائية اللغة.
// الصفحات: وقتك مع المجتمع / لقبك / الألعاب / الصوت / المستوى
// والعملات والشارات / من آخر زيارة / هدايا الملخص.
// ============================================================
const kit = require('./cardKit');
const wrapped = require('./wrapped');

const W = 1000; const H = 600;
const TOTAL = 7;
const fmtH = (sec) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600); const m = Math.round((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

function base(data, page) {
  return kit.shell(W, H, {
    kicker: `MEGZ | WRAPPED ${data.year || ''}`,
    username: data.username || '',
    page, total: TOTAL,
    footer: data.guildName ? `${data.guildName} · Cairo time` : 'Cairo time',
  });
}

function grid4(ctx, boxes, y = 352) {
  const gx = 52; const gw = (W - gx * 2 - 24) / 2; const gh = 88;
  boxes.forEach((b, idx) => {
    kit.statBox(ctx, gx + (idx % 2) * (gw + 24), y + Math.floor(idx / 2) * (gh + 12), gw, gh, b);
  });
}

// 1) وقتك مع المجتمع + رسم نشاط الصوت بالساعة
async function pageTime(data) {
  const { c, ctx } = base(data, 0);
  const r = data.recap || {};
  kit.titleRow(ctx, W, 'Your time with the community', `سنتك مع ${'MeGz'}`);
  await kit.avatar(ctx, data.avatarUrl, data.username, 118, 228, 52);
  kit.text(ctx, 'نشاط الصوت على مدار اليوم', W - 52, 196, { size: 23, color: kit.MUTED, align: 'right', maxW: 420 });
  kit.text(ctx, 'VOICE ACTIVITY / CAIRO', 216, 196, { weight: 700, size: 20, color: kit.GREEN, maxW: 360 });
  const hours = Array.isArray(r.voiceHours) ? r.voiceHours : Array(24).fill(0);
  const max = Math.max(1, ...hours);
  const bx = 216; const bw = W - bx - 52; const baseY = 322; const maxH = 104;
  const slot = bw / 24;
  hours.forEach((v, h) => {
    const bh = Math.max(4, (Number(v) || 0) / max * maxH);
    ctx.fillStyle = h === r.peakHour ? kit.GOLD : 'rgba(196,181,253,.85)';
    kit.rr(ctx, bx + h * slot + 2, baseY - bh, slot - 5, bh, 4); ctx.fill();
  });
  ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(bx, baseY + 2); ctx.lineTo(bx + bw, baseY + 2); ctx.stroke();
  [0, 6, 12, 18, 23].forEach((h) => {
    kit.text(ctx, String(h).padStart(2, '0'), bx + h * slot + slot / 2, baseY + 26,
      { size: 17, color: '#c9bfe0', align: 'center', maxW: 60 });
  });
  grid4(ctx, [
    { ar: 'رسايلك', en: 'Messages recorded', value: kit.num(r.messages) },
    { ar: 'وقتك مع الناس', en: 'Voice time', value: fmtH(r.voiceSeconds) },
    { ar: 'مكسبك في الألعاب', en: 'Recorded wins', value: kit.num(r.gameWins) },
    { ar: 'لعبتك المفضلة', en: 'Most played game', value: r.topGame ? String(r.topGame.game) : '—' },
  ], 352);
  return c.toBuffer('image/png');
}

// 2) لقب السنة
async function pageTitle(data) {
  const { c, ctx } = base(data, 1);
  const r = data.recap || {};
  const title = wrapped.titleFor(r);
  const [arPart, enPart] = title.split('|').map((s) => s.trim());
  kit.titleRow(ctx, W, enPart || 'Your title', arPart || 'لقبك');
  await kit.avatar(ctx, data.avatarUrl, data.username, W / 2, 268, 66);
  kit.text(ctx, 'لقبك بيعكس أقوى نشاط سجلته السنة دي', W / 2, 386,
    { size: 25, color: kit.MUTED, align: 'center', maxW: W - 160 });
  kit.text(ctx, 'Your title reflects your strongest recorded activity', W / 2, 420,
    { size: 21, color: '#c9bfe0', align: 'center', maxW: W - 160 });
  const days = Math.floor((Number(r.voiceSeconds) || 0) / 86400);
  const boxes = [
    { ar: 'أيام فويس', en: 'Days in voice', value: kit.num(days) },
    { ar: 'لعبة مختلفة', en: 'Games tried', value: kit.num(r.gamesTried) },
    { ar: 'ساعة الذروة', en: 'Peak hour · Cairo', value: wrapped.hourLabel(r.peakHour) },
    { ar: 'نقاط السنة', en: 'Year score', value: kit.num(wrapped.scoreFor(r)) },
  ];
  const gx = 52; const gw = (W - gx * 2 - 3 * 16) / 4;
  boxes.forEach((b, idx) => kit.statBox(ctx, gx + idx * (gw + 16), 438, gw, 100, b));
  return c.toBuffer('image/png');
}

// 3) الألعاب
async function pageGames(data) {
  const { c, ctx } = base(data, 2);
  const r = data.recap || {};
  kit.titleRow(ctx, W, 'Game wins', 'انتصارات الألعاب');
  kit.text(ctx, '🏆', W / 2, 300, { size: 110, align: 'center', maxW: 300 });
  kit.text(ctx, r.topGame ? `أكتر لعبة كسبت فيها: ${r.topGame.game} (${kit.num(r.topGame.wins)} فوز)` : 'العب أول جولة وابدأ تجميع الانتصارات',
    W / 2, 348, { size: 26, color: kit.MUTED, align: 'center', maxW: W - 140 });
  grid4(ctx, [
    { ar: 'انتصارات السنة', en: 'Wins this year', value: kit.num(r.gameWins) },
    { ar: 'ترتيب الفوز', en: 'Win ranking', value: r.winRank ? `#${r.winRank}` : '—' },
    { ar: 'لعبة مختلفة', en: 'Games tried', value: kit.num(r.gamesTried) },
    { ar: 'لعبتك المفضلة', en: 'Top game', value: r.topGame ? String(r.topGame.game) : '—' },
  ], 352);
  return c.toBuffer('image/png');
}

// 4) الصوت
async function pageVoice(data) {
  const { c, ctx } = base(data, 3);
  const r = data.recap || {};
  kit.titleRow(ctx, W, 'Voice time', 'وقتك في الصوتيات');
  kit.text(ctx, '🎙️', W / 2, 300, { size: 110, align: 'center', maxW: 300 });
  kit.text(ctx, `قضيت ${wrapped.fmtDuration(r.voiceSeconds)} مع الناس في الرومات الصوتية`,
    W / 2, 348, { size: 26, color: kit.MUTED, align: 'center', maxW: W - 140 });
  grid4(ctx, [
    { ar: 'إجمالي الصوت', en: 'Total voice', value: fmtH(r.voiceSeconds) },
    { ar: 'ترتيب الصوت', en: 'Voice ranking', value: r.voiceRank ? `#${r.voiceRank}` : '—' },
    { ar: 'ساعة الذروة', en: 'Peak hour · Cairo', value: wrapped.hourLabel(r.peakHour) },
    { ar: 'أيام فويس', en: 'Days in voice', value: kit.num(Math.floor((Number(r.voiceSeconds) || 0) / 86400)) },
  ], 352);
  return c.toBuffer('image/png');
}

// 5) المستوى والعملات والشارات
async function pageLevel(data) {
  const { c, ctx } = base(data, 4);
  const r = data.recap || {};
  kit.titleRow(ctx, W, 'Level, coins & badges', 'مستواك وعملاتك وشاراتك');
  await kit.avatar(ctx, data.avatarUrl, data.username, W / 2, 246, 56);
  kit.text(ctx, `المستوى ${kit.num(r.level)} · ${kit.num(r.xp)} XP`, W / 2, 348,
    { weight: 700, size: 34, color: kit.GOLD, align: 'center', maxW: W - 160 });
  grid4(ctx, [
    { ar: 'عملاتك', en: 'Coins', value: kit.num(r.coins) },
    { ar: 'شاراتك', en: 'Badges', value: `${kit.num(r.badgesCount)} / 19` },
    { ar: 'نقاط الشارات', en: 'Badge points', value: kit.num(r.badgePoints) },
    { ar: 'رسايلك', en: 'Messages', value: kit.num(r.messages) },
  ], 352);
  return c.toBuffer('image/png');
}

// 6) من آخر زيارة
async function pageSince(data) {
  const { c, ctx } = base(data, 5);
  const r = data.recap || {};
  const s = r.sinceLast;
  kit.titleRow(ctx, W, 'Since your last visit', 'من آخر مرة فتحت الملخص');
  if (!s) {
    kit.text(ctx, '✨', W / 2, 300, { size: 100, align: 'center', maxW: 300 });
    kit.text(ctx, 'دي أول مرة تفتح ملخصك — ارجع بعد كام جولة وشوف الفرق',
      W / 2, 364, { size: 27, color: kit.MUTED, align: 'center', maxW: W - 140 });
    kit.text(ctx, 'First time opening your recap — check back after a few rounds',
      W / 2, 402, { size: 21, color: '#c9bfe0', align: 'center', maxW: W - 140 });
    return c.toBuffer('image/png');
  }
  const rankTxt = (s.winRankFrom && s.winRankTo) ? `#${s.winRankFrom} → #${s.winRankTo}` : (s.winRankTo ? `#${s.winRankTo}` : '—');
  grid4(ctx, [
    { ar: 'رسايل', en: 'Messages', value: `+${kit.num(s.messages)}` },
    { ar: 'دقايق فويس', en: 'Voice minutes', value: `+${kit.num(Math.round((Number(s.voiceSeconds) || 0) / 60))}` },
    { ar: 'انتصارات', en: 'Game wins', value: `+${kit.num(s.gameWins)}` },
    { ar: 'ترتيب الألعاب', en: 'Win ranking', value: rankTxt },
  ], 240);
  kit.text(ctx, 'كل زيارة بتتسجل — الفرق اللي شايفه من آخر مرة فتحت فيها الملخص',
    W / 2, 500, { size: 23, color: kit.MUTED, align: 'center', maxW: W - 140 });
  return c.toBuffer('image/png');
}

// 7) هدايا الملخص
async function pageRewards(data) {
  const { c, ctx } = base(data, 6);
  const reward = data.reward || {};
  kit.titleRow(ctx, W, 'Your Wrapped rewards', 'هدايا ملخصك');
  // لوحة احتفالية
  const gx = 52; const gy = 176; const gw = W - gx * 2; const gh = 196;
  const g = ctx.createLinearGradient(gx, gy, gx + gw, gy + gh);
  g.addColorStop(0, '#0a0a0a'); g.addColorStop(0.55, '#2e1065'); g.addColorStop(1, '#4a3205');
  ctx.fillStyle = g; kit.rr(ctx, gx, gy, gw, gh, 24); ctx.fill();
  ctx.strokeStyle = 'rgba(245,197,66,.7)'; ctx.lineWidth = 2; kit.rr(ctx, gx, gy, gw, gh, 24); ctx.stroke();
  // نجوم متناثرة ثابتة (من غير عشوائية عشان الاختبارات مستقرة)
  ctx.fillStyle = 'rgba(255,255,255,.8)';
  for (let idx = 0; idx < 42; idx++) {
    const sx = gx + 30 + ((idx * 197) % (gw - 60));
    const sy = gy + 24 + ((idx * 89) % (gh - 48));
    ctx.beginPath(); ctx.arc(sx, sy, idx % 5 === 0 ? 3 : 1.8, 0, Math.PI * 2); ctx.fill();
  }
  kit.text(ctx, '🎁', W / 2, gy + 128, { size: 92, align: 'center', maxW: 300 });
  const boxes = [
    {
      ar: 'شارة حصرية', en: 'Exclusive badge',
      value: `Wrapped ${data.year || ''}`,
      accent: reward.badgeNew ? kit.GREEN : kit.GOLD,
    },
    {
      ar: 'ثيم كارت الرانك', en: 'Rank theme',
      value: `Wrapped ${data.year || ''}`,
      accent: reward.themeNew ? kit.GREEN : kit.GOLD,
    },
  ];
  const bw = (W - gx * 2 - 24) / 2;
  boxes.forEach((b, idx) => kit.statBox(ctx, gx + idx * (bw + 24), 392, bw, 100, b));
  kit.text(ctx, 'هداياك محفوظة — فعّل الثيم من متجر كارت الرانك وقت ما تحب',
    W / 2, 536, { size: 23, color: kit.MUTED, align: 'center', maxW: W - 140 });
  return c.toBuffer('image/png');
}

const PAGES = [pageTime, pageTitle, pageGames, pageVoice, pageLevel, pageSince, pageRewards];
const clampPage = (p) => Math.min(TOTAL - 1, Math.max(0, Math.floor(Number(p) || 0)));

async function renderWrappedPage(data, page) {
  return PAGES[clampPage(page)](data || {});
}

module.exports = { TOTAL, clampPage, renderWrappedPage };
