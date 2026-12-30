// اقتصاد العملات — العمق: كتالوج أصناف لكل سيرفر + مخزون + بنك + مطالبات أسبوعية/شهرية + سلسلة أيام.
// مصدر الحقيقة للرصيد هو نفسه بتاع الاقتصاد الأساسي: users.balance (عملات لكل سيرفر) وكل خصم بيتم
// بالنمط المحروس (UPDATE ... AND balance>=$n مع فحص rowCount) فالرصيد عمره ما ينزل تحت الصفر،
// وكل حركة بتتسجل في guild_coin_ledger زي باقي أوامر الاقتصاد.
// ده مختلف تمامًا عن «متجر النقاط» (features/shop.js) اللي عملته نقاط XP — هنا العملة هي العملات.
const db = require('../db');
const cfg = require('../config');

// قيم افتراضية إضافية لخدمة economy (تُدمج فوق DEFAULTS من غير تعديل config.js — نفس نمط zxpboost)
cfg.DEFAULTS.economy = {
  ...(cfg.DEFAULTS.economy || {}),
  weekly_min: 400, weekly_max: 700,
  monthly_min: 2000, monthly_max: 3500,
  streak_bonus_7: 500, streak_bonus_30: 2500,
  sellback_enabled: true, sellback_fraction: 0.5,
  mystery_min: 50, mystery_max: 900, mystery_item_chance: 0.25,
  bank_interest_enabled: false, bank_interest_daily_percent: 0.1, bank_interest_cap_percent: 5,
  bank_enabled: true,
  rob_enabled: false, rob_cooldown_minutes: 60, rob_success_chance: 0.4, rob_shield_hours: 12,
  rob_min_percent: 5, rob_max_percent: 15, rob_max_steal: 5000, rob_min_target: 200,
  rob_fine_min: 100, rob_fine_max: 300,
  search_min: 30, search_max: 120, search_cooldown_minutes: 10,
  crime_min: 200, crime_max: 600, crime_fail_chance: 0.4, crime_fine_min: 150, crime_fine_max: 400, crime_cooldown_minutes: 60,
  fish_min: 40, fish_max: 160, fish_cooldown_minutes: 15,
  hunt_min: 60, hunt_max: 220, hunt_fail_chance: 0.25, hunt_cooldown_minutes: 20,
};

const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const DAY = 864e5;

