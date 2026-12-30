const db = require('./db');
const cfg = require('./config');
const sv = require('./services');
const access = require('./access');
const msgs = require('./message');
const dialect = require('./dialect');
const { memberLabels } = require('./utils');

// منحنى XP الافتراضي: الاحتياج من لفل l للفل اللي بعده. ممنوع تغيير دلالته — المنحنيات التانية بتتضرب عليه.
const needXp = (l) => 5 * l * l + 50 * l + 100;

// ===== منحنيات XP القابلة للاختيار + سقف المستوى =====
// total_xp (و total_vxp للصوت) هو مصدر الحقيقة؛ الليفل و XP اللي جوه الليفل بيتعاد حسابهم من الإجمالي بالمنحنى الحالي،
// فتغيير المنحنى أو السقف مش بيبوّظ بيانات حد — الليفل بس بيتعاد اشتقاقه.
const CURVE_MULT = { default: 1, easy: 0.6, hard: 1.5 };
function curveMult(lv) {
  const c = (lv && lv.xp_curve) || 'default';
  if (c === 'custom') {
    const m = Number(lv && lv.xp_curve_mult);
    return Number.isFinite(m) && m > 0 ? Math.min(10, Math.max(0.1, m)) : 1;
  }
  return CURVE_MULT[c] != null ? CURVE_MULT[c] : 1;
}
function needFor(lv, l) {
  const m = curveMult(lv);
  if (m === 1) return needXp(l); // الافتراضي يفضل مطابق تمامًا لـ needXp
  return Math.max(1, Math.round(needXp(l) * m));
}
function totalForLevel(lv, level) {
  let t = 0;
  for (let l = 0; l < level; l++) t += needFor(lv, l);
  return t;
}
function splitTotal(lv, total) {
  const cap = Math.max(0, Number(lv && lv.level_cap) || 0);
  let level = 0;
  let rest = Math.max(0, Math.floor(Number(total) || 0));
  while (rest >= needFor(lv, level) && (!cap || level < cap)) { rest -= needFor(lv, level); level++; }
  if (cap && level >= cap) rest = Math.min(rest, needFor(lv, cap) - 1);
  return { level, xp: rest };
}

// ===== سكيمة إضافية (xp_events للتجميع الأسبوعي/الشهري + إجمالي XP + حالة السويب) =====
let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS xp_events (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, kind TEXT, track TEXT DEFAULT 'text',
        amount INTEGER DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW()
      )`);
      await db.q(`CREATE INDEX IF NOT EXISTS xp_events_guild_track_time_idx ON xp_events (guild_id, track, created_at)`).catch(() => {});
      await db.q(`ALTER TABLE users ADD COLUMN IF NOT EXISTS total_xp BIGINT`).catch(() => {});
      await db.q(`ALTER TABLE users ADD COLUMN IF NOT EXISTS total_vxp BIGINT`).catch(() => {});
      await db.q(`ALTER TABLE users ADD COLUMN IF NOT EXISTS prestige INTEGER DEFAULT 0`).catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS levels_state (
        guild_id TEXT, key TEXT, value TEXT, PRIMARY KEY (guild_id, key)
      )`);
      // بوست تصويت top.gg (+10% افتراضيًا لمدة 12 ساعة) — الداشبورد بيكتب، والبوت بيقرأ
      await db.q(`CREATE TABLE IF NOT EXISTS vote_boosts (
        user_id TEXT PRIMARY KEY, expires_at TIMESTAMPTZ NOT NULL,
        voted_at TIMESTAMPTZ DEFAULT NOW(), source TEXT DEFAULT 'topgg'
      )`);
      // تفضيلات بطاقة الرانك لكل عضو في كل سيرفر (بريسيت/خلفية/لون)
      await db.q(`CREATE TABLE IF NOT EXISTS rank_card_prefs (
        guild_id TEXT, user_id TEXT, preset TEXT, bg_url TEXT, color TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id)
      )`);
      // متجر البطاقة (src/rankThemes.js): ثيمات مملوكة + شارات مختارة + انتهاء دابل XP
      await db.q(`ALTER TABLE rank_card_prefs ADD COLUMN IF NOT EXISTS owned_themes TEXT`).catch(() => {});
      await db.q(`ALTER TABLE rank_card_prefs ADD COLUMN IF NOT EXISTS selected_badges TEXT`).catch(() => {});
      await db.q(`ALTER TABLE rank_card_prefs ADD COLUMN IF NOT EXISTS xp_boost_until TIMESTAMPTZ`).catch(() => {});
    })().catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

