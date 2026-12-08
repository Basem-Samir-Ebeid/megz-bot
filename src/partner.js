// 💍 الشراكة الاقتصادية (Marriage/Partnership — نسخة آمنة للعائلة) — جزء من خدمة 'economy'
// حالة واحدة لكل مستخدم في كل سيرفر. الخاتم: صنف من متجر الاقتصاد (econ_items) لو متظبط
// partner_ring_item_id، وإلا تكلفة عملات ثابتة partner_ring_cost بتتخصم عند العرض (ضمان/escrow):
// بتترد عند الرفض/الإلغاء/انتهاء المهلة، وبتتستهلك عند القبول.
// العلاوة اليومية المشتركة: كل شريك بيطالب لوحده من /partner bonus — لما الاتنين يطالبوا
// في نفس اليوم، الاتنين بياخدوا partner_daily_bonus.
// الإعدادات تحت economy (موثّقة في INTEGRATION.md):
// partner_enabled, partner_ring_cost, partner_ring_item_id, partner_daily_bonus,
// partner_divorce_cooldown_hours, partner_proposal_hours.
const db = require('./db');
const cfg = require('./config');

const DEFAULTS = {
  partner_enabled: true, partner_ring_cost: 1000, partner_ring_item_id: null,
  partner_daily_bonus: 150, partner_divorce_cooldown_hours: 24, partner_proposal_hours: 24,
};
const D = (deps) => ({ q: deps?.q || db.q, tx: deps?.withTransaction || db.withTransaction });
const dayKeyOf = (nowMs) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(nowMs));
const HOUR = 36e5;

async function getCfg(gid) {
  const ec = await cfg.get(gid, 'economy').catch(() => ({}));
  return { ...DEFAULTS, ...(ec || {}) };
}

// ---------- نقية ----------
function divorceWaitMs(lastDivorceAt, cooldownHours, now = Date.now()) {
  if (!lastDivorceAt) return 0;
  const until = new Date(lastDivorceAt).getTime() + Math.max(0, Number(cooldownHours) || 0) * HOUR;
  return Math.max(0, until - now);
}
// قرار العرض النقي — inputs: {self, fromPartnered, toPartnered, fromPending, toPending, fromWait, toWait, enabled}
function proposeVerdict(v) {
  if (v.enabled === false) return 'disabled';
  if (v.self) return 'self';
  if (v.fromPartnered) return 'from_partnered';
  if (v.toPartnered) return 'to_partnered';
  if (v.fromPending) return 'from_pending';
  if (v.toPending) return 'to_pending';
  if (v.fromWait > 0 || v.toWait > 0) return 'cooldown';
  return null;
}

// ---------- قاعدة البيانات ----------
let ensured = null;
async function ensure(q = db.q) {
  if (ensured) return ensured;
  ensured = (async () => {
    await q(`CREATE TABLE IF NOT EXISTS partnerships (
      guild_id TEXT NOT NULL, user_a TEXT NOT NULL, user_b TEXT NOT NULL,
      married_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_a, user_b))`);
    await q(`CREATE TABLE IF NOT EXISTS partner_proposals (
      id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', cost_coins BIGINT NOT NULL DEFAULT 0, ring_item_id INTEGER,
      created_at TIMESTAMPTZ DEFAULT NOW(), decided_at TIMESTAMPTZ)`);
    await q(`CREATE TABLE IF NOT EXISTS partner_state (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, last_divorce_at TIMESTAMPTZ,
      PRIMARY KEY (guild_id, user_id))`);
    await q(`CREATE TABLE IF NOT EXISTS partner_daily (
      guild_id TEXT NOT NULL, user_id TEXT NOT NULL, day DATE NOT NULL,
      claimed BOOLEAN NOT NULL DEFAULT FALSE, bonus_paid BOOLEAN NOT NULL DEFAULT FALSE,
      PRIMARY KEY (guild_id, user_id, day))`);
    await q(`CREATE INDEX IF NOT EXISTS partnerships_user_idx ON partnerships (guild_id, user_a)`).catch(() => {});
    await q(`CREATE INDEX IF NOT EXISTS partnerships_user_b_idx ON partnerships (guild_id, user_b)`).catch(() => {});
  })().catch((e) => { ensured = null; throw e; });
  return ensured;
}

// عملات بنمط الاقتصاد (خصم محروس + دفتر) على client المعاملة
async function ledger(client, gid, uid, delta, reason, ref) {
  try { await client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]); }
  catch (e) { console.warn('[partner] ledger failed:', e.message); }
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

async function partnershipOfQ(cq, gid, uid) {
  const { rows } = await cq('SELECT * FROM partnerships WHERE guild_id=$1 AND (user_a=$2 OR user_b=$2)', [gid, uid]);
  return rows[0] || null;
}
const otherOf = (row, uid) => (row.user_a === uid ? row.user_b : row.user_a);

