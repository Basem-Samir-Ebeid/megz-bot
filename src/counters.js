// محرك العدادات العامة (خدمة stats): بيحوّل أسماء رومات لأرقام حية من قوالب حرة.
// التعريف: { type, channel_id, template, role_id?, goal?, of?, timezone?, enabled? }
// القائمة بتتخزن في إعداد خدمة stats (المفتاح counters) — نفس نمط autoreply.rules و tempvoice.hubs —
// وحالة التشغيل (آخر اسم/آخر إعادة تسمية/تعطيل تلقائي) في جدول counter_state (بيتخلق هنا lazy).
// التوافق الخلفي: members_channel/bots_channel/voice_channel القديمة بتتحول داخليًا لتعريفات بنفس
// القوالب القديمة بالحرف، فأي سيرفر مظبطها من قبل بيكمل يشتغل (وجوب jobs.statsJob القديم بيكتب نفس
// الأسماء بالظبط، فمفيش تعارض: المحرك بيتخطى أي اسم متطابق أصلًا).
const db = require('./db');
const cfg = require('./config');
const access = require('./access');

const TYPES = ['members', 'humans', 'bots', 'online', 'idle', 'dnd', 'offline', 'voice', 'boosters', 'boosts', 'role', 'channels', 'goal', 'date'];
const TYPE_LABELS = {
  members: '👥 كل الأعضاء', humans: '🙋 البشر بس', bots: '🤖 البوتات',
  online: '🟢 المتصلين', idle: '🌙 الخاملين', dnd: '⛔ عدم الإزعاج', offline: '⚫ غير المتصلين',
  voice: '🔊 في الصوت', boosters: '🚀 الداعمين (بوسترز)', boosts: '💎 عدد البوستات',
  role: '🎭 أعضاء رتبة', channels: '📺 عدد الرومات', goal: '🎯 هدف', date: '📅 التاريخ/الوقت',
};
// الافتراضي إنجليزي زي أسماء رومات أغلب السيرفرات؛ والقالب اللي المستخدم كاتبه
// في الداشبورد/الأمر بيكسب دايمًا. ومن غير قالب بنحافظ على اسم الروم الحالي نفسه
// (إنجليزي أو عربي) ونبدّل الرقم بس — ما نفرضش لغة على حد.
const DEFAULT_TEMPLATES = {
  members: '👥 Members: {count}', humans: '🙋 Humans: {count}', bots: '🤖 Bots: {count}',
  online: '🟢 Online: {count}', idle: '🌙 Idle: {count}', dnd: '⛔ DND: {count}', offline: '⚫ Offline: {count}',
  voice: '🔊 Voice: {count}', boosters: '🚀 Boosters: {count}', boosts: '💎 Boosts: {count}',
  role: '🎭 Role Members: {count}', channels: '📺 Channels: {count}',
  goal: '🎯 Goal: {count}/{goal}', date: '📅 {date}',
};
// القديم من غير قالب: الاسم الحالي للروم هو القالب (نبدّل الرقم بس)
const LEGACY = [
  ['members_channel', 'members', null],
  ['bots_channel', 'bots', null],
  ['voice_channel', 'voice', null],
];
// الأنواع اللي محتاجة كاش الأعضاء الكامل
const MEMBER_TYPES = new Set(['humans', 'bots', 'online', 'idle', 'dnd', 'offline', 'boosters', 'role']);
const PRESENCE_TYPES = new Set(['online', 'idle', 'dnd', 'offline']);

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS counter_state (
        guild_id TEXT, channel_id TEXT, last_name TEXT, last_rename_at TIMESTAMPTZ,
        def_hash TEXT, disabled BOOLEAN DEFAULT FALSE, disabled_reason TEXT,
        PRIMARY KEY (guild_id, channel_id))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// ---------- التعريفات ----------
function normalizeDef(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '');
  if (!TYPES.includes(type)) return null;
  const channel_id = raw.channel_id ? String(raw.channel_id) : null;
  if (!channel_id) return null;
  const def = {
    id: raw.id ? String(raw.id) : `c${idx}`,
    type, channel_id,
    template: raw.template ? String(raw.template).slice(0, 100) : null,
    role_id: raw.role_id ? String(raw.role_id) : null,
    goal: Number(raw.goal) > 0 ? Math.floor(Number(raw.goal)) : null,
    of: TYPES.includes(raw.of) && raw.of !== 'goal' && raw.of !== 'date' ? raw.of : 'members',
    timezone: raw.timezone ? String(raw.timezone) : null,
    enabled: raw.enabled !== false,
    legacy: !!raw.legacy,
  };
  if (def.type === 'role' && !def.role_id) return null;
  if (def.type === 'goal' && !def.goal) return null;
  return def;
}

