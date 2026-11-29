// متجر النقاط: النقاط = إجمالي XP (كتابة + صوت) اللي العضو كسبه - اللي صرفه في المتجر.
// مفيش أي تعديل على نظام المستويات: الصرف بيتسجل في shop_wallet بس ومستوى العضو ما بيقلش.
const db = require('../db');

const needXp = (l) => 5 * l * l + 50 * l + 100;
const sumNeed = (L) => { L = Math.max(0, Number(L) || 0); return 5 * ((L - 1) * L * (2 * L - 1)) / 6 + 50 * (L * (L - 1)) / 2 + 100 * L; };
const totalXp = (u) => sumNeed(u?.level) + (Number(u?.xp) || 0) + sumNeed(u?.vlevel) + (Number(u?.vxp) || 0);

async function ensure() {
  await db.q(`CREATE TABLE IF NOT EXISTS shop_items (
    id SERIAL PRIMARY KEY, guild_id TEXT, name TEXT, description TEXT DEFAULT '', price INTEGER DEFAULT 100,
    kind TEXT DEFAULT 'role', role_id TEXT, duration_days INTEGER DEFAULT 0, stock INTEGER DEFAULT -1,
    max_per_user INTEGER DEFAULT 0, active BOOLEAN DEFAULT TRUE, sort INTEGER DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW())`);
  await db.q(`CREATE TABLE IF NOT EXISTS shop_purchases (
    id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, item_id INTEGER, item_name TEXT, price INTEGER,
    status TEXT DEFAULT 'done', source TEXT DEFAULT 'discord', expires_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW())`);
  await db.q(`CREATE TABLE IF NOT EXISTS shop_wallet (guild_id TEXT, user_id TEXT, spent BIGINT DEFAULT 0, PRIMARY KEY (guild_id, user_id))`);
  await db.q(`CREATE TABLE IF NOT EXISTS shop_settings (guild_id TEXT PRIMARY KEY, log_channel TEXT DEFAULT '')`);
}

