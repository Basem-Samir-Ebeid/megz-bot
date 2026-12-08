// ============================================================
// أسماء بديلة للأوامر (Command Aliases) — عن طريق مسار الرسائل
// ------------------------------------------------------------
// ليه مش Slash؟ أسماء الأوامر الـ slash بتتثبّت وقت التسجيل في
// Discord API ومفيش alias رسمي — فالبديل الواقعي هو مسار البريفكس
// الموجود أصلًا (customCmds): بتعرّف في إعدادات خدمة customcmds
// قايمة aliases: [{alias:'ختمة', command:'khatma'}] — ولما عضو
// يكتب «!ختمة أي كلام» البوت بيحوّلها داخليًا لـ «!khatma أي كلام»
// ويسلّمها لـ customCmds.handle زي ما هي.
// التوصيل: سطر واحد في events/messageCreate.js قبل customCmds —
// النص الدقيق في INTEGRATION.md. من غير التوصيل الموديول ده نايم
// ومفيش أي سلوك بيتغير.
// ============================================================
'use strict';

// ---------- منطق نقي ----------
// بيبني خريطة alias -> command من إعدادات customcmds (بيتجاهل الفاسد/المكرر)
// تنضيف اسم: شيل أي رموز قيادية بس (مش \W — دي بتمسح الحروف العربية أصلًا)
const cleanName = (v) => String(v || '').trim().toLowerCase().replace(/^[^\p{L}\p{N}]+/u, '');

function buildAliasMap(c) {
  const map = new Map();
  for (const a of (c && c.aliases) || []) {
    if (!a || typeof a !== 'object') continue;
    const alias = cleanName(a.alias);
    const command = cleanName(a.command);
    if (!alias || !command || alias === command || map.has(alias)) continue;
    map.set(alias, command);
  }
  return map;
}

// بيحل محتوى رسالة: لو بيبدأ بالبريفكس وأول كلمة alias معروف،
// بيرجع النص المُعاد كتابته (بالبريفكس + اسم الأمر الحقيقي + باقي النص)،
// وإلا null. الحلقة ممنوعة: alias لازم يشاور لأمر حقيقي مش alias تاني
// (الخريطة بتتبني من الأوامر الحقيقية وقت الاستخدام في handle).
function resolveAlias(content, prefix, map) {
  const p = String(prefix || '!').trim() || '!';
  const text = String(content || '');
  if (!text.startsWith(p) || !map || !map.size) return null;
  const after = text.slice(p.length).trimStart();
  const m = /^(\S+)([\s\S]*)$/.exec(after);
  if (!m) return null;
  const target = map.get(m[1].toLowerCase());
  if (!target) return null;
  return p + target + (m[2] || '');
}

// ---------- التنفيذ ----------
async function handle(msg) {
  const cfg = require('./config');
  const customCmds = require('./customCmds');
  const c = await cfg.get(msg.guild.id, 'customcmds').catch(() => null);
  if (!c || !Array.isArray(c.aliases) || !c.aliases.length) return false;
  // الأهداف الصالحة = أسماء الأوامر المخصصة الحقيقية بس (منع الحلقات)
  const real = new Set((c.commands || []).map((x) => cleanName(x.name)).filter(Boolean));
  const map = buildAliasMap(c);
  for (const [a, t] of map) if (!real.has(t) || map.has(t)) map.delete(a);
  const rewritten = resolveAlias(msg.content, c.prefix, map);
  if (!rewritten || rewritten === msg.content) return false;
  const original = msg.content;
  msg.content = rewritten;
  try { return await customCmds.handle(msg); }
  finally { msg.content = original; }
}

module.exports = { buildAliasMap, resolveAlias, handle, cleanName };
