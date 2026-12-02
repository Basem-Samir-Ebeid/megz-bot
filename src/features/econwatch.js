// مراقبة قفزات الاقتصاد المشبوهة.
// القاعدة: زيادة ≥ حد التنبيه خلال فاصل الفحص (١٠ دقايق) مع رصيد سابق ≥ 1000 = قفزة مشبوهة.
// كل فحص بنقارن رصيد كل عضو برصيده في آخر فحص (جدول balance_watch)، ولو القاعدة اتحققت
// بننبّه في روم السجل (kind='moderation') وبخاص مالك السيرفر. أول فحص لأي سيرفر بيزرع
// الأرصدة بس من غير تنبيهات. الحد من إعداد protection.econ_alert_amount (الافتراضي 100000،
// و0 = المراقبة مقفولة للسيرفر ده).
const db = require('../db');
const cfg = require('../config');
const { embed } = require('../utils');
const { log } = require('../log');
const { alertOwner } = require('../ownerAlert');

let busy = false;

async function scanGuild(guild) {
  const p = await cfg.get(guild.id, 'protection');
  const amount = Number(p.econ_alert_amount ?? 100000);
  if (!amount || amount <= 0) return;
  const { rows: users } = await db.q('SELECT user_id, balance FROM users WHERE guild_id=$1 AND balance > 0', [guild.id]);
  const { rows: watch } = await db.q('SELECT user_id, balance FROM balance_watch WHERE guild_id=$1', [guild.id]);
  const prev = new Map(watch.map((r) => [r.user_id, Number(r.balance)]));
  for (const u of users) {
    const bal = Number(u.balance);
    const before = prev.get(u.user_id);
    if (before !== undefined && before >= 1000 && bal - before >= amount) {
      const e = embed(`💸 **قفزة رصيد مشبوهة**\n**العضو:** <@${u.user_id}>\n**الرصيد قبل:** ${before.toLocaleString('en-US')}\n**الرصيد دلوقتي:** ${bal.toLocaleString('en-US')}\n**الزيادة:** ${(bal - before).toLocaleString('en-US')} خلال آخر فحص (١٠ دقايق)`, '🚨 مراقبة الاقتصاد');
      await log(guild, e, 'moderation').catch(() => {});
      await alertOwner(guild, e);
    }
  }
  if (users.length) {
    await db.q(`INSERT INTO balance_watch(guild_id,user_id,balance,checked_at)
                SELECT $1, a, b, NOW() FROM unnest($2::text[], $3::bigint[]) AS t(a,b)
                ON CONFLICT (guild_id,user_id) DO UPDATE SET balance=EXCLUDED.balance, checked_at=NOW()`,
    [guild.id, users.map((u) => u.user_id), users.map((u) => String(u.balance))]);
  }
}

async function tick(client) {
  if (busy) return;
  busy = true;
  try {
    for (const g of client.guilds.cache.values()) {
      try { await scanGuild(g); } catch (e) { console.error('[econwatch]', g.id, e.message); }
    }
  } finally { busy = false; }
}

function init(client, register) { // register مش مستخدم: دي مهمة دورية بس
  db.q(`CREATE TABLE IF NOT EXISTS balance_watch (
    guild_id TEXT, user_id TEXT, balance BIGINT DEFAULT 0, checked_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id))`).catch(() => {});
  setTimeout(() => tick(client).catch(() => {}), 3 * 60000).unref();
  setInterval(() => tick(client).catch(() => {}), 10 * 60000).unref();
}

module.exports = { init };
