// منطق «بوابة التحقق» النقي: حساب خطة صلاحيات الرومات (تجهيز/إلغاء) من غير أي اعتماد على discord.js.
// الفكرة: العضو الجديد بياخد رتبة «غير متحقق» — التجهيز بيخلي الرتبة دي متشوفش أي روم غير روم التحقق،
// وروم التحقق نفسه بيختفي عن @everyone وبيتفتح لغير المتحققين بس. رتبة المتحقق بتاخد سماح صريح بالمشاهدة
// في الرومات اللي @everyone فيها محايد. مفيش أي تعديل على صلاحيات أي رتبة تانية (إدارة/طاقم/أعضاء).
// الدوال دي بتشتغل على تمثيل بسيط: channel = { id, type, overwrites: [{ id, type, allow, deny }] }
// و allow/deny أرقام (نصوص) bitfield — وبتطلع خطة edits + لقطة (snapshot) للتراجع الدقيق.

const VIEW = 1n << 10n;              // ViewChannel
const SEND = 1n << 11n;              // SendMessages
const HISTORY = 1n << 16n;           // ReadMessageHistory
const THREAD_TYPES = new Set([10, 11, 12]); // الثريدات ملهاش صلاحيات مستقلة (بتورث من الأب)

const clone = (arr) => (arr || []).map((o) => ({ id: String(o.id), type: Number(o.type) || 0, allow: String(o.allow ?? '0'), deny: String(o.deny ?? '0') }));

function findOw(arr, id) { return arr.find((o) => o.id === String(id)); }

function ensureOw(arr, id) {
  let o = findOw(arr, id);
  if (!o) { o = { id: String(id), type: 0, allow: '0', deny: '0' }; arr.push(o); }
  return o;
}

// عدّل بتّات صلاحية واحدة في overwrite رتبة: allowAdd/allowDel/denyAdd/denyDel (BigInt)
function bits(ow, { allowAdd = 0n, allowDel = 0n, denyAdd = 0n, denyDel = 0n } = {}) {
  let allow = BigInt(ow.allow) || 0n;
  let deny = BigInt(ow.deny) || 0n;
  allow = (allow | allowAdd) & ~allowDel;
  deny = (deny | denyAdd) & ~denyDel;
  ow.allow = allow.toString();
  ow.deny = deny.toString();
}

const sameArr = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// خطة التجهيز: بترجع { edits: [{channelId, overwrites}], snapshot: [{channelId, overwrites}], stats }
// الـ snapshot فيه الصلاحيات الأصلية للرومات اللي هتتعدل بس — «إلغاء التجهيز» بيرجعها بالحرف.
function planSetup({ channels, verifyChannelId, everyoneId, unverifiedRoleId, verifiedRoleId }) {
  const edits = [];
  const snapshot = [];
  const stats = { gated: 0, verifiedAllowed: 0, verifyFound: false };
  for (const ch of channels || []) {
    if (THREAD_TYPES.has(Number(ch.type))) continue;
    const orig = clone(ch.overwrites);
    const next = clone(ch.overwrites);
    if (String(ch.id) === String(verifyChannelId)) {
      stats.verifyFound = true;
      // روم التحقق: @everyone ميقدرش يشوفه، وغير المتحقق يقدر يشوف ويقرا ويبعت
      bits(ensureOw(next, everyoneId), { denyAdd: VIEW, allowDel: VIEW });
      bits(ensureOw(next, unverifiedRoleId), { allowAdd: VIEW | SEND | HISTORY, denyDel: VIEW | SEND | HISTORY });
    } else {
      // أي روم/كاتيجوري تاني: غير المتحقق ممنوع من المشاهدة
      bits(ensureOw(next, unverifiedRoleId), { denyAdd: VIEW, allowDel: VIEW });
      stats.gated++;
      // المتحقق: سماح صريح بالمشاهدة بس لو @everyone محايد في الروم دي (مش مسموح ولا ممنوع صراحة)
      if (verifiedRoleId) {
        const ev = findOw(next, everyoneId);
        const evAllow = ev ? BigInt(ev.allow) || 0n : 0n;
        const evDeny = ev ? BigInt(ev.deny) || 0n : 0n;
        if (!(evAllow & VIEW) && !(evDeny & VIEW)) {
          bits(ensureOw(next, verifiedRoleId), { allowAdd: VIEW, denyDel: VIEW });
          stats.verifiedAllowed++;
        }
      }
    }
    if (!sameArr(orig, next)) { edits.push({ channelId: String(ch.id), overwrites: next }); snapshot.push({ channelId: String(ch.id), overwrites: orig }); }
  }
  return { edits, snapshot, stats };
}

// خطة الإلغاء: رجّع كل روم اتعدلت لصلاحياتها الأصلية من اللقطة
function planRestore(snapshot) {
  return (snapshot || []).map((s) => ({ channelId: String(s.channelId), overwrites: clone(s.overwrites) }));
}

module.exports = { planSetup, planRestore, VIEW, SEND, HISTORY, THREAD_TYPES };