async function getState(gid, key) {
  await ensureSchema();
  const { rows } = await db.q('SELECT value FROM levels_state WHERE guild_id=$1 AND key=$2', [gid, key]);
  return rows[0]?.value ?? null;
}
async function setState(gid, key, value) {
  await ensureSchema();
  await db.q(`INSERT INTO levels_state(guild_id,key,value) VALUES($1,$2,$3)
              ON CONFLICT (guild_id,key) DO UPDATE SET value=EXCLUDED.value`, [gid, key, value == null ? null : String(value)]);
}

async function logEvent(gid, uid, kind, track, amount) {
  try {
    await ensureSchema();
    await db.q('INSERT INTO xp_events(guild_id,user_id,kind,track,amount) VALUES($1,$2,$3,$4,$5)', [gid, uid, kind, track, Math.round(Number(amount) || 0)]);
  } catch (e) { console.error('[levels:xp_events]', e.message); }
}

const cooldown = new Map();
const rxCooldown = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of cooldown) if (v < n) cooldown.delete(k); for (const [k, v] of rxCooldown) if (v < n) rxCooldown.delete(k); for (const [k, v] of voteCache) if (v.until < n) voteCache.delete(k); for (const [k, v] of xpBoostCache) if (v.until < n) xpBoostCache.delete(k); if (lastEffortHash.size > 5000) lastEffortHash.clear(); }, 60000).unref();

// مضاعفات الرتب: 'max' = أعلى مضاعف بس (السلوك القديم)، 'stack' = ضرب كل المضاعفات المطابقة بسقف multiplier_cap
function roleMult(lv, member) {
  const matched = [];
  for (const m of lv.multipliers || []) {
    if (!m.role || !member.roles.cache.has(m.role)) continue;
    const v = Number(m.mult);
    if (Number.isFinite(v) && v > 0) matched.push(v);
  }
  if (!matched.length) return 1;
  // max بيحافظ على السلوك القديم حرفيًا (من غير قصّ)؛ القصّ للتراكب بس
  if ((lv.multiplier_mode || 'stack') !== 'stack') return Math.max(1, ...matched);
  const capRaw = Number(lv.multiplier_cap);
  const cap = Number.isFinite(capRaw) && capRaw > 0 ? Math.min(10, Math.max(1, capRaw)) : 5;
  return Math.min(cap, matched.reduce((a, v) => a * Math.min(10, Math.max(0.1, v)), 1));
}

// ===== بوست التصويت: +vote_boost_percent% لحد ما expires_at يعدّي (12 ساعة من الويبهوك) =====
const voteCache = new Map(); // uid -> {active, until} أهلية التصويت بس — النسبة بتتحسب من إعداد كل سيرفر
async function voteBoostMult(uid, lv) {
  if (lv && lv.vote_boost_enabled === false) return 1;
  const pctRaw = Number(lv && lv.vote_boost_percent);
  const pct = Number.isFinite(pctRaw) ? Math.min(100, Math.max(0, pctRaw)) : 10;
  if (pct <= 0) return 1;
  const now = Date.now();
  const hit = voteCache.get(uid);
  if (hit && hit.until > now) return hit.active ? 1 + pct / 100 : 1;
  let active = false;
  try {
    await ensureSchema();
    const { rows } = await db.q('SELECT expires_at FROM vote_boosts WHERE user_id=$1 AND expires_at > NOW()', [String(uid)]);
    active = rows.length > 0;
  } catch (e) { console.error('[levels:vote-boost]', e.message); }
  voteCache.set(uid, { active, until: now + 60000 });
  return active ? 1 + pct / 100 : 1;
}

