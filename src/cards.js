// 🃏 نظام تجميع الكروت العربية — محرك مستقل (سحب/استلام/مجموعة/أمنيات/تبادل/حرق)
// المحتوى: مجموعات عربية آمنة للعائلة من src/data/cards.json (تاريخ إسلامي، جغرافيا، علوم، كرة قدم، طبيعة وفضاء).
// العملات: نفس نمط src/commands/economy.js — خصم محروس من users.balance داخل معاملة + سجل guild_coin_ledger.
// الأوسمة: لا يوجد نظام أوسمة/إنجازات مكشوف في البوت حاليًا — الإنجازات تُسجَّل في card_milestones
// وتُرجَع للمستدعي للإعلان عنها، وتُربط بأي نظام أوسمة مستقبلي من نفس الجدول.
const db = require('./db');
const catalog = require('./data/cards.json');

const CARDS = catalog.cards;
const BY_ID = new Map(CARDS.map((c) => [c.id, c]));
const THEMES = catalog.themes; // key -> Arabic label
const RARITY_LABEL = catalog.rarities; // common|rare|legendary -> عادية|نادرة|أسطورية
const RARITIES = Object.keys(RARITY_LABEL);

const DEFAULTS = {
  free_roll_hours: 6,          // كل كام ساعة سحبة مجانية
  paid_roll_cost: 150,         // سعر السحبة المدفوعة بالعملات
  claim_window_seconds: 120,   // مهلة زر الاستلام
  rarity_weight_common: 70,
  rarity_weight_rare: 25,
  rarity_weight_legendary: 5,
  burn_refund_common: 10,      // استرداد حرق نسخة مكررة حسب الندرة
  burn_refund_rare: 35,
  burn_refund_legendary: 120,
  wishlist_ping: true,         // منشن أصحاب الأمنية عند ظهور كارت مطلوب
  trade_enabled: true,
  burn_enabled: true,
  milestone_announce: true,
};
const weightsOf = (conf = {}) => ({
  common: Math.max(0, Number(conf.rarity_weight_common ?? DEFAULTS.rarity_weight_common)),
  rare: Math.max(0, Number(conf.rarity_weight_rare ?? DEFAULTS.rarity_weight_rare)),
  legendary: Math.max(0, Number(conf.rarity_weight_legendary ?? DEFAULTS.rarity_weight_legendary)),
});
const burnRefundOf = (conf, rarity) => Math.max(0, Number(conf[`burn_refund_${rarity}`] ?? DEFAULTS[`burn_refund_${rarity}`] ?? 0));

// ---------- بحث/عشوائية (نقية، قابلة للاختبار) ----------
function findCard(query) {
  const s = String(query || '').trim();
  if (!s) return null;
  if (BY_ID.has(s)) return BY_ID.get(s);
  const norm = (x) => String(x).toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  const n = norm(s);
  return CARDS.find((c) => norm(c.name) === n) || CARDS.find((c) => norm(c.name).includes(n)) || null;
}
function pickRarity(rng = Math.random, weights = weightsOf()) {
  const total = RARITIES.reduce((a, r) => a + (weights[r] || 0), 0);
  if (total <= 0) return 'common';
  let x = rng() * total;
  for (const r of RARITIES) { x -= weights[r] || 0; if (x < 0) return r; }
  return RARITIES[RARITIES.length - 1];
}
function rollCard(rng = Math.random, weights) {
  const rarity = pickRarity(rng, weights);
  let pool = CARDS.filter((c) => c.rarity === rarity);
  if (!pool.length) pool = CARDS;
  return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
}