let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS econ_items (
        id SERIAL PRIMARY KEY, guild_id TEXT, name TEXT, description TEXT DEFAULT '', price BIGINT DEFAULT 100,
        role_id TEXT, role_hours INTEGER DEFAULT 0, consumable BOOLEAN DEFAULT FALSE,
        effect TEXT DEFAULT 'none', effect_value JSONB DEFAULT '{}',
        stock INTEGER DEFAULT -1, active BOOLEAN DEFAULT TRUE, sort INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS econ_inventory (
        guild_id TEXT, user_id TEXT, item_id INTEGER, qty INTEGER DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, item_id))`);
      await db.q(`CREATE TABLE IF NOT EXISTS econ_bank (
        guild_id TEXT, user_id TEXT, balance BIGINT DEFAULT 0,
        PRIMARY KEY (guild_id, user_id))`);
      await db.q('ALTER TABLE econ_bank ADD COLUMN IF NOT EXISTS last_interest_at TIMESTAMPTZ').catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS econ_claims (
        guild_id TEXT, user_id TEXT, kind TEXT, last_at TIMESTAMPTZ, streak INTEGER DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, kind))`);
      await db.q(`CREATE TABLE IF NOT EXISTS econ_cooldowns (
        guild_id TEXT, user_id TEXT, action TEXT, last_at TIMESTAMPTZ,
        PRIMARY KEY (guild_id, user_id, action))`);
      await db.q(`CREATE TABLE IF NOT EXISTS econ_role_grants (
        id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, role_id TEXT,
        expires_at TIMESTAMPTZ, source TEXT DEFAULT 'item', done BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS econ_boosts (
        guild_id TEXT, user_id TEXT, mult NUMERIC DEFAULT 2, expires_at TIMESTAMPTZ,
        PRIMARY KEY (guild_id, user_id))`);
      // شروط الشراء + مصدر الصنف (داشبورد/أمر إدارة) + سجل مشتريات لحد max_per_user
      await db.q(`ALTER TABLE econ_items ADD COLUMN IF NOT EXISTS required_role_id TEXT`).catch(() => {});
      await db.q(`ALTER TABLE econ_items ADD COLUMN IF NOT EXISTS forbidden_role_id TEXT`).catch(() => {});
      await db.q(`ALTER TABLE econ_items ADD COLUMN IF NOT EXISTS max_per_user INTEGER DEFAULT 0`).catch(() => {});
      await db.q(`ALTER TABLE econ_items ADD COLUMN IF NOT EXISTS config_key TEXT`).catch(() => {});
      await db.q(`CREATE UNIQUE INDEX IF NOT EXISTS econ_items_config_key_idx ON econ_items (guild_id, config_key) WHERE config_key IS NOT NULL`).catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS econ_item_purchases (
        id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, item_id INTEGER, qty INTEGER DEFAULT 1,
        created_at TIMESTAMPTZ DEFAULT NOW())`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// كتالوج بداية لكل سيرفر (بيتزرع مرة واحدة لو السيرفر معندوش أصناف خالص)
const STARTER = [
  { name: '🧧 ظرف الحظ', description: 'افتحه واكسب عملات عشوائية (أو صنف مفاجأة)', price: 150, consumable: true, effect: 'mystery', effect_value: { min: 20, max: 350 }, sort: 1 },
  { name: '🎁 صندوق الغموض', description: 'جوائز أكبر: عملات كتير أو صنف من المتجر', price: 500, consumable: true, effect: 'mystery', effect_value: {}, sort: 2 },
  { name: '⚡ قسيمة خبرة ×2', description: 'بتضاعف XP الرسائل لمدة ساعة من الاستخدام', price: 800, consumable: true, effect: 'xpboost', effect_value: { mult: 2, hours: 1 }, sort: 3 },
  { name: '🏆 كأس الأبطال', description: 'صنف للتباهي — بيتحفظ في مخزونك وممكن تبيعه تاني', price: 5000, consumable: false, effect: 'none', effect_value: {}, sort: 4 },
];
// ===== أصناف مخصصة من الداشبورد (economy.custom_items) =====
// القايمة في إعدادات الاقتصاد هي المحرر: كل عنصر بيتمزامن لصف في econ_items بمفتاح ثابت
// (config_key = cfg:<id المخفي>) فالمخزون والمشتريات يفضلوا مربوطين بنفس الصنف حتى لو
// الاسم/السعر اتغيروا. المخزون (stock) قيمة ابتدائية بس — المزامنة مش بتصفّره ولا بتزوّده.
// عنصر اتشال من القايمة = صنفه بيتوقف (active=false) ومخزون الناس منه بيفضل زي ما هو.
const syncAt = new Map();
async function syncCustomItems(gid, force = false) {
  await ensure();
  const now = Date.now();
  if (!force && now - (syncAt.get(gid) || 0) < 30000) return;
  syncAt.set(gid, now);
  const ec = await cfg.get(gid, 'economy').catch(() => ({}));
  const list = Array.isArray(ec.custom_items) ? ec.custom_items.slice(0, 50) : [];
  const keys = [];
  for (const [idx, raw] of list.entries()) {
    const name = String(raw?.name || '').trim().slice(0, 80);
    if (!name) continue;
    const key = 'cfg:' + String(raw.id || ('row' + idx)).slice(0, 40);
    keys.push(key);
    const effect = ['none', 'money', 'role', 'item', 'xpboost', 'mystery'].includes(raw.effect) ? raw.effect : 'none';
    const ev = {
      amount: Math.max(0, Math.floor(Number(raw.amount) || 0)),
      mult: Math.min(10, Math.max(1, Number(raw.mult) || 2)),
      hours: Math.max(0, Math.floor(Number(raw.role_hours) || 0)),
      item_id: Math.max(0, Math.floor(Number(raw.item_id) || 0)),
    };
    const stock = raw.stock == null || raw.stock === '' ? -1 : Math.max(-1, Math.floor(Number(raw.stock) || 0));
    await db.q(`INSERT INTO econ_items(guild_id,name,description,price,role_id,role_hours,consumable,effect,effect_value,stock,active,sort,required_role_id,forbidden_role_id,max_per_user,config_key)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11,$12,$13,$14,$15)
      ON CONFLICT (guild_id, config_key) WHERE config_key IS NOT NULL DO UPDATE SET
        name=EXCLUDED.name, description=EXCLUDED.description, price=EXCLUDED.price,
        role_id=EXCLUDED.role_id, role_hours=EXCLUDED.role_hours, consumable=EXCLUDED.consumable,
        effect=EXCLUDED.effect, effect_value=EXCLUDED.effect_value, active=TRUE, sort=EXCLUDED.sort,
        required_role_id=EXCLUDED.required_role_id, forbidden_role_id=EXCLUDED.forbidden_role_id,
        max_per_user=EXCLUDED.max_per_user`,
    [gid, name, String(raw.description || '').slice(0, 300), Math.max(0, Math.floor(Number(raw.price) || 0)),
     raw.role || null, ev.hours, raw.consumable !== false && effect !== 'none', effect, JSON.stringify(ev),
     stock, 100 + idx, raw.required_role || null, raw.forbidden_role || null,
     Math.max(0, Math.floor(Number(raw.max_per_user) || 0)), key]);
  }
  await db.q(`UPDATE econ_items SET active=FALSE WHERE guild_id=$1 AND config_key IS NOT NULL AND NOT (config_key = ANY($2::text[]))`,
    [gid, keys.length ? keys : ['']]).catch(() => {});
}

async function ensureGuild(gid) {
  await ensure();
  await syncCustomItems(gid).catch((e) => console.error('[econitems] sync', e.message));
  const { rows: [c] } = await db.q('SELECT COUNT(*)::int AS n FROM econ_items WHERE guild_id=$1', [gid]);
  if (c.n > 0) return;
  for (const s of STARTER) {
    await db.q(`INSERT INTO econ_items(guild_id,name,description,price,consumable,effect,effect_value,sort)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [gid, s.name, s.description, s.price, s.consumable, s.effect, JSON.stringify(s.effect_value), s.sort]);
  }
}

