// 🪪 كارت بروفايل العضو القابل للتخصيص — على نظام تصميم cardKit الموحّد.
// الخلفية/اللون/النبذة بيختارهم العضو من خيارات /globalprofile وبيتخزنوا في profile_card_prefs.
const db = require('./db');
const kit = require('./cardKit');


let ensured = null;
async function ensure(q = db.q) {
  if (ensured) return ensured;
  ensured = q(`CREATE TABLE IF NOT EXISTS profile_card_prefs (
    guild_id TEXT NOT NULL, user_id TEXT NOT NULL, bg TEXT, color TEXT, bio TEXT,
    PRIMARY KEY (guild_id, user_id))`).catch((e) => { ensured = null; throw e; });
  return ensured;
}
async function getPrefs(gid, uid) {
  await ensure();
  const { rows } = await db.q('SELECT bg, color, bio FROM profile_card_prefs WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  return rows[0] || {};
}
async function setPrefs(gid, uid, { bg, color, bio, reset }) {
  await ensure();
  if (reset) { await db.q('DELETE FROM profile_card_prefs WHERE guild_id=$1 AND user_id=$2', [gid, uid]); return {}; }
  const cur = await getPrefs(gid, uid);
  const next = {
    bg: bg !== undefined ? bg : cur.bg || null,
    color: color !== undefined ? color : cur.color || null,
    bio: bio !== undefined ? bio : cur.bio || null,
  };
  await db.q(`INSERT INTO profile_card_prefs(guild_id,user_id,bg,color,bio) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT (guild_id,user_id) DO UPDATE SET bg=EXCLUDED.bg, color=EXCLUDED.color, bio=EXCLUDED.bio`,
  [gid, uid, next.bg, next.color, next.bio]);
  return next;
}

// data: {username, avatarUrl, level, balance, rep, repGlobal, streak, partnerName, badges:[icon], prefs}
async function renderProfileCard(data) {
  const W = 1000; const H = 640;
  const accent = kit.accentOf(data.prefs?.color, kit.GOLD);
  const { c, ctx } = kit.shell(W, H, {
    kicker: 'MEGZ | PROFILE', username: data.username || '', accent,
    footer: data.badges?.length ? '' : 'Profile card · كارت البروفايل',
  });
  await kit.bgImage(ctx, W, H, data.prefs?.bg);
  kit.titleRow(ctx, W, 'Profile card', 'كارت البروفايل');
  await kit.avatar(ctx, data.avatarUrl, data.username, 118, 240, 58, { ring: accent });
  kit.text(ctx, data.username || '', 204, 226, { weight: 700, size: 40, maxW: W - 256 });
  if (data.prefs?.bio) {
    kit.text(ctx, data.prefs.bio, W - 52, 268, { size: 26, color: '#e8dfc8', align: 'right', maxW: W - 256 });
  } else if (data.partnerName) {
    kit.text(ctx, `💍 ${data.partnerName}`, 204, 268, { size: 26, color: kit.MUTED, maxW: W - 256 });
  }
  let y = kit.statGrid(ctx, W, [
    { ar: 'المستوى', en: 'Level', value: kit.num(data.level), accent },
    { ar: 'عملاتك', en: 'Coins', value: kit.num(data.balance), accent: kit.GREEN },
    { ar: 'سلسلة يومية', en: 'Daily streak', value: kit.num(data.streak || 0), accent },
    { ar: 'السمعة', en: 'Reputation', value: kit.num(data.rep || 0), accent: kit.GREEN },
    { ar: 'سمعة عالمية', en: 'Global rep', value: kit.num(data.repGlobal || 0), accent },
    { ar: 'الشريك', en: 'Partner', value: data.partnerName ? String(data.partnerName) : '—', accent: kit.GREEN },
  ], 322, { cols: 3, gh: 100, gap: 16 });
  if (data.badges?.length) kit.iconStrip(ctx, data.badges.slice(0, 8), 52, y + 26, { accent });
  return c.toBuffer('image/png');
}

module.exports = { renderProfileCard, getPrefs, setPrefs, ensure };