// ===== مكافأة الجهد: رسالة طويلة حقيقية و/أو صورة مرفقة =====
// ضد السبام: الكولداون الأصلي (60 ثانية) بيحكم الكسب كله، والبونص بسقفه،
// والرسالة القصيرة أو المكررة حرفيًا أو المحشوة تكرار مبتاخدش بونص.
const lastEffortHash = new Map();
function effortHash(content) {
  const norm = String(content || '').toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ').replace(/<[@#!][^>]+>/g, ' ')
    .replace(/\s+/g, ' ').trim();
  let h = 5381;
  for (let i = 0; i < norm.length; i++) h = ((h << 5) + h + norm.charCodeAt(i)) >>> 0;
  return { norm, hash: `${norm.length}:${h}` };
}
function effortBonus(msg, lv, key) {
  if (!lv || lv.effort_enabled === false) return 0;
  const capRaw = Number(lv.effort_bonus_cap);
  const cap = Number.isFinite(capRaw) ? Math.min(100, Math.max(0, capRaw)) : 10;
  if (cap <= 0) return 0;
  const { norm, hash } = effortHash(msg.content);
  const repeated = key && lastEffortHash.get(key) === hash && norm.length > 0;
  if (key && norm.length > 0) lastEffortHash.set(key, hash);
  if (repeated) return 0;
  let bonus = 0;
  const longCharsRaw = Number(lv.effort_long_chars);
  const longChars = Number.isFinite(longCharsRaw) && longCharsRaw > 0 ? longCharsRaw : 200;
  if (norm.length >= longChars) {
    const words = norm.split(' ').filter(Boolean);
    const distinct = new Set(words).size;
    // حشو تكراري (نفس الكلمة/الحرف) مش جهد: لازم تنوع كلمات معقول
    if (distinct >= 6 && distinct / Math.max(1, words.length) >= 0.25) {
      const lb = Number(lv.effort_long_bonus); bonus += Number.isFinite(lb) ? Math.max(0, lb) : 5;
    }
  }
  const atts = msg.attachments ? [...msg.attachments.values()] : [];
  const hasImage = atts.some((a) => String(a.contentType || '').startsWith('image/')
    || /\.(png|jpe?g|gif|webp|bmp)$/i.test(String(a.name || '')));
  if (hasImage) { const ib = Number(lv.effort_image_bonus); bonus += Number.isFinite(ib) ? Math.max(0, ib) : 5; }
  return Math.min(cap, Math.round(bonus));
}

// ===== تفضيلات بطاقة الرانك لكل عضو =====
async function getRankPrefs(gid, uid) {
  try {
    await ensureSchema();
    const { rows } = await db.q('SELECT preset, bg_url, color, owned_themes, selected_badges, xp_boost_until FROM rank_card_prefs WHERE guild_id=$1 AND user_id=$2', [gid, String(uid)]);
    return rows[0] || null;
  } catch (e) { console.error('[levels:rank-prefs]', e.message); return null; }
}
async function setRankPrefs(gid, uid, { preset = null, bg = null, color = null, selectedBadges = null, ownedThemes = null } = {}) {
  await ensureSchema();
  const list = (v) => (v == null ? null : (Array.isArray(v) ? v.join(',') : String(v)));
  await db.q(`INSERT INTO rank_card_prefs(guild_id,user_id,preset,bg_url,color,selected_badges,owned_themes,updated_at)
              VALUES($1,$2,$3,$4,$5,$6,$7,NOW())
              ON CONFLICT (guild_id,user_id) DO UPDATE SET
                preset=COALESCE(EXCLUDED.preset, rank_card_prefs.preset),
                bg_url=COALESCE(EXCLUDED.bg_url, rank_card_prefs.bg_url),
                color=COALESCE(EXCLUDED.color, rank_card_prefs.color),
                selected_badges=COALESCE(EXCLUDED.selected_badges, rank_card_prefs.selected_badges),
                owned_themes=COALESCE(EXCLUDED.owned_themes, rank_card_prefs.owned_themes),
                updated_at=NOW()`, [gid, String(uid), preset, bg, color, list(selectedBadges), list(ownedThemes)]);
}
// الريسيت بيمسح الشكل بس (بريسيت/خلفية/لون) — الثيمات المشتراة والشارات والدابل بيضلوا
async function clearRankPrefs(gid, uid) {
  await ensureSchema();
  await db.q('UPDATE rank_card_prefs SET preset=NULL, bg_url=NULL, color=NULL, updated_at=NOW() WHERE guild_id=$1 AND user_id=$2', [gid, String(uid)]);
}

