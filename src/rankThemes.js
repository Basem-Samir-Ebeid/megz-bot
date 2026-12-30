// متجر بطاقة الرانك: ثيمات مدفوعة بالعملات + دابل XP (24 ساعة) + اختيار الشارات المعروضة.
// التخزين في rank_card_prefs (نفس جدول تفضيلات البطاقة): owned_themes / selected_badges
// قوائم مفصولة بفواصل، و xp_boost_until لانتهاء الدابل. الشراء معاملة واحدة:
// خصم محروس من users.balance + قيد guild_coin_ledger (reason='theme_shop') + تحديث التفضيلات.
const db = require('./db');

// كتالوج الثيمات المدفوعة — المفاتيح هي نفسها بريسيتات rankCard.js (RANK_PRESETS)
const THEMES = [
  { key: 'nebula', nameAr: 'سديم', price: 1000 },
  { key: 'aurora', nameAr: 'شفق قطبي', price: 1500 },
  { key: 'ice', nameAr: 'جليد', price: 2000 },
  { key: 'sakura', nameAr: 'ساكورا', price: 2500 },
  { key: 'crimson', nameAr: 'قرمزي', price: 3000 },
  { key: 'carbon', nameAr: 'كربون', price: 4000 },
  { key: 'emerald_night', nameAr: 'ليلة زمردية', price: 5000 },
  // حصري لصاحب السيرفر — مجاني له وممنوع على غيره
  { key: 'royal_gold', nameAr: 'ذهب ملكي', price: 0, ownerOnly: true },
  // هدية Wrapped — بيتمنح عند أول مشاهدة للملخص، مش للشراء
  { key: 'wrapped_gold', nameAr: 'ذهب الملخص', price: 0, rewardOnly: true },
];
const DOUBLE_XP = { key: 'double_xp', nameAr: 'دابل XP', price: 1500, hours: 24 };
const MAX_SELECTED_BADGES = 6;

const themeByKey = (key) => THEMES.find((t) => t.key === String(key || '').trim().toLowerCase()) || null;

// قوائم نصية بسيطة: 'a,b,c' <-> ['a','b','c'] (من غير تكرار ولا فراغات)
function parseList(s) {
  if (Array.isArray(s)) return [...new Set(s.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))];
  return [...new Set(String(s || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))];
}
const formatList = (arr) => parseList(arr).join(',');