// ---------- قاعدة البيانات (إنشاء كسول) ----------
let ensured = null;
async function ensure(q = db.q) {
  if (ensured) return ensured;
  ensured = (async () => {
    await q(`CREATE TABLE IF NOT EXISTS card_collection (
      instance_id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, card_id TEXT NOT NULL,
      source TEXT DEFAULT 'roll', escrow_trade_id BIGINT, acquired_at TIMESTAMPTZ DEFAULT now())`);
    await q(`CREATE TABLE IF NOT EXISTS card_drops (
      id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, card_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', claimed_by TEXT, created_at TIMESTAMPTZ DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL)`);
    await q(`CREATE TABLE IF NOT EXISTS card_wishlist (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, card_id TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now(),
      PRIMARY KEY (guild_id, user_id, card_id))`);
    await q(`CREATE TABLE IF NOT EXISTS card_trades (
      id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, from_user TEXT NOT NULL, to_user TEXT NOT NULL,
      give_instance BIGINT, want_instance BIGINT, give_coins BIGINT NOT NULL DEFAULT 0, want_coins BIGINT NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ DEFAULT now(), decided_at TIMESTAMPTZ)`);
    await q(`CREATE TABLE IF NOT EXISTS card_roll_state (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, last_free_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (guild_id, user_id))`);
    await q(`CREATE TABLE IF NOT EXISTS card_milestones (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, milestone TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now(),
      PRIMARY KEY (guild_id, user_id, milestone))`);
    await q(`CREATE INDEX IF NOT EXISTS card_collection_owner_idx ON card_collection (guild_id, user_id)`).catch(() => {});
  })().catch((e) => { ensured = null; throw e; });
  return ensured;
}

// deps قابلة للحقن للاختبارات: { q, withTransaction }
const D = (deps) => ({ q: deps?.q || db.q, tx: deps?.withTransaction || db.withTransaction });