// ===== دابل XP المشترى من متجر البطاقة: ×2 لحد xp_boost_until =====
// كاش 60 ثانية لكل (سيرفر، عضو) عشان applyGain ميضربش الداتابيز كل كسب
const xpBoostCache = new Map(); // `${gid}:${uid}` -> {mult, until}
async function xpBoostMult(gid, uid) {
  const key = `${gid}:${uid}`;
  const now = Date.now();
  const hit = xpBoostCache.get(key);
  if (hit && hit.until > now) return hit.mult;
  let mult = 1;
  try {
    await ensureSchema();
    const { rows } = await db.q(
      'SELECT 1 FROM rank_card_prefs WHERE guild_id=$1 AND user_id=$2 AND xp_boost_until > NOW()',
      [gid, String(uid)]);
    if (rows.length) mult = 2;
  } catch (e) { console.error('[levels:xp-boost]', e.message); }
  xpBoostCache.set(key, { mult, until: now + 60000 });
  return mult;
}
function clearXpBoostCache(gid, uid) { xpBoostCache.delete(`${gid}:${uid}`); }

async function applyRewards(member, lv, list, level, kind) {
  for (const r of list || []) {
    if (!r.role || Number(r.level) > level || member.roles.cache.has(r.role)) continue;
    if (!access.guardRoleGrant(member.guild, r.role, 'level-reward')) continue;
    const ok = await member.roles.add(r.role).then(() => true, () => false);
    if (ok && lv.reward_msg) {
      const ch = (lv.levelup_channel && member.guild.channels.cache.get(lv.levelup_channel)) || null;
      const role = member.guild.roles.cache.get(r.role);
      const payload = msgs.build(lv.reward_msg, { ...msgs.memberVars(member), roleName: role?.name || '', level, newLevel: level });
      if (ch && payload) ch.send(payload).catch(() => {});
    }
  }
}

async function levelUp(member, channel, lv, kind, oldLevel, newLevel) {
  if (!lv.announce && !lv.levelup_msg && !lv.voice_levelup_msg) { /* لا إعلان */ }
  const custom = kind === 'voice' ? lv.voice_levelup_msg : lv.levelup_msg;
  const target = (lv.levelup_channel && member.guild.channels.cache.get(lv.levelup_channel)) || (lv.announce_channel && member.guild.channels.cache.get(lv.announce_channel)) || channel;
  if (!target || (!lv.announce && !custom)) return;
  const vars = { ...msgs.memberVars(member), oldLevel, newLevel, level: newLevel };
  const d = await dialect.forGuild(member.guild.id).catch(() => 'masri');
  // النص المخصص من الداشبورد بيكسب دايمًا؛ اللهجة بتتطبق على الافتراضي بس
  const payload = msgs.build(custom, vars) || { content: dialect.t(d, kind === 'voice' ? 'voiceLevelUp' : 'levelUp', { user: `${member}`, level: newLevel }), allowedMentions: { parse: ['users'] } };
  // كارت صورة الترقية (PNG) بيتبعت مع الرسالة — لو فشل، النص بيتبعت لوحده
  if (lv.levelup_card !== false) {
    try {
      const { AttachmentBuilder } = require('discord.js');
      const { achievementCard } = require('./achievementCard');
      const buf = await achievementCard({
        username: member.displayName,
        avatarUrl: member.displayAvatarURL({ extension: 'png', size: 256 }),
        title: dialect.t(d, 'levelUpCardTitle'),
        enTitle: 'Level up',
        subtitle: dialect.t(d, kind === 'voice' ? 'voiceLevelUpCardSub' : 'levelUpCardSub', { level: newLevel }),
        guildName: member.guild.name,
        color: lv.card_color,
      });
      payload.files = [...(payload.files || []), new AttachmentBuilder(buf, { name: 'levelup.png' })];
      if (payload.embeds && payload.embeds[0] && typeof payload.embeds[0].setImage === 'function') payload.embeds[0].setImage('attachment://levelup.png');
    } catch (e) { console.error('[levels:card]', e.message); }
  }
  target.send(payload).catch(() => {});
}

