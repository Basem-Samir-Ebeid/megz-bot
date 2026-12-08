// 🌍 الملف العام (Global Profile) — قراءة فقط بالكامل.
// بيجمّع للعضو: ليفل + XP السيرفر الحالي (users/levels)، رصيده في السيرفر الحالي (users.balance)،
// وإجمالي سمعته العالمي (مجموع reputation_points عبر كل السيرفرات) + سمعته في السيرفر الحالي،
// وسلسلة مهامه وشراكته في السيرفر الحالي.
// ⚠️ مفيش أي دمج لاقتصادات السيرفرات: الرصيد المعروض هو رصيد السيرفر الحالي بس،
// والسمعة العالمية رقم عرضي إجمالي — مفيش تحويل ولا صرف عبر السيرفرات.
const db = require('./db');
const reputation = require('./reputation');
const quests = require('./quests');
const partner = require('./partner');

async function aggregate(deps, gid, uid) {
  const q = deps?.q || db.q;
  const { rows } = await q('SELECT * FROM users WHERE guild_id=$1 AND user_id=$2', [gid, uid]).catch(() => ({ rows: [] }));
  const u = rows[0] || null;
  const repHere = await reputation.profile(deps, gid, uid).catch(() => ({ points: 0, received: 0, given: 0, rank: null }));
  const repGlobal = await reputation.globalTotal(deps, uid).catch(() => ({ total: 0, guilds: 0 }));
  const streak = await quests.getStreak(deps, gid, uid).catch(() => 0);
  const ship = await partner.statusOf(deps, gid, uid).catch(() => ({ partner: null, since: null }));
  return {
    guildId: gid, userId: uid,
    level: Number(u?.level) || 0, xp: Number(u?.xp) || 0,
    totalXp: u?.total_xp != null ? Number(u.total_xp) : null,
    voiceLevel: Number(u?.vlevel) || 0,
    balance: Number(u?.balance) || 0, // رصيد السيرفر الحالي فقط
    repHere, repGlobal,
    questStreak: streak,
    partnerId: ship.partner, partnerSince: ship.since,
  };
}

module.exports = { aggregate };
