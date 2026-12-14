// 🪪 كارت بروفايل العضو القابل للتخصيص (Loritta-style) — نفس محرك كانفس rankCard/welcomeImage.
// الخلفية/اللون/النبذة بيختارهم العضو من خيارات /globalprofile وبيتخزنوا في profile_card_prefs.
const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const db = require('./db');

let fontsReady = false;
function fonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    const dir = path.dirname(require.resolve('@fontsource/cairo/package.json')) + '/files';
    for (const w of [400, 700]) for (const sub of ['arabic', 'latin']) {
      try { GlobalFonts.registerFromPath(`${dir}/cairo-${sub}-${w}-normal.woff2`, 'MegzCairo'); } catch { /* */ }
    }
  } catch (e) { console.error('[profileCard] font:', e.message); }
}
const FONT = 'MegzCairo, Cairo, sans-serif';
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const hex = (c, d) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : d);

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
  fonts();
  const W = 900, H = 360;
  const c = createCanvas(W, H), ctx = c.getContext('2d');
  const accent = hex(data.prefs?.color, '#7c5cff');
  let drawn = false;
  const bg = data.prefs?.bg;
  if (bg && /^https?:\/\//.test(bg)) {
    try {
      const img = await withTimeout(loadImage(bg), 8000);
      const r = Math.max(W / img.width, H / img.height);
      ctx.drawImage(img, (W - img.width * r) / 2, (H - img.height * r) / 2, img.width * r, img.height * r);
      drawn = true;
    } catch { /* fallback */ }
  }
  if (!drawn) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#12082e'); g.addColorStop(1, accent);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = accent; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.roundRect(10, 10, W - 20, H - 20, 24); ctx.stroke();

  const R = 85, cx = 140, cy = 140;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  try { ctx.drawImage(await withTimeout(loadImage(data.avatarUrl), 8000), cx - R, cy - R, R * 2, R * 2); }
  catch { ctx.fillStyle = accent; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); }
  ctx.restore(); ctx.lineWidth = 5; ctx.strokeStyle = accent;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

  ctx.textAlign = 'left'; ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 6;
  ctx.fillStyle = '#fff'; ctx.font = `700 40px ${FONT}`;
  ctx.fillText(String(data.username || '').slice(0, 24), 260, 95);
  if (data.prefs?.bio) {
    ctx.font = `400 24px ${FONT}`; ctx.fillStyle = '#e6e2ff';
    ctx.fillText(String(data.prefs.bio).slice(0, 48), 260, 132);
  }
  ctx.font = `400 26px ${FONT}`; ctx.fillStyle = '#fff';
  const stats = [
    `⭐ Level ${data.level}   💰 ${Number(data.balance || 0).toLocaleString()}   🔥 ${data.streak || 0}`,
    `🌟 Rep ${data.rep || 0}   🌍 ${data.repGlobal || 0}${data.partnerName ? `   💍 ${String(data.partnerName).slice(0, 16)}` : ''}`,
  ];
  ctx.fillText(stats[0], 260, 185);
  ctx.fillText(stats[1], 260, 228);
  if (data.badges?.length) {
    ctx.font = `400 34px ${FONT}`;
    ctx.fillText(data.badges.slice(0, 8).join(' '), 260, 288);
  }
  ctx.font = `700 22px ${FONT}`; ctx.fillStyle = accent; ctx.textAlign = 'right';
  ctx.fillText('🤖 M̷e̷G̷z̷', W - 36, H - 32);
  return c.toBuffer('image/png');
}

module.exports = { renderProfileCard, getPrefs, setPrefs, ensure };