// خط الأنابيب الموحّد لكل مصادر الـ XP: بيحدّث الإجمالي، يعيد اشتقاق الليفل بالمنحنى الحالي،
// يسجّل الحدث في xp_events، ويشغّل إعلان الترقية + رتب المكافآت عند الصعود.
async function applyGain(gid, member, { amount, kind, lv, channel = null, track = 'text', effort = 0 }) {
  await ensureSchema();
  await db.getUser(gid, member.id);
  const { rows: [u] } = await db.q('SELECT xp, level, total_xp, vxp, vlevel, total_vxp, prestige FROM users WHERE guild_id=$1 AND user_id=$2', [gid, member.id]);
  const voice = track === 'voice';
  if (!voice) { try { amount = require('./prestige').applyMultiplier(amount, u.prestige, lv); } catch { /* prestige migration not run yet */ } }
  // دابل XP المشترى: ×2 على الكسب الطبيعي بس (مش تعديلات الإدارة، ومش المبالغ السالبة)
  if (kind !== 'admin' && Number(amount) > 0) amount = Math.round(Number(amount) * await xpBoostMult(gid, member.id));
  amount = Math.round(Number(amount) || 0) + Math.max(0, Math.round(Number(effort) || 0)); // الجهد بعد البرستيج والدابل — سقفه يفضل حقيقي
  const curLevel = (voice ? u.vlevel : u.level) || 0;
  const curXp = (voice ? u.vxp : u.xp) || 0;
  let total = voice ? u.total_vxp : u.total_xp;
  if (total == null) total = totalForLevel(lv, curLevel) + curXp; // ترحيل من النموذج القديم (ليفل + بقية) بالمنحنى الحالي
  total = Math.max(0, Number(total) + Math.round(Number(amount) || 0));
  const { level, xp } = splitTotal(lv, total);
  if (voice) await db.q('UPDATE users SET vxp=$3, vlevel=$4, total_vxp=$5 WHERE guild_id=$1 AND user_id=$2', [gid, member.id, xp, level, total]);
  else await db.q('UPDATE users SET xp=$3, level=$4, total_xp=$5 WHERE guild_id=$1 AND user_id=$2', [gid, member.id, xp, level, total]);
  await logEvent(gid, member.id, kind, track, amount);
  if (level > curLevel) {
    await levelUp(member, channel, lv, voice ? 'voice' : 'text', curLevel, level);
    await applyRewards(member, lv, voice ? lv.voice_rewards : lv.rewards, level, voice ? 'voice' : 'text');
  }
  return { level, xp, total, oldLevel: curLevel };
}

