// عدّاد انضمام تراكمي لكل سيرفر (ITEM 11): بيزيد مع كل انضمام ومش بينقص أبدًا —
// مفيش أي دالة إنقاص/تصفير هنا قصدًا، والـ SQL الوحيد هو INSERT ... +1 RETURNING.
// بيفرّق عن memberCount بتاع ديسكورد (اللي بينقص مع المغادرة): ده رقم العضو في تاريخ السيرفر.
const db = require('./db');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS guild_join_counter (guild_id TEXT PRIMARY KEY, n BIGINT DEFAULT 0)');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// بيزيد العدّاد ويرجع الرقم الجديد. ذرّي (atomic) بجملة واحدة.
async function bump(guildId) {
  await init();
  const r = await db.q(
    'INSERT INTO guild_join_counter (guild_id, n) VALUES ($1, 1) ON CONFLICT (guild_id) DO UPDATE SET n = guild_join_counter.n + 1 RETURNING n',
    [guildId]);
  return Number(r.rows[0].n);
}

// قراءة بس من غير زيادة (لعرض الرقم الحالي في الداشبورد/الأوامر).
async function peek(guildId) {
  await init();
  const r = await db.q('SELECT n FROM guild_join_counter WHERE guild_id=$1', [guildId]);
  return r.rows[0] ? Number(r.rows[0].n) : 0;
}

module.exports = { init, bump, peek };