async function ledger(gid, uid, delta, reason, ref, client) {
  if (client) return client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]);
  try { await db.q('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]); }
  catch (e) { console.warn('[econitems] ledger failed:', e.message); }
}

async function credit(gid, uid, amt, reason, ref, client) {
  const q = client ? client.query.bind(client) : db.q;
  await q('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [gid, uid, amt]);
  await ledger(gid, uid, amt, reason, ref, client);
}

// خصم محروس: بيرجع true لو اتخصم فعلًا (الرصيد كان كفاية)
async function debitGuarded(gid, uid, amt, client) {
  const q = client ? client.query.bind(client) : db.q;
  const r = await q('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, amt]);
  return !!r.rowCount;
}

// خصم غرامة: بيخصم لحد المتاح بس (الرصيد عمره ما يبقى سالب) ويرجع اللي اتخصم فعلًا
async function debitUpTo(gid, uid, maxAmt, reason, client) {
  const q = client ? client.query.bind(client) : db.q;
  const { rows: [u] } = await q('SELECT balance FROM users WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  const bal = Number(u?.balance) || 0;
  const take = Math.min(bal, Math.max(0, maxAmt));
  if (take > 0) {
    await q('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, take]);
    await ledger(gid, uid, -take, reason, null, client);
  }
  return take;
}

async function wallet(gid, uid) {
  const u = await db.getUser(gid, uid);
  return Number(u.balance) || 0;
}

async function listItems(gid) {
  await ensureGuild(gid);
  const { rows } = await db.q('SELECT * FROM econ_items WHERE guild_id=$1 AND active ORDER BY sort, id LIMIT 25', [gid]);
  return rows;
}

async function getItem(gid, itemId) {
  await ensure();
  const { rows: [it] } = await db.q('SELECT * FROM econ_items WHERE id=$1 AND guild_id=$2 AND active', [Number(itemId), gid]);
  return it || null;
}

async function addToInventory(client, gid, uid, itemId, qty) {
  await client.query(`INSERT INTO econ_inventory(guild_id,user_id,item_id,qty) VALUES($1,$2,$3,$4)
    ON CONFLICT (guild_id,user_id,item_id) DO UPDATE SET qty=econ_inventory.qty+EXCLUDED.qty`, [gid, uid, itemId, qty]);
}

async function takeFromInventory(client, gid, uid, itemId, qty) {
  const r = await client.query('UPDATE econ_inventory SET qty=qty-$4 WHERE guild_id=$1 AND user_id=$2 AND item_id=$3 AND qty>=$4', [gid, uid, itemId, qty]);
  if (r.rowCount) await client.query('DELETE FROM econ_inventory WHERE guild_id=$1 AND user_id=$2 AND item_id=$3 AND qty<=0', [gid, uid, itemId]);
  return !!r.rowCount;
}

async function inventoryOf(gid, uid) {
  await ensure();
  const { rows } = await db.q(`SELECT inv.item_id, inv.qty, it.name, it.consumable, it.effect, it.price, it.role_id, it.role_hours
    FROM econ_inventory inv JOIN econ_items it ON it.id=inv.item_id
    WHERE inv.guild_id=$1 AND inv.user_id=$2 AND inv.qty>0 ORDER BY it.sort, it.id`, [gid, uid]);
  return rows;
}

// شراء: خصم محروس + حجز مخزون محروس + إضافة للمخزون — كله في معاملة واحدة
async function buyItem(gid, uid, itemId, qty = 1, roles = null) {
  await ensureGuild(gid);
  qty = Math.min(10, Math.max(1, Math.floor(Number(qty) || 1)));
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    const { rows: [it] } = await client.query('SELECT * FROM econ_items WHERE id=$1 AND guild_id=$2 AND active', [Number(itemId), gid]);
    if (!it) throw new Error('الصنف ده مش متاح.');
    const roleSet = roles ? new Set([...roles].map(String)) : null;
    if (it.required_role_id && !(roleSet && roleSet.has(String(it.required_role_id))))
      throw new Error('الصنف ده محتاج رتبة معينة مش عندك.');
    if (it.forbidden_role_id && roleSet && roleSet.has(String(it.forbidden_role_id)))
      throw new Error('رتبتك الحالية بتمنع شراء الصنف ده.');
    if (Number(it.max_per_user) > 0) {
      const { rows: [c] } = await client.query(
        'SELECT COALESCE(SUM(qty),0)::int AS n FROM econ_item_purchases WHERE guild_id=$1 AND user_id=$2 AND item_id=$3',
        [gid, uid, it.id]);
      if (c.n + qty > Number(it.max_per_user)) throw new Error(`وصلت للحد الأقصى لشراء الصنف ده (${it.max_per_user} للعضو).`);
    }
    const total = Number(it.price) * qty;
    if (it.stock >= 0) {
      const r = await client.query('UPDATE econ_items SET stock=stock-$2 WHERE id=$1 AND stock>=$2', [it.id, qty]);
      if (!r.rowCount) throw new Error('الكمية المتاحة خلصت.');
    }
    if (!(await debitGuarded(gid, uid, total, client))) throw new Error('رصيدك مش كفاية.');
    await addToInventory(client, gid, uid, it.id, qty);
    await client.query('INSERT INTO econ_item_purchases(guild_id,user_id,item_id,qty) VALUES($1,$2,$3,$4)', [gid, uid, it.id, qty]);
    await ledger(gid, uid, -total, 'store_buy', String(it.id), client);
    return { item: it, qty, total };
  });
}

// بيع راجع بنسبة من السعر (sellback_fraction من الإعدادات)
async function sellItem(gid, uid, itemId, qty = 1) {
  await ensureGuild(gid);
  const ec = await cfg.get(gid, 'economy');
  if (ec.sellback_enabled === false) throw new Error('البيع الراجع مقفول في السيرفر ده.');
  const frac = Math.min(1, Math.max(0, Number(ec.sellback_fraction) || 0));
  if (frac <= 0) throw new Error('البيع الراجع مقفول في السيرفر ده.');
  qty = Math.min(10, Math.max(1, Math.floor(Number(qty) || 1)));
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    const { rows: [it] } = await client.query('SELECT * FROM econ_items WHERE id=$1 AND guild_id=$2', [Number(itemId), gid]);
    if (!it) throw new Error('الصنف ده مش موجود.');
    const back = Math.floor(Number(it.price) * frac) * qty;
    if (back <= 0) throw new Error('الصنف ده ملوش قيمة بيع.');
    if (!(await takeFromInventory(client, gid, uid, it.id, qty))) throw new Error('الصنف ده مش عندك بالكمية دي.');
    await credit(gid, uid, back, 'store_sell', String(it.id), client);
    return { item: it, qty, back };
  });
}

function rollMystery(ec, it) {
  const v = it.effect_value || {};
  const min = Number(v.min ?? ec.mystery_min) || 0;
  const max = Math.max(min, Number(v.max ?? ec.mystery_max) || min);
  const itemChance = v.item_chance != null ? Number(v.item_chance) : (Number(ec.mystery_item_chance) || 0);
  if (Math.random() < itemChance) return { type: 'item' };
  return { type: 'coins', amount: rand(min, max) };
}

// استخدام صنف مستهلك: الجزء الخاص بقاعدة البيانات هنا، وتطبيق الرتبة على ديسكورد بيتم في طبقة الأمر/الزرار.
// الأفعال (actions): الصنف يقدر يعمل أكتر من حاجة مرة واحدة لو effect_value.actions موجودة
// [{kind:'money',amount} | {kind:'role',role_id,hours} | {kind:'item',item_id,qty} | {kind:'xpboost',mult,hours}]
// ومن غيرها بيشتغل التأثير المفرد القديم (mystery/xpboost/role) + الجديد (money/item).
async function runAction(client, gid, uid, it, ec, a) {
  const kind = a?.kind || a?.effect;
  if (kind === 'money') {
    const amount = a.amount != null ? Math.max(0, Math.floor(Number(a.amount) || 0))
      : rand(Math.max(0, Number(a.min) || 0), Math.max(Number(a.min) || 0, Number(a.max) || 0));
    if (amount > 0) await credit(gid, uid, amount, 'item_money', String(it.id), client);
    return { kind: 'coins', amount };
  }
  if (kind === 'item') {
    const targetId = Math.floor(Number(a.item_id) || 0);
    const qty = Math.min(10, Math.max(1, Math.floor(Number(a.qty) || 1)));
    const { rows: [prize] } = await client.query('SELECT * FROM econ_items WHERE id=$1 AND guild_id=$2', [targetId, gid]);
    if (!prize) throw new Error('الصنف المرتبط بالجائزة مش موجود، بلّغ الإدارة.');
    await addToInventory(client, gid, uid, prize.id, qty);
    return { kind: 'item', prize, qty };
  }
  if (kind === 'xpboost') {
    const mult = Math.min(10, Math.max(1, Number(a.mult) || 2));
    const hours = Math.max(1, Math.floor(Number(a.hours) || 1));
    await client.query(`INSERT INTO econ_boosts(guild_id,user_id,mult,expires_at) VALUES($1,$2,$3, NOW() + ($4 || ' hours')::interval)
      ON CONFLICT (guild_id,user_id) DO UPDATE SET mult=GREATEST(econ_boosts.mult, EXCLUDED.mult), expires_at=EXCLUDED.expires_at`,
    [gid, uid, mult, String(hours)]);
    return { kind: 'xpboost', mult, hours };
  }
  if (kind === 'role') {
    const roleId = a.role_id || it.role_id;
    if (!roleId) throw new Error('الصنف ده مش مربوط برتبة، بلّغ الإدارة.');
    const hours = Math.max(0, Math.floor(Number(a.hours ?? it.role_hours) || 0));
    const expires = hours > 0 ? new Date(Date.now() + hours * 36e5) : null;
    const { rows: [g] } = await client.query('INSERT INTO econ_role_grants(guild_id,user_id,role_id,expires_at) VALUES($1,$2,$3,$4) RETURNING id', [gid, uid, roleId, expires]);
    return { kind: 'role', role_id: roleId, hours, grant_id: g.id };
  }
  if (kind === 'mystery') {
    const roll = rollMystery(ec, it);
    if (roll.type === 'coins') {
      await credit(gid, uid, roll.amount, 'mystery_win', String(it.id), client);
      return { kind: 'coins', amount: roll.amount };
    }
    const { rows: pool } = await client.query("SELECT * FROM econ_items WHERE guild_id=$1 AND active AND effect<>'mystery' AND id<>$2 ORDER BY id", [gid, it.id]);
    if (!pool.length) {
      const amount = rand(Number(ec.mystery_min) || 0, Number(ec.mystery_max) || 0);
      await credit(gid, uid, amount, 'mystery_win', String(it.id), client);
      return { kind: 'coins', amount };
    }
    const prize = pool[Math.floor(Math.random() * pool.length)];
    await addToInventory(client, gid, uid, prize.id, 1);
    return { kind: 'item', prize, qty: 1 };
  }
  return { kind: 'none' };
}

async function useItem(gid, uid, itemId) {
  await ensureGuild(gid);
  const ec = await cfg.get(gid, 'economy');
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    const { rows: [it] } = await client.query('SELECT * FROM econ_items WHERE id=$1 AND guild_id=$2 AND active', [Number(itemId), gid]);
    if (!it) throw new Error('الصنف ده مش متاح.');
    if (!it.consumable) throw new Error('الصنف ده مش بيُستخدم — هو عندك في المخزون للاحتفاظ أو البيع.');
    if (!(await takeFromInventory(client, gid, uid, it.id, 1))) throw new Error('الصنف ده مش عندك.');
    const v = it.effect_value || {};
    const actions = Array.isArray(v.actions) && v.actions.length
      ? v.actions.slice(0, 5)
      : [{ kind: it.effect, amount: v.amount, min: v.min, max: v.max, mult: v.mult, hours: v.hours, item_id: v.item_id, role_id: it.role_id }];
    const outcomes = [];
    for (const a of actions) outcomes.push(await runAction(client, gid, uid, it, ec, a));
    return { item: it, outcome: outcomes[0] || { kind: 'none' }, outcomes };
  });
}

