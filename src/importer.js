// 📥 استيراد إعدادات من بوتات تانية (JSON) — تحويل نقي قابل للاختبار.
// بيقبل أشكال شائعة (Saqr/Loritta/MEE6/Arcane/عام): أوامر مخصصة، رسالة ترحيب،
// إعدادات مستويات، كلمات ممنوعة. حدود صريحة: مفيش استيراد بيانات أعضاء (XP/رصيد)
// ولا رتب/رومات بسيرفر تاني (الـ IDs مش هتطابق) — دول بيترفضوا وبيتقالوا في التقرير.

const clamp = (n, lo, hi, dflt) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;
};
const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const pick = (obj, keys) => { for (const k of keys) if (obj && obj[k] !== undefined) return obj[k]; return undefined; };

function mapCustomCommands(raw, skipped) {
  const out = [];
  let list = pick(raw, ['customCommands', 'custom_commands', 'commands', 'customcmds']);
  if (list && !Array.isArray(list) && Array.isArray(list.commands)) list = list.commands;
  if (list && !Array.isArray(list) && typeof list === 'object') {
    list = Object.entries(list).map(([name, v]) => (typeof v === 'string' ? { name, response: v } : { name, ...(v || {}) }));
  }
  if (!Array.isArray(list)) return out;
  for (const c of list.slice(0, 100)) {
    const name = str(pick(c, ['name', 'trigger', 'command']), 32)?.toLowerCase().replace(/^[!/.]+/, '');
    const response = str(pick(c, ['response', 'reply', 'content', 'message', 'text']), 2000);
    if (!name || !/^[\p{L}\p{N}_-]+$/u.test(name) || !response) { skipped.push(`أمر مخصص غير صالح: ${name || '؟'}`); continue; }
    if (out.length >= 50) { skipped.push('أوامر مخصصة فوق حد 50'); break; }
    if (!out.some((x) => x.name === name)) out.push({ name, response });
  }
  return out;
}

function mapImport(raw) {
  const skipped = [];
  const result = { customcmds: [], welcome: {}, levels: {}, bannedWords: [], skipped };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...result, error: 'الملف مش JSON إعدادات صالح (لازم يكون object).' };
  }
  const root = raw.settings && typeof raw.settings === 'object' ? { ...raw, ...raw.settings } : raw;

  result.customcmds = mapCustomCommands(root, skipped);

  const w = pick(root, ['welcome', 'welcomer', 'greeting']) || {};
  const wMsg = str(pick(w, ['message', 'welcome_msg', 'welcomeMessage', 'text']) ?? pick(root, ['welcome_message', 'welcomeMessage']), 1000);
  if (wMsg) result.welcome.welcome_msg = wMsg;
  const wDm = str(pick(w, ['dm_message', 'dmMessage', 'dm']), 1000);
  if (wDm) { result.welcome.dm_message = wDm; result.welcome.dm_enabled = true; }
  if (pick(w, ['channel', 'channel_id', 'channelId'])) skipped.push('روم الترحيب: الـ ID من سيرفر تاني، ظبطه من الداشبورد');

  const lv = pick(root, ['levels', 'leveling', 'xp']) || {};
  const xpMin = pick(lv, ['xp_min', 'minXp', 'xpMin', 'min_xp']);
  const xpMax = pick(lv, ['xp_max', 'maxXp', 'xpMax', 'max_xp']);
  if (xpMin !== undefined) result.levels.xp_min = clamp(xpMin, 1, 500, 15);
  if (xpMax !== undefined) result.levels.xp_max = clamp(xpMax, result.levels.xp_min || 1, 1000, 25);
  const announce = pick(lv, ['announce', 'levelUpMessage', 'announceLevelUp']);
  if (typeof announce === 'boolean') result.levels.announce = announce;
  if (pick(lv, ['rewards', 'roleRewards', 'levelRoles'])) skipped.push('مكافآت رتب المستويات: الـ IDs من سيرفر تاني، ظبطها من الداشبورد');

  const am = pick(root, ['automod', 'moderation', 'filter']) || {};
  let words = pick(am, ['bannedWords', 'banned_words', 'words', 'blacklist']) ?? pick(root, ['bannedWords', 'automod_words']);
  if (typeof words === 'string') words = words.split(/[,،\n]/);
  if (Array.isArray(words)) {
    result.bannedWords = [...new Set(words.map((x) => str(x, 60)).filter(Boolean))].slice(0, 200);
  }

  if (pick(root, ['members', 'users', 'balances', 'xpData'])) skipped.push('بيانات الأعضاء (XP/رصيد): مش بتتستورد — الإعدادات بس');
  const total = result.customcmds.length + Object.keys(result.welcome).length
    + Object.keys(result.levels).length + result.bannedWords.length;
  if (!total) result.error = 'ملقيتش أي إعدادات معروفة في الملف (أوامر مخصصة/ترحيب/مستويات/كلمات ممنوعة).';
  return result;
}

module.exports = { mapImport };