async function onMessage(msg, cid) {
  const gid = msg.guild.id;
  if (!(await sv.isEnabled(gid, cid, 'levels')) || !(await access.ok(gid, 'levels'))) return;
  const lv = await cfg.get(gid, 'levels');
  if ((lv.ignore_channels || []).includes(cid) || (lv.ignore_roles || []).some((r) => msg.member.roles.cache.has(r))) return;
  const key = `${gid}:${msg.author.id}`;
  if ((cooldown.get(key) || 0) > Date.now()) return;
  cooldown.set(key, Date.now() + 60000);

  const lo = Math.min(lv.xp_min, lv.xp_max), hi = Math.max(lv.xp_min, lv.xp_max);
  const base = lo + Math.floor(Math.random() * (hi - lo + 1));
  // البونص بيضاف بعد المضاعفات (مش بيتمضاعف) عشان سقفه يفضل حقيقي
  const gain = Math.round(base * roleMult(lv, msg.member) * await voteBoostMult(msg.author.id, lv));
  await applyGain(gid, msg.member, { amount: gain, effort: effortBonus(msg, lv, key), kind: 'message', lv, channel: msg.channel, track: 'text' });
}

// ===== XP الريأكشن: مصدر تالت (إضافة ريأكشن / استقبال ريأكشن) =====
async function onReactionAdd(reaction, user) {
  try {
    if (!user || user.bot) return;
    if (reaction.partial) await reaction.fetch().catch(() => {});
    let msg = reaction.message;
    if (msg.partial) msg = await msg.fetch().catch(() => null);
    if (!msg || !msg.guild || !msg.author) return;
    if (msg.author.bot) return; // رسائل البوتات برّه
    if (msg.author.id === user.id) return; // مفيش ريأكشن على نفسك
    const gid = msg.guild.id;
    const lv = await cfg.get(gid, 'levels');
    if (!lv.reaction_enabled) return;
    const cid = sv.chanId(msg.channel, msg.channelId);
    if ((lv.ignore_channels || []).includes(cid)) return;
    if (!(await sv.isEnabled(gid, cid, 'levels')) || !(await access.ok(gid, 'levels'))) return;

    const cdMs = Math.max(0, Number(lv.reaction_cooldown_seconds) || 0) * 1000;
    const now = Date.now();
    const tryCd = (prefix, uid) => {
      const k = `${prefix}:${gid}:${uid}`;
      if ((rxCooldown.get(k) || 0) > now) return false;
      if (cdMs > 0) rxCooldown.set(k, now + cdMs);
      return true;
    };
    const ignored = (member) => (lv.ignore_roles || []).some((r) => member.roles.cache.has(r));

    const giveAmt = Math.max(0, Number(lv.reaction_give_xp) || 0);
    if (giveAmt > 0) {
      const member = msg.guild.members.cache.get(user.id) || await msg.guild.members.fetch(user.id).catch(() => null);
      if (member && !member.user.bot && !ignored(member) && tryCd('rxg', user.id)) {
        await applyGain(gid, member, { amount: Math.round(giveAmt * roleMult(lv, member) * await voteBoostMult(user.id, lv)), kind: 'reaction_give', lv, channel: msg.channel, track: 'text' });
      }
    }
    const recvAmt = Math.max(0, Number(lv.reaction_receive_xp) || 0);
    if (recvAmt > 0) {
      const authorMember = msg.member || msg.guild.members.cache.get(msg.author.id) || await msg.guild.members.fetch(msg.author.id).catch(() => null);
      if (authorMember && !ignored(authorMember) && tryCd('rxr', msg.author.id)) {
        await applyGain(gid, authorMember, { amount: Math.round(recvAmt * roleMult(lv, authorMember) * await voteBoostMult(msg.author.id, lv)), kind: 'reaction_receive', lv, channel: msg.channel, track: 'text' });
      }
    }
  } catch (e) { console.error('[levels:reaction]', e.message); }
}

