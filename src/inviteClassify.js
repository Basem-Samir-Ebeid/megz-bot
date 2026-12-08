// تصنيف دعوات الأعضاء: regular | fake | left (+ bonus بيتخزّن منفصل من الإدارة).
// دوال نقية بالكامل — الـharness بيختبرها من غير DB ولا Discord.
//
// القواعد (قابلة للضبط من إعدادات invitetracker):
// - fake: عمر الحساب وقت الدخول أقل من fake_account_days (افتراضي 7 أيام)
// - fake: العضو خرج قبل ما يكمل fake_leave_hours ساعة من دخوله (افتراضي 24)
// - fake: زراعة إعادة الدخول — نفس العضو دخل fake_rejoin_count مرة أو أكتر خلال fake_rejoin_days (افتراضي 3 خلال 7 أيام)
// - left: خرج بعد ما عدّى حد الخروج السريع ومكانش fake لسبب تاني
// - regular: غير كده ولسه في السيرفر

const DEFAULTS = { fake_account_days: 7, fake_leave_hours: 24, fake_rejoin_count: 3, fake_rejoin_days: 7 };

function normCfg(c = {}) {
  const n = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  return {
    fake_account_days: n(c.fake_account_days, DEFAULTS.fake_account_days),
    fake_leave_hours: n(c.fake_leave_hours, DEFAULTS.fake_leave_hours),
    fake_rejoin_count: Math.max(1, n(c.fake_rejoin_count, DEFAULTS.fake_rejoin_count)),
    fake_rejoin_days: Math.max(1, n(c.fake_rejoin_days, DEFAULTS.fake_rejoin_days)),
  };
}

// تصنيف واقعة دخول واحدة.
// input: { accountAgeDays, leftAfterHours (null = لسه موجود), joinsInWindow (عدد دخولات نفس العضو في نافذة إعادة الدخول شاملة دي) }
// بيرجع { cls: 'regular'|'fake'|'left', reasons: [...] }
function classifyJoin(input = {}, c = {}) {
  const cfg = normCfg(c);
  const reasons = [];
  const age = Number(input.accountAgeDays);
  if (Number.isFinite(age) && age < cfg.fake_account_days) reasons.push('young_account');
  if (Number(input.joinsInWindow || 1) >= cfg.fake_rejoin_count) reasons.push('rejoin_farming');
  const leftH = input.leftAfterHours;
  if (leftH != null && Number.isFinite(Number(leftH))) {
    if (Number(leftH) < cfg.fake_leave_hours) reasons.push('quick_leave');
    if (reasons.length) return { cls: 'fake', reasons };
    return { cls: 'left', reasons: [] };
  }
  if (reasons.length) return { cls: 'fake', reasons };
  return { cls: 'regular', reasons: [] };
}

// تجميع تفصيلة داعي من وقائع دخوله المصنّفة + البونص الإداري.
// events: [{ cls }] — bonus: مجموع نقاط البونص من الإدارة.
function breakdown(events = [], bonus = 0) {
  const b = { regular: 0, left: 0, fake: 0, bonus: Number(bonus) || 0, total: 0 };
  for (const e of events) {
    if (e.cls === 'regular') b.regular++;
    else if (e.cls === 'left') b.left++;
    else if (e.cls === 'fake') b.fake++;
  }
  b.total = b.regular + b.left + b.fake;
  // «الحقيقي» اللي بيتصدّر بيه الليدربورد ومسابقات الدعوات = regular بس (البونص منفصل ومعلن)
  b.real = b.regular;
  return b;
}

// عدّ دعوات مسابقة في نافذة زمنية: وقائع regular بس، والدخول لازم يكون جوه [start, end)
// ولسه العضو موجود وقت العد (leftAt null أو بعد نهاية النافذة — العد بيتم وقت الإنهاء فـ left_at IS NULL عمليًا).
// events: [{ inviterId, cls, joinedAt(ms), leftAt(ms|null) }]
function countContest(events = [], startMs, endMs) {
  const by = new Map();
  for (const e of events) {
    if (!e.inviterId || e.cls !== 'regular') continue;
    if (!(e.joinedAt >= startMs && e.joinedAt < endMs)) continue;
    if (e.leftAt != null) continue; // خرج قبل نهاية المسابقة → مش حقيقي
    by.set(e.inviterId, (by.get(e.inviterId) || 0) + 1);
  }
  return [...by.entries()]
    .map(([inviterId, count]) => ({ inviterId, count }))
    .sort((a, b) => b.count - a.count || (a.inviterId < b.inviterId ? -1 : 1));
}

// CSV بسيط وآمن (هروب علامات التنصيص والفواصل)
function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(headers, rows) {
  return [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}

module.exports = { DEFAULTS, normCfg, classifyJoin, breakdown, countContest, toCsv, csvCell };