function buildDefinitions(s) {
  const out = [];
  const seen = new Set();
  (Array.isArray(s?.counters) ? s.counters : []).forEach((raw, i) => {
    const d = normalizeDef(raw, i);
    if (d && d.enabled && !seen.has(d.channel_id)) { out.push(d); seen.add(d.channel_id); }
  });
  // القديم بيشتغل بس لو نفس الروم مش متعرفة في القائمة الجديدة (الجديد يكسب)
  for (const [key, type, template] of LEGACY) {
    const cid = s?.[key] ? String(s[key]) : null;
    if (cid && !seen.has(cid)) { out.push(normalizeDef({ type, channel_id: cid, template, legacy: true }, out.length)); seen.add(cid); }
  }
  return out;
}

const defHash = (def) => JSON.stringify([def.type, def.channel_id, def.template, def.role_id, def.goal, def.of, def.timezone]);

function needsMembers(def) {
  return MEMBER_TYPES.has(def.type) || (def.type === 'goal' && MEMBER_TYPES.has(def.of));
}

// ---------- الحساب ----------
function countWhere(coll, fn) { let n = 0; for (const v of coll.values()) if (fn(v)) n++; return n; }

function presenceStatus(m) { return m?.presence?.status || 'offline'; } // من غير intent الحضور: اللي ملوش presence بيتحسب offline (موثق في الـ snippet)

function baseCount(guild, type, def) {
  const members = guild.members?.cache;
  switch (type) {
    case 'members': return guild.memberCount ?? (members ? members.size : 0);
    case 'humans': return members ? countWhere(members, (m) => !m.user?.bot) : 0;
    case 'bots': return members ? countWhere(members, (m) => !!m.user?.bot) : 0;
    case 'online': case 'idle': case 'dnd': case 'offline':
      return members ? countWhere(members, (m) => !m.user?.bot && presenceStatus(m) === type) : 0;
    case 'voice': // زي القديم بالظبط: اللي في الصوت من غير البوتات
      return guild.voiceStates?.cache ? countWhere(guild.voiceStates.cache, (v) => !!v.channelId && !v.member?.user?.bot) : 0;
    case 'boosters': return members ? countWhere(members, (m) => !!m.premiumSince) : 0;
    case 'boosts': return guild.premiumSubscriptionCount || 0;
    case 'role': {
      const role = guild.roles?.cache?.get(def.role_id);
      if (!role) return null; // إشارة تعطيل
      if (role.members && typeof role.members.size === 'number') return role.members.size;
      return members ? countWhere(members, (m) => !!m.roles?.cache?.has?.(def.role_id)) : 0;
    }
    case 'channels': return guild.channels?.cache ? guild.channels.cache.size : 0;
    default: return 0;
  }
}

function dateVars(tz) {
  let zone = tz || 'Africa/Cairo';
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { zone = 'Africa/Cairo'; }
  const now = new Date();
  const date = new Intl.DateTimeFormat('ar-EG', { timeZone: zone, year: 'numeric', month: 'long', day: 'numeric' }).format(now);
  const time = new Intl.DateTimeFormat('ar-EG', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: true }).format(now);
  return { date, time };
}

function computeVars(guild, def, guildTz) {
  const vars = { count: '', goal: '', remaining: '', percent: '', date: '', time: '' };
  if (def.type === 'date') { Object.assign(vars, dateVars(def.timezone || guildTz)); return vars; }
  if (def.type === 'goal') {
    const count = baseCount(guild, def.of, def) ?? 0;
    vars.count = count; vars.goal = def.goal;
    vars.remaining = Math.max(0, def.goal - count);
    vars.percent = def.goal > 0 ? Math.min(100, Math.floor((count / def.goal) * 100)) : 0;
    return vars;
  }
  const c = baseCount(guild, def.type, def);
  if (c === null) return null; // رتبة/مصدر اختفى
  vars.count = c;
  return vars;
}

// ديسكورد بيحدد اتجاه اسم الروم من أول حرف قوي: قالب «👥 الأعضاء: 35» أوله عربي
// فيتعرض RTL كله (الإيموجي يمين والرقم شمال) وبيبان متلخبط في قائمة الرومات.
// الحل: عزل كل مقطع عربي بـ FSI/PDI وتثبيت بداية الاسم LTR بـ LRM، فيفضل الترتيب
// البصري زي القالب: إيموجي شمال، الاسم العربي، وبعده الرقم يمين.
const LRM = '\u200E', FSI = '\u2068', PDI = '\u2069';
function fixChannelName(name) {
  const s = String(name || '');
  if (!/[\u0600-\u06FF]/.test(s) || s.includes(FSI)) return s;
  const isolated = s.replace(/[\u0600-\u06FF]+(?: [\u0600-\u06FF]+)*/g, (m) => `${FSI}${m}${PDI}`);
  return LRM + isolated;
}

