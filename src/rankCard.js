// كارت الرانك — على نظام تصميم cardKit الموحّد (ثيمات/خلفية العضو محفوظة).
const kit = require('./cardKit');


// بريسيتات خلفية جاهزة (تدرّج لونين + لون مميز افتراضي) — صورة الخلفية لو موجودة بتكسب دايمًا
const RANK_PRESETS = {
  violet: ['#12082e', '#2a1470', '#7c5cff'],
  obsidian: ['#0a0a0a', '#1c1a14', '#c9a227'],
  ocean: ['#04182b', '#0a3a5c', '#22b8f0'],
  sunset: ['#2b0a1e', '#7a1e3f', '#ff8a3d'],
  forest: ['#071a10', '#12402a', '#2ecc71'],
  rose: ['#26081a', '#5c1440', '#ff5c9e'],
  midnight: ['#050914', '#101c3a', '#5c8aff'],
  ember: ['#1c0703', '#4a1408', '#ff5a2a'],
  // ثيمات مدفوعة من متجر البطاقة (src/rankThemes.js) — ألوان MeGz أصلية
  nebula: ['#0d0221', '#3b0f63', '#b388ff'],
  aurora: ['#02131a', '#07332e', '#2ee6a8'],
  crimson: ['#1a0208', '#57081c', '#ff2e4d'],
  ice: ['#06121f', '#123a5e', '#9be7ff'],
  sakura: ['#1f0a16', '#5e2144', '#ffb7d5'],
  carbon: ['#050505', '#232323', '#9e9e9e'],
  emerald_night: ['#02120b', '#0a3d24', '#00e676'],
  royal_gold: ['#140d02', '#4a3205', '#ffd54f'],
  wrapped_gold: ['#160830', '#2a1150', '#f5c542'],
  // عائلة موف MeGz المجانية — نفس أشكال قوالب الكروت (welcomeTemplates MG)
  megz_purple: ['#12071f', '#2a1150', '#f5c542'],
  megz_orbital: ['#0d0520', '#33135e', '#c4b5fd'],
  megz_glow: ['#160830', '#3b1470', '#f5c542'],
  megz_deep: ['#07030f', '#1a0b33', '#a78bfa'],
  // أسود ليلي — نفس ألوان قالب الكروت 1916/1917
  midnight_blob: ['#000000', '#0e1c30', '#8ea6c8'],
};

async function rankCard({ username, avatarUrl, level, xp, need, rank, vlevel, bg, color, prestige, preset, coins, weeklyPoints, badges, badgePoints }) {
  const badgeIcons = (Array.isArray(badges) ? badges : []).map((b) => String(b || '')).filter(Boolean).slice(0, 6);
  const hasStats = coins != null || weeklyPoints != null || badgePoints != null;
  const W = 1000;
  const H = 470 + (hasStats ? 116 : 0) + (badgeIcons.length ? 76 : 0);
  const presetDef = RANK_PRESETS[String(preset || '').toLowerCase()] || RANK_PRESETS.violet;
  const accent = kit.accentOf(color, presetDef[2]);
  const { c, ctx } = kit.shell(W, H, {
    kicker: 'MEGZ | RANK', username: username || '', accent,
    gradient: [presetDef[0], presetDef[1]], footer: badgeIcons.length ? '' : 'Rank card · كارت الرانك',
  });
  await kit.bgImage(ctx, W, H, bg);
  kit.titleRow(ctx, W, 'Rank card', 'كارت الرانك');
  await kit.avatar(ctx, avatarUrl, username, 118, 238, 58, { ring: accent });
  kit.text(ctx, username || '', 204, 224, { weight: 700, size: 38, maxW: 520 });
  kit.text(ctx, `Rank #${rank} · Level ${level}${prestige ? ` · ✦${prestige}` : ''}`, 204, 264,
    { size: 25, color: kit.MUTED, maxW: 560 });
  kit.text(ctx, `${kit.num(xp)} / ${kit.num(need)} XP`, W - 52, 224,
    { weight: 700, size: 27, color: accent, align: 'right', maxW: 260 });
  kit.progressBar(ctx, 204, 286, W - 256, need > 0 ? xp / need : 0, accent, 22);
  let y = 330;
  y = kit.statGrid(ctx, W, [
    { ar: 'الترتيب', en: 'Rank', value: `#${rank}`, accent },
    { ar: 'المستوى', en: 'Level', value: kit.num(level), accent: kit.GREEN },
    { ar: 'مستوى الصوت', en: 'Voice level', value: kit.num(vlevel || 0), accent },
    { ar: 'البرستيج', en: 'Prestige', value: prestige ? `✦${prestige}` : '—', accent: kit.GREEN },
  ], y, { cols: 4, gh: 100, gap: 16 }) + 6;
  if (hasStats) {
    const boxes = [];
    if (coins != null) boxes.push({ ar: 'عملاتك', en: 'Coins', value: kit.num(coins) });
    if (weeklyPoints != null) boxes.push({ ar: 'نقاط الأسبوع', en: 'Weekly points', value: kit.num(weeklyPoints), accent: kit.GREEN });
    if (badgePoints != null) boxes.push({ ar: 'نقاط الشارات', en: 'Badge points', value: kit.num(badgePoints) });
    y = kit.statGrid(ctx, W, boxes, y, { cols: Math.max(1, boxes.length), gh: 100, gap: 16 }) + 6;
  }
  if (badgeIcons.length) kit.iconStrip(ctx, badgeIcons, 52, y + 24, { accent });
  return c.toBuffer('image/png');
}

module.exports = { rankCard, RANK_PRESETS };
