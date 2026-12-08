// ============================================================
// مكافآت التصويت (Vote Rewards) — خطّاف منح + مطالبات معلّقة
// ------------------------------------------------------------
// ⚠️ إيه اللي مش هنا (بعمد): نقطة نهاية ويبهوك top.gg العامة.
// البوت بيشتغل على جهاز مكتب خلف شبكة محلية — مفيش HTTP server
// عام فيه أصلًا، فمفيش مكان يستقبل POST من top.gg. اللي هنا هو
// كل اللي ورا الويبهوك: جدول المطالبات + دالة المنح + أوامر
// الاستلام والمنح اليدوي. خطوات توصيل الويبهوك لاحقًا (عن طريق
// الداشبورد على Vercel) موثّقة في INTEGRATION.md — ملحوظة:
// الداشبورد فيه أصلًا /api/topgg بيمنح «عملات MeGz» العالمية
// (coin_wallets)؛ النظام ده مستقل عنه وبيمنح عملات السيرفر
// (users.balance) عند الاستلام بـ /voteclaim.
// ============================================================
'use strict';
const db = require('./db');

const DEFAULTS = {
  vote_coins: 50,          // عملات كل تصويت
  vote_weekend_mult: 2,    // مضاعف الويكند (top.gg بيبعت weight/isWeekend)
  vote_claim_ttl_days: 30, // المطالبة غير المستلمة بتسقط بعد كام يوم
};

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS vote_rewards (
        id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, guild_id TEXT,
        source TEXT DEFAULT 'topgg', amount INTEGER NOT NULL DEFAULT 0,
        ref TEXT, status TEXT DEFAULT 'pending',
        created_at TIMESTAMPTZ DEFAULT NOW(), claimed_at TIMESTAMPTZ,
        UNIQUE (source, ref)
      )`);
      await db.q('CREATE INDEX IF NOT EXISTS vote_rewards_user_idx ON vote_rewards (user_id, status)').catch(() => {});
    })().catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

// ---------- منطق نقي ----------
function rewardAmount({ weekend = false } = {}, conf = DEFAULTS) {
  const base = Math.max(0, Number(conf.vote_coins) || 0);
  const mult = weekend ? Math.max(1, Number(conf.vote_weekend_mult) || 1) : 1;
  return Math.round(base * mult);
}

// API داخلية: أي مصدر (ويبهوك مستقبلي، منح يدوي، داشبورد) بينادي دي
// عشان يسيب مكافأة معلّقة لعضو. ref فريد لكل مصدر عشان منع التكرار
// (top.gg: استخدم vote id). guildId اختياري: null = قابلة للاستلام في أي سيرفر.
async function grantVoteReward(userId, { source = 'topgg', amount = null, weekend = false, ref = null, guildId = null, conf = DEFAULTS } = {}) {
  await ensureSchema();
  const uid = String(userId || '');
  if (!/^\d{17,20}$/.test(uid)) return { ok: false, reason: 'bad_user' };
  const amt = amount == null ? rewardAmount({ weekend }, conf) : Math.max(0, Math.round(Number(amount) || 0));
  if (amt <= 0) return { ok: false, reason: 'zero_amount' };
  const r = await db.q(
    `INSERT INTO vote_rewards(user_id, guild_id, source, amount, ref) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT (source, ref) WHERE ref IS NOT NULL DO NOTHING RETURNING id`,
    [uid, guildId, String(source).slice(0, 32), amt, ref ? String(ref).slice(0, 128) : null]);
  if (ref && !r.rowCount) return { ok: false, reason: 'duplicate', amount: amt };
  return { ok: true, amount: amt, id: r.rows[0]?.id || null };
}

async function pendingFor(userId, guildId, conf = DEFAULTS) {
  await ensureSchema();
  const ttl = Math.max(1, Number(conf.vote_claim_ttl_days) || 30);
  const { rows } = await db.q(
    `SELECT COALESCE(SUM(amount),0)::int AS total, COUNT(*)::int AS n FROM vote_rewards
     WHERE user_id=$1 AND status='pending' AND created_at > NOW() - ($3 || ' days')::interval
       AND (guild_id IS NULL OR guild_id=$2)`,
    [String(userId), guildId, String(ttl)]);
  return { total: Number(rows[0]?.total || 0), count: Number(rows[0]?.n || 0) };
}

// استلام كل المعلّق دفعة واحدة في سيرفر معيّن (ذري)
async function claimAll(gid, userId, conf = DEFAULTS) {
  await ensureSchema();
  const ttl = Math.max(1, Number(conf.vote_claim_ttl_days) || 30);
  return db.withTransaction(async (c) => {
    const { rows } = await c.query(
      `UPDATE vote_rewards SET status='claimed', claimed_at=NOW(), guild_id=COALESCE(guild_id,$2)
       WHERE user_id=$1 AND status='pending' AND created_at > NOW() - ($3 || ' days')::interval
         AND (guild_id IS NULL OR guild_id=$2) RETURNING amount`,
      [String(userId), gid, String(ttl)]);
    const total = rows.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    if (total > 0) {
      await c.query('INSERT INTO users(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, String(userId)]);
      await c.query('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [gid, String(userId), total]);
    }
    return { total, count: rows.length };
  });
}

module.exports = { DEFAULTS, ensureSchema, rewardAmount, grantVoteReward, pendingFor, claimAll };