// اسم الروم الحالي + رقم جديد: لو آخره رقم نبدّله، ولو مفيش رقم نزود «: الرقم»
function nameWithCount(existing, count, fallback) {
  const clean = String(existing || '').replace(/[\u200E\u2068\u2069]/g, '').trim();
  if (!clean) return fallback;
  if (/\d[\d,]*\s*$/.test(clean)) return clean.replace(/\d[\d,]*\s*$/, String(count));
  return `${clean}: ${count}`;
}

// أسماء عربية افتراضية قديمة فرضها البوت قبل كده → ترجع إنجليزي تلقائيًا
const OLD_ARABIC_DEFAULTS = {
  members: /^👥 الأعضاء: \d+$/, humans: /^🙋 البشر: \d+$/, bots: /^🤖 البوتات: \d+$/,
  online: /^🟢 المتصلين: \d+$/, idle: /^🌙 الخاملين: \d+$/, dnd: /^⛔ عدم الإزعاج: \d+$/,
  offline: /^⚫ غير المتصلين: \d+$/, voice: /^🔊 في الصوت: \d+$/,
  boosters: /^🚀 الداعمين: \d+$/, boosts: /^💎 البوستات: \d+$/,
  role: /^🎭 أعضاء الرتبة: \d+$/, channels: /^📺 الرومات: \d+$/,
};

function renderTemplate(def, vars, existingName) {
  const cleanExisting = String(existingName || '').replace(/[\u200E\u2068\u2069]/g, '').trim();
  if (!def.template && OLD_ARABIC_DEFAULTS[def.type]?.test(cleanExisting)) {
    return (DEFAULT_TEMPLATES[def.type] || '{count}').replace('{count}', String(vars.count));
  }
  if (!def.template && existingName && def.type !== 'date' && def.type !== 'goal') {
    return fixChannelName(nameWithCount(existingName, vars.count,
      (DEFAULT_TEMPLATES[def.type] || '{count}').replace('{count}', String(vars.count)))).slice(0, 100);
  }
  const tpl = def.template || DEFAULT_TEMPLATES[def.type] || '{count}';
  return fixChannelName(tpl
    .replaceAll('{count}', String(vars.count))
    .replaceAll('{goal}', String(vars.goal))
    .replaceAll('{remaining}', String(vars.remaining))
    .replaceAll('{percent}', String(vars.percent))
    .replaceAll('{date}', String(vars.date))
    .replaceAll('{time}', String(vars.time))
    .replace(/\s+/g, ' ').trim()).slice(0, 100);
}

// ---------- حالة التشغيل (DB) ----------
async function loadStates(gid) {
  const { rows } = await db.q('SELECT channel_id,last_name,last_rename_at,def_hash,disabled,disabled_reason FROM counter_state WHERE guild_id=$1', [gid]);
  return new Map(rows.map((r) => [r.channel_id, r]));
}
async function saveState(gid, channelId, st) {
  await db.q(
    `INSERT INTO counter_state(guild_id,channel_id,last_name,last_rename_at,def_hash,disabled,disabled_reason)
     VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (guild_id,channel_id) DO UPDATE SET last_name=EXCLUDED.last_name, last_rename_at=EXCLUDED.last_rename_at,
       def_hash=EXCLUDED.def_hash, disabled=EXCLUDED.disabled, disabled_reason=EXCLUDED.disabled_reason`,
    [gid, channelId, st.last_name ?? null, st.last_rename_at ?? null, st.def_hash ?? null, !!st.disabled, st.disabled_reason ?? null]);
}

// ---------- المسح ----------
const lastFetch = new Map(); // guild -> ts (تخفيف members.fetch)
const backoff = new Map();   // guild:channel -> ts (بعد 429)
async function ensureMembers(guild, needed) {
  if (!needed || !guild.members?.fetch) return;
  const total = guild.memberCount || 0;
  if (!total || guild.members.cache.size >= total) return;
  if (Date.now() - (lastFetch.get(guild.id) || 0) < 10 * 60000) return;
  lastFetch.set(guild.id, Date.now());
  await guild.members.fetch().catch(() => {});
}

async function disableCounter(gid, def, states, reason) {
  const prev = states.get(def.channel_id) || {};
  const st = { ...prev, def_hash: defHash(def), disabled: true, disabled_reason: reason };
  states.set(def.channel_id, st);
  await saveState(gid, def.channel_id, st).catch(() => {});
  console.warn(`[counters] تعطيل عدّاد في ${gid} روم ${def.channel_id} (${def.type}): ${reason}`);
}

