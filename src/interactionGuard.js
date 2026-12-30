// أخطاء تفاعل Discord العابرة: التفاعل انتهى (10062) أو الرسالة اتمسحت
// (10008) أو اتأكد قبل كده (40060) — مش أخطاء بوت، لوج محلي بس.
const TRANSIENT = new Set([10062, 10008, 40060]);
function isTransientInteractionError(e) {
  const code = Number(e?.code ?? e?.rawError?.code);
  return TRANSIENT.has(code) || e?.code === 'InteractionAlreadyReplied' || /Unknown interaction|Unknown Message|already been acknowledged|already been sent or deferred|InteractionAlreadyReplied/i.test(String(e?.message || e?.code || ''));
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
// defer/reply تاني على تفاعل متأكد أصلًا بيوقع 40060/AlreadyReplied —
// خصوصًا الأوامر البطيئة اللي بنأكدها فورًا وبعدين الأمر نفسه بيرد بـreply.
// نخلي الرد idempotent: المؤجل/المردود عليه يتحول editReply، والعكس reply.
function stripFlags(opts) {
  if (!opts || typeof opts !== 'object') return opts;
  const { flags, ephemeral, ...rest } = opts;
  return rest;
}
function makeInteractionIdempotent(i) {
  if (!i || i.__interactionGuarded) return i;
  const origDefer = typeof i.deferReply === 'function' ? i.deferReply.bind(i) : null;
  const origReply = typeof i.reply === 'function' ? i.reply.bind(i) : null;
  const origEdit = typeof i.editReply === 'function' ? i.editReply.bind(i) : null;
  const origFollow = typeof i.followUp === 'function' ? i.followUp.bind(i) : null;
  if (origDefer) i.deferReply = async (opts) => {
    if (i.deferred || i.replied) return null;
    try { return await origDefer(opts); }
    catch (e) { if (isTransientInteractionError(e)) return null; throw e; }
  };
  if (origReply) i.reply = async (opts) => {
    if (i.deferred || i.replied) {
      if (!origEdit) return null;
      try { return await origEdit(stripFlags(opts)); }
      catch (e) { if (isTransientInteractionError(e)) return null; throw e; }
    }
    try { return await origReply(opts); }
    catch (e) {
      if (!isTransientInteractionError(e)) throw e;
      if (origEdit) { try { return await origEdit(stripFlags(opts)); } catch { return null; } }
      return null;
    }
  };
  if (origEdit) i.editReply = async (opts) => {
    if (!i.deferred && !i.replied && origReply) return i.reply(opts);
    try { return await origEdit(opts); }
    catch (e) { if (isTransientInteractionError(e)) return null; throw e; }
  };
  if (origFollow) i.followUp = async (opts) => {
    if (!i.deferred && !i.replied && origReply) return i.reply(opts);
    try { return await origFollow(opts); }
    catch (e) { if (isTransientInteractionError(e)) return null; throw e; }
  };
  i.__interactionGuarded = true;
  i.__deferGuarded = true;
  return i;
}
const makeDeferIdempotent = makeInteractionIdempotent;
module.exports = { isTransientInteractionError, deferFlagsFor, makeDeferIdempotent, makeInteractionIdempotent, DEFER_FIRST };