let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS rank_card_prefs (
        guild_id TEXT, user_id TEXT, preset TEXT, bg_url TEXT, color TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id)
      )`);
      await db.q('ALTER TABLE rank_card_prefs ADD COLUMN IF NOT EXISTS owned_themes TEXT').catch(() => {});
      await db.q('ALTER TABLE rank_card_prefs ADD COLUMN IF NOT EXISTS selected_badges TEXT').catch(() => {});
      await db.q('ALTER TABLE rank_card_prefs ADD COLUMN IF NOT EXISTS xp_boost_until TIMESTAMPTZ').catch(() => {});
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// التفضيلات الموسّعة (قوائم محلّلة جاهزة) — null لو العضو ملوش صف لسه
async function getPrefsExt(gid, uid) {
  await ensure();
  const { rows } = await db.q(
    'SELECT preset, bg_url, color, owned_themes, selected_badges, xp_boost_until FROM rank_card_prefs WHERE guild_id=$1 AND user_id=$2',
    [gid, String(uid)]);
  const r = rows[0];
  if (!r) return null;
  return {
    preset: r.preset || null, bg_url: r.bg_url ?? null, color: r.color || null,
    ownedThemes: parseList(r.owned_themes),
    selectedBadges: parseList(r.selected_badges).slice(0, MAX_SELECTED_BADGES),
    xpBoostUntil: r.xp_boost_until || null,
  };
}

// خطأ برسالة عربية جاهزة للعرض + كود للفحص البرمجي
function fail(code, msgAr) { const e = new Error(msgAr); e.code = code; return e; }

// خصم محروس + قيد دفتر داخل نفس المعاملة — بيرجع الرصيد بعد الخصم
async function charge(client, gid, uid, price, ref) {
  if (price > 0) {
    const r = await client.query(
      'UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3 RETURNING balance',
      [gid, String(uid), price]);
    if (!r.rowCount) throw fail('INSUFFICIENT', 'رصيدك مش كفاية للشراء ده.');
    await client.query(
      'INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)',
      [gid, String(uid), -price, 'theme_shop', ref]);
    return Number(r.rows[0].balance);
  }
  const { rows } = await client.query('SELECT balance FROM users WHERE guild_id=$1 AND user_id=$2', [gid, String(uid)]);
  return Number(rows[0]?.balance) || 0;
}

// شراء ثيم وتفعيله على البطاقة. guild كائن ديسكورد (لازم ownerId لفحص الحصري).
// لو الثيم مملوك أصلًا: بيتفعّل بس من غير خصم (alreadyOwned=true) — كده إعادة التفعيل مجانية.
async function buyTheme(guild, userId, key) {
  const theme = themeByKey(key);
  if (!theme) throw fail('UNKNOWN_THEME', `الثيم ده مش موجود. اكتب shop:list عشان تشوف الثيمات المتاحة.`);
  const gid = guild.id, uid = String(userId);
  if (theme.ownerOnly && String(guild.ownerId) !== uid) {
    throw fail('OWNER_ONLY', `ثيم «${theme.nameAr}» حصري لصاحب السيرفر بس.`);
  }
  if (theme.rewardOnly) {
    // اللي معاه الهدية يقدر يعيد تفعيلها مجانًا من المتجر
    const prefs = await getPrefsExt(gid, uid).catch(() => null);
    if (!prefs?.ownedThemes?.includes(theme.key)) {
      throw fail('REWARD_ONLY', `ثيم «${theme.nameAr}» هدية Wrapped — افتح /activity wrapped عشان تاخده.`);
    }
  }
  await ensure();
  await db.getUser(gid, uid);
  let result;
  await db.withTransaction(async (client) => {
    // قفل صف التفضيلات (إنشاء لو مش موجود) عشان شراءين متزامنين ميكرروش الخصم
    await client.query('INSERT INTO rank_card_prefs(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
    const { rows } = await client.query(
      'SELECT owned_themes FROM rank_card_prefs WHERE guild_id=$1 AND user_id=$2 FOR UPDATE', [gid, uid]);
    const owned = parseList(rows[0]?.owned_themes);
    const alreadyOwned = owned.includes(theme.key);
    const balance = alreadyOwned
      ? Number((await client.query('SELECT balance FROM users WHERE guild_id=$1 AND user_id=$2', [gid, uid])).rows[0]?.balance) || 0
      : await charge(client, gid, uid, theme.price, theme.key);
    if (!alreadyOwned) owned.push(theme.key);
    await client.query(
      'UPDATE rank_card_prefs SET owned_themes=$3, preset=$4, updated_at=NOW() WHERE guild_id=$1 AND user_id=$2',
      [gid, uid, formatList(owned), theme.key]);
    result = { theme, alreadyOwned, balance, ownedThemes: owned };
  });
  return result;
}

// شراء دابل XP: بيمدّد xp_boost_until من الأكبر بين دلوقتي والانتهاء الحالي (تراكمي)
async function buyDoubleXp(gid, uid) {
  uid = String(uid);
  await ensure();
  await db.getUser(gid, uid);
  let result;
  await db.withTransaction(async (client) => {
    await client.query('INSERT INTO rank_card_prefs(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
    const balance = await charge(client, gid, uid, DOUBLE_XP.price, DOUBLE_XP.key);
    const { rows } = await client.query(
      `UPDATE rank_card_prefs
       SET xp_boost_until = GREATEST(COALESCE(xp_boost_until, NOW()), NOW()) + ($3 || ' hours')::interval,
           updated_at=NOW()
       WHERE guild_id=$1 AND user_id=$2 RETURNING xp_boost_until`,
      [gid, uid, String(DOUBLE_XP.hours)]);
    result = { item: DOUBLE_XP, balance, xpBoostUntil: rows[0].xp_boost_until };
  });
  // الكاش بتاع levels ممكن يكون شايل «مفيش بوست» لحد 60 ثانية — صفّره عشان يشتغل فورًا
  try { require('./levels').clearXpBoostCache(gid, uid); } catch { /* levels لسه محمّلش */ }
  return result;
}

// حفظ الشارات المختارة للعرض على البطاقة (لحد 6) — التحقق من الملكية على اللي بينادي
async function setSelectedBadges(gid, uid, keys) {
  const clean = parseList(keys).slice(0, MAX_SELECTED_BADGES);
  await ensure();
  await db.q(
    `INSERT INTO rank_card_prefs(guild_id,user_id,selected_badges,updated_at) VALUES($1,$2,$3,NOW())
     ON CONFLICT (guild_id,user_id) DO UPDATE SET selected_badges=EXCLUDED.selected_badges, updated_at=NOW()`,
    [gid, String(uid), formatList(clean)]);
  return clean;
}

// آخر حركات العملات للعضو (الأحدث الأول)
async function recentLedger(gid, uid, limit = 10) {
  const n = Math.min(50, Math.max(1, Math.floor(Number(limit) || 10)));
  const { rows } = await db.q(
    'SELECT delta, reason, ref, created_at FROM guild_coin_ledger WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT $3',
    [gid, String(uid), n]);
  return rows.map((r) => ({ delta: Number(r.delta) || 0, reason: r.reason || '', ref: r.ref || null, createdAt: r.created_at }));
}

// منح ثيم هدية (Wrapped) من غير خصم — true لو جديد. مش بيغيّر الثيم المفعّل.
async function grantTheme(gid, uid, key) {
  const theme = themeByKey(key);
  if (!theme) return false;
  uid = String(uid);
  await ensure();
  let granted = false;
  await db.withTransaction(async (client) => {
    await client.query('INSERT INTO rank_card_prefs(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, uid]);
    const { rows } = await client.query(
      'SELECT owned_themes FROM rank_card_prefs WHERE guild_id=$1 AND user_id=$2 FOR UPDATE', [gid, uid]);
    const owned = parseList(rows[0]?.owned_themes);
    if (owned.includes(theme.key)) return;
    owned.push(theme.key);
    granted = true;
    await client.query(
      'UPDATE rank_card_prefs SET owned_themes=$3, updated_at=NOW() WHERE guild_id=$1 AND user_id=$2',
      [gid, uid, formatList(owned)]);
  });
  return granted;
}

module.exports = {
  THEMES, DOUBLE_XP, MAX_SELECTED_BADGES,
  themeByKey, parseList, formatList,
  ensure, getPrefsExt, buyTheme, buyDoubleXp, setSelectedBadges, recentLedger, grantTheme,
};
