// ============================================================
// البرستيج (Levels Prestige) — بأسلوب موديول levels نفسه
// ------------------------------------------------------------
// الفكرة: العضو اللي وصل لفل مطلوب يقدر يصفّر لفله لـ 0 مقابل
// «نقطة برستيج» دائمة + مضاعف XP دائم بيزيد مع كل برستيج (بسقف).
// - التخزين: عمود users.prestige (بيتضاف بـ ALTER زي total_xp في
//   levels.ensureSchema) + جدول prestige_log للسجل.
// - المضاعف بيتطبق جوه levels.applyGain — سطر التوصيل الدقيق في
//   INTEGRATION.md (ممنوع نعدّل levels.js من هنا).
// - إجمالي XP بيتصفّر مع الليفل (البرستيج قرار واعي)، والمسار
//   الصوتي (vlevel/total_vxp) مش بيتمس — البرستيج للمسار الكتابي بس.
// ============================================================
'use strict';
const db = require('./db');
const cfg = require('./config');
const levels = require('./levels');

// القيم الافتراضية المحلية — بتندمج فوق إعدادات خدمة 'levels'
const DEFAULTS = {
  prestige_enabled: false,      // مقفول افتراضيًا لحد ما المالك يفعّله
  prestige_min_level: 50,       // أقل لفل يسمح بالبرستيج
  prestige_xp_mult_step: 0.1,   // +10% XP لكل نقطة برستيج
  prestige_max_count: 10,       // سقف عدد مرات البرستيج
  prestige_keep_coins: true,    // العملات مش بتتمس أبدًا (توثيق للسلوك)
};

// ---------- منطق نقي ----------
function prestigeCfg(lv) { return { ...DEFAULTS, ...(lv || {}) }; }

function multiplierFor(count, lv) {
  const c = prestigeCfg(lv);
  const n = Math.max(0, Math.min(Number(count) || 0, Math.max(0, Number(c.prestige_max_count) || 0)));
  const step = Math.max(0, Number(c.prestige_xp_mult_step) || 0);
  return Math.round((1 + n * step) * 1000) / 1000;
}

// بيعدّل مبلغ XP بالمضاعف (بيتنده من applyGain بعد التوصيل)
function applyMultiplier(amount, count, lv) {
  return Math.round((Number(amount) || 0) * multiplierFor(count, lv));
}

function canPrestige({ level, prestige }, lv) {
  const c = prestigeCfg(lv);
  if (!c.prestige_enabled) return { ok: false, reason: 'disabled' };
  if ((Number(prestige) || 0) >= (Number(c.prestige_max_count) || 0)) return { ok: false, reason: 'maxed' };
  if ((Number(level) || 0) < (Number(c.prestige_min_level) || 0)) return { ok: false, reason: 'level', need: Number(c.prestige_min_level) || 0 };
  return { ok: true };
}

const badgeText = (count) => ((Number(count) || 0) > 0 ? `✦ برستيج ${Number(count)}` : '');

// ---------- التخزين ----------
let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.q('ALTER TABLE users ADD COLUMN IF NOT EXISTS prestige INTEGER DEFAULT 0').catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS prestige_log (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT,
        old_level INTEGER DEFAULT 0, old_total_xp BIGINT DEFAULT 0,
        prestige_after INTEGER DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW()
      )`);
    })().catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

async function getPrestige(gid, uid) {
  await ensureSchema();
  await db.getUser(gid, uid);
  const { rows: [u] } = await db.q('SELECT level, total_xp, xp, prestige FROM users WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  return u || { level: 0, total_xp: 0, xp: 0, prestige: 0 };
}

// تنفيذ البرستيج فعليًا (ذري: تصفير + زيادة العداد + سجل في معاملة واحدة)
async function doPrestige(gid, uid) {
  await ensureSchema();
  const lv = await cfg.get(gid, 'levels');
  const u = await getPrestige(gid, uid);
  const check = canPrestige(u, lv);
  if (!check.ok) return { ok: false, reason: check.reason, need: check.need };
  const next = (Number(u.prestige) || 0) + 1;
  await db.withTransaction(async (c) => {
    await c.query('UPDATE users SET xp=0, level=0, total_xp=0, prestige=$3 WHERE guild_id=$1 AND user_id=$2', [gid, uid, next]);
    await c.query('INSERT INTO prestige_log(guild_id,user_id,old_level,old_total_xp,prestige_after) VALUES($1,$2,$3,$4,$5)',
      [gid, uid, Number(u.level) || 0, Number(u.total_xp) || 0, next]);
  });
  await levels.logEvent?.(gid, uid, 'prestige', 'text', 0).catch(() => {});
  return { ok: true, prestige: next, multiplier: multiplierFor(next, lv), oldLevel: Number(u.level) || 0 };
}

module.exports = { DEFAULTS, prestigeCfg, multiplierFor, applyMultiplier, canPrestige, badgeText, ensureSchema, getPrestige, doPrestige };
