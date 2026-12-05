// محرك «عدم تكرار الأسئلة» المشترك لكل ألعاب الأسئلة والعبارات في قسم الألعاب.
// الفكرة (نفس نمط جدول meme_seen): كل سؤال اتسأل في سيرفر بيتسجّل في game_decks،
// والسحب بيختار عشوائيًا من اللي لسه متسألش بس — فمفيش سؤال بييجي مرتين في نفس
// السيرفر قبل ما بنك اللعبة كله يخلص. أول ما البنك يخلص، السجل بيتصفّر وتبدأ
// دورة جديدة بخلط جديد. الحالة في الداتابيز فبتعيش بعد إعادة تشغيل البوت.
const db = require('./db');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS game_decks (
        guild_id TEXT, game TEXT, item TEXT,
        PRIMARY KEY (guild_id, game, item))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// قفل تسلسلي لكل (سيرفر، لعبة) عشان سحبين في نفس اللحظة ميطلّعوش نفس السؤال
const locks = new Map();
function locked(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  next.finally(() => { if (locks.get(key) === next) locks.delete(key); }).catch(() => {});
  return next;
}

// سحب n عنصر من غير تكرار: keys = مفاتيح بنك اللعبة الحالية (نصوص فريدة لكل سؤال/عبارة).
// العناصر اللي اتسحبت بتتسجّل فورًا، والبنك لو خلص في نص السحب بيبدأ دورة جديدة
// (مع استبعاد اللي اتسحب في نفس السحبة دي عشان الجولة الواحدة مفيهاش تكرار أبدًا).
async function drawMany(guildId, game, keys, n = 1) {
  await init();
  const bank = [...new Set((keys || []).filter((k) => k !== undefined && k !== null).map(String))];
  if (!bank.length || n < 1) return [];
  return locked(`${guildId}:${game}`, async () => {
    const out = [];
    const want = Math.min(n, bank.length);
    while (out.length < want) {
      const { rows } = await db.q('SELECT item FROM game_decks WHERE guild_id=$1 AND game=$2', [guildId, game]);
      const seen = new Set(rows.map((r) => r.item));
      let rest = bank.filter((k) => !seen.has(k) && !out.includes(k));
      if (!rest.length) {
        // البنك خلص في السيرفر ده: صفّر السجل وابدأ دورة جديدة
        await db.q('DELETE FROM game_decks WHERE guild_id=$1 AND game=$2', [guildId, game]);
        rest = bank.filter((k) => !out.includes(k));
        if (!rest.length) break;
      }
      const pick = rest[Math.floor(Math.random() * rest.length)];
      await db.q('INSERT INTO game_decks(guild_id, game, item) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guildId, game, pick]);
      out.push(pick);
    }
    return out;
  });
}

async function draw(guildId, game, keys) {
  const [k] = await drawMany(guildId, game, keys, 1);
  return k;
}

module.exports = { draw, drawMany, init };