async function activeBoost(gid, uid) {
  await ensure();
  const { rows: [b] } = await db.q('SELECT mult FROM econ_boosts WHERE guild_id=$1 AND user_id=$2 AND expires_at > NOW()', [gid, uid]);
  return b ? Number(b.mult) || 1 : 1;
}

// ===== البنك (رصيد منفصل في econ_bank — آمن من السرقة، والتحويلات بتحافظ على الإجمالي) =====
async function bankBalance(gid, uid) {
  await ensure();
  await settleBankInterest(gid, uid).catch(() => {});
  await db.q('INSERT INTO econ_bank(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
  const { rows: [b] } = await db.q('SELECT balance FROM econ_bank WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  return Number(b?.balance) || 0;
}

async function bankDeposit(gid, uid, amt) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  if (ec.bank_enabled === false) throw new Error('البنك مقفول في السيرفر ده.');
  amt = Math.floor(Number(amt) || 0);
  if (amt <= 0) throw new Error('المبلغ لازم يكون أكبر من صفر.');
  await settleBankInterest(gid, uid).catch(() => {}); // الفايدة المستحقة قبل ما الرصيد يتغير
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    if (!(await debitGuarded(gid, uid, amt, client))) throw new Error('رصيد محفظتك مش كفاية.');
    await client.query(`INSERT INTO econ_bank(guild_id,user_id,balance,last_interest_at) VALUES($1,$2,$3,NOW())
      ON CONFLICT (guild_id,user_id) DO UPDATE SET balance=econ_bank.balance+EXCLUDED.balance,
        last_interest_at=COALESCE(econ_bank.last_interest_at, NOW())`, [gid, uid, amt]);
    await ledger(gid, uid, -amt, 'bank_deposit', null, client);
    return amt;
  });
}

