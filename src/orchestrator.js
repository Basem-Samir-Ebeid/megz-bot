'use strict';
// 👑 الأساسي قائد العيلة (هجين): المستخدم يطلب من الأساسي، الأساسي يوزّع المهمة
// عبر طابور bot_commands (pg_notify + SKIP LOCKED = تنفيذ مرة واحدة) على البوت
// المختص، المختص ينفّذ في رومه ويرجع النتيجة، والأساسي يرد. أوامر كل بوت
// المباشرة تفضل شغالة زي ما هي.
const db = require('./db');
const botRole = require('./botRole');

const norm = (s) => String(s || '')
  .replace(/[ً-ٰٟ]/g, '')
  .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/\s+/g, ' ').trim().toLowerCase();

const BOT_ALIASES = [
  ['pop', /(بوب|\bpop\b)/], ['rock', /(روك|\brock\b)/], ['jazz', /(جاز|\bjazz\b)/],
  ['quran', /(اسلاميك|islamic|قران|قرآن)/], ['voice', /(فويس|\bvoice\b|حارس الصوت)/],
];
function pickBot(t, fallback) {
  for (const [id, re] of BOT_ALIASES) if (re.test(t)) return id;
  return fallback;
}

// يرجع {target, kind, payload, label} أو null لو مش طلب عيلة.
function parseRequest(raw) {
  const t = norm(raw);
  if (!t || t.length > 500) return null;
  const isQuran = /(قران|قرآن|اذاعه|إذاعه|اسلاميك|islamic|سوره)/.test(t);
  const isVoice = /(حارس الصوت|فويس|voice)/.test(t);
  // قرآن / Islamic
  if (isQuran) {
    if (/(وقف|اقفل|اطفي|stop)/.test(t)) return { target: 'quran', kind: 'quran_stop', payload: {}, label: 'إيقاف إذاعة القرآن' };
    if (/(التالي|اللي بعدها|next|skip|تخطي)/.test(t)) return { target: 'quran', kind: 'quran_next', payload: {}, label: 'السورة اللي بعدها' };
    if (/(حاله|شغال|ايه اللي|now|status)/.test(t) && !/(شغل|ابدأ|ابدا|play)/.test(t)) return { target: 'quran', kind: 'quran_status', payload: {}, label: 'حالة إذاعة القرآن' };
    if (/(شغل|ابدأ|ابدا|play|افتح)/.test(t)) return { target: 'quran', kind: 'quran_play', payload: {}, label: 'تشغيل إذاعة القرآن' };
    return null;
  }
  // حارس الصوت
  if (isVoice) {
    if (/(حاله|شغال|status|ايه)/.test(t)) return { target: 'voice', kind: 'voice_status', payload: {}, label: 'حالة حارس الصوت' };
    return null;
  }
  // موسيقى
  const musicBot = pickBot(t, 'pop');
  if (['pop', 'rock', 'jazz'].includes(musicBot)) {
    if (/(وقف|اقفل|اطفي|stop)/.test(t) && /(اغنيه|أغنيه|موسيقي|music|الاغاني|الأغاني|بوب|روك|جاز|pop|rock|jazz)/.test(t))
      return { target: musicBot, kind: 'music_stop', payload: {}, label: 'إيقاف الموسيقى' };
    if (/(تخطي|التالي|skip|next)/.test(t) && /(اغنيه|أغنيه|موسيقي|music|بوب|روك|جاز|pop|rock|jazz|الاغنيه)/.test(t))
      return { target: musicBot, kind: 'music_skip', payload: {}, label: 'تخطي الأغنية' };
    if (/(ايقاف مؤقت|وقف مؤقت|pause)/.test(t)) return { target: musicBot, kind: 'music_pause', payload: {}, label: 'إيقاف مؤقت' };
    if (/(كمل|resume|استأنف|استانف)/.test(t) && /(اغنيه|موسيقي|بوب|روك|جاز|pop|rock|jazz)/.test(t))
      return { target: musicBot, kind: 'music_resume', payload: {}, label: 'استئناف الموسيقى' };
    const m = String(raw || '').match(/^(?:شغل|شغّل|play|حط|اسمع)\s+(.+)$/i);
    if (m) {
      let query = m[1].replace(/\s+(?:على|في|بـ|ب)\s+(?:بوب|روك|جاز|pop|rock|jazz)\s*$/i, '').trim();
      if (query) return { target: musicBot, kind: 'music_play', payload: { query }, label: `تشغيل «${query}»` };
    }
  }
  return null;
}

async function targetOnline(target) {
  const { rows } = await db.q(
    `SELECT last_heartbeat FROM bot_family_status WHERE bot_id=$1 AND last_heartbeat > NOW() - interval '3 minutes'`,
    [target]).catch(() => ({ rows: [] }));
  return rows.length > 0;
}

// إرسال مهمة وانتظار النتيجة. التنفيذ مرة واحدة مضمون بـSKIP LOCKED في الجسر.
async function dispatch({ guildId, userId, userName, req, timeoutMs = 45000 }) {
  const name = botRole.NAMES[req.target] || req.target;
  if (!(await targetOnline(req.target)))
    return { ok: false, text: `⚠️ **${name}** أوفلاين دلوقتي، مقدرش أنفّذ «${req.label}». جرّب تاني لما يرجع، أو اطلب مني مباشرة.` };
  const payload = { ...req.payload, target_bot: req.target, orchestrated: true };
  const { rows } = await db.q(
    `INSERT INTO bot_commands(guild_id,kind,payload,status,created_by,created_by_name)
     VALUES($1,$2,$3,'pending',$4,$5) RETURNING id`,
    [guildId, req.kind, JSON.stringify(payload), userId, userName || '']);
  const id = rows[0].id;
  await db.q(`SELECT pg_notify('megz_bot_commands','')`).catch(() => {});
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200));
    const { rows: r2 } = await db.q('SELECT status,result FROM bot_commands WHERE id=$1', [id]).catch(() => ({ rows: [] }));
    const row = r2[0];
    if (!row) break;
    if (row.status === 'done') return { ok: true, text: `✅ **${name}** نفّذ: ${row.result || req.label}` };
    if (row.status === 'error') return { ok: false, text: `❌ **${name}** مقدرش ينفّذ «${req.label}»: ${row.result || 'خطأ غير معروف'}` };
  }
  return { ok: false, text: `⏳ بعت «${req.label}» لـ**${name}** ولسه مستني رده، ممكن يكون مشغول. شيّك عليه بعد شوية.` };
}

module.exports = { parseRequest, dispatch, targetOnline, norm };
