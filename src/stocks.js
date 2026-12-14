// 📈 بورصة محاكاة بعملة السيرفر (Loritta-style) — أسعار وهمية 100%، مفيش فلوس حقيقية.
// السعر دالة حتمية في (السهم، ساعة UTC): مشي عشوائي مزروع بالهاش على آخر 30 يوم،
// فكل الشاردات شايفة نفس السعر من غير كرون ولا جدول أسعار. الشراء/البيع بخصم محروس
// من users.balance جوه معاملة + دفتر guild_coin_ledger (نفس نمط cards/partner).
const db = require('./db');

const TICKERS = [
  { symbol: 'KSHR', name: 'كشري المتحدة', base: 120 },
  { symbol: 'FLFL', name: 'فلافل هولدنجز', base: 45 },
  { symbol: 'NILE', name: 'النيل للملاحة', base: 300 },
  { symbol: 'PYRM', name: 'أهرامات جروب', base: 850 },
  { symbol: 'METR', name: 'مترو الأنفاق', base: 200 },
  { symbol: 'SHAY', name: 'شاي العروسة', base: 60 },
  { symbol: 'MNGO', name: 'مانجو إسماعيلية', base: 150 },
  { symbol: 'TRAM', name: 'ترام إسكندرية', base: 90 },
];
const BY_SYMBOL = new Map(TICKERS.map((t) => [t.symbol, t]));
const SELL_FEE = 0.01; // رسم بيع 1% ضد القلب السريع

function hourHash(symbol, hour) {
  const s = `${symbol}:${hour}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}

// سعر السهم في ساعة معينة (epoch hours): عوائد ساعية ±0.6% على نافذة 30 يوم،
// مع شدّ خفيف ناحية السعر الأساسي عشان مينفجرش/ينهارش للأبد.
function priceAt(symbol, hourEpoch) {
  const t = BY_SYMBOL.get(symbol);
  if (!t) return null;
  let logP = Math.log(t.base);
  for (let h = hourEpoch - 719; h <= hourEpoch; h++) {
    const drift = (Math.log(t.base) - logP) * 0.01;
    logP += (hourHash(symbol, h) - 0.5) * 0.012 + drift;
  }
  return Math.max(1, Math.round(Math.exp(logP) * 100) / 100);
}
const nowHour = () => Math.floor(Date.now() / 36e5);
function quote(symbol, hour = nowHour()) {
  const price = priceAt(symbol, hour);
  const prev = priceAt(symbol, hour - 24);
  return { symbol, name: BY_SYMBOL.get(symbol)?.name, price, change24: prev ? ((price - prev) / prev) * 100 : 0 };
}
const market = (hour = nowHour()) => TICKERS.map((t) => quote(t.symbol, hour));

let ensured = null;
async function ensure(q = db.q) {
  if (ensured) return ensured;
  ensured = q(`CREATE TABLE IF NOT EXISTS stock_holdings (
    guild_id TEXT NOT NULL, user_id TEXT NOT NULL, symbol TEXT NOT NULL,
    qty BIGINT NOT NULL DEFAULT 0, avg_cost NUMERIC NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id, symbol))`).catch((e) => { ensured = null; throw e; });
  return ensured;
}
const D = (deps) => ({ q: deps?.q || db.q, tx: deps?.withTransaction || db.withTransaction });

async function ledger(client, gid, uid, delta, reason, ref) {
  try { await client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]); }
  catch (e) { console.warn('[stocks] ledger failed:', e.message); }
}

async function buy(deps, gid, uid, symbol, qty, hour = nowHour()) {
  const { q, tx } = D(deps); await ensure(q);
  const t = BY_SYMBOL.get(symbol);
  if (!t || !(qty >= 1)) return { ok: false, reason: 'bad' };
  const price = priceAt(symbol, hour);
  const cost = Math.ceil(price * qty);
  return tx(async (client) => {
    await client.query('INSERT INTO users(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
    const r = await client.query('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3 RETURNING balance', [gid, uid, cost]);
    if (!r.rowCount) return { ok: false, reason: 'funds', cost, price };
    await ledger(client, gid, uid, -cost, 'stock_buy', symbol);
    const h = await client.query(
      `INSERT INTO stock_holdings(guild_id,user_id,symbol,qty,avg_cost) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT (guild_id,user_id,symbol) DO UPDATE SET
         avg_cost=(stock_holdings.avg_cost*stock_holdings.qty + EXCLUDED.avg_cost*EXCLUDED.qty)/(stock_holdings.qty+EXCLUDED.qty),
         qty=stock_holdings.qty+EXCLUDED.qty RETURNING qty, avg_cost`,
      [gid, uid, symbol, qty, price]);
    return { ok: true, price, cost, qty: Number(h.rows[0].qty), avgCost: Number(h.rows[0].avg_cost), balance: Number(r.rows[0].balance) };
  });
}

async function sell(deps, gid, uid, symbol, qty, hour = nowHour()) {
  const { q, tx } = D(deps); await ensure(q);
  if (!BY_SYMBOL.has(symbol) || !(qty >= 1)) return { ok: false, reason: 'bad' };
  const price = priceAt(symbol, hour);
  const gross = Math.floor(price * qty);
  const fee = Math.ceil(gross * SELL_FEE);
  const net = gross - fee;
  return tx(async (client) => {
    const h = await client.query(
      `UPDATE stock_holdings SET qty=qty-$4 WHERE guild_id=$1 AND user_id=$2 AND symbol=$3 AND qty>=$4 RETURNING qty, avg_cost`,
      [gid, uid, symbol, qty]);
    if (!h.rowCount) return { ok: false, reason: 'no_shares', price };
    await client.query('INSERT INTO users(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
    const r = await client.query('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2 RETURNING balance', [gid, uid, net]);
    await ledger(client, gid, uid, net, 'stock_sell', symbol);
    return { ok: true, price, gross, fee, net, left: Number(h.rows[0].qty), avgCost: Number(h.rows[0].avg_cost), balance: Number(r.rows[0].balance) };
  });
}

async function portfolio(deps, gid, uid, hour = nowHour()) {
  const { q } = D(deps); await ensure(q);
  const { rows } = await q('SELECT symbol, qty, avg_cost FROM stock_holdings WHERE guild_id=$1 AND user_id=$2 AND qty>0 ORDER BY symbol', [gid, uid]);
  const items = rows.map((r) => {
    const price = priceAt(r.symbol, hour);
    const qty = Number(r.qty), avgCost = Number(r.avg_cost);
    return { symbol: r.symbol, name: BY_SYMBOL.get(r.symbol)?.name || r.symbol, qty, avgCost, price, value: Math.round(price * qty), pl: Math.round((price - avgCost) * qty) };
  });
  return { items, totalValue: items.reduce((s, x) => s + x.value, 0), totalPl: items.reduce((s, x) => s + x.pl, 0) };
}

module.exports = { TICKERS, BY_SYMBOL, SELL_FEE, priceAt, quote, market, buy, sell, portfolio, ensure };