async function statusOf(deps, gid, uid) {
  const { q } = D(deps); await ensure(q);
  const cq = (t, p) => q(t, p);
  const ship = await partnershipOfQ(cq, gid, uid);
  const { rows: pend } = await q(`SELECT * FROM partner_proposals WHERE guild_id=$1 AND status='pending' AND (from_id=$2 OR to_id=$2) ORDER BY id DESC LIMIT 1`, [gid, uid]);
  return { partner: ship ? otherOf(ship, uid) : null, since: ship?.married_at || null, pending: pend[0] || null };
}

// عرض شراكة: فحوصات الحالة + دفع الضمان (عملات أو التحقق من امتلاك الخاتم)
async function propose(deps, gid, fromId, toId, { conf = null, now = Date.now(), toIsBot = false } = {}) {
  const { q, tx } = D(deps); await ensure(q);
  const c = conf || deps?.conf || DEFAULTS;
  if (toIsBot) return { ok: false, reason: 'bot' };
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const [fp, tp, fpend, tpend, fs, ts] = await Promise.all([
      partnershipOfQ(cq, gid, fromId), partnershipOfQ(cq, gid, toId),
      cq('SELECT id FROM partner_proposals WHERE guild_id=$1 AND from_id=$2 AND status=$3', [gid, fromId, 'pending']),
      cq('SELECT id FROM partner_proposals WHERE guild_id=$1 AND to_id=$2 AND status=$3', [gid, toId, 'pending']),
      cq('SELECT last_divorce_at FROM partner_state WHERE guild_id=$1 AND user_id=$2', [gid, fromId]),
      cq('SELECT last_divorce_at FROM partner_state WHERE guild_id=$1 AND user_id=$2', [gid, toId]),
    ]);
    const verdict = proposeVerdict({
      enabled: c.partner_enabled !== false, self: fromId === toId,
      fromPartnered: !!fp, toPartnered: !!tp,
      fromPending: fpend.rows.length > 0, toPending: tpend.rows.length > 0,
      fromWait: divorceWaitMs(fs.rows[0]?.last_divorce_at, c.partner_divorce_cooldown_hours, now),
      toWait: divorceWaitMs(ts.rows[0]?.last_divorce_at, c.partner_divorce_cooldown_hours, now),
    });
    if (verdict) return { ok: false, reason: verdict };
    const ringItem = c.partner_ring_item_id ? Number(c.partner_ring_item_id) : null;
    let cost = 0;
    if (ringItem) {
      const { rows } = await cq('SELECT qty FROM econ_inventory WHERE guild_id=$1 AND user_id=$2 AND item_id=$3', [gid, fromId, ringItem]);
      if (!rows[0] || Number(rows[0].qty) < 1) return { ok: false, reason: 'no_ring' };
    } else {
      cost = Math.max(0, Math.floor(Number(c.partner_ring_cost) || 0));
    }
    const { rows: [prop] } = await cq('INSERT INTO partner_proposals(guild_id,from_id,to_id,cost_coins,ring_item_id) VALUES($1,$2,$3,$4,$5) RETURNING *',
      [gid, fromId, toId, cost, ringItem]);
    if (cost > 0 && !(await debitGuarded(client, gid, fromId, cost, 'partner_ring_escrow', String(prop.id)))) {
      await cq('DELETE FROM partner_proposals WHERE id=$1', [prop.id]);
      return { ok: false, reason: 'funds' };
    }
    return { ok: true, proposal: prop };
  });
}

// قبول/رفض — الفاعل لازم يكون المستقبِل، والعرض لازم يكون pending ولسه في مهلته
async function decide(deps, gid, proposalId, actorId, accept, { conf = null, now = Date.now() } = {}) {
  const { q, tx } = D(deps); await ensure(q);
  const c = conf || deps?.conf || DEFAULTS;
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const { rows: [p] } = await cq('SELECT * FROM partner_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE', [proposalId, gid]);
    if (!p) return { ok: false, reason: 'notfound' };
    if (p.status !== 'pending') return { ok: false, reason: 'decided' };
    if (p.to_id !== actorId) return { ok: false, reason: 'not_target' };
    const ageMs = now - new Date(p.created_at).getTime();
    if (ageMs > Math.max(1, Number(c.partner_proposal_hours) || 24) * HOUR) {
      await cq("UPDATE partner_proposals SET status='expired', decided_at=NOW() WHERE id=$1", [p.id]);
      if (Number(p.cost_coins) > 0) await credit(client, gid, p.from_id, Number(p.cost_coins), 'partner_ring_refund', String(p.id));
      return { ok: false, reason: 'expired' };
    }
    if (!accept) {
      await cq("UPDATE partner_proposals SET status='rejected', decided_at=NOW() WHERE id=$1", [p.id]);
      if (Number(p.cost_coins) > 0) await credit(client, gid, p.from_id, Number(p.cost_coins), 'partner_ring_refund', String(p.id));
      return { ok: true, accepted: false, proposal: p };
    }
    // قبول: إعادة فحص إن محدش فيهم ارتبط في النص
    if (await partnershipOfQ(cq, gid, p.from_id) || await partnershipOfQ(cq, gid, p.to_id)) return { ok: false, reason: 'partnered_now' };
    if (p.ring_item_id) {
      const r = await cq('UPDATE econ_inventory SET qty=qty-1 WHERE guild_id=$1 AND user_id=$2 AND item_id=$3 AND qty>=1', [gid, p.from_id, p.ring_item_id]);
      if (!r.rowCount) return { ok: false, reason: 'no_ring' };
      await cq('DELETE FROM econ_inventory WHERE guild_id=$1 AND user_id=$2 AND item_id=$3 AND qty<=0', [gid, p.from_id, p.ring_item_id]);
    }
    await cq('INSERT INTO partnerships(guild_id,user_a,user_b) VALUES($1,$2,$3)', [gid, p.from_id, p.to_id]);
    await cq("UPDATE partner_proposals SET status='accepted', decided_at=NOW() WHERE id=$1", [p.id]);
    return { ok: true, accepted: true, proposal: p };
  });
}

