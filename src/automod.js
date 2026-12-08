'use strict';
// 🤖 AutoMod — رقابة تلقائية:
//  1) قواعد حتمية لكل قاعدة إجراء وحدّ مستقل (روابط/كلمات/سبام/منشن/إيموجي/كابس/تكرار/دعوات/ريجكس/مرفقات)
//  2) قائمة حظر تصيّد/نصب عالمية بتتحدّث تلقائيًا من مصدر مجاني عام + قوائم سماح/حظر خاصة بكل سيرفر
//  3) طبقة AI اختيارية (مقفولة افتراضيًا) للحالات الحدّية فقط — بنفس نمط Gemini في src/events/aichat.js، وfail-open دايمًا.
const { PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const sv = require('./services');
const access = require('./access');
const { embed } = require('./utils');
const { log } = require('./log');

// ===================== ثوابت قائمة التصيّد =====================
// المصدر الأساسي (تم التحقق منه بـ curl أثناء البناء: 200، ‏36,749 دومين، دومين واحد في كل سطر):
const PHISHING_SOURCE_URL = 'https://raw.githubusercontent.com/Discord-AntiScam/scam-links/main/list.txt';
// مصدر احتياطي (تم التحقق منه أيضًا: 200، قائمة دومينات نصية):
const PHISHING_FALLBACK_URL = 'https://phishing.army/download/phishing_army_blocklist_extended.txt';
const PHISHING_MIN_ENTRIES = 1000; // أي رد أصغر من كده بيعتبر فاسد/ناقص ومبيستبدلش القائمة الحالية
const PHISHING_UPDATE_MS = 12 * 3600 * 1000; // تحديث كل 12 ساعة

// ===================== حالة داخلية =====================
const spam = new Map();
const repeats = new Map();
const violations = new Map(); // guild:user -> timestamps within 10-min window
const attachSpam = new Map(); // guild:user -> attachment timestamps within window
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

let blocklist = new Set(); // دومينات التصيّد العالمية (في الذاكرة)
let blocklistLoadedAt = 0;
let blocklistSource = null;
let tablesReady = null; // Promise — إنشاء الجداول مرة واحدة (lazy)
let updaterStarted = false;
let refreshing = false;

function registerViolation(gid, uid) {
  const k = `${gid}:${uid}`, now = Date.now();
  const arr = (violations.get(k) || []).filter((x) => now - x < 600000);
  arr.push(now); violations.set(k, arr);
  return arr.length;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of spam) if (!v.length || now - v[v.length - 1] > 5000) spam.delete(k);
  for (const [k, v] of repeats) if (now - v.t > 30000) repeats.delete(k);
  for (const [k, v] of violations) { const a = v.filter((x) => now - x < 600000); if (a.length) violations.set(k, a); else violations.delete(k); }
  for (const [k, v] of attachSpam) { const a = v.filter((x) => now - x < 60000); if (a.length) attachSpam.set(k, a); else attachSpam.delete(k); }
}, 60000).unref();