// ---------- عملات (نمط الاقتصاد: خصم محروس + دفتر) ----------
async function ledger(client, gid, uid, delta, reason, ref) {
  try { await client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]); }
  catch (e) { console.warn('[cards] ledger failed:', e.message); }
}
async function debitGuarded(client, gid, uid, amount, reason, ref) {
  if (!(amount > 0)) return true;
  await client.query('INSERT INTO users(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
  const r = await client.query('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, amount]);
  if (!r.rowCount) return false;
  await ledger(client, gid, uid, -amount, reason, ref);
  return true;
}
async function credit(client, gid, uid, amount, reason, ref) {
  if (!(amount > 0)) return;
  await client.query('INSERT INTO users(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
  await client.query('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [gid, uid, amount]);
  await ledger(client, gid, uid, amount, reason, ref);
}

// ---------- السحب ----------
async function claimFreeRoll(deps, gid, uid, cooldownMs) {
  const { q } = D(deps); await ensure(q);
  const cutoff = new Date(Date.now() - cooldownMs).toISOString();
  const r = await q(`INSERT INTO card_roll_state(guild_id,user_id,last_free_at) VALUES($1,$2,now())
    ON CONFLICT (guild_id,user_id) DO UPDATE SET last_free_at=now()
    WHERE card_roll_state.last_free_at <= $3 RETURNING last_free_at`, [gid, uid, cutoff]);
  if (r.rowCount) return { ok: true };
  const { rows } = await q('SELECT last_free_at FROM card_roll_state WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  const last = rows[0] ? new Date(rows[0].last_free_at).getTime() : 0;
  return { ok: false, waitMs: Math.max(0, last + cooldownMs - Date.now()) };
}
async function payForRoll(deps, gid, uid, cost) {
  const { tx } = D(deps); await ensure(D(deps).q);
  let paid = false;
  await tx(async (client) => { paid = await debitGuarded(client, gid, uid, cost, 'cards_roll', null); });
  return paid;
}
async function createDrop(deps, gid, channelId, cardId, windowSeconds) {
  const { q } = D(deps); await ensure(q);
  const expires = new Date(Date.now() + windowSeconds * 1000).toISOString();
  const { rows } = await q('INSERT INTO card_drops(guild_id,channel_id,card_id,expires_at) VALUES($1,$2,$3,$4) RETURNING *',
    [gid, channelId, cardId, expires]);
  return rows[0];
}
async function setDropMessage(deps, dropId, messageId) {
  const { q } = D(deps);
  await q('UPDATE card_drops SET message_id=$2 WHERE id=$1', [dropId, messageId]);
}
// استلام ذرّي: UPDATE واحد مشروط بـ status='open' وعدم انتهاء المهلة — فائز واحد فقط مهما تعدد الضاغطون.
async function claimDrop(deps, gid, dropId, uid) {
  const { q } = D(deps); await ensure(q);
  const r = await q(`UPDATE card_drops SET status='claimed', claimed_by=$3
    WHERE id=$1 AND guild_id=$2 AND status='open' AND expires_at > now() RETURNING *`, [dropId, gid, uid]);
  if (r.rowCount) {
    const ins = await q('INSERT INTO card_collection(guild_id,user_id,card_id,source) VALUES($1,$2,$3,$4) RETURNING *',
      [gid, uid, r.rows[0].card_id, 'roll']);
    return { ok: true, drop: r.rows[0], instance: ins.rows[0] };
  }
  const { rows } = await q('SELECT * FROM card_drops WHERE id=$1 AND guild_id=$2', [dropId, gid]);
  if (!rows[0]) return { ok: false, reason: 'notfound' };
  if (rows[0].status === 'claimed') return { ok: false, reason: 'claimed', by: rows[0].claimed_by };
  return { ok: false, reason: 'expired' };
}
async function expireDrop(deps, dropId) {
  const { q } = D(deps);
  const r = await q(`UPDATE card_drops SET status='expired' WHERE id=$1 AND status='open' RETURNING *`, [dropId]);
  return !!r.rowCount;
}

// ---------- المجموعة ----------
async function listCollection(deps, gid, uid) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT * FROM card_collection WHERE guild_id=$1 AND user_id=$2 ORDER BY acquired_at, instance_id', [gid, uid]);
  return rows;
}
async function completion(deps, gid, uid) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT COUNT(DISTINCT card_id)::int AS n FROM card_collection WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  const distinct = rows[0]?.n || 0;
  return { distinct, total: CARDS.length, pct: Math.floor((distinct / CARDS.length) * 100) };
}
// يسجّل الإنجازات الجديدة (نِسَب الإكمال + إكمال كل مجموعة) ويرجع الجديدة فقط
async function checkMilestones(deps, gid, uid) {
  const { q } = D(deps); await ensure(q);
  const comp = await completion(deps, gid, uid);
  const earned = [];
  const grant = async (m) => {
    const r = await q('INSERT INTO card_milestones(guild_id,user_id,milestone) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING milestone', [gid, uid, m]);
    if (r.rowCount) earned.push(m);
  };
  for (const t of [25, 50, 75, 100]) if (comp.pct >= t) await grant(`complete_${t}`);
  const owned = new Set((await listCollection(deps, gid, uid)).map((r) => r.card_id));
  for (const theme of Object.keys(THEMES)) {
    const all = CARDS.filter((c) => c.theme === theme);
    if (all.every((c) => owned.has(c.id))) await grant(`theme_${theme}`);
  }
  return { completion: comp, earned };
}
const milestoneLabel = (m) => m.startsWith('theme_')
  ? `أكملت مجموعة «${THEMES[m.slice(6)] || m.slice(6)}» بالكامل`
  : `وصلت إلى ${m.replace('complete_', '')}% من المجموعة الكاملة`;

// ---------- قائمة الأمنيات ----------
async function wishlistAdd(deps, gid, uid, cardId) {
  const { q } = D(deps); await ensure(q);
  const r = await q('INSERT INTO card_wishlist(guild_id,user_id,card_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING card_id', [gid, uid, cardId]);
  return !!r.rowCount;
}
async function wishlistRemove(deps, gid, uid, cardId) {
  const { q } = D(deps); await ensure(q);
  const r = await q('DELETE FROM card_wishlist WHERE guild_id=$1 AND user_id=$2 AND card_id=$3', [gid, uid, cardId]);
  return !!r.rowCount;
}
async function wishlistList(deps, gid, uid) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT card_id FROM card_wishlist WHERE guild_id=$1 AND user_id=$2 ORDER BY created_at', [gid, uid]);
  return rows.map((r) => r.card_id);
}
async function wishlistersOf(deps, gid, cardId) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT user_id FROM card_wishlist WHERE guild_id=$1 AND card_id=$2', [gid, cardId]);
  return rows.map((r) => r.user_id);
}

// ---------- الحرق (نسخ مكررة فقط) ----------
async function burnDuplicate(deps, gid, uid, instanceId, conf = {}) {
  const { tx } = D(deps); await ensure(D(deps).q);
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const { rows } = await cq('SELECT * FROM card_collection WHERE instance_id=$1 AND guild_id=$2', [instanceId, gid]);
    const inst = rows[0];
    if (!inst || inst.user_id !== uid) throw new Error('النسخة دي مش عندك.');
    if (inst.escrow_trade_id) throw new Error('النسخة دي محجوزة في تبادل جارٍ.');
    const cnt = await cq('SELECT COUNT(*)::int AS n FROM card_collection WHERE guild_id=$1 AND user_id=$2 AND card_id=$3', [gid, uid, inst.card_id]);
    if ((cnt.rows[0]?.n || 0) < 2) throw new Error('الحرق للنسخ المكررة بس — دي نسختك الوحيدة من الكارت.');
    const del = await cq('DELETE FROM card_collection WHERE instance_id=$1 AND guild_id=$2 AND user_id=$3 RETURNING card_id', [instanceId, gid, uid]);
    if (!del.rowCount) throw new Error('النسخة دي مش عندك.');
    const card = BY_ID.get(inst.card_id);
    const refund = burnRefundOf(conf, card?.rarity || 'common');
    await credit(client, gid, uid, refund, 'cards_burn', inst.card_id);
    return { card, refund };
  });
}

