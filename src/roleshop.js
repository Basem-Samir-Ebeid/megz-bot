// متجر الرتب (roleshop) — ملّاك السيرفرات يبيعوا رتب لأعضائهم بطريقتين:
//  1) بعملات السيرفر (users.balance — نفس نمط الاقتصاد: خصم محروس balance>=$ داخل transaction + سجل guild_coin_ledger).
//  2) بفلوس حقيقية عبر InstaPay يدويًا فقط (زي نمط اشتراكات البوت نفسه في payment_requests/paymentNotify):
//     العضو يحوّل لعنوان InstaPay بتاع السيرفر مباشرة → يبعت إثبات → إدارة السيرفر توافق/ترفض بزراير.
//     مفيش أي بوابة دفع (لا Paymob ولا Fawry ولا Stripe) والبوت مش بيستلم فلوس ولا بيحوّلها:
//     الفلوس بتتحرك من العضو لمالك السيرفر مباشرة، والبوت بيتتبّع الطلبات بس. أرباح/مدفوعات المالك برّه النطاق.
// الجداول بتتخلق lazily بـ CREATE TABLE IF NOT EXISTS. الرتب المؤقتة بتنتهي بـ sweepExpired (بيتنادى من src/events/roleshop.js).
const db = require('./db');
const cfg = require('./config');
const access = require('./access');

// القيم الافتراضية لخدمة roleshop (بتتدمج فوق cfg.get — شوف snippets/monetize.md)
const DEFAULTS = {
  enabled: true,
  instapay_address: '', // عنوان/رقم InstaPay بتاع السيرفر اللي الأعضاء يحوّلوا عليه
  instapay_name: '', // اسم صاحب الحساب (اختياري، بيظهر للمشتري)
  review_channel: null, // روم مراجعة طلبات InstaPay (بتوصلها الإثباتات وبزراير موافقة/رفض)
  staff_role_id: null, // رتبة فريق المتجر (غير كده الموافقة/الرفض للي معاهم ManageRoles)
  log_channel: null, // روم سجل عمليات المتجر (اختياري؛ غير كده بيستخدم log العام)
  max_pending_orders: 3, // أقصى طلبات InstaPay معلّقة للعضو الواحد في السيرفر
  instructions: '', // تعليمات دفع إضافية بتظهر للمشتري (اختياري)
};

const DAY = 864e5;
const fail = (code, msg) => { const e = new Error(msg); e.code = code; return e; };

