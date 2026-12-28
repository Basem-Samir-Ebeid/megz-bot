// أخطاء تفاعل Discord العابرة: التفاعل انتهى (10062) أو الرسالة اتمسحت
// (10008) أو اتأكد قبل كده (40060) — مش أخطاء بوت، لوج محلي بس.
const TRANSIENT = new Set([10062, 10008, 40060]);
function isTransientInteractionError(e) {
  const code = Number(e?.code ?? e?.rawError?.code);
  return TRANSIENT.has(code) || /Unknown interaction|Unknown Message|already been acknowledged/i.test(String(e?.message || ''));
}
// أوامر بطيئة (قاعدة/كارت/API خارجي) لازم تتأكد فورًا قبل بوابات
// interactionCreate اللي بتقرأ من القاعدة، وإلا مهلة الـ3 ثواني بتخلص.
// القيمة: 64 = رد خاص (ephemeral) زي ما الأمر نفسه بيطلب، 0 = علني.
const DEFER_FIRST = {
  'info family': 64, 'info support': 64, 'info wiki': 0,
  family: 0, imagine: 0, ai: 0, mystats: 0, activity: 0,
  lol: 0, tracker: 0, freegames: 0,
};
function deferFlagsFor(i) {
  let sub = null;
  try { sub = i.options?.getSubcommand?.(false); } catch { /* */ }
  const key = sub ? `${i.commandName} ${sub}` : i.commandName;
  return key in DEFER_FIRST ? DEFER_FIRST[key] : (i.commandName in DEFER_FIRST ? DEFER_FIRST[i.commandName] : null);
}
// defer تاني على تفاعل متأكد أصلًا بيوقع 40060 — نخليه no-op.
function makeDeferIdempotent(i) {
  if (!i || i.__deferGuarded || typeof i.deferReply !== 'function') return i;
  const orig = i.deferReply.bind(i);
  i.deferReply = async (opts) => {
    if (i.deferred || i.replied) return null;
    try { return await orig(opts); }
    catch (e) { if (isTransientInteractionError(e)) return null; throw e; }
  };
  i.__deferGuarded = true;
  return i;
}
module.exports = { isTransientInteractionError, deferFlagsFor, makeDeferIdempotent, DEFER_FIRST };
