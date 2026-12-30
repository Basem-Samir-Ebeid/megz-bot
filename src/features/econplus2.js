// اقتصاد العملات — العمق الثاني (نمط UnbelievaBoat): فلوس شات + دخل رتب دوري +
// مضاعفات فلوس حسب الرتبة + حيوانات أليفة بمزايا وسباقات.
// كل حاجة مقفولة/فاضية افتراضيًا ما عدا الحيوانات (تبنّي بعملات، من غير توليد فلوس من العدم
// غير جوائز سباق صغيرة بسقف). الإعدادات من خدمة economy في الداشبورد.
const db = require('../db');
const cfg = require('../config');
const econ = require('./econitems');

cfg.DEFAULTS.economy = {
  ...(cfg.DEFAULTS.economy || {}),
  // فلوس الشات: عملات على الرسائل بكولداون وسقف يومي (مقفولة افتراضيًا)
  chat_money_enabled: false, chat_money_min: 1, chat_money_max: 5,
  chat_money_cooldown_seconds: 60, chat_money_daily_cap: 200, chat_money_min_length: 3,
  chat_money_ignore_channels: [], chat_money_ignore_roles: [],
  // دخل الرتب: قايمة [{role, amount, period_hours}] — فاضية = مقفول
  role_income: [],
  // مضاعفات الفلوس: قايمة [{role, mult}] — بتتطبق على فلوس الشات ودخل الرتب (الأعلى، سقف ×5)
  money_multipliers: [],
  // أصناف مخصصة من الداشبورد (بتتمزامن في econitems.syncCustomItems)
  custom_items: [],
  // الحيوانات
  pets_enabled: true, pet_adopt_cost: 500, pet_feed_cost: 20, pet_train_cost: 100,
  pet_race_entry: 50, pet_race_cooldown_minutes: 30,
};

