// MeGz Wave2/STAFF — قضايا الإشراف (mod_cases) + ملاحظاتها (case_notes).
// ⚠️ الوضع الحالي في الشجرة: moderation.js بيستدعي db.createCase وبيقرأ من mod_cases،
// لكن db.js معندوش createCase والجدول مش بيتنشئ في أي حتة — أي عقوبة كانت بتفشل في
// تسجيل الـ case بصمت (الخطأ بيتلقط وبيكمل من غير رقم). الموديول ده بيصلّح ده:
// بيوفّر createCase بنفس التوقيع المتوقع (guildId, userId, modId, action, reason) → case_no،
// والجداول بتتنشئ كسولًا هنا (CREATE TABLE IF NOT EXISTS) — db.js مش بيتمس.
// التكامل: moderation.js بقى بيستخدم modCases.createCase بدل db.createCase
// (أو بديل مكافئ: تضيف في db.js سطر createCase بينده هنا — شوف INTEGRATION.md).
const db = require('./db');

let _ensured = null;
function ensure() {
  if (!_ensured) {
    _ensured = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS mod_case_counters (
        guild_id TEXT PRIMARY KEY, last_no INTEGER DEFAULT 0)`);
      await db.q(`CREATE TABLE IF NOT EXISTS mod_cases (
        id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, case_no INTEGER NOT NULL,
        user_id TEXT, mod_id TEXT, action TEXT, reason TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE (guild_id, case_no))`);
      await db.q('CREATE INDEX IF NOT EXISTS mod_cases_guild_user_idx ON mod_cases (guild_id, user_id, case_no DESC)').catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS case_notes (
        id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, case_no INTEGER NOT NULL,
        author_id TEXT, note TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q('CREATE INDEX IF NOT EXISTS case_notes_lookup_idx ON case_notes (guild_id, case_no, id)').catch(() => {});
    })().catch((e) => { _ensured = null; throw e; });
  }
  return _ensured;
}

// إنشاء قضية برقم تسلسلي لكل سيرفر (ذرّي بـ INSERT..ON CONFLICT..RETURNING)
async function createCase(guildId, userId, modId, action, reason) {
  await ensure();
  const { rows: [n] } = await db.q(
    `INSERT INTO mod_case_counters(guild_id, last_no) VALUES($1, 1)
     ON CONFLICT (guild_id) DO UPDATE SET last_no = mod_case_counters.last_no + 1 RETURNING last_no`, [guildId]);
  await db.q('INSERT INTO mod_cases(guild_id, case_no, user_id, mod_id, action, reason) VALUES($1,$2,$3,$4,$5,$6)',
    [guildId, n.last_no, userId, modId, String(action || '').slice(0, 100), String(reason || '').slice(0, 1000)]);
  return n.last_no;
}

async function getCase(guildId, caseNo) {
  await ensure();
  const { rows: [c] } = await db.q('SELECT * FROM mod_cases WHERE guild_id=$1 AND case_no=$2', [guildId, caseNo]);
  return c || null;
}

// ================= ملاحظات القضايا =================
const NOTE_MAX = 1000;
const cleanNote = (s) => String(s || '').trim().slice(0, NOTE_MAX);

async function addNote(guildId, caseNo, authorId, note) {
  const text = cleanNote(note);
  if (!text) throw new Error('الملاحظة فاضية');
  if (!(await getCase(guildId, caseNo))) throw new Error(`مفيش قضية برقم #${caseNo} هنا.`);
  const { rows: [r] } = await db.q('INSERT INTO case_notes(guild_id, case_no, author_id, note) VALUES($1,$2,$3,$4) RETURNING *',
    [guildId, caseNo, authorId, text]);
  return r;
}

async function listNotes(guildId, caseNo, limit = 20) {
  await ensure();
  const { rows } = await db.q('SELECT * FROM case_notes WHERE guild_id=$1 AND case_no=$2 ORDER BY id DESC LIMIT $3',
    [guildId, caseNo, Math.max(1, Math.min(50, limit))]);
  return rows;
}

// ================= بحث القضايا (منطق بناء الاستعلام نقي وقابل للاختبار) =================
// الفلاتر: عضو معين / نوع إجراء (نص بيطابق action) / كلمة في السبب أو نوع الإجراء.
function buildCaseSearch({ userId = null, action = null, keyword = null } = {}, limit = 15) {
  const where = ['guild_id=$1'];
  const params = [null]; // $1 = guild_id بيتحط وقت التنفيذ
  if (userId) { params.push(String(userId)); where.push(`user_id=$${params.length}`); }
  if (action) { params.push(`%${String(action).slice(0, 50)}%`); where.push(`action ILIKE $${params.length}`); }
  if (keyword) {
    params.push(`%${String(keyword).slice(0, 100)}%`);
    where.push(`(reason ILIKE $${params.length} OR action ILIKE $${params.length})`);
  }
  const lim = Math.max(1, Math.min(25, Number(limit) || 15));
  return { where: where.join(' AND '), params, limit: lim };
}

async function searchCases(guildId, filters = {}) {
  await ensure();
  const { where, params, limit } = buildCaseSearch(filters);
  params[0] = guildId;
  const { rows } = await db.q(`SELECT * FROM mod_cases WHERE ${where} ORDER BY case_no DESC LIMIT ${limit}`, params);
  return rows;
}

// ================= تحليل قائمة الحظر الجماعي (نقي) =================
const ID_RE = /^\d{17,20}$/;
const MASSBAN_HARD_CAP = 100;
// بيقبل IDs مفصولة بمسافات/فواصل/أسطر/منشنات <@123> وبيشيل التكرار
function parseIdList(text, cap = 25) {
  const max = Math.max(1, Math.min(MASSBAN_HARD_CAP, Number(cap) || 25));
  const tokens = String(text || '').split(/[\s,;]+/).map((t) => t.replace(/^<@!?|>$/g, '')).filter(Boolean);
  const ids = []; const invalid = [];
  const seen = new Set();
  for (const t of tokens) {
    if (!ID_RE.test(t)) { invalid.push(t); continue; }
    if (seen.has(t)) continue;
    seen.add(t); ids.push(t);
  }
  return { ids: ids.slice(0, max), invalid, truncated: ids.length > max, total: ids.length };
}

module.exports = { ensure, createCase, getCase, addNote, listNotes, searchCases, buildCaseSearch, parseIdList };
module.exports._test = { buildCaseSearch, parseIdList, cleanNote, ID_RE, MASSBAN_HARD_CAP, NOTE_MAX };
