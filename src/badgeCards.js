// ============================================================
// كروت الشارات — نظرة عامة / الناقصة بتقدمها / لوحة الجامعين
// تصميم MeGz أصلي، عناوين ثنائية اللغة، صفحات بأزرار تنقّل.
// ============================================================
const kit = require('./cardKit');

const W = 1000; const H = 600;
const PER_MISSING = 6;

const missingPages = (data) => Math.max(1, Math.ceil((data?.missing?.length || 0) / PER_MISSING));
const totalPages = (data) => 1 + missingPages(data) + 1; // نظرة عامة + ناقصة + جامعين
const clampPage = (data, p) => Math.min(totalPages(data) - 1, Math.max(0, Math.floor(Number(p) || 0)));

function base(data, page) {
  return kit.shell(W, H, {
    kicker: 'MEGZ | BADGES',
    username: data.username || '',
    page, total: totalPages(data),
    footer: data.guildName || '',
  });
}

// شريحة شارة: أيقونة + اسم + معلومة يمين
function badgeChip(ctx, x, y, w, h, icon, name, info, accent = kit.GOLD) {
  ctx.fillStyle = 'rgba(255,255,255,.06)'; kit.rr(ctx, x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(216,180,90,.35)'; ctx.lineWidth = 2; kit.rr(ctx, x, y, w, h, 16); ctx.stroke();
  kit.text(ctx, icon, x + 34, y + h / 2 + 14, { size: 36, align: 'center', maxW: 64 });
  kit.text(ctx, name, x + 74, y + h / 2 + 10, { weight: 700, size: 27, maxW: w - 190 });
  if (info) kit.text(ctx, info, x + w - 20, y + h / 2 + 9, { size: 23, color: accent, align: 'right', maxW: 150 });
}

// 1) نظرة عامة: شريط اللي على الكارت + أبرز الإنجازات + تقدم المجموعة
async function pageOverview(data) {
  const { c, ctx } = base(data, 0);
  const owned = data.owned || [];
  kit.titleRow(ctx, W, 'Badge overview', 'الشارات على الكارت');
  await kit.avatar(ctx, data.avatarUrl, data.username, 104, 212, 46);
  kit.text(ctx, `${kit.num(owned.length)} شارة · ${kit.num(data.totalPoints)} نقطة`,
    176, 204, { weight: 700, size: 30, color: kit.GOLD, maxW: 520 });
  kit.text(ctx, data.collectorRank ? `#${data.collectorRank} collector` : 'Badge collector',
    176, 240, { size: 22, color: kit.MUTED, maxW: 520 });
  kit.text(ctx, '% من الأعضاء معاهم كل شارة', W - 52, 212,
    { size: 21, color: '#8fa294', align: 'right', maxW: 340 });

  const strip = owned.slice(0, 6);
  if (!strip.length) {
    kit.text(ctx, 'لسه مفيش شارات — شوف الصفحة الجاية عشان تعرف أقرب شارة ليك',
      W / 2, 330, { size: 27, color: kit.MUTED, align: 'center', maxW: W - 140 });
  } else {
    const gx = 52; const gw = (W - gx * 2 - 2 * 18) / 3; const gh = 72;
    strip.forEach((o, idx) => {
      badgeChip(ctx, gx + (idx % 3) * (gw + 18), 278 + Math.floor(idx / 3) * (gh + 12), gw, gh,
        o.badge.icon, o.badge.name, o.rarityPct != null ? `${o.rarityPct}%` : '');
    });
  }

  const top = [...owned].sort((a, b) => (b.badge.points || 0) - (a.badge.points || 0)).slice(0, 3);
  kit.text(ctx, 'أبرز الإنجازات', W - 52, 470, { weight: 700, size: 25, color: kit.GOLD, align: 'right', maxW: 320 });
  kit.text(ctx, 'TOP ACHIEVEMENTS', 52, 470, { weight: 700, size: 20, color: kit.GREEN, maxW: 380 });
  if (top.length) {
    const gx = 52; const gw = (W - gx * 2 - 2 * 18) / 3;
    top.forEach((o, idx) => {
      badgeChip(ctx, gx + idx * (gw + 18), 484, gw, 52, o.badge.icon, o.badge.name, `+${o.badge.points}`, kit.GREEN);
    });
  }
  return c.toBuffer('image/png');
}

// تقدم المجموعة بيظهر في آخر صفحة ناقصة + النظرة العامة لو مفيش ناقص
async function pageMissing(data, pageIdx) {
  const { c, ctx } = base(data, pageIdx);
  const missing = data.missing || [];
  const sliceIdx = pageIdx - 1;
  const slice = missing.slice(sliceIdx * PER_MISSING, sliceIdx * PER_MISSING + PER_MISSING);
  kit.titleRow(ctx, W, 'Missing badges', 'الشارات الناقصة');
  if (!missing.length) {
    kit.text(ctx, '🎉', W / 2, 310, { size: 100, align: 'center', maxW: 300 });
    kit.text(ctx, 'جمعت كل الشارات! مفيش حاجة ناقصة',
      W / 2, 380, { weight: 700, size: 32, color: kit.GOLD, align: 'center', maxW: W - 140 });
  }
  const gx = 52; const gw = W - gx * 2; const gh = 48;
  slice.forEach((m, idx) => {
    const y = 156 + idx * (gh + 7);
    ctx.fillStyle = 'rgba(255,255,255,.06)'; kit.rr(ctx, gx, y, gw, gh, 16); ctx.fill();
    ctx.strokeStyle = 'rgba(216,180,90,.3)'; ctx.lineWidth = 2; kit.rr(ctx, gx, y, gw, gh, 16); ctx.stroke();
    if (m.secret) {
      kit.text(ctx, '🔒', gx + 36, y + 38, { size: 34, align: 'center', maxW: 64 });
      kit.text(ctx, 'شارة سرية — اكتشفها بنفسك', gx + 78, y + 36, { weight: 700, size: 26, color: kit.MUTED, maxW: gw - 260 });
      kit.text(ctx, `+${m.badge.points}`, gx + gw - 22, y + 36, { size: 23, color: kit.GOLD, align: 'right', maxW: 120 });
      return;
    }
    kit.text(ctx, m.badge.icon, gx + 36, y + 38, { size: 34, align: 'center', maxW: 64 });
    kit.text(ctx, m.badge.name, gx + 78, y + 20, { weight: 700, size: 22, maxW: 330 });
    kit.text(ctx, m.badge.desc, gx + 78, y + 40, { size: 16, color: '#8fa294', maxW: 420 });
    kit.progressBar(ctx, gx + 520, y + 18, 220, m.ratio);
    kit.text(ctx, `${kit.num(m.current)}/${kit.num(m.target)}`, gx + 756, y + 34,
      { weight: 700, size: 24, color: kit.GREEN, maxW: 130 });
    kit.text(ctx, `+${m.badge.points}`, gx + gw - 22, y + 34, { size: 23, color: kit.GOLD, align: 'right', maxW: 90 });
  });
  // تقدم المجموعة تحت
  const total = data.totalBadges || 19;
  const have = (data.owned || []).length;
  const y = 156 + PER_MISSING * (gh + 7) + 14;
  kit.text(ctx, 'تقدم المجموعة', W - 52, y, { size: 21, color: kit.MUTED, align: 'right', maxW: 300 });
  kit.text(ctx, `${have} / ${total} · ${total ? Math.round(have / total * 100) : 0}%`, 52, y,
    { weight: 700, size: 23, color: kit.GOLD, maxW: 300 });
  kit.progressBar(ctx, 52, y + 14, W - 104, total ? have / total : 0, kit.GOLD);
  return c.toBuffer('image/png');
}

// آخر صفحة: لوحة الجامعين
async function pageCollectors(data) {
  const pageIdx = totalPages(data) - 1;
  const { c, ctx } = base(data, pageIdx);
  const rows = (data.collectors || []).slice(0, 10);
  kit.titleRow(ctx, W, 'Badge collectors', 'لوحة جامعي الشارات');
  if (!rows.length) {
    kit.text(ctx, 'لسه محدش جمع شارات في السيرفر ده',
      W / 2, 320, { size: 28, color: kit.MUTED, align: 'center', maxW: W - 140 });
    return c.toBuffer('image/png');
  }
  const medals = ['🥇', '🥈', '🥉'];
  const gx = 52; const gw = (W - gx * 2 - 24) / 2; const gh = 60;
  rows.forEach((r, idx) => {
    const x = gx + (idx % 2) * (gw + 24);
    const y = 168 + Math.floor(idx / 2) * (gh + 12);
    const mine = r.userId && data.targetId && String(r.userId) === String(data.targetId);
    ctx.fillStyle = mine ? 'rgba(46,204,113,.16)' : 'rgba(255,255,255,.06)';
    kit.rr(ctx, x, y, gw, gh, 16); ctx.fill();
    ctx.strokeStyle = mine ? kit.GREEN : 'rgba(216,180,90,.3)'; ctx.lineWidth = 2;
    kit.rr(ctx, x, y, gw, gh, 16); ctx.stroke();
    kit.text(ctx, medals[idx] || `#${idx + 1}`, x + 40, y + 44, { size: 30, align: 'center', maxW: 76 });
    kit.text(ctx, r.name || r.userId, x + 86, y + 32, { weight: 700, size: 26, maxW: gw - 220 });
    kit.text(ctx, `${kit.num(r.count)} شارة · ${kit.num(r.points)} نقطة`, x + 86, y + 56,
      { size: 19, color: '#8fa294', maxW: gw - 220 });
  });
  return c.toBuffer('image/png');
}

async function renderBadgePage(data, page) {
  const p = clampPage(data || {}, page);
  if (p === 0) return pageOverview(data);
  if (p === totalPages(data) - 1) return pageCollectors(data);
  return pageMissing(data, p);
}

module.exports = { PER_MISSING, totalPages, clampPage, renderBadgePage };
