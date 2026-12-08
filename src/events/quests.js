// هوك عدّاد «الألعاب الملعوبة» للمهام: نفس حيلة events/coins.js — مراقبة INSERT INTO game_points
// اللي بيعمله src/commands/games.js مع كل تسجيل نقاط لعبة، ومن غير تعديل أي ملف ألعاب.
// كل INSERT = لعبة/جولة اتلعبت (مش عدد النقاط). ألعاب games2/games3 اللي بتسجل نقاطها
// بمسارات تانية مش بتتعد هنا — دي حدود موثّقة في INTEGRATION.md.
// ملف مستقل بيتحمّل تلقائيًا من index.js (module.exports = [] زي events/coins.js).
const db = require('../db');
const quests = require('../quests');

const INS = /^\s*INSERT INTO game_points\(guild_id,user_id,points\) VALUES\(\$1,\$2,\$3\) ON CONFLICT \(guild_id,user_id\) DO UPDATE SET points=game_points\.points\+EXCLUDED\.points/;

if (!db.__questsPatched) {
  db.__questsPatched = true;
  const orig = db.q;
  db.q = function (text, params) {
    const p = orig.apply(this, arguments);
    try {
      if (typeof text === 'string' && INS.test(text) && Array.isArray(params)) {
        p.then(() => quests.trackEvent(null, params[0], params[1], 'games', 1)).catch((e) => console.error('[quests:games]', e.message));
      }
    } catch { /* */ }
    return p;
  };
  quests.ensure().catch((e) => console.error('[quests] init', e.message));
}

module.exports = [];
module.exports._t = { INS };