// بتتنادى كل دقيقة
async function voiceTick(client) {
  const stats = require('./stats');
  for (const guild of client.guilds.cache.values()) {
    const states = [...guild.voiceStates.cache.values()].filter((v) => v.channelId && v.member && !v.member.user.bot && v.channelId !== guild.afkChannelId);
    stats.voice(guild.id, states.length);
    if (!states.length || !(await access.ok(guild.id, 'levels'))) continue;
    const lv = await cfg.get(guild.id, 'levels');
    const per = Number(lv.voice_xp) || 0;
    if (per <= 0) continue;
    // عدد البشر في كل روم (لفلتر الحد الأدنى للأعضاء)
    const chanCount = new Map();
    for (const v of states) chanCount.set(v.channelId, (chanCount.get(v.channelId) || 0) + 1);
    const minMembers = Math.max(0, Number(lv.voice_min_members) || 0);
    const excludeMuted = lv.voice_exclude_muted !== false; // الافتراضي: المميّت ميكسبش (زي الديفن)
    const excludeDeaf = lv.voice_exclude_deafened !== false; // الافتراضي true زي السلوك القديم
    for (const v of states) {
      if (excludeDeaf && (v.selfDeaf || v.serverDeaf)) continue;
      if (excludeMuted && (v.selfMute || v.serverMute)) continue;
      if (minMembers > 0 && (chanCount.get(v.channelId) || 0) < minMembers) continue;
      if ((lv.ignore_roles || []).some((r) => v.member.roles.cache.has(r))) continue;
      await applyGain(guild.id, v.member, { amount: Math.round(per * await voteBoostMult(v.member.id, lv)), kind: 'voice', lv, channel: null, track: 'voice' });
    }
  }
}

