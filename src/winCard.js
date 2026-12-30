// كارت فوز الألعاب — على نظام تصميم cardKit الموحّد (كان مكرر في games/games2).
const kit = require('./cardKit');

// bg: خلفية اختيارية من الداشبورد؛ user: عضو ديسكورد؛ showName من الإعدادات.
async function winCard(bg, user, showName, title = '') {
  const W = 1000; const H = 500;
  const username = showName === false ? '' : (user?.username || '');
  const { c, ctx } = kit.shell(W, H, {
    kicker: 'MEGZ | GAME WIN', username, footer: title || 'Game win · فوز في لعبة',
  });
  await kit.bgImage(ctx, W, H, bg);
  kit.titleRow(ctx, W, 'Winner', '🏆 الفائز');
  const avatarUrl = user?.displayAvatarURL
    ? user.displayAvatarURL({ extension: 'png', size: 256 }) : '';
  await kit.avatar(ctx, avatarUrl, user?.username || '?', W / 2, 262, 66);
  if (username) {
    kit.text(ctx, username, W / 2, 392, { weight: 700, size: 42, align: 'center', maxW: W - 160 });
  }
  kit.text(ctx, 'مبروك الفوز! · Congratulations', W / 2, 436,
    { size: 26, color: kit.GOLD, align: 'center', maxW: W - 160 });
  return c.toBuffer('image/png');
}

module.exports = { winCard };