let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS roleshop_listings (
        id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, role_id TEXT NOT NULL,
        title TEXT DEFAULT '', description TEXT DEFAULT '',
        price_coins BIGINT DEFAULT 0, price_egp NUMERIC(10,2) DEFAULT 0,
        duration_days INTEGER DEFAULT 0, stock INTEGER,
        active BOOLEAN DEFAULT TRUE, created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS roleshop_grants (
        id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, role_id TEXT NOT NULL,
        listing_id INTEGER, source TEXT NOT NULL, order_id INTEGER,
        status TEXT DEFAULT 'active', granted_at TIMESTAMPTZ DEFAULT NOW(), expires_at TIMESTAMPTZ)`);
      await db.q(`CREATE TABLE IF NOT EXISTS roleshop_orders (
        id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
        listing_id INTEGER, role_id TEXT NOT NULL, amount_egp NUMERIC(10,2) DEFAULT 0,
        instapay_address TEXT DEFAULT '', status TEXT DEFAULT 'pending_proof',
        proof_url TEXT DEFAULT '', reference TEXT DEFAULT '', note TEXT DEFAULT '',
        decided_by TEXT, decision_reason TEXT DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW(), decided_at TIMESTAMPTZ, updated_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS roleshop_audit (
        id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, actor_id TEXT, action TEXT,
        listing_id INTEGER, order_id INTEGER, detail TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q('CREATE INDEX IF NOT EXISTS roleshop_orders_guild_status_idx ON roleshop_orders (guild_id, status, id DESC)').catch(() => {});
      await db.q('CREATE INDEX IF NOT EXISTS roleshop_grants_exp_idx ON roleshop_grants (status, expires_at)').catch(() => {});
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function getConfig(gid) {
  return { ...DEFAULTS, ...(await cfg.get(gid, 'roleshop')) };
}

async function audit(gid, { userId = null, actorId = null, action, listingId = null, orderId = null, detail = '' }) {
  try {
    await db.q('INSERT INTO roleshop_audit(guild_id,user_id,actor_id,action,listing_id,order_id,detail) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [gid, userId, actorId, action, listingId, orderId, String(detail).slice(0, 400)]);
  } catch (e) { console.warn('[roleshop] audit failed:', e.message); }
}

// سجل العملات بنفس نمط economy.js (داخل transaction لازم الخطأ ينتشر، برّاها تحذير بس)
async function ledger(gid, uid, delta, reason, ref, client) {
  if (client) return client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]);
  try { await db.q('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]); }
  catch (e) { console.warn('[roleshop] ledger failed:', e.message); }
}

const expiresFor = (durationDays) => (Number(durationDays) > 0 ? new Date(Date.now() + Number(durationDays) * DAY) : null);

// ---------- العروض (listings) ----------
function validateListing(d) {
  const priceCoins = Math.max(0, Math.floor(Number(d.priceCoins) || 0));
  const priceEgp = Math.max(0, Number(d.priceEgp) || 0);
  const durationDays = Math.max(0, Math.floor(Number(d.durationDays) || 0));
  const stock = d.stock === null || d.stock === undefined || d.stock === '' ? null : Math.max(0, Math.floor(Number(d.stock)));
  if (!d.roleId) throw fail('BAD_LISTING', 'لازم تختار رتبة للعرض.');
  if (!priceCoins && !priceEgp) throw fail('BAD_LISTING', 'لازم سعر واحد على الأقل: عملات أو جنيه (InstaPay).');
  return { priceCoins, priceEgp, durationDays, stock };
}

async function createListing(gid, d) {
  await ensure();
  const v = validateListing(d);
  const { rows } = await db.q(
    `INSERT INTO roleshop_listings(guild_id,role_id,title,description,price_coins,price_egp,duration_days,stock,created_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [gid, String(d.roleId), String(d.title || '').slice(0, 100), String(d.description || '').slice(0, 500),
      v.priceCoins, v.priceEgp, v.durationDays, v.stock, d.createdBy || null]);
  await audit(gid, { actorId: d.createdBy || null, action: 'listing_create', listingId: rows[0].id, detail: `coins=${v.priceCoins} egp=${v.priceEgp} days=${v.durationDays}` });
  return rows[0];
}

async function listListings(gid, activeOnly = true) {
  await ensure();
  const { rows } = await db.q(
    `SELECT * FROM roleshop_listings WHERE guild_id=$1 ${activeOnly ? 'AND active' : ''} ORDER BY id LIMIT 50`, [gid]);
  return rows;
}

async function getListing(gid, id) {
  await ensure();
  const { rows } = await db.q('SELECT * FROM roleshop_listings WHERE id=$1 AND guild_id=$2', [Number(id), gid]);
  return rows[0] || null;
}

async function setListingActive(gid, id, active, actorId) {
  await ensure();
  const r = await db.q('UPDATE roleshop_listings SET active=$3 WHERE id=$1 AND guild_id=$2', [Number(id), gid, !!active]);
  if (r.rowCount) await audit(gid, { actorId, action: active ? 'listing_enable' : 'listing_disable', listingId: Number(id) });
  return !!r.rowCount;
}

async function deleteListing(gid, id, actorId) {
  await ensure();
  const r = await db.q('DELETE FROM roleshop_listings WHERE id=$1 AND guild_id=$2', [Number(id), gid]);
  if (r.rowCount) await audit(gid, { actorId, action: 'listing_delete', listingId: Number(id) });
  return !!r.rowCount;
}

async function activeGrant(gid, uid, roleId) {
  const { rows } = await db.q(
    `SELECT * FROM roleshop_grants WHERE guild_id=$1 AND user_id=$2 AND role_id=$3 AND status='active'
     AND (expires_at IS NULL OR expires_at > NOW()) ORDER BY id DESC LIMIT 1`, [gid, uid, roleId]);
  return rows[0] || null;
}

// خصم المخزون بشكل محروس جوه transaction: بيرجع false لو الكمية خلصت
async function takeStock(client, listingId) {
  const r = await client.query('UPDATE roleshop_listings SET stock=stock-1 WHERE id=$1 AND (stock IS NULL OR stock>0)', [listingId]);
  return !!r.rowCount;
}
async function giveStockBack(listingId) {
  await db.q('UPDATE roleshop_listings SET stock=stock+1 WHERE id=$1 AND stock IS NOT NULL', [listingId]).catch(() => {});
}

// ---------- الشراء بالعملات ----------
// grantRole: async (roleId) => {} بتنفّذ منح الرتبة فعليًا في ديسكورد وترمي لو فشلت.
// hasRole: (roleId) => bool (اختياري). الخصم + المخزون + تسجيل المنح بيتموا في transaction واحدة،
// ومنح الرتبة بيحصل بعد الـcommit؛ لو فشل بيحصل تعويض كامل (استرجاع العملات + المخزون + تعليم المنح failed).
async function buyWithCoins({ gid, uid, listingId, grantRole, hasRole }) {
  await ensure();
  await db.getUser(gid, uid);
  const listing = await getListing(gid, listingId);
  if (!listing || !listing.active) throw fail('NOT_FOUND', 'العرض ده مش متاح.');
  const price = Number(listing.price_coins) || 0;
  if (!price) throw fail('NO_COIN_PRICE', 'العرض ده مش بيتباع بالعملات.');
  if (hasRole && hasRole(listing.role_id)) throw fail('ALREADY', 'انت عندك الرتبة دي بالفعل.');
  if (await activeGrant(gid, uid, listing.role_id)) throw fail('ALREADY', 'انت شاري الرتبة دي ولسه فعّالة.');

  let grantId = null, balance = null;
  const expires = expiresFor(listing.duration_days);
  await db.withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM roleshop_listings WHERE id=$1 AND guild_id=$2 FOR UPDATE', [listing.id, gid]);
    const l = rows[0];
    if (!l || !l.active) throw fail('NOT_FOUND', 'العرض ده مش متاح.');
    if (!(await takeStock(client, l.id))) throw fail('OUT_OF_STOCK', 'الكمية خلصت.');
    // الخصم المحروس: الرصيد عمره ما ينزل عن صفر — لو مش كفاية الصف مش بيتعدّل والـtransaction بتترجع كلها
    const r = await client.query(
      'UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3 RETURNING balance',
      [gid, uid, price]);
    if (!r.rowCount) throw fail('INSUFFICIENT', 'رصيدك مش كفاية.');
    balance = Number(r.rows[0].balance);
    await ledger(gid, uid, -price, 'roleshop_buy', String(l.id), client);
    const g = await client.query(
      `INSERT INTO roleshop_grants(guild_id,user_id,role_id,listing_id,source,expires_at) VALUES($1,$2,$3,$4,'coins',$5) RETURNING id`,
      [gid, uid, l.role_id, l.id, expires]);
    grantId = g.rows[0].id;
  });

  try {
    if (grantRole) await grantRole(listing.role_id);
  } catch (e) {
    // تعويض: رجّع العملات والمخزون وعلّم المنح failed — العضو مبيخسرش حاجة لو البوت مقدرش يدّي الرتبة
    await db.withTransaction(async (client) => {
      await client.query('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [gid, uid, price]);
      await ledger(gid, uid, price, 'roleshop_refund', String(listing.id), client);
      await client.query("UPDATE roleshop_grants SET status='failed' WHERE id=$1", [grantId]);
    }).catch(() => {});
    await giveStockBack(listing.id);
    await audit(gid, { userId: uid, action: 'coin_buy_grant_failed', listingId: listing.id, detail: e.message });
    throw fail('GRANT_FAILED', 'البوت مقدرش يدّيك الرتبة (رتبته لازم تكون أعلى منها). عملاتك اترجعت بالكامل.');
  }
  await audit(gid, { userId: uid, actorId: uid, action: 'coin_buy', listingId: listing.id, detail: `price=${price} grant=${grantId}` });
  return { listing, grantId, balance, expiresAt: expires };
}

// ---------- طلبات InstaPay اليدوية ----------
// دورة الحياة: pending_proof → (العضو يبعت الإثبات) pending_review → approved (رتبة تتمنح) / rejected.
// مهم: مفيش أي خصم أو حجز فلوس في أي مرحلة — التحويل بيحصل برّه البوت على InstaPay مباشرة،
// فالرفض مش بيحتاج "استرجاع" لأنه مفيش حاجة اتخصمت أصلًا.
async function createOrder({ gid, uid, listingId }) {
  await ensure();
  const conf = await getConfig(gid);
  if (!conf.instapay_address) throw fail('NO_INSTAPAY', 'السيرفر ده لسه مضبطش عنوان InstaPay بتاعه. بلّغ الإدارة.');
  const listing = await getListing(gid, listingId);
  if (!listing || !listing.active) throw fail('NOT_FOUND', 'العرض ده مش متاح.');
  if (!(Number(listing.price_egp) > 0)) throw fail('NO_EGP_PRICE', 'العرض ده مش بيتباع بـ InstaPay.');
  if (listing.stock !== null && Number(listing.stock) <= 0) throw fail('OUT_OF_STOCK', 'الكمية خلصت.');
  if (await activeGrant(gid, uid, listing.role_id)) throw fail('ALREADY', 'انت شاري الرتبة دي ولسه فعّالة.');
  const { rows: dup } = await db.q(
    `SELECT id FROM roleshop_orders WHERE guild_id=$1 AND user_id=$2 AND listing_id=$3 AND status IN ('pending_proof','pending_review') LIMIT 1`,
    [gid, uid, listing.id]);
  if (dup.length) throw fail('DUP_ORDER', `عندك طلب معلّق للعرض ده بالفعل (#${dup[0].id}). كمّله أو ألغيه الأول.`);
  const maxP = Math.max(1, Number(conf.max_pending_orders) || 3);
  const { rows: cnt } = await db.q(
    `SELECT COUNT(*)::int AS n FROM roleshop_orders WHERE guild_id=$1 AND user_id=$2 AND status IN ('pending_proof','pending_review')`, [gid, uid]);
  if (cnt[0].n >= maxP) throw fail('TOO_MANY', 'وصلت لأقصى عدد طلبات معلّقة. كمّل أو ألغي طلب منهم الأول.');
  const { rows } = await db.q(
    `INSERT INTO roleshop_orders(guild_id,user_id,listing_id,role_id,amount_egp,instapay_address)
     VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
    [gid, uid, listing.id, listing.role_id, Number(listing.price_egp), String(conf.instapay_address)]);
  await audit(gid, { userId: uid, actorId: uid, action: 'order_create', listingId: listing.id, orderId: rows[0].id, detail: `egp=${listing.price_egp}` });
  return { order: rows[0], listing, conf };
}

async function getOrder(id) {
  await ensure();
  const { rows } = await db.q('SELECT * FROM roleshop_orders WHERE id=$1', [Number(id)]);
  return rows[0] || null;
}

async function pendingOrderForUser(uid) {
  await ensure();
  const { rows } = await db.q(
    `SELECT * FROM roleshop_orders WHERE user_id=$1 AND status='pending_proof' ORDER BY id DESC LIMIT 1`, [uid]);
  return rows[0] || null;
}

async function listOrders(gid, status = null, limit = 25) {
  await ensure();
  const { rows } = status
    ? await db.q('SELECT * FROM roleshop_orders WHERE guild_id=$1 AND status=$2 ORDER BY id DESC LIMIT $3', [gid, status, limit])
    : await db.q('SELECT * FROM roleshop_orders WHERE guild_id=$1 ORDER BY id DESC LIMIT $2', [gid, limit]);
  return rows;
}

async function userOrders(gid, uid, limit = 10) {
  await ensure();
  const { rows } = await db.q('SELECT * FROM roleshop_orders WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT $3', [gid, uid, limit]);
  return rows;
}

async function submitProof({ orderId, uid, proofUrl = '', reference = '', note = '' }) {
  await ensure();
  const order = await getOrder(orderId);
  if (!order) throw fail('NOT_FOUND', 'الطلب ده مش موجود.');
  if (order.user_id !== uid) throw fail('NOT_YOURS', 'الطلب ده مش بتاعك.');
  if (!['pending_proof', 'pending_review'].includes(order.status)) throw fail('NOT_PENDING', 'الطلب ده اتقفل خلاص.');
  if (!proofUrl && !reference) throw fail('NO_PROOF', 'لازم إثبات: صورة التحويل أو رقم العملية.');
  const { rows } = await db.q(
    `UPDATE roleshop_orders SET status='pending_review',
       proof_url=CASE WHEN $3<>'' THEN $3 ELSE proof_url END,
       reference=CASE WHEN $4<>'' THEN $4 ELSE reference END,
       note=CASE WHEN $5<>'' THEN $5 ELSE note END,
       updated_at=NOW() WHERE id=$1 AND user_id=$2 RETURNING *`,
    [order.id, uid, String(proofUrl || '').slice(0, 1000), String(reference || '').slice(0, 200), String(note || '').slice(0, 500)]);
  await audit(order.guild_id, { userId: uid, actorId: uid, action: 'order_proof', orderId: order.id, listingId: order.listing_id, detail: reference ? `ref=${reference}` : 'image' });
  return rows[0];
}

async function approveOrder({ orderId, staffId, grantRole }) {
  await ensure();
  const order = await getOrder(orderId);
  if (!order) throw fail('NOT_FOUND', 'الطلب ده مش موجود.');
  if (order.status !== 'pending_review') throw fail('NOT_PENDING', 'الطلب ده مش مستني مراجعة (لازم الإثبات يوصل الأول).');
  const listing = order.listing_id ? await getListing(order.guild_id, order.listing_id) : null;
  const expires = expiresFor(listing?.duration_days || 0);
  let grantId = null, claimed = null;
  await db.withTransaction(async (client) => {
    // المطالبة الذرّية بالطلب: صف واحد بس بينجح لو اتنين إدمن ضغطوا موافقة في نفس اللحظة
    const r = await client.query(
      `UPDATE roleshop_orders SET status='approved', decided_by=$2, decided_at=NOW(), updated_at=NOW()
       WHERE id=$1 AND status='pending_review' RETURNING *`, [order.id, staffId]);
    if (!r.rowCount) throw fail('NOT_PENDING', 'الطلب ده اتقرر فيه خلاص.');
    claimed = r.rows[0];
    if (listing && !(await takeStock(client, listing.id))) throw fail('OUT_OF_STOCK', 'الكمية خلصت — الطلب لسه معلّق، زوّد الكمية وجرّب تاني.');
    const g = await client.query(
      `INSERT INTO roleshop_grants(guild_id,user_id,role_id,listing_id,source,order_id,expires_at) VALUES($1,$2,$3,$4,'instapay',$5,$6) RETURNING id`,
      [order.guild_id, order.user_id, order.role_id, order.listing_id, order.id, expires]);
    grantId = g.rows[0].id;
  });
  try {
    if (grantRole) await grantRole(order.role_id);
  } catch (e) {
    // رجّع الطلب للمراجعة وعلّم المنح failed ورجّع المخزون — مفيش فلوس بتتحرك عندنا فمفيش استرجاع مالي
    await db.q("UPDATE roleshop_orders SET status='pending_review', decided_by=NULL, decided_at=NULL, updated_at=NOW() WHERE id=$1", [order.id]).catch(() => {});
    await db.q("UPDATE roleshop_grants SET status='failed' WHERE id=$1", [grantId]).catch(() => {});
    if (listing) await giveStockBack(listing.id);
    await audit(order.guild_id, { userId: order.user_id, actorId: staffId, action: 'order_approve_grant_failed', orderId: order.id, detail: e.message });
    throw fail('GRANT_FAILED', 'البوت مقدرش يدّي الرتبة (رتبته لازم تكون أعلى منها). الطلب رجع لقائمة المراجعة.');
  }
  await audit(order.guild_id, { userId: order.user_id, actorId: staffId, action: 'order_approve', orderId: order.id, listingId: order.listing_id, detail: `grant=${grantId}` });
  return { order: claimed, grantId, expiresAt: expires, listing };
}

async function rejectOrder({ orderId, staffId, reason = '' }) {
  await ensure();
  // مفيش أي مبلغ اتخصم من العضو عندنا (الدفع InstaPay مباشر لمالك السيرفر برّه البوت)،
  // فالرفض بيقفل الطلب بس ومفيش "refund" — لو العضو حوّل فعلًا، التسوية بينه وبين مالك السيرفر برّه البوت.
  const { rows } = await db.q(
    `UPDATE roleshop_orders SET status='rejected', decided_by=$2, decided_at=NOW(), decision_reason=$3, updated_at=NOW()
     WHERE id=$1 AND status IN ('pending_proof','pending_review') RETURNING *`,
    [Number(orderId), staffId, String(reason || '').slice(0, 500)]);
  if (!rows.length) throw fail('NOT_PENDING', 'الطلب ده اتقرر فيه خلاص أو مش موجود.');
  await audit(rows[0].guild_id, { userId: rows[0].user_id, actorId: staffId, action: 'order_reject', orderId: rows[0].id, listingId: rows[0].listing_id, detail: String(reason || '').slice(0, 200) });
  return rows[0];
}

async function cancelOrder({ orderId, uid }) {
  await ensure();
  const { rows } = await db.q(
    `UPDATE roleshop_orders SET status='cancelled', updated_at=NOW()
     WHERE id=$1 AND user_id=$2 AND status IN ('pending_proof','pending_review') RETURNING *`,
    [Number(orderId), uid]);
  if (!rows.length) throw fail('NOT_PENDING', 'الطلب ده مش موجود أو اتقفل خلاص.');
  await audit(rows[0].guild_id, { userId: uid, actorId: uid, action: 'order_cancel', orderId: rows[0].id, listingId: rows[0].listing_id });
  return rows[0];
}

// ---------- انتهاء الرتب المؤقتة ----------
async function sweepExpired(client) {
  await ensure();
  const { rows } = await db.q(
    `SELECT * FROM roleshop_grants WHERE status='active' AND expires_at IS NOT NULL AND expires_at <= NOW() ORDER BY id LIMIT 50`);
  let n = 0;
  for (const g of rows) {
    try {
      // منح تاني فعّال لنفس الرتبة؟ متشيلش الرتبة من العضو
      const { rows: dup } = await db.q(
        `SELECT 1 FROM roleshop_grants WHERE guild_id=$1 AND user_id=$2 AND role_id=$3 AND id<>$4 AND status='active'
         AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`, [g.guild_id, g.user_id, g.role_id, g.id]);
      const guild = client?.guilds?.cache?.get(g.guild_id);
      if (guild && !dup.length) {
        const m = await guild.members.fetch(g.user_id).catch(() => null);
        if (m && m.roles.cache.has(g.role_id)) await m.roles.remove(g.role_id, 'انتهت مدة رتبة متجر الرتب');
      }
      await db.q("UPDATE roleshop_grants SET status='expired' WHERE id=$1", [g.id]);
      await audit(g.guild_id, { userId: g.user_id, action: 'grant_expire', listingId: g.listing_id, orderId: g.order_id, detail: `grant=${g.id}` });
      n++;
    } catch (e) { console.error('[roleshop] expire', e.message); }
  }
  return n;
}

function startSweep(client, everyMs = 5 * 60000) {
  let busy = false;
  const run = async () => {
    if (busy) return; busy = true;
    try { await sweepExpired(client); } catch (e) { console.error('[roleshop] sweep', e.message); }
    busy = false;
  };
  setTimeout(run, 45000).unref?.();
  const t = setInterval(run, everyMs);
  t.unref?.();
  return t;
}

// تنبيه روم المراجعة (بيتبني بـ discord.js lazily عشان الكور يفضل قابل للاختبار من غير ديسكورد)
async function notifyReview(client, order, stage) {
  try {
    const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
    const conf = await getConfig(order.guild_id);
    if (!conf.review_channel) return false;
    const ch = await client.channels.fetch(conf.review_channel).catch(() => null);
    if (!ch?.isTextBased?.()) return false;
    const e = new EmbedBuilder().setColor(stage === 'proof' ? 0xf0b232 : 0x7c5cff)
      .setTitle(stage === 'proof' ? `🧾 إثبات دفع وصل — طلب #${order.id}` : `🛒 طلب InstaPay جديد — #${order.id}`)
      .setDescription(`العضو: <@${order.user_id}>\nالرتبة: <@&${order.role_id}>\nالمبلغ: **${Number(order.amount_egp)} ج.م** على \`${order.instapay_address}\``
        + (order.reference ? `\nمرجع التحويل: \`${order.reference}\`` : '')
        + (order.note ? `\nملحوظة: ${order.note}` : '')
        + '\nراجع التحويل على InstaPay بنفسك قبل الموافقة.')
      .setTimestamp(new Date(order.created_at || Date.now()));
    if (order.proof_url) e.setImage(order.proof_url);
    const payload = { embeds: [e], allowedMentions: { parse: [] } };
    if (stage === 'proof') {
      payload.components = [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`rshop_ok:${order.id}`).setLabel('موافقة ومنح الرتبة').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`rshop_no:${order.id}`).setLabel('رفض').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`rshop_rej:${order.id}`).setLabel('رفض مع سبب').setStyle(ButtonStyle.Secondary))];
    }
    await ch.send(payload);
    return true;
  } catch (e) { console.warn('[roleshop] notifyReview:', e.message); return false; }
}

// فحص رتبة خطرة قبل المنح (نفس guard بتاع البوت) — بيرجع false لو المنح لازم يتخطى
function safeGrant(guild, roleId) {
  try { return access.guardRoleGrant(guild, roleId, 'roleshop'); } catch { return false; }
}

module.exports = {
  DEFAULTS, ensure, getConfig, audit,
  createListing, listListings, getListing, setListingActive, deleteListing, validateListing,
  activeGrant, buyWithCoins,
  createOrder, getOrder, pendingOrderForUser, listOrders, userOrders, submitProof, approveOrder, rejectOrder, cancelOrder,
  sweepExpired, startSweep, notifyReview, safeGrant,
  _t: { expiresFor, takeStock },
};