async function bankWithdraw(gid, uid, amt) {
  await ensure();
  amt = Math.floor(Number(amt) || 0);
  if (amt <= 0) throw new Error('المبلغ لازم يكون أكبر من صفر.');
  await settleBankInterest(gid, uid).catch(() => {});
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    await client.query('INSERT INTO econ_bank(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
    const r = await client.query('UPDATE econ_bank SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, amt]);
    if (!r.rowCount) throw new Error('رصيد بنكك مش كفاية.');
    await credit(gid, uid, amt, 'bank_withdraw', null, client);
    return amt;
  });
}

async function netWorth(gid, uid) {
  const w = await wallet(gid, uid);
  const b = await bankBalance(gid, uid);
  return { wallet: w, bank: b, net: w + b };
}

// ===== فوائد البنك (bank_interest_*) — كانت إعدادات وهمية (تدقيق 2026-12-29) =====
// نسبة يومية مركّبة على رصيد البنك، بسقف bank_interest_cap_percent في اليوم
// (0 = من غير سقف إضافي) وسقف أمان مطلق 25%/يوم، وتجميع لحد 30 يوم لو
// البوت وقف. الحساب نقي وقابل للاختبار؛ التطبيق ذرّي لكل صف (تحديث مشروط
// بقيمة last_interest_at القديمة) فمفيش دفع مزدوج لو جولتين اتزامنوا.
function interestFor(balance, dailyPercent, capPercent, elapsedMs) {
  const bal = Math.floor(Number(balance) || 0);
  let rate = Number(dailyPercent) || 0;
  const cap = Number(capPercent) || 0;
  if (cap > 0) rate = Math.min(rate, cap);
  rate = Math.max(0, Math.min(rate, 25));
  const days = Math.min(30, Math.floor((Number(elapsedMs) || 0) / DAY));
  if (bal <= 0 || rate <= 0 || days < 1) return { interest: 0, days: 0, rate };
  const interest = Math.floor(bal * (Math.pow(1 + rate / 100, days) - 1) + 1e-9);
  return { interest, days, rate };
}
async function settleBankInterest(gid, uid) {
  await ensure();
  const ec = await cfg.get(gid, 'economy').catch(() => ({}));
  if (!ec.bank_interest_enabled || ec.bank_enabled === false) return 0;
  const { rows: [b] } = await db.q('SELECT balance, last_interest_at FROM econ_bank WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  if (!b) return 0;
  if (!b.last_interest_at) { // أول مرة: نبدأ العد من دلوقتي، مفيش فوائد بأثر رجعي
    await db.q('UPDATE econ_bank SET last_interest_at=NOW() WHERE guild_id=$1 AND user_id=$2 AND last_interest_at IS NULL', [gid, uid]);
    return 0;
  }
  const elapsed = Date.now() - new Date(b.last_interest_at).getTime();
  const { interest, days } = interestFor(b.balance, ec.bank_interest_daily_percent, ec.bank_interest_cap_percent, elapsed);
  if (interest < 1 || days < 1) return 0; // سيب العدّاد: الرصيد الصغير بيجمّع لحد ما الفايدة تبقى ≥1
  const r = await db.q(
    `UPDATE econ_bank SET balance=balance+$3,
       last_interest_at = last_interest_at + ($4 || ' days')::interval
     WHERE guild_id=$1 AND user_id=$2 AND last_interest_at=$5 RETURNING balance`,
    [gid, uid, interest, String(days), b.last_interest_at]);
  if (!r.rowCount) return 0; // جولة تانية سبقتنا
  await ledger(gid, uid, interest, 'bank_interest', `${days}d`);
  return interest;
}
// جولة دورية (من jobs كل ساعة على الأساسي): كل سيرفر مفعّل الفوائد بس
async function bankInterestSweep() {
  await ensure();
  const { rows } = await db.q('SELECT DISTINCT guild_id FROM econ_bank WHERE balance > 0');
  let paid = 0, users = 0;
  for (const { guild_id: gid } of rows) {
    const ec = await cfg.get(gid, 'economy').catch(() => ({}));
    if (!ec.bank_interest_enabled || ec.bank_enabled === false) continue;
    const access = require('../access');
    if (!(await access.ok(gid, 'economy').catch(() => false))) continue;
    const { rows: accts } = await db.q(
      "SELECT user_id FROM econ_bank WHERE guild_id=$1 AND balance > 0 AND (last_interest_at IS NULL OR last_interest_at <= NOW() - INTERVAL '1 day') LIMIT 500", [gid]);
    for (const a of accts) {
      const got = await settleBankInterest(gid, a.user_id).catch(() => 0);
      if (got > 0) { paid += got; users++; }
    }
  }
  if (paid) console.log(`[bank-interest] اتدفع ${paid} عملة فوائد لـ${users} عضو`);
  return { paid, users };
}

// ===== المطالبات: يومية (نفس بوابة /daily الأساسية) + أسبوعية/شهرية + سلسلة =====
async function claimDaily(gid, uid) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  await db.getUser(gid, uid);
  await db.q("INSERT INTO econ_claims(guild_id,user_id,kind) VALUES($1,$2,'daily') ON CONFLICT DO NOTHING", [gid, uid]);
  const amt = rand(ec.daily_min, Math.max(ec.daily_min, ec.daily_max));
  // نفس بوابة الأمر الأساسي /daily (users.last_daily) — اللي يطالب الأول في أي أمر هو اللي يكسب
  const r = await db.q(`UPDATE users SET balance=balance+$3, last_daily=NOW() WHERE guild_id=$1 AND user_id=$2 AND (last_daily IS NULL OR last_daily <= NOW() - INTERVAL '24 hours') RETURNING balance`, [gid, uid, amt]);
  if (!r.rowCount) {
    const u = await db.getUser(gid, uid);
    const wait = 864e5 - (Date.now() - (u.last_daily ? new Date(u.last_daily).getTime() : 0));
    return { ok: false, wait: Math.max(wait, 0) };
  }
  await ledger(gid, uid, amt, 'daily', null);
  // السلسلة: آخر مطالبة كانت من ≤ 48 ساعة → كمّل، غير كده ابدأ من 1
  const { rows: [c] } = await db.q("SELECT last_at, streak FROM econ_claims WHERE guild_id=$1 AND user_id=$2 AND kind='daily'", [gid, uid]);
  const last = c?.last_at ? new Date(c.last_at).getTime() : 0;
  const streak = last && (Date.now() - last) <= 48 * 36e5 ? (Number(c.streak) || 0) + 1 : 1;
  await db.q("UPDATE econ_claims SET last_at=NOW(), streak=$3 WHERE guild_id=$1 AND user_id=$2 AND kind='daily'", [gid, uid, streak]);
  let bonus = 0;
  if (streak % 30 === 0) bonus = Number(ec.streak_bonus_30) || 0;
  else if (streak % 7 === 0) bonus = Number(ec.streak_bonus_7) || 0;
  if (bonus > 0) {
    await db.q('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [gid, uid, bonus]);
    await ledger(gid, uid, bonus, 'streak_bonus', String(streak));
  }
  return { ok: true, amount: amt, bonus, streak };
}

async function claimPeriodic(gid, uid, kind) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  const conf = kind === 'weekly'
    ? { days: 7, min: ec.weekly_min, max: ec.weekly_max, label: 'أسبوعية' }
    : { days: 30, min: ec.monthly_min, max: ec.monthly_max, label: 'شهرية' };
  const amt = rand(conf.min, Math.max(conf.min, conf.max));
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    await client.query('INSERT INTO econ_claims(guild_id,user_id,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [gid, uid, kind]);
    const r = await client.query(`UPDATE econ_claims SET last_at=NOW() WHERE guild_id=$1 AND user_id=$2 AND kind=$3 AND (last_at IS NULL OR last_at <= NOW() - ($4 || ' days')::interval)`, [gid, uid, kind, String(conf.days)]);
    if (!r.rowCount) {
      const { rows: [c] } = await client.query('SELECT last_at FROM econ_claims WHERE guild_id=$1 AND user_id=$2 AND kind=$3', [gid, uid, kind]);
      const wait = conf.days * DAY - (Date.now() - (c?.last_at ? new Date(c.last_at).getTime() : 0));
      return { ok: false, wait: Math.max(wait, 0), label: conf.label };
    }
    await credit(gid, uid, amt, kind === 'weekly' ? 'weekly' : 'monthly', null, client);
    return { ok: true, amount: amt, label: conf.label };
  });
}