const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      await econ.ensure();
      await db.q(`CREATE TABLE IF NOT EXISTS econ_chat_money (
        guild_id TEXT, user_id TEXT, day DATE, amount INTEGER DEFAULT 0, msgs INTEGER DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, day))`);
      await db.q(`CREATE TABLE IF NOT EXISTS econ_role_income (
        guild_id TEXT, user_id TEXT, role_id TEXT, last_at TIMESTAMPTZ,
        PRIMARY KEY (guild_id, user_id, role_id))`);
      await db.q(`CREATE TABLE IF NOT EXISTS econ_pets (
        guild_id TEXT, user_id TEXT, name TEXT, species TEXT DEFAULT 'cat',
        level INTEGER DEFAULT 1, xp INTEGER DEFAULT 0, hunger INTEGER DEFAULT 100,
        wins INTEGER DEFAULT 0, races INTEGER DEFAULT 0,
        last_fed TIMESTAMPTZ DEFAULT NOW(), last_train TIMESTAMPTZ, last_race TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// مضاعف الفلوس من رتب العضو (الأعلى يكسب، سقف ×5) + علاوة الحيوان الصغيرة
function moneyMult(ec, member) {
  let mult = 1;
  for (const m of ec.money_multipliers || []) {
    if (m?.role && member?.roles?.cache?.has(m.role)) mult = Math.max(mult, Number(m.mult) || 1);
  }
  return clamp(mult, 1, 5);
}
const petBonusPct = (pet) => (pet && pet.hunger > 0 ? Math.min(10, Number(pet.level) || 1) : 0); // +1% لكل مستوى، سقف 10%
const applyBonus = (amt, mult, pet) => Math.max(0, Math.floor(amt * mult * (1 + petBonusPct(pet) / 100)));

// ===== الحيوانات =====
const SPECIES = {
  cat: { emoji: '🐱', label: 'قطة', speed: 6, luck: 5 },
  dog: { emoji: '🐶', label: 'كلب', speed: 7, luck: 4 },
  rabbit: { emoji: '🐰', label: 'أرنب', speed: 9, luck: 3 },
  turtle: { emoji: '🐢', label: 'سلحفاة', speed: 3, luck: 8 },
  fox: { emoji: '🦊', label: 'ثعلب', speed: 8, luck: 6 },
  owl: { emoji: '🦉', label: 'بومة', speed: 5, luck: 7 },
};

// الجوع بينقص مع الوقت (نقطة كل ساعة من آخر إطعام) — بيتحسب عند القراءة
function withHunger(pet) {
  if (!pet) return null;
  const hours = pet.last_fed ? (Date.now() - new Date(pet.last_fed).getTime()) / 36e5 : 0;
  return { ...pet, hunger: clamp(Math.round((Number(pet.hunger) || 0) - hours), 0, 100) };
}
async function getPet(gid, uid) {
  await ensure();
  const { rows: [pet] } = await db.q('SELECT * FROM econ_pets WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  return withHunger(pet || null);
}
const petXpNeed = (level) => 50 * level;

async function adoptPet(gid, uid, name, species) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  if (ec.pets_enabled === false) throw new Error('الحيوانات مقفولة في السيرفر ده.');
  if (!SPECIES[species]) throw new Error('نوع الحيوان ده مش متاح.');
  const clean = String(name || '').trim().slice(0, 24);
  if (!clean) throw new Error('اكتب اسم للحيوان.');
  if (await getPet(gid, uid)) throw new Error('عندك حيوان بالفعل — شوفه بـ `/eco pet status` أو سيّبه بـ `/eco pet release`.');
  const cost = Math.max(0, Math.floor(Number(ec.pet_adopt_cost) || 0));
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    if (cost > 0) {
      const r = await client.query('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, cost]);
      if (!r.rowCount) throw new Error(`رصيدك مش كفاية: التبني بـ ${cost.toLocaleString()} عملة.`);
      await client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, -cost, 'pet_adopt', species]);
    }
    const { rows: [pet] } = await client.query(
      'INSERT INTO econ_pets(guild_id,user_id,name,species) VALUES($1,$2,$3,$4) ON CONFLICT (guild_id,user_id) DO NOTHING RETURNING *',
      [gid, uid, clean, species]);
    if (!pet) throw new Error('عندك حيوان بالفعل.');
    return { pet: withHunger(pet), cost };
  });
}

async function feedPet(gid, uid) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  const pet = await getPet(gid, uid);
  if (!pet) throw new Error('معندكش حيوان — تبنّى واحد بـ `/eco pet adopt`.');
  if (pet.hunger >= 100) throw new Error(`**${pet.name}** شبعان على الآخر 😋`);
  const cost = Math.max(0, Math.floor(Number(ec.pet_feed_cost) || 0));
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    if (cost > 0) {
      const r = await client.query('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, cost]);
      if (!r.rowCount) throw new Error(`رصيدك مش كفاية: الأكل بـ ${cost.toLocaleString()} عملة.`);
      await client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason) VALUES($1,$2,$3,$4)', [gid, uid, -cost, 'pet_feed']);
    }
    const hunger = clamp(pet.hunger + 40, 0, 100);
    await client.query('UPDATE econ_pets SET hunger=$3, last_fed=NOW() WHERE guild_id=$1 AND user_id=$2', [gid, uid, hunger]);
    return { pet: { ...pet, hunger }, cost };
  });
}

async function trainPet(gid, uid) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  const pet = await getPet(gid, uid);
  if (!pet) throw new Error('معندكش حيوان — تبنّى واحد بـ `/eco pet adopt`.');
  if (pet.hunger < 20) throw new Error(`**${pet.name}** جعان قوي للتدريب — أكّله الأول بـ \`/eco pet feed\`.`);
  if (pet.last_train && Date.now() - new Date(pet.last_train).getTime() < 36e5)
    throw new Error('التدريب مرة كل ساعة — حيوانك محتاج يريّح شوية.');
  const cost = Math.max(0, Math.floor(Number(ec.pet_train_cost) || 0));
  await db.getUser(gid, uid);
  return db.withTransaction(async (client) => {
    if (cost > 0) {
      const r = await client.query('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, cost]);
      if (!r.rowCount) throw new Error(`رصيدك مش كفاية: التدريب بـ ${cost.toLocaleString()} عملة.`);
      await client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason) VALUES($1,$2,$3,$4)', [gid, uid, -cost, 'pet_train']);
    }
    let xp = (Number(pet.xp) || 0) + rand(15, 30);
    let level = Number(pet.level) || 1;
    let leveled = false;
    while (xp >= petXpNeed(level) && level < 50) { xp -= petXpNeed(level); level++; leveled = true; }
    const hunger = clamp(pet.hunger - 15, 0, 100);
    await client.query('UPDATE econ_pets SET xp=$3, level=$4, hunger=$5, last_fed=NOW(), last_train=NOW() WHERE guild_id=$1 AND user_id=$2',
      [gid, uid, xp, level, hunger]);
    return { pet: { ...pet, xp, level, hunger }, cost, leveled };
  });
}