// ---------- التبادل (ضمان/إسكرو: عرض الطرف الأول يحجز نسخته وعملاته، وقبول الثاني يتم ذرّيًا) ----------
async function proposeTrade(deps, { gid, from, to, giveInstance = null, wantInstance = null, giveCoins = 0, wantCoins = 0 }) {
  const { tx } = D(deps); await ensure(D(deps).q);
  if (from === to) throw new Error('مينفعش تتبادل مع نفسك.');
  giveCoins = Math.max(0, Math.floor(Number(giveCoins) || 0));
  wantCoins = Math.max(0, Math.floor(Number(wantCoins) || 0));
  if (!giveInstance && giveCoins <= 0) throw new Error('لازم تعرض نسخة أو عملات على الأقل.');
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    if (giveInstance) {
      const { rows } = await cq('SELECT * FROM card_collection WHERE instance_id=$1 AND guild_id=$2', [giveInstance, gid]);
      if (!rows[0] || rows[0].user_id !== from) throw new Error('النسخة اللي بتعرضها مش عندك.');
      if (rows[0].escrow_trade_id) throw new Error('النسخة اللي بتعرضها محجوزة في تبادل تاني.');
    }
    if (wantInstance) {
      const { rows } = await cq('SELECT * FROM card_collection WHERE instance_id=$1 AND guild_id=$2', [wantInstance, gid]);
      if (!rows[0] || rows[0].user_id !== to) throw new Error('النسخة المطلوبة مش عند الطرف التاني.');
      if (rows[0].escrow_trade_id) throw new Error('النسخة المطلوبة محجوزة في تبادل تاني.');
    }
    const ins = await cq(`INSERT INTO card_trades(guild_id,from_user,to_user,give_instance,want_instance,give_coins,want_coins)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [gid, from, to, giveInstance, wantInstance, giveCoins, wantCoins]);
    const trade = ins.rows[0];
    // إسكرو العملات: خصم محروس من العارض فورًا، تُرد عند الرفض/الإلغاء وتُسلَّم عند القبول
    if (giveCoins > 0 && !(await debitGuarded(client, gid, from, giveCoins, 'cards_trade_escrow', String(trade.id)))) {
      throw new Error('رصيدك مش كفاية لعرض العملات دي.');
    }
    if (giveInstance) {
      const lock = await cq('UPDATE card_collection SET escrow_trade_id=$3 WHERE instance_id=$1 AND user_id=$2 AND escrow_trade_id IS NULL',
        [giveInstance, from, trade.id]);
      if (!lock.rowCount) throw new Error('النسخة اللي بتعرضها اتحجزت في تبادل تاني.');
    }
    return trade;
  });
}
async function acceptTrade(deps, gid, tradeId, actor) {
  const { tx } = D(deps); await ensure(D(deps).q);
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const { rows } = await cq('SELECT * FROM card_trades WHERE id=$1 AND guild_id=$2', [tradeId, gid]);
    const t = rows[0];
    if (!t) throw new Error('التبادل ده مش موجود.');
    if (t.status !== 'pending') throw new Error('التبادل ده اتحسم خلاص.');
    if (t.to_user !== actor) throw new Error('القبول للطرف التاني في التبادل بس.');
    if (t.give_instance) {
      const g = await cq('SELECT * FROM card_collection WHERE instance_id=$1 AND guild_id=$2', [t.give_instance, gid]);
      if (!g.rows[0] || g.rows[0].user_id !== t.from_user || Number(g.rows[0].escrow_trade_id) !== Number(t.id)) {
        throw new Error('النسخة المعروضة مبقتش متاحة — التبادل اتوقف.');
      }
    }
    if (t.want_instance) {
      const w = await cq('SELECT * FROM card_collection WHERE instance_id=$1 AND guild_id=$2', [t.want_instance, gid]);
      if (!w.rows[0] || w.rows[0].user_id !== t.to_user || w.rows[0].escrow_trade_id) {
        throw new Error('النسخة المطلوبة مبقتش عندك أو محجوزة.');
      }
    }
    if (Number(t.want_coins) > 0 && !(await debitGuarded(client, gid, t.to_user, Number(t.want_coins), 'cards_trade_pay', String(t.id)))) {
      throw new Error('رصيدك مش كفاية لإتمام التبادل.');
    }
    await credit(client, gid, t.from_user, Number(t.want_coins), 'cards_trade_receive', String(t.id));
    await credit(client, gid, t.to_user, Number(t.give_coins), 'cards_trade_receive', String(t.id)); // تسليم الإسكرو
    if (t.give_instance) {
      const s = await cq('UPDATE card_collection SET user_id=$3, escrow_trade_id=NULL WHERE instance_id=$1 AND user_id=$2 AND escrow_trade_id=$4',
        [t.give_instance, t.from_user, t.to_user, t.id]);
      if (!s.rowCount) throw new Error('تعذّر نقل النسخة المعروضة.');
    }
    if (t.want_instance) {
      const s = await cq('UPDATE card_collection SET user_id=$3 WHERE instance_id=$1 AND user_id=$2 AND escrow_trade_id IS NULL',
        [t.want_instance, t.to_user, t.from_user]);
      if (!s.rowCount) throw new Error('تعذّر نقل النسخة المطلوبة.');
    }
    await cq(`UPDATE card_trades SET status='completed', decided_at=now() WHERE id=$1`, [t.id]);
    return { ...t, status: 'completed' };
  });
}
async function cancelTrade(deps, gid, tradeId, actor) {
  const { tx } = D(deps); await ensure(D(deps).q);
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const { rows } = await cq('SELECT * FROM card_trades WHERE id=$1 AND guild_id=$2', [tradeId, gid]);
    const t = rows[0];
    if (!t) throw new Error('التبادل ده مش موجود.');
    if (t.status !== 'pending') throw new Error('التبادل ده اتحسم خلاص.');
    if (actor !== t.from_user && actor !== t.to_user) throw new Error('الإلغاء لأطراف التبادل بس.');
    const status = actor === t.from_user ? 'cancelled' : 'rejected';
    if (Number(t.give_coins) > 0) await credit(client, gid, t.from_user, Number(t.give_coins), 'cards_trade_refund', String(t.id));
    if (t.give_instance) await cq('UPDATE card_collection SET escrow_trade_id=NULL WHERE instance_id=$1 AND escrow_trade_id=$2', [t.give_instance, t.id]);
    await cq(`UPDATE card_trades SET status=$2, decided_at=now() WHERE id=$1`, [t.id, status]);
    return { ...t, status };
  });
}
async function listTrades(deps, gid, uid, limit = 10) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q(`SELECT * FROM card_trades WHERE guild_id=$1 AND (from_user=$2 OR to_user=$2) ORDER BY id DESC LIMIT $3`, [gid, uid, limit]);
  return rows;
}
async function getTrade(deps, gid, tradeId) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT * FROM card_trades WHERE id=$1 AND guild_id=$2', [tradeId, gid]);
  return rows[0] || null;
}

module.exports = {
  CARDS, BY_ID, THEMES, RARITY_LABEL, RARITIES, DEFAULTS,
  findCard, pickRarity, rollCard, weightsOf, burnRefundOf,
  ensure, claimFreeRoll, payForRoll, createDrop, setDropMessage, claimDrop, expireDrop,
  listCollection, completion, checkMilestones, milestoneLabel,
  wishlistAdd, wishlistRemove, wishlistList, wishlistersOf,
  burnDuplicate, proposeTrade, acceptTrade, cancelTrade, listTrades, getTrade,
  _internal: { debitGuarded, credit },
};