async function sweepGuild(guild, opts = {}) {
  const s = await cfg.get(guild.id, 'stats');
  const defs = buildDefinitions(s);
  const out = { renamed: 0, skipped: 0, disabled: 0, defs: defs.length };
  if (!defs.length) return out;
  if (!(await access.ok(guild.id, 'stats').catch(() => false))) return out;
  await init();
  const states = await loadStates(guild.id);
  await ensureMembers(guild, defs.some(needsMembers));
  // حد إعادة التسمية: ديسكورد بيسمح بمرتين كل 10 دقايق للروم الواحدة → أقل فاصل آمن 5 دقايق
  const minInterval = Math.min(60, Math.max(5, Number(s.min_interval_minutes) || 5)) * 60000;
  const maxRenames = Math.max(1, Number(s.max_renames_per_sweep) || 10);
  const now = Date.now();

  for (const def of defs) {
    const hash = defHash(def);
    let st = states.get(def.channel_id) || {};
    // لو التعريف اتغير (من الداشبورد/الأمر) بنلغي التعطيل التلقائي القديم ونحاول من جديد
    if (st.def_hash && st.def_hash !== hash && st.disabled) st = { ...st, disabled: false, disabled_reason: null };
    if (st.disabled) { out.skipped++; continue; }

    const ch = guild.channels?.cache?.get(def.channel_id);
    if (!ch) { await disableCounter(guild.id, def, states, 'الروم اتمسحت أو البوت مش شايفها'); out.disabled++; continue; }
    if (def.type === 'role' && !guild.roles?.cache?.get(def.role_id)) { await disableCounter(guild.id, def, states, 'الرتبة اتمسحت'); out.disabled++; continue; }

    const vars = computeVars(guild, def, s.timezone);
    if (!vars) { await disableCounter(guild.id, def, states, 'مصدر العدد اختفى'); out.disabled++; continue; }
    const name = renderTemplate(def, vars, ch.name);
    if (!name) { out.skipped++; continue; }
    if (ch.name === name) {
      if (st.last_name !== name || st.def_hash !== hash) { st = { ...st, last_name: name, def_hash: hash }; states.set(def.channel_id, st); await saveState(guild.id, def.channel_id, st).catch(() => {}); }
      out.skipped++; continue;
    }
    // حدود المعدل: لكل روم على حدة + دفعة لكل مسحة + باك أوف بعد 429
    const lastAt = st.last_rename_at ? new Date(st.last_rename_at).getTime() : 0;
    if (!opts.force && now - lastAt < minInterval) { out.skipped++; continue; }
    if (!opts.force && now < (backoff.get(`${guild.id}:${def.channel_id}`) || 0)) { out.skipped++; continue; }
    if (out.renamed >= maxRenames) { out.skipped++; continue; }
    try {
      await ch.setName(name, 'M̷e̷G̷z̷: عدّاد إحصائيات');
      st = { ...st, last_name: name, last_rename_at: new Date(now).toISOString(), def_hash: hash, disabled: false, disabled_reason: null };
      states.set(def.channel_id, st);
      await saveState(guild.id, def.channel_id, st).catch(() => {});
      out.renamed++;
    } catch (e) {
      if (e?.code === 10003 || e?.code === 10008) { await disableCounter(guild.id, def, states, 'الروم اتمسحت'); out.disabled++; continue; }
      const retry = Number(e?.retry_after || e?.data?.retry_after) || 0;
      if (e?.status === 429 || e?.code === 429 || retry > 0) backoff.set(`${guild.id}:${def.channel_id}`, now + Math.max(retry * 1000, 10 * 60000));
      console.error('[counters] rename', guild.id, def.channel_id, e.message);
      out.skipped++;
    }
  }
  return out;
}

async function sweep(client) {
  for (const g of client.guilds.cache.values()) {
    await sweepGuild(g).catch((e) => (db.isTransientDbError(e) ? console.warn : console.error)('[counters]', g.id, e.message));
  }
}

let started = false;
function start(client) {
  if (started) return; started = true;
  const run = () => sweep(client).catch((e) => (db.isTransientDbError(e) ? console.warn : console.error)('[counters]', e.message));
  setTimeout(run, 45000).unref();
  setInterval(run, 60000).unref(); // مسح كل دقيقة؛ حد إعادة التسمية الفعلي هو min_interval لكل روم
}

module.exports = {
  TYPES, TYPE_LABELS, DEFAULT_TEMPLATES, LEGACY,
  normalizeDef, buildDefinitions, defHash, needsMembers,
  baseCount, computeVars, renderTemplate, dateVars, fixChannelName, nameWithCount,
  sweepGuild, sweep, start, init,
  _test: { lastFetch, backoff, loadStates, saveState },
};