async function releasePet(gid, uid) {
  await ensure();
  const pet = await getPet(gid, uid);
  if (!pet) throw new Error('معندكش حيوان أصلًا.');
  await db.q('DELETE FROM econ_pets WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  return pet;
}

function raceScore(pet) {
  const sp = SPECIES[pet.species] || SPECIES.cat;
  const hungerFactor = 0.6 + (clamp(pet.hunger, 0, 100) / 100) * 0.4;
  return (sp.speed * 10 + (Number(pet.level) || 1) * 3 + Math.random() * sp.luck * 6) * hungerFactor;
}

// سباق: ضد حيوان عضو تاني (من غير ما يتخصم منه حاجة) أو ضد منافسين وهميين.
// رسم الدخول من المتسابق بس؛ الفوز = ضعف الرسم + علاوة مستوى صغيرة بسقف.
async function racePet(gid, uid, opponentId = null) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  if (ec.pets_enabled === false) throw new Error('الحيوانات مقفولة في السيرفر ده.');
  const pet = await getPet(gid, uid);
  if (!pet) throw new Error('معندكش حيوان — تبنّى واحد بـ `/eco pet adopt`.');
  if (pet.hunger < 10) throw new Error(`**${pet.name}** جعان ومش قادر يجري — أكّله الأول.`);
  const cdMin = Math.max(0, Number(ec.pet_race_cooldown_minutes) || 0);
  if (cdMin > 0 && pet.last_race) {
    const wait = cdMin * 60000 - (Date.now() - new Date(pet.last_race).getTime());
    if (wait > 0) return { ok: false, wait };
  }
  let rival = null;
  if (opponentId && opponentId !== uid) {
    rival = await getPet(gid, opponentId);
    if (!rival) throw new Error('العضو ده معندوش حيوان يسبّق بيه.');
  }
  const entry = Math.max(0, Math.floor(Number(ec.pet_race_entry) || 0));
  await db.getUser(gid, uid);
  const myScore = raceScore(pet);
  const rivalScore = rival ? raceScore(rival) : raceScore({ species: 'dog', level: Math.max(1, pet.level + rand(-1, 1)), hunger: 80 });
  const won = myScore >= rivalScore;
  const prize = won ? entry * 2 + Math.min(100, (Number(pet.level) || 1) * 5) : 0;
  await db.withTransaction(async (client) => {
    if (entry > 0) {
      const r = await client.query('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [gid, uid, entry]);
      if (!r.rowCount) throw new Error(`رصيدك مش كفاية: رسم السباق ${entry.toLocaleString()} عملة.`);
      await client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason) VALUES($1,$2,$3,$4)', [gid, uid, -entry, 'pet_race_entry']);
    }
    await client.query('UPDATE econ_pets SET races=races+1, wins=wins+$3, hunger=GREATEST(0,hunger-10), last_race=NOW() WHERE guild_id=$1 AND user_id=$2',
      [gid, uid, won ? 1 : 0]);
    if (prize > 0) await econ.credit(gid, uid, prize, 'pet_race_prize', null, client);
  });
  return { ok: true, won, prize, entry, pet, rival, myScore: Math.round(myScore), rivalScore: Math.round(rivalScore) };
}

// ===== فلوس الشات (بتتنادى من حدث الرسائل بعد فحوص الخدمة/القناة) =====
const chatCd = new Map();
const lastContent = new Map();
async function chatMoney(msg, ec) {
  const gid = msg.guild.id, uid = msg.author.id;
  const content = String(msg.content || '').trim();
  if (content.length < Math.max(0, Number(ec.chat_money_min_length) || 0)) return null;
  if (/^[!/]/.test(content)) return null; // أوامر بريفكس/سلاش مكتوبة يدويًا مش شات
  const key = `${gid}:${uid}`;
  if (lastContent.get(key) === content.toLowerCase()) return null; // تكرار نفس الرسالة = سبام
  const cdMs = Math.max(5, Number(ec.chat_money_cooldown_seconds) || 60) * 1000;
  if ((chatCd.get(key) || 0) > Date.now()) return null;
  await ensure();
  const pet = await getPet(gid, uid).catch(() => null);
  const base = rand(Math.max(0, Number(ec.chat_money_min) || 0), Math.max(Number(ec.chat_money_min) || 0, Number(ec.chat_money_max) || 0));
  const amt = applyBonus(base, moneyMult(ec, msg.member), pet);
  if (amt <= 0) return null;
  const cap = Math.max(0, Number(ec.chat_money_daily_cap) || 0);
  await db.getUser(gid, uid);
  // حجز السقف اليومي ذريًا: الصف بيزيد بس لو لسه تحت السقف
  const day = "(now() AT TIME ZONE 'Africa/Cairo')::date";
  await db.q(`INSERT INTO econ_chat_money(guild_id,user_id,day) VALUES($1,$2,${day}) ON CONFLICT DO NOTHING`, [gid, uid]);
  const r = await db.q(
    `UPDATE econ_chat_money SET amount=amount+$3, msgs=msgs+1
     WHERE guild_id=$1 AND user_id=$2 AND day=${day} AND ($4=0 OR amount+$3<=$4) RETURNING amount`,
    [gid, uid, amt, cap]);
  if (!r.rowCount) return null; // وصل للسقف اليومي
  chatCd.set(key, Date.now() + cdMs);
  lastContent.set(key, content.toLowerCase());
  await econ.credit(gid, uid, amt, 'chat_money', null);
  return { amount: amt, pet };
}