// إلغاء من العارض نفسه (بيسترد الضمان)
async function cancel(deps, gid, proposalId, actorId) {
  const { q, tx } = D(deps); await ensure(q);
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const { rows: [p] } = await cq('SELECT * FROM partner_proposals WHERE id=$1 AND guild_id=$2 FOR UPDATE', [proposalId, gid]);
    if (!p) return { ok: false, reason: 'notfound' };
    if (p.status !== 'pending') return { ok: false, reason: 'decided' };
    if (p.from_id !== actorId) return { ok: false, reason: 'not_proposer' };
    await cq("UPDATE partner_proposals SET status='cancelled', decided_at=NOW() WHERE id=$1", [p.id]);
    if (Number(p.cost_coins) > 0) await credit(client, gid, p.from_id, Number(p.cost_coins), 'partner_ring_refund', String(p.id));
    return { ok: true, proposal: p };
  });
}

// إنهاء الشراكة: أي طرف يقدر — وبيبدأ كولداون الطلاق للطرفين
async function divorce(deps, gid, uid, { now = Date.now() } = {}) {
  const { q, tx } = D(deps); await ensure(q);
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const ship = await partnershipOfQ(cq, gid, uid);
    if (!ship) return { ok: false, reason: 'not_partnered' };
    const other = otherOf(ship, uid);
    await cq('DELETE FROM partnerships WHERE guild_id=$1 AND user_a=$2 AND user_b=$3', [gid, ship.user_a, ship.user_b]);
    const iso = new Date(now).toISOString();
    for (const u of [uid, other]) {
      await cq(`INSERT INTO partner_state(guild_id,user_id,last_divorce_at) VALUES($1,$2,$3)
                ON CONFLICT (guild_id,user_id) DO UPDATE SET last_divorce_at=EXCLUDED.last_divorce_at`, [gid, u, iso]);
    }
    return { ok: true, other };
  });
}

// العلاوة اليومية المشتركة: لما الاتنين يطالبوا في نفس اليوم الاتنين بيقبضوا.
async function claimDailyBonus(deps, gid, uid, { conf = null, now = Date.now() } = {}) {
  const { q, tx } = D(deps); await ensure(q);
  const c = conf || deps?.conf || DEFAULTS;
  const bonus = Math.max(0, Math.floor(Number(c.partner_daily_bonus) || 0));
  return tx(async (client) => {
    const cq = (t, p) => client.query(t, p);
    const ship = await partnershipOfQ(cq, gid, uid);
    if (!ship) return { ok: false, reason: 'not_partnered' };
    const other = otherOf(ship, uid);
    const today = dayKeyOf(now);
    await cq('INSERT INTO partner_daily(guild_id,user_id,day) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [gid, uid, today]);
    await cq('INSERT INTO partner_daily(guild_id,user_id,day) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [gid, other, today]);
    const mine = await cq('SELECT * FROM partner_daily WHERE guild_id=$1 AND user_id=$2 AND day=$3 FOR UPDATE', [gid, uid, today]);
    const theirs = await cq('SELECT * FROM partner_daily WHERE guild_id=$1 AND user_id=$2 AND day=$3 FOR UPDATE', [gid, other, today]);
    const me = mine.rows[0]; const them = theirs.rows[0];
    if (me.bonus_paid) return { ok: false, reason: 'already_paid', other };
    await cq('UPDATE partner_daily SET claimed=TRUE WHERE guild_id=$1 AND user_id=$2 AND day=$3', [gid, uid, today]);
    if (!them.claimed) return { ok: true, paid: false, waiting: true, other };
    // الاتنين طالبوا: ادفع للاتنين وعلّم الصفين
    await credit(client, gid, uid, bonus, 'partner_daily_bonus', other);
    await credit(client, gid, other, bonus, 'partner_daily_bonus', uid);
    await cq('UPDATE partner_daily SET bonus_paid=TRUE WHERE guild_id=$1 AND day=$2 AND user_id = ANY($3)', [gid, today, [uid, other]]);
    return { ok: true, paid: true, amount: bonus, other };
  });
}

module.exports = {
  DEFAULTS, getCfg, ensure, statusOf, propose, decide, cancel, divorce, claimDailyBonus,
  _pure: { divorceWaitMs, proposeVerdict, dayKeyOf },
};