async function getStreak(gid, uid) {
  await ensure();
  const { rows: [c] } = await db.q("SELECT streak, last_at FROM econ_claims WHERE guild_id=$1 AND user_id=$2 AND kind='daily'", [gid, uid]);
  if (!c?.last_at) return 0;
  // السلسلة بتعتبر مكسورة لو عدّى أكتر من 48 ساعة من غير مطالبة
  if (Date.now() - new Date(c.last_at).getTime() > 48 * 36e5) return 0;
  return Number(c.streak) || 0;
}

// ===== كولداون عام لأوامر الكدح/السرقة =====
async function tryCooldown(gid, uid, action, seconds) {
  await ensure();
  await db.q('INSERT INTO econ_cooldowns(guild_id,user_id,action) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [gid, uid, action]);
  const r = await db.q(`UPDATE econ_cooldowns SET last_at=NOW() WHERE guild_id=$1 AND user_id=$2 AND action=$3 AND (last_at IS NULL OR last_at <= NOW() - ($4 || ' seconds')::interval)`, [gid, uid, action, String(Math.max(1, Math.floor(seconds)))]);
  if (r.rowCount) return { ok: true };
  const { rows: [c] } = await db.q('SELECT last_at FROM econ_cooldowns WHERE guild_id=$1 AND user_id=$2 AND action=$3', [gid, uid, action]);
  const wait = seconds * 1000 - (Date.now() - (c?.last_at ? new Date(c.last_at).getTime() : 0));
  return { ok: false, wait: Math.max(wait, 0) };
}

// ===== السرقة: من محفظة الهدف بس — فلوس البنك آمنة =====
async function rob(gid, robberId, targetId) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  if (ec.rob_enabled !== true) return { ok: false, reason: 'disabled' };
  await db.getUser(gid, robberId);
  await db.getUser(gid, targetId);
  return db.withTransaction(async (client) => {
    const { rows: [t] } = await client.query('SELECT balance FROM users WHERE guild_id=$1 AND user_id=$2 FOR UPDATE', [gid, targetId]);
    const tBal = Number(t?.balance) || 0;
    if (tBal < (Number(ec.rob_min_target) || 0)) return { ok: false, reason: 'poor' };
    // حماية الضحية: بعد سرقة ناجحة الهدف محمي rob_shield_hours ساعة (فلوس البنك آمنة دايمًا)
    const shieldH = Math.max(0, Number(ec.rob_shield_hours) || 0);
    if (shieldH > 0) {
      const { rows: [sh] } = await client.query(
        "SELECT last_at FROM econ_cooldowns WHERE guild_id=$1 AND user_id=$2 AND action='rob_shield'", [gid, targetId]);
      if (sh?.last_at) {
        const wait = shieldH * 36e5 - (Date.now() - new Date(sh.last_at).getTime());
        if (wait > 0) return { ok: false, reason: 'shield', wait };
      }
    }
    if (Math.random() >= (Number(ec.rob_success_chance) || 0.4)) {
      const fine = await debitUpTo(gid, robberId, rand(ec.rob_fine_min, Math.max(ec.rob_fine_min, ec.rob_fine_max)), 'rob_fine', client);
      return { ok: false, reason: 'caught', fine };
    }
    const pct = rand(ec.rob_min_percent, Math.max(ec.rob_min_percent, ec.rob_max_percent)) / 100;
    const steal = Math.max(1, Math.min(Math.floor(tBal * pct), Number(ec.rob_max_steal) || tBal));
    if (!(await debitGuarded(gid, targetId, steal, client))) return { ok: false, reason: 'poor' };
    await ledger(gid, targetId, -steal, 'robbed', robberId, client);
    await credit(gid, robberId, steal, 'rob_gain', targetId, client);
    await client.query(`INSERT INTO econ_cooldowns(guild_id,user_id,action,last_at) VALUES($1,$2,'rob_shield',NOW())
      ON CONFLICT (guild_id,user_id,action) DO UPDATE SET last_at=NOW()`, [gid, targetId]);
    return { ok: true, amount: steal };
  });
}