// ===================== أدوات الدومينات (نقية — قابلة للاختبار) =====================
function normalizeDomain(raw) {
  if (!raw) return '';
  let d = String(raw).trim().toLowerCase();
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''); // scheme
  d = d.replace(/^\/\//, '');
  d = d.split(/[/?#\s]/)[0]; // path/query
  d = d.replace(/:\d+$/, ''); // port
  d = d.replace(/^www\./, '');
  d = d.replace(/\.+$/, '');
  return d;
}

// دومين (أو أي هوست) بيطابق قاعدة: تطابق تام أو دومين فرعي منها
function domainMatches(host, rule) {
  const h = normalizeDomain(host), r = normalizeDomain(rule);
  if (!h || !r) return false;
  return h === r || h.endsWith('.' + r);
}
function listMatches(host, list) {
  return (list || []).some((d) => domainMatches(host, d));
}
function toDomainList(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(/[,\s\n]+/);
  return list.map(normalizeDomain).filter(Boolean);
}

// استخراج كل الدومينات من نص الرسالة: روابط كاملة + دومينات عارية (example.com/path)
function extractDomains(text) {
  const out = new Set();
  const t = String(text || '');
  for (const m of t.matchAll(/https?:\/\/([^\s<>()[\]"']+)/gi)) { const d = normalizeDomain(m[1]); if (d) out.add(d); }
  for (const m of t.matchAll(/(?:^|[\s<("'])([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24})(?=[/:?#\s<>()[\]"']|$)/gi)) {
    const d = normalizeDomain(m[1]); if (d) out.add(d);
  }
  if (/discord\.gg\//i.test(t)) out.add('discord.gg');
  return [...out];
}

function linkHosts(text) {
  const hosts = [];
  for (const m of String(text || '').matchAll(/https?:\/\/([^\s/]+)/gi)) hosts.push(m[1].toLowerCase().replace(/^www\./, ''));
  if (/discord\.gg\//i.test(text)) hosts.push('discord.gg');
  if (/discord(app)?\.com\/invite\//i.test(text)) hosts.push('discord.com');
  return hosts;
}
function allowedDomains(a) {
  return toDomainList(a.allowed_domains ?? a.allow_domains ?? a.allow_domains ?? []);
}

// قرار الحظر: سماح السيرفر بيغلّب القائمة العالمية، وحظر السيرفر بيضيف عليها.
// بيرجع 'deny' | 'global' | null
function phishingVerdict(host, { allow = [], deny = [], global = blocklist } = {}) {
  if (listMatches(host, allow)) return null;
  if (listMatches(host, deny)) return 'deny';
  if (global) {
    // فحص تام + كل الدومينات الأم (a.b.c → b.c)
    const parts = normalizeDomain(host).split('.');
    for (let i = 0; i < parts.length - 1; i++) if (global.has(parts.slice(i).join('.'))) return 'global';
  }
  return null;
}
const isPhishingDomain = (host, opts) => phishingVerdict(host, opts) !== null;

// تحويل نص قائمة (دومين في كل سطر، # تعليقات) لمصفوفة دومينات سليمة
function parseDomainList(text) {
  const out = new Set();
  for (let line of String(text || '').split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    line = line.replace(/^0\.0\.0\.0\s+/, '').replace(/^127\.0\.0\.1\s+/, ''); // صيغة hosts
    const d = normalizeDomain(line.split(/\s+/)[0]);
    if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d) && d.length <= 253) out.add(d);
  }
  return [...out];
}

// ===================== قائمة التصيّد: تخزين + تحديث =====================
function ensureTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS automod_phishing_domains (
        domain TEXT PRIMARY KEY, source TEXT, added_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS automod_phishing_meta (
        id INTEGER PRIMARY KEY, source TEXT, entry_count INTEGER DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    })().catch((e) => { tablesReady = null; throw e; });
  }
  return tablesReady;
}

async function loadPhishingBlocklist() {
  try {
    await ensureTables();
    const { rows } = await db.q('SELECT domain FROM automod_phishing_domains');
    if (rows.length) { blocklist = new Set(rows.map((r) => r.domain)); blocklistLoadedAt = Date.now(); }
    return blocklist.size;
  } catch (e) { console.error('[automod:phishing] load', e.message); return blocklist.size; }
}

// تحديث من المصدر العام. Fail-safe: أي فشل = القائمة الحالية تفضل شغالة، ومفيش crash أبدًا.
async function refreshPhishingBlocklist(fetchFn) {
  if (refreshing) return { ok: false, reason: 'busy' };
  refreshing = true;
  try {
    const doFetch = fetchFn || globalThis.fetch;
    if (typeof doFetch !== 'function') return { ok: false, reason: 'nofetch' };
    let domains = null, usedUrl = null;
    for (const url of [PHISHING_SOURCE_URL, PHISHING_FALLBACK_URL]) {
      try {
        const r = await doFetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'MeGzBot-AutoMod' } });
        if (!r || !r.ok) continue;
        const parsed = parseDomainList(await r.text());
        if (parsed.length >= PHISHING_MIN_ENTRIES) { domains = parsed; usedUrl = url; break; }
      } catch { /* جرّب اللي بعده */ }
    }
    if (!domains) return { ok: false, reason: 'source-unreachable' };
    try {
      await ensureTables();
      // استبدال ذرّي قدر الإمكان: حذف + إدخال دفعات بـ unnest
      await db.q('DELETE FROM automod_phishing_domains');
      for (let i = 0; i < domains.length; i += 5000) {
        await db.q('INSERT INTO automod_phishing_domains(domain, source) SELECT x, $2 FROM unnest($1::text[]) AS x ON CONFLICT DO NOTHING',
          [domains.slice(i, i + 5000), usedUrl]);
      }
      await db.q(`INSERT INTO automod_phishing_meta(id, source, entry_count, updated_at) VALUES(1,$1,$2,NOW())
                  ON CONFLICT (id) DO UPDATE SET source=EXCLUDED.source, entry_count=EXCLUDED.entry_count, updated_at=NOW()`,
        [usedUrl, domains.length]);
    } catch (e) { console.error('[automod:phishing] store', e.message); /* الذاكرة لسه هتتحدّث تحت */ }
    blocklist = new Set(domains); blocklistLoadedAt = Date.now(); blocklistSource = usedUrl;
    console.log(`[automod:phishing] updated: ${domains.length} domains from ${usedUrl}`);
    return { ok: true, count: domains.length, source: usedUrl };
  } catch (e) {
    console.error('[automod:phishing] refresh', e.message);
    return { ok: false, reason: e.message };
  } finally { refreshing = false; }
}

// بداية مجدّول التحديث (بيتنده من jobs.js — شوف snippets/automod.md — وكمان lazy من أول رسالة)
// لازم ترجّع وعد دايمًا: jobs.js بيستدعي start() وبيعلّق عليه .catch — رجوع undefined كان بيكسر
// الاستدعاء نفسه (TypeError: reading 'catch') وبيوقع البوت في أول تشغيل للمهمة بعد كل إقلاع.
function startPhishingUpdater(opts = {}) {
  if (updaterStarted) return Promise.resolve();
  updaterStarted = true;
  const interval = Math.max(3600000, Number(opts.intervalMs) || PHISHING_UPDATE_MS);
  const initial = (async () => {
    await loadPhishingBlocklist();
    let stale = !blocklist.size;
    try {
      const { rows } = await db.q('SELECT updated_at FROM automod_phishing_meta WHERE id=1');
      if (rows[0]?.updated_at && Date.now() - new Date(rows[0].updated_at).getTime() < interval) stale = false;
      if (rows[0]?.updated_at) blocklistLoadedAt = new Date(rows[0].updated_at).getTime();
    } catch { /* ignore */ }
    if (stale) await refreshPhishingBlocklist(opts.fetchFn);
  })().catch(() => {});
  setInterval(() => { refreshPhishingBlocklist(opts.fetchFn).catch(() => {}); }, interval).unref();
  return initial;
}
const start = (client, opts) => startPhishingUpdater(opts); // توقيع متوافق مع نمط jobs
const getPhishingStats = () => ({ size: blocklist.size, loadedAt: blocklistLoadedAt, source: blocklistSource });

// ===================== إعدادات كل قاعدة =====================
// بيحلّ إعدادات قاعدة واحدة: rules.<key> بيغلّب الحقول المسطّحة (<key>_action …) اللي بتغلّب الإجراء العام legacy.
function resolveRule(a, key) {
  const r = (a.rules && typeof a.rules === 'object' && a.rules[key] && typeof a.rules[key] === 'object') ? a.rules[key] : {};
  const pick = (...vals) => vals.find((v) => v !== undefined && v !== null && v !== '');
  const num = (v, dflt, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt; };
  const base = {
    action: pick(r.action, a[`${key}_action`], a.action, 'delete'),
    timeout_minutes: num(pick(r.timeout_minutes, a[`${key}_timeout_minutes`], a.timeout_minutes), 5, 1, 40320),
  };
  if (!['delete', 'warn', 'timeout', 'kick'].includes(base.action)) base.action = 'delete';
  switch (key) {
    case 'mentions':
      return { ...base, enabled: pick(r.enabled, r.on, a.mentions_on) === true, limit: num(pick(r.limit, a.mentions_limit), 5, 1, 100) };
    case 'emoji':
      return { ...base, enabled: pick(r.enabled, r.on, a.emoji_on) === true, limit: num(pick(r.limit, a.emoji_limit), 10, 1, 500) };
    case 'caps':
      return { ...base, enabled: pick(r.enabled, r.on, a.caps_on) === true, percent: num(pick(r.percent, a.caps_percent), 70, 10, 100) };
    case 'repeat':
      return { ...base, enabled: pick(r.enabled, r.on, a.repeat_on) === true, count: num(pick(r.count, a.repeat_count), 3, 2, 20), window_ms: num(pick(r.window_ms, a.repeat_window_ms), 30000, 1000, 600000) };
    case 'spam':
      return { ...base, limit: num(pick(r.limit, a.spam_limit), 6, 2, 50), window_ms: num(pick(r.window_ms, a.spam_window_ms), 5000, 500, 120000) };
    case 'invites':
      return { ...base, enabled: pick(r.enabled, r.on, a.invites_on, a.links_on) !== false, allow_own: pick(r.allow_own, a.invites_allow_own) === true };
    case 'phishing':
      return { ...base, enabled: pick(r.enabled, r.on, a.phishing_on) !== false }; // شغالة افتراضيًا
    case 'regex':
      return { ...base, enabled: pick(r.enabled, r.on, a.regex_on) === true, patterns: pick(r.patterns, a.regex_patterns, []) || [] };
    case 'attachments':
      return {
        ...base,
        enabled: pick(r.enabled, r.on, a.attach_on, a.attachments_on) === true,
        blocked_extensions: toDomainList(pick(r.blocked_extensions, a.attach_blocked_extensions, [])).map((x) => x.replace(/^\./, '')),
        blocked_mimes: (Array.isArray(pick(r.blocked_mimes, a.attach_blocked_mimes)) ? pick(r.blocked_mimes, a.attach_blocked_mimes) : String(pick(r.blocked_mimes, a.attach_blocked_mimes, '') || '').split(/[,\s]+/)).map((x) => String(x).trim().toLowerCase()).filter(Boolean),
        max_size_mb: num(pick(r.max_size_mb, a.attach_max_size_mb), 0, 0, 500),
        spam_limit: num(pick(r.spam_limit, a.attach_spam_limit), 5, 2, 50),
        spam_window_ms: num(pick(r.spam_window_ms, a.attach_spam_window_ms), 10000, 1000, 120000),
      };
    case 'ai':
      return {
        ...base,
        enabled: pick(r.enabled, r.on, a.ai_on) === true, // مقفولة افتراضيًا دايمًا
        threshold: num(pick(r.threshold, a.ai_threshold), 0.8, 0.3, 1),
        min_length: num(pick(r.min_length, a.ai_min_length), 12, 1, 2000),
        cooldown_seconds: num(pick(r.cooldown_seconds, a.ai_cooldown_seconds), 20, 3, 600),
        max_per_hour: num(pick(r.max_per_hour, a.ai_max_per_hour), 10, 1, 200),
        guild_max_per_hour: num(pick(r.guild_max_per_hour, a.ai_guild_max_per_hour), 30, 1, 1000),
      };
    default: // links, words
      return base;
  }
}

// ===================== فلتر الريجكس (بأمان ضد الأنماط الكارثية) =====================
const REGEX_MAX_PATTERNS = 25, REGEX_MAX_LEN = 200;
function validateRegexPattern(p) {
  const s = String(p ?? '');
  if (!s || s.length > REGEX_MAX_LEN) return { ok: false, error: 'empty-or-too-long' };
  // أنماط كارثية معروفة: كمّيات متداخلة / متكررة (ReDoS)
  if (/(\([^()]*[+*][^()]*\)\s*[+*{])|(\[[^\]]*[+*][^\]]*\]\s*[+*{])|(\+\+|\*\*|\+\*|\*\+|\{\d+,\d*\}\s*[+*{])/.test(s)) return { ok: false, error: 'nested-quantifier' };
  if (/\\[1-9]/.test(s)) return { ok: false, error: 'backreference' };
  let re; try { re = new RegExp(s, 'iu'); } catch (e) { return { ok: false, error: e.message }; }
  // اختبار زمني على عينات عدائية: لو التنفيذ بطيء على عينة صغيرة، النمط مرفوض
  const samples = ['a'.repeat(4000), 'a'.repeat(2000) + '!', 'x'.repeat(4000), ('ab'.repeat(2000))];
  const t0 = Date.now();
  try { for (const sm of samples) re.test(sm); } catch { return { ok: false, error: 'test-failed' }; }
  if (Date.now() - t0 > 50) return { ok: false, error: 'too-slow' };
  return { ok: true, re };
}
function compileRegexPatterns(patterns) {
  const list = (Array.isArray(patterns) ? patterns : String(patterns || '').split(/\n+/)).slice(0, REGEX_MAX_PATTERNS);
  const regexes = [], errors = [];
  for (const item of list) {
    const p = typeof item === 'string' ? item : item?.pattern;
    if (!p) continue;
    const v = validateRegexPattern(p);
    if (v.ok) regexes.push(v.re); else errors.push({ pattern: String(p).slice(0, 80), error: v.error });
  }
  return { regexes, errors };
}
function regexHit(text, regexes) {
  for (const re of regexes) {
    const t0 = Date.now();
    let hit = false;
    try { re.lastIndex = 0; hit = re.test(text); } catch { continue; }
    if (Date.now() - t0 > 100) return false; // نمط بطيء وقت التشغيل: fail-open ووقّف الفحص
    if (hit) return true;
  }
  return false;
}

// ===================== فلتر المرفقات (نقي) =====================
function checkAttachment(att, rule) {
  const name = String(att?.name || '');
  const ext = (name.includes('.') ? name.split('.').pop() : '').toLowerCase();
  const mime = String(att?.contentType || att?.content_type || '').split(';')[0].trim().toLowerCase();
  const size = Number(att?.size) || 0;
  if (ext && (rule.blocked_extensions || []).includes(ext)) return `امتداد ملف ممنوع (.${ext})`;
  if (mime && (rule.blocked_mimes || []).some((m) => m.endsWith('/*') ? mime.startsWith(m.slice(0, -1)) : mime === m)) return 'نوع ملف ممنوع';
  if (rule.max_size_mb > 0 && size > rule.max_size_mb * 1024 * 1024) return `الملف أكبر من الحد المسموح (${rule.max_size_mb}MB)`;
  return null;
}

// ===================== طبقة AI (اختيارية، fail-open) =====================
const AI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';
const aiHits = new Map(); // guild:user -> [ts]
const aiGuildHits = new Map(); // guild -> [ts]
const aiLast = new Map(); // guild:user -> ts
let aiInFlight = 0;
const AI_RISK_WORDS = ['nitro', 'free', 'gift', 'giveaway', 'airdrop', 'crypto', 'btc', 'eth', 'steam', 'robux', 'prize', 'claim', 'winner', 'double your', 'هدية', 'مجانا', 'مجانًا', 'اربح', 'جائزة', 'عملات', 'شدات', 'حساب مجاني', 'نيترو'];

function isBorderline(text, a) {
  const t = String(text || '');
  if (/https?:\/\/|discord\.gg\//i.test(t)) return true;
  const low = t.toLowerCase();
  let n = 0; for (const w of AI_RISK_WORDS) if (low.includes(w)) n++;
  if (n >= 2) return true;
  if (n >= 1 && t.length >= 40) return true;
  return false;
}

// حكم AI على رسالة حدّية. بيرجع {block, score, reason} أو null عند أي خطأ/غياب مفتاح (fail-open).
// بيتبع نفس نمط complete() في src/events/aichat.js: ‏OpenAI-compatible ‏POST + ‏AI_API_KEY من البيئة بس.
async function aiJudge(text, opts = {}) {
  const key = opts.apiKey ?? process.env.AI_API_KEY;
  if (!key) return null;
  const fetchFn = opts.fetchFn || globalThis.fetch;
  if (typeof fetchFn !== 'function') return null;
  const base = String(opts.baseUrl || process.env.AI_BASE_URL || AI_BASE).replace(/\/+$/, '');
  const model = String(opts.model || process.env.AI_MODEL || 'gemini-2.0-flash').slice(0, 100);
  let r;
  try {
    r = await fetchFn(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'You are a Discord moderation classifier. Reply ONLY with compact JSON: {"toxic":0-1,"scam":0-1,"spam":0-1,"reason":"short"}. Score the following message. Scam includes fake nitro/crypto/giveaway phishing. Do not add any other text.' },
          { role: 'user', content: String(text).slice(0, 1500) },
        ],
        max_tokens: 120, temperature: 0,
      }),
      signal: AbortSignal.timeout(Number(opts.timeoutMs) || 12000),
    });
  } catch { return null; }
  if (!r || !r.ok) return null;
  let j; try { j = await r.json(); } catch { return null; }
  const raw = j?.choices?.[0]?.message?.content;
  if (!raw) return null;
  const m = String(raw).match(/\{[\s\S]*\}/);
  if (!m) return null;
  let v; try { v = JSON.parse(m[0]); } catch { return null; }
  const score = Math.max(Number(v.toxic) || 0, Number(v.scam) || 0, Number(v.spam) || 0);
  return { block: score >= (Number(opts.threshold) || 0.8), score, reason: String(v.reason || '').slice(0, 120), raw: v };
}

function aiRateOk(gid, uid, rule) {
  const now = Date.now(), k = `${gid}:${uid}`;
  if (now - (aiLast.get(k) || 0) < rule.cooldown_seconds * 1000) return false;
  const uh = (aiHits.get(k) || []).filter((t) => now - t < 3600000);
  if (uh.length >= rule.max_per_hour) { aiHits.set(k, uh); return false; }
  const gh = (aiGuildHits.get(gid) || []).filter((t) => now - t < 3600000);
  if (gh.length >= rule.guild_max_per_hour) { aiGuildHits.set(gid, gh); return false; }
  uh.push(now); aiHits.set(k, uh); gh.push(now); aiGuildHits.set(gid, gh); aiLast.set(k, now);
  return true;
}

// ===================== تنفيذ الإجراء =====================
async function applyAction(msg, rcfg, reason, ruleKey) {
  msg.delete().catch(() => {});
  const w = await msg.channel.send(`${msg.author}، ${reason} ⚠️`).catch(() => null);
  if (w) setTimeout(() => w.delete().catch(() => {}), 5000);
  const gid = msg.guild.id;
  const vcount = registerViolation(gid, msg.author.id);
  let extra = '';
  const doTimeout = async (mins, why) => {
    if (msg.member?.moderatable || msg.member?.timeout) {
      const okT = await msg.member.timeout(mins * 60000, why).then(() => true, () => false);
      if (okT) extra = `\n**الإجراء:** تايم أوت ${mins} دقيقة`;
    }
  };
  if (rcfg.action === 'timeout') {
    await doTimeout(rcfg.timeout_minutes, `AutoMod: ${reason}`);
  } else if (rcfg.action === 'kick') {
    const kicked = msg.member?.kickable ? await msg.member.kick(`AutoMod: ${reason}`).then(() => true, () => false) : false;
    extra = kicked ? '\n**الإجراء:** طرد' : '\n**الإجراء:** حذف فقط (الطرد غير متاح)';
  } else if (rcfg.action === 'warn') {
    await db.q('INSERT INTO warnings(guild_id,user_id,mod_id,reason) VALUES($1,$2,$3,$4)', [gid, msg.author.id, msg.client.user.id, `AutoMod: ${reason}`]).catch(() => {});
    extra = '\n**الإجراء:** تحذير';
  }
  // تصعيد legacy: تكرار المخالفات (3+ خلال 10 دقائق) مع إجراء خفيف → تايم أوت 10 دقائق
  if (!extra && vcount >= 3) {
    await doTimeout(10, 'AutoMod: تكرار المخالفات');
    if (extra) extra += ` (مخالفة متكررة #${vcount})`;
    else if (vcount === 3) msg.author.send(`⚠️ تحذير من **${msg.guild.name}**: تكرار المخالفات في الأوتومود (${reason}).`).catch(() => {});
  } else if (!extra && vcount === 2) {
    msg.author.send(`⚠️ تحذير من **${msg.guild.name}**: رسالتك اتحذفت بواسطة الأوتومود (${reason}). تكرار المخالفة ممكن يؤدي لتايم أوت.`).catch(() => {});
    extra = '\n**الإجراء:** تحذير خاص (مخالفة #2)';
  }
  log(msg.guild, embed(`**العضو:** ${msg.author}\n**السبب:** ${reason}\n**القاعدة:** ${ruleKey}\n**الروم:** ${msg.channel}${extra}`, '🤖 AutoMod'), 'moderation');
  return true;
}

// ===================== المعالج الرئيسي =====================
// بيرجع true لو الرسالة اتعاملت (اتحذفت)
async function handle(msg, s, cid) {
  const gid = msg.guild.id;
  if (msg.member.permissions.has(P.ManageMessages)) return false;
  if (!(await sv.isEnabled(gid, cid, 'automod')) || !(await access.ok(gid, 'automod'))) return false;
  const a = await cfg.get(gid, 'automod');
  if ((a.exempt_channels || []).includes(cid)) return false;
  if ((a.exempt_roles || []).some((r) => msg.member.roles.cache.has(r))) return false;
  if (!updaterStarted) startPhishingUpdater(); // lazy: بيضمن تحديث قائمة التصيّد من غير تعديل jobs.js

  const text = msg.content || '';
  let reason = null, ruleKey = null;
  const R = (k) => resolveRule(a, k);

  // 1) تصيّد/نصب (أولوية قصوى) — دومينات الرسالة ضد العالمية + قوائم السيرفر
  {
    const rc = R('phishing');
    if (rc.enabled && text) {
      const allow = [...allowedDomains(a), ...toDomainList(a.phishing_allow_domains ?? a.allow_domains)];
      const deny = toDomainList(a.phishing_deny_domains ?? a.deny_domains ?? a.blocked_domains);
      for (const host of extractDomains(text)) {
        const v = phishingVerdict(host, { allow, deny });
        if (v) { reason = v === 'deny' ? 'رابط محظور في هذا السيرفر' : 'رابط تصيّد/نصب معروف — اتحذف لحمايتك'; ruleKey = 'phishing'; break; }
      }
    }
  }
  // 2) دعوات سيرفرات تانية
  if (!reason && text && /(discord\.gg\/|discord(app)?\.com\/invite\/)/i.test(text)) {
    const rc = R('invites');
    // توافق legacy: الدعوات كانت بتتمنع ضمن قاعدة الروابط بس، فمن غير تفعيل صريح بنشترط automod_links
    const invExplicit = a.rules?.invites?.enabled ?? a.rules?.invites?.on ?? a.invites_on;
    if (rc.enabled && (invExplicit !== undefined && invExplicit !== null ? true : !!s.automod_links)) {
      let own = false;
      if (rc.allow_own) { try { const code = (text.match(/(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]+)/i) || [])[1]; if (code) own = !!(msg.guild.invites?.cache?.has(code)); } catch { /* */ } }
      if (!own) { reason = 'دعوات سيرفرات تانية ممنوعة هنا'; ruleKey = 'invites'; }
    }
  }
  // 3) الروابط العامة
  if (!reason && s.automod_links && /(https?:\/\/|discord\.gg\/|discord(app)?\.com\/invite\/)/i.test(text)) {
    const allow = allowedDomains(a);
    const hosts = linkHosts(text);
    const exempt = allow.length && hosts.length && hosts.every((h) => allow.some((d) => h === d || h.endsWith('.' + d)));
    if (!exempt) { reason = 'الروابط ممنوعة هنا'; ruleKey = 'links'; }
  }
  // 4) كلمات ممنوعة
  if (!reason && s.automod_words) {
    const words = s.automod_words.split(/[,،]/).map((w) => w.trim()).filter(Boolean);
    if (words.some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(w)}([^\\p{L}\\p{N}]|$)`, 'iu').test(text))) { reason = 'رسالتك فيها كلمة ممنوعة'; ruleKey = 'words'; }
  }
  // 5) ريجكس المشرفين
  if (!reason && text) {
    const rc = R('regex');
    if (rc.enabled && (Array.isArray(rc.patterns) ? rc.patterns.length : rc.patterns)) {
      const { regexes } = compileRegexPatterns(rc.patterns);
      if (regexes.length && regexHit(text, regexes)) { reason = 'رسالتك مخالفة لقواعد السيرفر (فلتر مخصص)'; ruleKey = 'regex'; }
    }
  }
  // 6) منشنات
  if (!reason) { const rc = R('mentions'); if (rc.enabled && msg.mentions.users.size + msg.mentions.roles.size >= rc.limit) { reason = 'منشنات كتير'; ruleKey = 'mentions'; } }
  // 7) إيموجي
  if (!reason) {
    const rc = R('emoji');
    if (rc.enabled) { const n = (text.match(/\p{Extended_Pictographic}|<a?:\w+:\d+>/gu) || []).length; if (n >= rc.limit) { reason = 'إيموجي كتير'; ruleKey = 'emoji'; } }
  }
  // 8) كابس
  if (!reason) {
    const rc = R('caps');
    if (rc.enabled && text.length >= 10) {
      const letters = text.replace(/[^A-Za-z]/g, '');
      if (letters.length >= 8 && (letters.replace(/[^A-Z]/g, '').length / letters.length) * 100 >= rc.percent) { reason = 'حروف كبيرة كتير'; ruleKey = 'caps'; }
    }
  }
  // 9) تكرار
  if (!reason && text.length > 3) {
    const rc = R('repeat');
    if (rc.enabled) {
      const k = `${gid}:${msg.author.id}`, r = repeats.get(k);
      if (r && r.text === text && Date.now() - r.t < rc.window_ms) { r.n++; r.t = Date.now(); } else repeats.set(k, { text, n: 1, t: Date.now() });
      if (repeats.get(k).n >= rc.count) { reason = 'رسائل مكررة'; ruleKey = 'repeat'; repeats.delete(k); }
    }
  }
  // 10) المرفقات: نوع/امتداد/حجم + سبام مرفقات
  if (!reason && msg.attachments?.size) {
    const rc = R('attachments');
    if (rc.enabled) {
      for (const att of msg.attachments.values()) { const why = checkAttachment(att, rc); if (why) { reason = why; ruleKey = 'attachments'; break; } }
    }
    if (!reason) {
      const limit = rc.enabled ? rc.spam_limit : 5, win = rc.enabled ? rc.spam_window_ms : 10000;
      const k = `${gid}:${msg.author.id}`, now = Date.now();
      const arr = (attachSpam.get(k) || []).filter((x) => now - x < win);
      for (let n = 0; n < msg.attachments.size; n++) arr.push(now);
      attachSpam.set(k, arr);
      if (arr.length >= limit) { reason = 'سبام مرفقات'; ruleKey = 'attachments'; attachSpam.delete(k); }
    }
  }
  // 11) سبام سرعة
  if (!reason && s.automod_spam) {
    const rc = R('spam');
    const k = `${gid}:${msg.author.id}`, now = Date.now();
    const arr = (spam.get(k) || []).filter((t) => now - t < rc.window_ms);
    arr.push(now); spam.set(k, arr);
    if (arr.length >= rc.limit) { reason = 'سبام'; ruleKey = 'spam'; spam.delete(k); }
  }
  // 12) AI اختياري — للحالات الحدّية بس، بعد ما كل القواعد الحتمية عدّت
  if (!reason && text) {
    const rc = R('ai');
    if (rc.enabled && text.length >= rc.min_length && aiInFlight < 2 && isBorderline(text, a) && aiRateOk(gid, msg.author.id, rc)) {
      aiInFlight++;
      try {
        let aiCfg = {};
        try { aiCfg = await cfg.get(gid, 'aichat'); } catch { /* */ }
        const verdict = await aiJudge(text, { threshold: rc.threshold, baseUrl: aiCfg.base_url || undefined, model: aiCfg.model || undefined });
        if (verdict?.block) { reason = 'رسالة مشبوهة (فحص ذكي)'; ruleKey = 'ai'; }
      } catch { /* fail-open */ } finally { aiInFlight--; }
    }
  }

  if (!reason) return false;
  const rcfg = R(ruleKey);
  // توافق legacy: سبام السرعة كان دايمًا بيفرض تايم أوت دقيقة واحدة، إلا لو في إجراء مخصوص مضبوط لقاعدة السبام نفسها
  if (ruleKey === 'spam' && !a.rules?.spam?.action && !a.spam_action) { rcfg.action = 'timeout'; rcfg.timeout_minutes = 1; }
  return applyAction(msg, rcfg, reason, ruleKey);
}

module.exports = {
  handle, start, startPhishingUpdater, refreshPhishingBlocklist, loadPhishingBlocklist, getPhishingStats,
  // أدوات نقية للاختبارات/إعادة الاستخدام
  normalizeDomain, domainMatches, listMatches, toDomainList, extractDomains, linkHosts, allowedDomains,
  phishingVerdict, isPhishingDomain, parseDomainList, resolveRule, validateRegexPattern, compileRegexPatterns,
  regexHit, checkAttachment, isBorderline, aiJudge, PHISHING_SOURCE_URL, PHISHING_FALLBACK_URL,
  _test: { setBlocklist: (arr) => { blocklist = new Set(arr); }, getBlocklist: () => blocklist, aiHits, aiGuildHits, aiLast },
};