// ===== دخل الرتب الدوري (سويبر كل ١٠ دقايق من حدث الجاهزية) =====
async function roleIncomeSweep(client) {
  await ensure();
  for (const guild of client.guilds.cache.values()) {
    try {
      const ec = await cfg.get(guild.id, 'economy');
      const rules = (Array.isArray(ec.role_income) ? ec.role_income : [])
        .filter((r) => r?.role && Number(r.amount) > 0 && guild.roles.cache.has(r.role))
        .slice(0, 25);
      if (!rules.length) continue;
      for (const rule of rules) {
        const role = guild.roles.cache.get(rule.role);
        const periodMs = clamp(Number(rule.period_hours) || 24, 1, 24 * 30) * 36e5;
        let paid = 0;
        for (const member of role.members.values()) {
          if (member.user.bot || paid >= 200) continue;
          const { rows: [prev] } = await db.q(
            'SELECT last_at FROM econ_role_income WHERE guild_id=$1 AND user_id=$2 AND role_id=$3',
            [guild.id, member.id, rule.role]);
          if (prev?.last_at && Date.now() - new Date(prev.last_at).getTime() < periodMs) continue;
          // أول مرة العضو يظهر بالرتبة: بنسجّل الوقت من غير دفع (الدفع بعد فترة كاملة)
          await db.q(`INSERT INTO econ_role_income(guild_id,user_id,role_id,last_at) VALUES($1,$2,$3,NOW())
            ON CONFLICT (guild_id,user_id,role_id) DO UPDATE SET last_at=NOW()`, [guild.id, member.id, rule.role]);
          if (!prev) continue;
          const pet = await getPet(guild.id, member.id).catch(() => null);
          const amt = applyBonus(Math.floor(Number(rule.amount)), moneyMult(ec, member), pet);
          if (amt <= 0) continue;
          await db.getUser(guild.id, member.id);
          await econ.credit(guild.id, member.id, amt, 'role_income', rule.role);
          paid++;
        }
      }
    } catch (e) { console.error('[econplus2] role income', guild.id, e.message); }
  }
}

async function incomeStatus(gid, member) {
  await ensure();
  const ec = await cfg.get(gid, 'economy');
  const rules = (Array.isArray(ec.role_income) ? ec.role_income : []).filter((r) => r?.role && Number(r.amount) > 0);
  const mine = [];
  for (const rule of rules) {
    if (!member.roles.cache.has(rule.role)) continue;
    const { rows: [prev] } = await db.q(
      'SELECT last_at FROM econ_role_income WHERE guild_id=$1 AND user_id=$2 AND role_id=$3', [gid, member.id, rule.role]);
    const periodMs = clamp(Number(rule.period_hours) || 24, 1, 24 * 30) * 36e5;
    const nextAt = prev?.last_at ? new Date(prev.last_at).getTime() + periodMs : Date.now() + periodMs;
    mine.push({ role: rule.role, amount: applyBonus(Math.floor(Number(rule.amount)), moneyMult(ec, member), await getPet(gid, member.id).catch(() => null)), period_hours: clamp(Number(rule.period_hours) || 24, 1, 720), nextAt });
  }
  return { rules, mine, mult: moneyMult(ec, member), ec };
}

function init() {
  ensure().catch((e) => console.error('[econplus2] ensure', e.message));
}

module.exports = {
  init, ensure, SPECIES, moneyMult, petBonusPct, getPet, adoptPet, feedPet, trainPet,
  releasePet, racePet, petXpNeed, chatMoney, roleIncomeSweep, incomeStatus,
};
