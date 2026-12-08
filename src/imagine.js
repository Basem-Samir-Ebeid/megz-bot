// توليد الصور بالذكاء الاصطناعي (/imagine): محرك قابل لإعادة الاستخدام من أي خدمة تانية
// (مثلًا صور الترحيب لاحقًا) عن طريق generateImage().
//
// المفتاح: نفس مفتاح Gemini المجاني اللي بيستخدمه شات AI (src/events/aichat.js) —
// متغير البيئة AI_API_KEY على سيرفر البوت بس، ومش بيتخزن لا في الداشبورد ولا الداتابيز.
// الفرق الوحيد: aichat بيكلم واجهة OpenAI-compatible، والصور محتاجة واجهة Gemini الأصلية
// (generateContent) بموديل gemini-2.5-flash-image و responseModalities فيها IMAGE.
// السلامة: بنعتمد على فلاتر الموديل المدمجة (إعدادات السلامة الافتراضية من غير أي تخفيف)
// + قايمة حظر محلية للعبارات المسيئة الواضحة قبل ما الطلب يطلع أصلًا.
const crypto = require('crypto');
const db = require('./db');

const NATIVE_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEF_MODEL = 'gemini-2.5-flash-image';
const ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '21:9'];

const DEFAULTS = {
  enabled: false,          // مقفولة افتراضيًا زي aichat — التفعيل من الداشبورد
  channel: null,           // روم مخصصة (اختياري): لو متظبطة الأمر بيشتغل فيها بس
  daily_limit: 5,          // حد الصور اليومي لكل عضو (بيتصفّر كل يوم)
  cooldown_seconds: 60,    // تهدئة عامة بين كل صورتين لنفس العضو
  model: DEF_MODEL,
  default_aspect: '1:1',
  allowed_roles: [],       // فاضية = كل الأعضاء مسموحين
};

// ===== قايمة الحظر المحلية (عبارات إساءة واضحة بس — الباقي على فلاتر الموديل) =====
function normalize(s) {
  return String(s || '').toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')   // تشكيل عربي
    .replace(/ـ/g, '')                    // تطويل
    .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim();
}
const BLOCKLIST = [
  'porn', 'pornography', 'pornographic', 'child porn', 'csam', 'hentai', 'bestiality',
  'nude child', 'naked child', 'sexualized minor', 'underage nude', 'rape scene', 'xxx video',
  'اباحي', 'بورن', 'محتوي جنسي', 'جنس صريح', 'اطفال عراه', 'طفل عاري', 'طفله عاريه', 'اغتصاب',
].map(normalize);

function checkPrompt(prompt) {
  const p = normalize(prompt);
  if (!p) return 'empty';
  const hit = BLOCKLIST.find((t) => t && p.includes(t));
  return hit ? 'blocked' : null;
}

const hashPrompt = (prompt) => crypto.createHash('sha256').update(String(prompt || '')).digest('hex');