// ===== تعديلات الإدارة (/xp): add/remove على الإجمالي، set للإجمالي، setlevel لليفل مباشرة =====
async function adminAdjust(gid, uid, { mode, amount, track = 'text' }) {
  await ensureSchema();
  const lv = await cfg.get(gid, 'levels');
  await db.getUser(gid, uid);
  const { rows: [u] } = await db.q('SELECT xp, level, total_xp, vxp, vlevel, total_vxp FROM users WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  const voice = track === 'voice';
  const curLevel = (voice ? u.vlevel : u.level) || 0;
  const curXp = (voice ? u.vxp : u.xp) || 0;
  let total = voice ? u.total_vxp : u.total_xp;
  if (total == null) total = totalForLevel(lv, curLevel) + curXp;
  total = Number(total) || 0;
  let next;
  if (mode === 'add') next = total + Math.abs(Math.round(Number(amount) || 0));
  else if (mode === 'remove') next = total - Math.abs(Math.round(Number(amount) || 0));
  else if (mode === 'set') next = Math.round(Number(amount) || 0);
  else if (mode === 'setlevel') next = totalForLevel(lv, Math.max(0, Math.round(Number(amount) || 0)));
  else throw new Error('invalid mode');
  next = Math.max(0, next);
  const { level, xp } = splitTotal(lv, next);
  if (voice) await db.q('UPDATE users SET vxp=$3, vlevel=$4, total_vxp=$5 WHERE guild_id=$1 AND user_id=$2', [gid, uid, xp, level, next]);
  else await db.q('UPDATE users SET xp=$3, level=$4, total_xp=$5 WHERE guild_id=$1 AND user_id=$2', [gid, uid, xp, level, next]);
  await logEvent(gid, uid, 'admin', track, next - total);
  return { oldLevel: curLevel, newLevel: level, oldTotal: total, newTotal: next, xp, track };
}

// ===== لوحات الصدارة حسب الفترة (أسبوع/شهر من xp_events، الكل من users) =====
async function periodTop(gid, period, track = 'text', limit = 10) {
  await ensureSchema();
  const voice = track === 'voice';
  if (period === 'week' || period === 'month') {
    const { rows } = await db.q(
      `SELECT user_id, SUM(amount)::int AS gained FROM xp_events
       WHERE guild_id=$1 AND track=$2 AND kind <> 'admin' AND amount > 0 AND created_at >= date_trunc($3, NOW())
       GROUP BY user_id ORDER BY gained DESC LIMIT $4`, [gid, track, period, limit]);
    return rows.map((r) => ({ user_id: r.user_id, gained: Number(r.gained) || 0 }));
  }
  const order = voice ? 'vlevel DESC, vxp DESC' : 'level DESC, xp DESC';
  const { rows } = await db.q(`SELECT user_id, xp, level, vxp, vlevel FROM users WHERE guild_id=$1 ORDER BY ${order} LIMIT $2`, [gid, limit]);
  return rows.map((r) => ({ user_id: r.user_id, level: (voice ? r.vlevel : r.level) || 0, xp: (voice ? r.vxp : r.xp) || 0 }));
}

// ===== سويب دوري: رتبة صاحب المركز الأول + رسالة نجوم الأسبوع =====
function isoWeekKey(d = new Date()) {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const fday = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - fday + 3);
  const week = 1 + Math.round((date - firstThu) / (7 * 864e5));
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

async function sweepTopRole(guild, lv) {
  const roleId = lv.top_role;
  if (!roleId) return;
  const role = guild.roles.cache.get(roleId);
  if (!role) return;
  const { rows } = await db.q('SELECT user_id FROM users WHERE guild_id=$1 AND (level > 0 OR xp > 0) ORDER BY level DESC, xp DESC LIMIT 1', [guild.id]);
  const topId = rows[0]?.user_id || null;
  const prev = await getState(guild.id, 'top_holder');
  if (topId === prev) return;
  if (prev) {
    const old = await guild.members.fetch(prev).catch(() => null);
    if (old && old.roles.cache.has(roleId)) await old.roles.remove(roleId).catch(() => {});
  }
  if (topId) {
    const member = await guild.members.fetch(topId).catch(() => null);
    if (member && !member.roles.cache.has(roleId) && access.guardRoleGrant(guild, roleId, 'levels-top')) {
      await member.roles.add(roleId).catch(() => {});
    }
  }
  await setState(guild.id, 'top_holder', topId || '');
}

async function maybeHighlights(guild, lv) {
  if (!lv.highlights_enabled || !lv.highlights_channel) return;
  const ch = guild.channels.cache.get(lv.highlights_channel);
  if (!ch) return;
  const cur = isoWeekKey();
  if ((await getState(guild.id, 'highlights_week')) === cur) return;
  const { rows } = await db.q(
    `SELECT user_id, SUM(amount)::int AS gained FROM xp_events
     WHERE guild_id=$1 AND track='text' AND kind <> 'admin' AND amount > 0
       AND created_at >= date_trunc('week', NOW()) - INTERVAL '7 days' AND created_at < date_trunc('week', NOW())
     GROUP BY user_id ORDER BY gained DESC LIMIT 5`, [guild.id]);
  if (rows.length) {
    const { embed } = require('./utils');
    const medals = ['🥇', '🥈', '🥉'];
    const labels = await memberLabels(guild, rows.map((r) => r.user_id));
    const lines = rows.map((r, n) => `${medals[n] || `**${n + 1}.**`} ${labels.get(String(r.user_id))} — **${(Number(r.gained) || 0).toLocaleString()}** XP`);
    const d = await dialect.forGuild(guild.id).catch(() => 'masri');
    await ch.send({ embeds: [embed(lines.join('\n'), dialect.t(d, 'highlightsTitle'))], allowedMentions: { parse: [] } }).catch(() => {});
  }
  await setState(guild.id, 'highlights_week', cur);
}

async function sweepGuild(guild) {
  if (!(await access.ok(guild.id, 'levels').catch(() => false))) return;
  const lv = await cfg.get(guild.id, 'levels');
  await ensureSchema();
  await sweepTopRole(guild, lv).catch((e) => console.error('[levels:toprole]', e.message));
  await maybeHighlights(guild, lv).catch((e) => console.error('[levels:highlights]', e.message));
}

module.exports = { onMessage, voiceTick, needXp, onReactionAdd, applyGain, adminAdjust, periodTop, sweepGuild, ensureSchema, needFor, curveMult, totalForLevel, splitTotal, isoWeekKey, roleMult, effortBonus, voteBoostMult, getRankPrefs, setRankPrefs, clearRankPrefs, xpBoostMult, clearXpBoostCache };