// ===== منح الرتب المؤقتة (للسويبر في events/econitems.js) =====
async function dueRoleGrants() {
  await ensure();
  const { rows } = await db.q("SELECT * FROM econ_role_grants WHERE expires_at IS NOT NULL AND expires_at <= NOW() AND NOT done LIMIT 50");
  return rows;
}
async function markGrantDone(id) {
  await db.q('UPDATE econ_role_grants SET done=TRUE WHERE id=$1', [id]);
}
async function hasOtherGrant(gid, uid, roleId, exceptId) {
  const { rows } = await db.q("SELECT 1 FROM econ_role_grants WHERE guild_id=$1 AND user_id=$2 AND role_id=$3 AND id<>$4 AND NOT done AND (expires_at IS NULL OR expires_at > NOW())", [gid, uid, roleId, exceptId]);
  return rows.length > 0;
}

// عقد الجسر (bridge.js): أي ملف في src/features لازم يصدّر init(client, register) —
// من غيرها الجسر كان بيطبع «econitems.js require(...).init is not a function» مع كل إقلاع.
// هنا الـ init بيجهّز الجداول بس؛ الأوامر والأحداث (events/econitems.js) بتستخدم الدوال مباشرة.
// ===== إدارة الأصناف من الأمر (/store add/remove/toggle) — نفس جدول الداشبورد =====
async function createItem(gid, f) {
  await ensureGuild(gid);
  const effect = ['none', 'money', 'role', 'item', 'xpboost', 'mystery'].includes(f.effect) ? f.effect : 'none';
  const ev = { amount: Math.max(0, Math.floor(Number(f.amount) || 0)), mult: Math.min(10, Math.max(1, Number(f.mult) || 2)), item_id: Math.max(0, Math.floor(Number(f.item_id) || 0)) };
  const { rows: [it] } = await db.q(`INSERT INTO econ_items(guild_id,name,description,price,role_id,role_hours,consumable,effect,effect_value,stock,active,sort,required_role_id,forbidden_role_id,max_per_user)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,50,$11,$12,$13) RETURNING *`,
  [gid, String(f.name).slice(0, 80), String(f.description || '').slice(0, 300), Math.max(0, Math.floor(Number(f.price) || 0)),
   f.role_id || null, Math.max(0, Math.floor(Number(f.role_hours) || 0)), effect !== 'none', effect, JSON.stringify(ev),
   f.stock == null ? -1 : Math.max(-1, Math.floor(Number(f.stock))), f.required_role_id || null, f.forbidden_role_id || null,
   Math.max(0, Math.floor(Number(f.max_per_user) || 0))]);
  return it;
}
async function setItemActive(gid, itemId, active) {
  await ensure();
  const r = await db.q('UPDATE econ_items SET active=$3 WHERE id=$1 AND guild_id=$2', [Number(itemId), gid, !!active]);
  return !!r.rowCount;
}
async function listAllItems(gid) {
  await ensureGuild(gid);
  const { rows } = await db.q('SELECT * FROM econ_items WHERE guild_id=$1 ORDER BY sort, id LIMIT 50', [gid]);
  return rows;
}

function init() {
  ensure().catch((e) => console.error('[econitems] ensure', e.message));
}

module.exports = {
  init,
  ensure, ensureGuild, listItems, getItem, inventoryOf,
  buyItem, sellItem, useItem, activeBoost,
  wallet, bankBalance, bankDeposit, bankWithdraw, netWorth, interestFor, settleBankInterest, bankInterestSweep,
  claimDaily, claimPeriodic, getStreak, tryCooldown, rob,
  credit, debitUpTo, dueRoleGrants, markGrantDone, hasOtherGrant,
  syncCustomItems, createItem, setItemActive, listAllItems,
};