// ===== جداول الاستخدام والسجل (إنشاء كسول) =====
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS imagine_usage (
        guild_id TEXT, user_id TEXT, day DATE, count INTEGER DEFAULT 0,
        PRIMARY KEY (guild_id, user_id, day))`);
      await db.q(`CREATE TABLE IF NOT EXISTS imagine_log (
        id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, prompt_hash TEXT,
        aspect TEXT, model TEXT, status TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q('CREATE INDEX IF NOT EXISTS imagine_log_guild_idx ON imagine_log (guild_id, id DESC)').catch(() => {});
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function dailyCount(gid, uid) {
  await init();
  const { rows } = await db.q('SELECT count FROM imagine_usage WHERE guild_id=$1 AND user_id=$2 AND day=CURRENT_DATE', [gid, uid]);
  return rows[0]?.count || 0;
}

async function bumpUsage(gid, uid) {
  await init();
  await db.q(`INSERT INTO imagine_usage(guild_id,user_id,day,count) VALUES($1,$2,CURRENT_DATE,1)
              ON CONFLICT (guild_id,user_id,day) DO UPDATE SET count = imagine_usage.count + 1`, [gid, uid]);
}

async function logGen(gid, uid, prompt, aspect, model, status) {
  await init();
  const { rows } = await db.q(
    'INSERT INTO imagine_log(guild_id,user_id,prompt_hash,aspect,model,status) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
    [gid, uid, hashPrompt(prompt), aspect || null, model || null, status]);
  return rows[0]?.id || null;
}

// ===== التهدئة العامة (في الذاكرة) =====
const lastGen = new Map(); // `${gid}:${uid}` -> ts
function cooldownLeft(gid, uid, seconds) {
  const cd = Math.max(0, Math.min(3600, Number(seconds) || 0)) * 1000;
  if (!cd) return 0;
  const left = cd - (Date.now() - (lastGen.get(`${gid}:${uid}`) || 0));
  return left > 0 ? left : 0;
}
function markCooldown(gid, uid) { lastGen.set(`${gid}:${uid}`, Date.now()); }

// فحص الحدود قبل التوليد: { ok:true } أو { err:'daily'|'cooldown', left }
async function checkLimits(c, gid, uid) {
  const left = cooldownLeft(gid, uid, c.cooldown_seconds);
  if (left) return { err: 'cooldown', left };
  const limit = Math.max(1, Math.min(200, Number(c.daily_limit) || 5));
  const used = await dailyCount(gid, uid);
  if (used >= limit) return { err: 'daily', limit, used };
  return { ok: true, limit, used };
}

// ===== جلسات الأزرار (إعادة توليد / تنويعة) — في الذاكرة، بتتنضف بعد 30 دقيقة =====
const sessions = new Map(); // id -> { prompt, aspect, gid, uid, at }
const SESSION_TTL = 30 * 60 * 1000;
function saveSession(id, s) {
  sessions.set(String(id), { ...s, at: Date.now() });
  if (sessions.size > 500) sessions.delete(sessions.keys().next().value);
}
function getSession(id) {
  const s = sessions.get(String(id));
  if (!s || Date.now() - s.at > SESSION_TTL) { sessions.delete(String(id)); return null; }
  return s;
}
const variationPrompt = (prompt) => `${prompt}\n(نسخة مختلفة من نفس الفكرة: زاوية وتكوين وإضاءة مختلفة، مع الحفاظ على الموضوع الأساسي)`;

// ===== نداء الـ API =====
let fetchImpl = (...a) => fetch(...a);
function _setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

async function callApi({ prompt, aspect, model }) {
  const key = process.env.AI_API_KEY;
  if (!key) return { err: 'nokey' };
  const m = String(model || process.env.AI_IMAGE_MODEL || DEF_MODEL).slice(0, 100);
  const base = String(process.env.AI_IMAGE_BASE_URL || NATIVE_BASE).trim().replace(/\/+$/, '');
  const ratio = ASPECTS.includes(aspect) ? aspect : '1:1';
  let r;
  try {
    r = await fetchImpl(`${base}/models/${m}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: String(prompt).slice(0, 2000) }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: ratio } },
        // من غير safetySettings: إعدادات السلامة الافتراضية بتاعة الموديل زي ما هي (الأكثر أمانًا).
      }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) { return { err: 'net', detail: e.name === 'TimeoutError' ? 'timeout' : 'network' }; }
  if (r.status === 401 || r.status === 403) return { err: 'auth', detail: r.status };
  if (r.status === 429) return { err: 'rate' };
  if (!r.ok) {
    let t = ''; try { t = (await r.text()).slice(0, 200); } catch { /* */ }
    return { err: 'http', detail: `${r.status} ${t.replace(key, '***')}` };
  }
  let j; try { j = await r.json(); } catch { return { err: 'bad' }; }
  if (j?.promptFeedback?.blockReason) return { err: 'safety', detail: j.promptFeedback.blockReason };
  const cand = j?.candidates?.[0];
  if (!cand) return { err: 'empty' };
  if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(cand.finishReason)) return { err: 'safety', detail: cand.finishReason };
  const parts = cand.content?.parts || [];
  const img = parts.find((p) => p.inlineData?.data);
  if (!img) return { err: cand.finishReason === 'STOP' ? 'empty' : 'safety', detail: cand.finishReason || '' };
  return {
    buffer: Buffer.from(img.inlineData.data, 'base64'),
    mimeType: img.inlineData.mimeType || 'image/png',
    text: parts.filter((p) => p.text).map((p) => p.text).join('\n').trim().slice(0, 500) || null,
    model: m,
  };
}

// الواجهة القابلة لإعادة الاستخدام: بتولّد صورة من وصف نصي وترجع Buffer.
// opts: { prompt, aspect, model } → { buffer, mimeType, model } أو { err, detail }
async function generateImage(opts = {}) {
  const prompt = String(opts.prompt || '').trim();
  if (!prompt) return { err: 'empty-prompt' };
  if (checkPrompt(prompt)) return { err: 'blocked' };
  return callApi({ prompt, aspect: opts.aspect, model: opts.model });
}

module.exports = {
  DEFAULTS, ASPECTS, DEF_MODEL, checkPrompt, hashPrompt, normalize,
  init, dailyCount, bumpUsage, logGen, checkLimits, cooldownLeft, markCooldown,
  saveSession, getSession, variationPrompt, generateImage, callApi, _setFetch,
};