async function balance(gid, uid) {
  const { rows: [u] } = await db.q('SELECT xp, level, vxp, vlevel FROM users WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  const { rows: [w] } = await db.q('SELECT spent FROM shop_wallet WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  const spent = Number(w?.spent) || 0;
  return { earned: totalXp(u), spent, points: Math.max(0, totalXp(u) - spent) };
}

const locks = new Set();

// بيرجّع نص النتيجة أو بيرمي خطأ برسالة عربي
async function buy(client, gid, uid, itemId, source) {
  const key = gid + ':' + uid;
  if (locks.has(key)) throw new Error('استنى لحد ما العملية اللي قبلها تخلص.');
  locks.add(key);
  let charged = 0, reserved = false, pid = null;
  try {
    const guild = client.guilds.cache.get(gid);
    if (!guild) throw new Error('البوت مش في السيرفر.');
    const member = await guild.members.fetch(uid).catch(() => null);
    if (!member) throw new Error('لازم تكون عضو في السيرفر.');
    const { rows: [it] } = await db.q('SELECT * FROM shop_items WHERE id=$1 AND guild_id=$2 AND active', [Number(itemId), gid]);
    if (!it) throw new Error('العرض ده مش متاح.');
    if (it.kind === 'role') {
      if (!it.role_id || !guild.roles.cache.has(it.role_id)) throw new Error('رتبة العرض مش موجودة، بلّغ الإدارة.');
      if (member.roles.cache.has(it.role_id)) throw new Error('انت عندك الرتبة دي بالفعل.');
    }
    if (it.max_per_user > 0) {
      const { rows: [c] } = await db.q("SELECT COUNT(*)::int AS n FROM shop_purchases WHERE guild_id=$1 AND user_id=$2 AND item_id=$3 AND status IN ('done','pending','active')", [gid, uid, it.id]);
      if (c.n >= it.max_per_user) throw new Error('وصلت للحد الأقصى لشراء العرض ده.');
    }
    const bal = await balance(gid, uid);
    if (bal.points < it.price) throw new Error(`نقاطك مش كفاية: عندك ${bal.points.toLocaleString()} والسعر ${it.price.toLocaleString()}.`);
    if (it.stock >= 0) {
      const r = await db.q('UPDATE shop_items SET stock=stock-1 WHERE id=$1 AND stock>0', [it.id]);
      if (!r.rowCount) throw new Error('الكمية خلصت.');
      reserved = true;
    }
    await db.q('INSERT INTO shop_wallet(guild_id,user_id,spent) VALUES($1,$2,0) ON CONFLICT DO NOTHING', [gid, uid]);
    const ch = await db.q('UPDATE shop_wallet SET spent=spent+$3 WHERE guild_id=$1 AND user_id=$2 AND spent=$4', [gid, uid, it.price, bal.spent]);
    if (!ch.rowCount) throw new Error('حصل تغيير في رصيدك، جرّب تاني.');
    charged = it.price;
    const expires = it.kind === 'role' && it.duration_days > 0 ? new Date(Date.now() + it.duration_days * 864e5) : null;
    const status = it.kind === 'role' ? (expires ? 'active' : 'done') : 'pending';
    const { rows: [p] } = await db.q('INSERT INTO shop_purchases(guild_id,user_id,item_id,item_name,price,status,source,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [gid, uid, it.id, it.name, it.price, 'failed', source, expires]);
    pid = p.id;
    if (it.kind === 'role') await member.roles.add(it.role_id, `متجر النقاط #${p.id}`);
    await db.q('UPDATE shop_purchases SET status=$2 WHERE id=$1', [p.id, status]);
    charged = 0; reserved = false;
    notify(client, gid, uid, it, p.id, source).catch(() => {});
    return it.kind === 'role' ? `✅ اشتريت **${it.name}** وخدت الرتبة${expires ? ` (لمدة ${it.duration_days} يوم)` : ''}.` : `✅ اشتريت **${it.name}**. الإدارة هتسلّمهولك قريب.`;
  } catch (e) {
    if (charged) await db.q('UPDATE shop_wallet SET spent=GREATEST(0, spent-$3) WHERE guild_id=$1 AND user_id=$2', [gid, uid, charged]).catch(() => {});
    if (reserved) await db.q('UPDATE shop_items SET stock=stock+1 WHERE id=$1', [Number(itemId)]).catch(() => {});
    if (pid) await db.q("UPDATE shop_purchases SET status='failed' WHERE id=$1", [pid]).catch(() => {});
    const msg = String(e.message || e);
    throw new Error(/Missing Permissions|hierarchy/i.test(msg) ? 'البوت مش قادر يدّي الرتبة دي (رتبته لازم تكون أعلى منها). بلّغ الإدارة، ونقاطك اترجعت.' : msg);
  } finally { locks.delete(key); }
}

async function notify(client, gid, uid, it, pid, source) {
  const { rows: [s] } = await db.q('SELECT log_channel FROM shop_settings WHERE guild_id=$1', [gid]);
  if (!s?.log_channel) return;
  const ch = await client.channels.fetch(s.log_channel).catch(() => null);
  if (ch?.isTextBased()) await ch.send({ content: `🛒 <@${uid}> اشترى **${it.name}** بـ ${it.price} نقطة (${source === 'web' ? 'من الموقع' : 'بالأمر'}) · #${pid}${it.kind === 'perk' ? '\n⏳ ميزة محتاجة تسليم يدوي، علّمها "تم التسليم" من لوحة المتجر.' : ''}`, allowedMentions: { parse: [] } });
}

async function expire(client) {
  const { rows } = await db.q("SELECT p.id, p.guild_id, p.user_id, i.role_id FROM shop_purchases p LEFT JOIN shop_items i ON i.id=p.item_id WHERE p.status='active' AND p.expires_at <= NOW() LIMIT 50");
  for (const r of rows) {
    try {
      const { rows: [dup] } = await db.q("SELECT 1 FROM shop_purchases p JOIN shop_items i ON i.id=p.item_id WHERE p.guild_id=$1 AND p.user_id=$2 AND i.role_id=$3 AND p.id<>$4 AND p.status IN ('done','active') AND (p.expires_at IS NULL OR p.expires_at > NOW())", [r.guild_id, r.user_id, r.role_id, r.id]);
      const guild = client.guilds.cache.get(r.guild_id);
      if (guild && r.role_id && !dup) {
        const m = await guild.members.fetch(r.user_id).catch(() => null);
        if (m && m.roles.cache.has(r.role_id)) await m.roles.remove(r.role_id, 'انتهت مدة عرض المتجر');
      }
      await db.q("UPDATE shop_purchases SET status='expired' WHERE id=$1", [r.id]);
    } catch (e) { console.error('[shop-expire]', e.message); }
  }
}

function init(client, register) {
  ensure().catch((e) => console.error('[shop] schema', e.message));
  register('shop_buy', async (c, cmd) => buy(client, cmd.guild_id, String(cmd.created_by), cmd.payload?.item_id, 'web'));
  let busy = false;
  setInterval(async () => {
    if (busy) return; busy = true;
    try { await expire(client); } catch (e) { console.error('[shop]', e.message); }
    busy = false;
  }, 5 * 60000);
  console.log('[shop] ready');
}

module.exports = { init, buy, balance, ensure, totalXp };
