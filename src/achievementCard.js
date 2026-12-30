// كارت الإنجاز/الترقية — على نظام تصميم cardKit الموحّد.
// اللي بيناديه بيحطه في try/catch وبيبعت النص لوحده لو الكارت فشل.
const kit = require('./cardKit');

// { username, avatarUrl, title, subtitle, guildName, color, enTitle } -> PNG 1000x400
async function achievementCard({ username, avatarUrl, title, subtitle, guildName, color, enTitle } = {}) {
  const W = 1000; const H = 400;
  const accent = kit.accentOf(color, kit.GOLD);
  const { c, ctx } = kit.shell(W, H, {
    kicker: 'MEGZ | ACHIEVEMENT', username: username || '', footer: guildName || '', accent,
  });
  kit.titleRow(ctx, W, enTitle || 'Achievement unlocked', title || 'إنجاز جديد');
  await kit.avatar(ctx, avatarUrl, username, 128, 252, 62, { ring: accent });
  kit.text(ctx, '🏅', 232, 222, { size: 54, maxW: 90 });
  kit.text(ctx, username || '', 310, 222, { weight: 700, size: 42, maxW: W - 362 });
  if (subtitle) {
    kit.panel(ctx, 232, 248, W - 284, 72, { accent });
    kit.text(ctx, subtitle, W - 76, 294, { size: 29, color: '#ffffff', align: 'right', maxW: W - 340 });
  }
  return c.toBuffer('image/png');
}

module.exports = { achievementCard };
