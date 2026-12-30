const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const db = require('./db');
const botRole = require('./botRole');

// جسر الداشبورد ← البوت: الداشبورد بيكتب في bot_commands والبوت بينفّذ هنا.
// أي ميزة جديدة بتسجّل handler بـ register(kind, async (client, cmd) => 'نص النتيجة').
const handlers = new Map();
function register(kind, fn) { handlers.set(kind, fn); }

register('send_message', async (client, cmd) => {
  const p = cmd.payload || {};
  const guild = client.guilds.cache.get(cmd.guild_id);
  if (!guild) throw new Error('البوت مش في السيرفر ده');
  const ch = await guild.channels.fetch(String(p.channel_id)).catch(() => null);
  if (!ch || !ch.isTextBased() || ch.guildId !== guild.id) throw new Error('الروم مش موجود');
  const perms = ch.permissionsFor(guild.members.me);
  if (!perms?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages])) throw new Error('البوت معندوش صلاحية الكتابة في الروم ده');
  const opts = { allowedMentions: { parse: [] } };
  if (p.content) opts.content = String(p.content).slice(0, 2000);
  if (p.embed && (p.embed.title || p.embed.description)) {
    const e = new EmbedBuilder().setColor(parseInt(String(p.embed.color || '6c63ff').replace('#', ''), 16) || 0x6c63ff);
    if (p.embed.title) e.setTitle(String(p.embed.title).slice(0, 256));
    if (p.embed.description) e.setDescription(String(p.embed.description).slice(0, 4000));
    if (p.embed.footer) e.setFooter({ text: String(p.embed.footer).slice(0, 2048) });
    opts.embeds = [e];
  }
  if (!opts.content && !opts.embeds) throw new Error('الرسالة فاضية');
  const sent = await ch.send(opts);
  let out = `تم الإرسال في #${ch.name} · رسالة ${sent.id}`;
  // التثبيت اختياري: فشله مبيفشلش النشر نفسه، بيتدوّن كملحوظة في النتيجة
  if (p.pin) {
    try { await sent.pin(); out += ' · اتثبتت 📌'; }
    catch { out += ' · (التثبيت فشل — البوت محتاج صلاحية إدارة الرسائل في الروم دي)'; }
  }
  return out;
});

// زر Restart الأدمن بيعيد العيلة الستة: الأمر بييجي للأساسي (من غير
// target_bot، أو scope=family/all صراحة) فالأساسي بيوزّع أمر restart_bot
// لكل بوت عيلة عبر نفس طابور bot_commands + pg_notify('megz_bot_commands')
// (نفس آلية إدراج الداشبورد)، وكل بوت بيعلّم أمره «تم» ويخرج نضيف وواتش
// دوج مجلده (megz-service) بيرجّعه — من غير قتل node عشوائي ولا لمس آلية
// الريستارت على الجهاز. أمر موجّه صراحة لبوت واحد (target_bot) بيعيد
// البوت ده بس، فلو الداشبورد بعت ستة أوامر منفصلة مفيش توزيع مكرر.
function restartTargets(cmd, selfId = botRole.me.id) {
  const p = cmd?.payload || {};
  const scope = String(p.scope || '').trim().toLowerCase();
  const explicit = String(p.target_bot || p.target_role || '').trim().toLowerCase();
  if (selfId !== 'main') return [];
  if (scope === 'family' || scope === 'all') return botRole.IDS.filter((id) => id !== 'main');
  if (explicit) return []; // موجّه لبوت بعينه (حتى لو main) = ريستارت فردي
  return botRole.IDS.filter((id) => id !== 'main'); // زر الأدمن الافتراضي = العيلة كلها
}
async function fanOutFamilyRestart(cmd, q = db.q) {
  const targets = restartTargets(cmd);
  for (const id of targets) {
    await q(`INSERT INTO bot_commands(guild_id,kind,payload,created_by,created_by_name)
             VALUES($1,'restart_bot',$2,$3,$4)`,
    [cmd.guild_id || null,
      JSON.stringify({ target_bot: id, scope: 'self', via: 'family_restart', parent_id: cmd.id || null }),
      cmd.created_by || null, cmd.created_by_name || null]);
  }
  if (targets.length) await q("SELECT pg_notify('megz_bot_commands', $1)", [JSON.stringify({ kind: 'restart_bot', scope: 'family' })]).catch(() => {});
  return targets;
}

register('restart_bot', async (client, cmd) => {
  // إعادة تشغيل من لوحة الأدمن: بنعلّم الأمر «تم» بنفسنا الأول (لأن العملية
  // هتموت بعد الخروج)، وبعدين خروج نضيف — megz-service (الواتش دوج) بيرجّع
  // البوت تلقائيًا خلال ~15 ثانية، وده هو مسار الريستارت المقصود.
  let targets = [];
  try { targets = await fanOutFamilyRestart(cmd); }
  catch (e) { console.error('[bridge] family restart fan-out:', e.message); }
  const result = targets.length
    ? `جارٍ إعادة تشغيل عيلة MeGz الستة (الأساسي + ${targets.map((id) => botRole.NAMES[id] || id).join(' + ')}) — كل بوت هيرجع خلال ثواني`
    : 'جارٍ إعادة التشغيل — البوت هيرجع خلال ثواني';
  await db.q("UPDATE bot_commands SET status='done', result=$2, done_at=NOW() WHERE id=$1", [cmd.id, result]).catch(() => {});
  setTimeout(() => process.exit(0), 1500);
  return result;
});

// تنفيذ الأوامر: سلسلة لكل سيرفر (الترتيب محفوظ جوه السيرفر)، وسيرفرات
// مختلفة بالتوازي. قبل كده أمر معلّق واحد (بحث يوتيوب مثلًا) كان بيحجب
// الجسر كله لأن tick تسلسلي وbusy بيمنع أي فحص جديد لحد ما يخلص.
const guildChains = new Map();
const CMD_TIMEOUT_MS = 90000;
function runCommand(client, cmd) {
  const key = String(cmd.guild_id || 'global');
  const prev = guildChains.get(key) || Promise.resolve();
  const run = prev.then(async () => {
    let status = 'done', result = '';
    const t0 = Date.now();
    try {
      const fn = handlers.get(cmd.kind);
      if (!fn) throw new Error(`نوع أمر غير معروف: ${cmd.kind}`);
      let timer;
      result = (await Promise.race([
        Promise.resolve().then(() => fn(client, cmd)).finally(() => clearTimeout(timer)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`الأمر خد أكتر من ${CMD_TIMEOUT_MS / 1000} ثانية واتوقف — جرّب تاني`)), CMD_TIMEOUT_MS); }),
      ])) || '';
    } catch (e) { status = 'error'; result = String(e.message || e).slice(0, 300); console.error('[bridge]', cmd.kind, e.message); }
    console.log(`[bridge] ${cmd.kind} ${status} في ${Date.now() - t0}ms`);
    await db.q('UPDATE bot_commands SET status=$2, result=$3, done_at=NOW() WHERE id=$1', [cmd.id, status, result]).catch(() => {});
  }).catch((e) => console.error('[bridge]', e.message));
  guildChains.set(key, run);
  run.finally(() => { if (guildChains.get(key) === run) guildChains.delete(key); });
  return run;
}

// استلام ذرّي: UPDATE ... FOR UPDATE SKIP LOCKED بيضمن إن مهمة واحدة
// ما تتنفذش مرتين حتى لو كذا نسخة/بوت فحصوا الطابور في نفس اللحظة —
// اللي يخسر السباق بيتخطى الصف المقفول بدل ما يستنى أو يكرر التنفيذ.
const CLAIM_SQL = `UPDATE bot_commands SET status='running' WHERE id IN (
       SELECT id FROM bot_commands WHERE status='pending'
         AND COALESCE(NULLIF(payload->>'target_bot',''), NULLIF(payload->>'target_role',''), 'main') = $1
       ORDER BY id LIMIT 5 FOR UPDATE SKIP LOCKED) RETURNING *`;
async function claimCommands(q, botId) {
  const { rows } = await q(CLAIM_SQL, [botId]);
  return rows;
}
async function tick(client) {
  // عيلة MeGz: كل بوت بياخد أوامره بس (payload.target_bot، وغيابه = main).
  const rows = await claimCommands(db.q, botRole.me.id);
  for (const cmd of rows) runCommand(client, cmd); // من غير انتظار: الفحص ما يتعطّلش
}

// إبطال كاش الإعدادات/المنصة عند حفظ الداشبورد: pg_notify('megz_config',
// '{"guild_id":"...","service":"..."}') — الحقلين اختياريين، وغيابهما أو
// payload مش JSON = إبطال كامل (آمن). بيشتغل على نفس اتصال LISTEN بتاع
// bot_commands فمفيش اتصالات زيادة فوق حد Supabase (22/50).
function handleConfigNotify(payload) {
  let gid = null, service = null;
  try {
    const p = JSON.parse(String(payload || ''));
    if (p && typeof p === 'object') {
      gid = p.guild_id ? String(p.guild_id) : null;
      service = p.service ? String(p.service) : null;
    }
  } catch { /* payload فاضي/مش JSON = إبطال كامل */ }
  try { require('./config').invalidate(gid, service); } catch { /* ignore */ }
  try { require('./access').invalidate(gid); } catch { /* ignore */ }
  try { db.invalidateSettings(gid); } catch { /* ignore */ }
  try { require('./services').invalidate(gid); } catch { /* ignore */ }
  try { require('./stream').invalidateConfig(gid); } catch { /* ignore */ }
  return { gid, service };
}

async function startBridge(client) {
  try {
    await db.q(`CREATE TABLE IF NOT EXISTS bot_commands (
      id SERIAL PRIMARY KEY, guild_id TEXT, kind TEXT, payload JSONB DEFAULT '{}', status TEXT DEFAULT 'pending',
      result TEXT DEFAULT '', created_by TEXT, created_by_name TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), done_at TIMESTAMPTZ)`);
    // أوامر فضلت "بيتنفّذ" لو البوت وقف في النص
    // التنضيف مقصور على أوامر البوت ده بس — بوت عيلة تاني ميمسحش أوامر غيره.
    const mine = "COALESCE(NULLIF(payload->>'target_bot',''), NULLIF(payload->>'target_role',''), 'main') = $1";
    await db.q(`UPDATE bot_commands SET status='error', result='البوت وقف قبل التنفيذ', done_at=NOW() WHERE status='running' AND ${mine}`, [botRole.me.id]);
    await db.q(`UPDATE bot_commands SET status='error', result='انتهت المهلة', done_at=NOW() WHERE status='pending' AND created_at < NOW() - interval '10 minutes' AND ${mine}`, [botRole.me.id]);
  } catch (e) { console.error('[bridge] schema:', e.message); }
  if (botRole.me.role === 'main' || botRole.me.role === 'music') { try { require('./musicControl').init(client, register); } catch (e) { console.error('[bridge] music-control:', e.message); } }
  // 👑 مهام القائد: الأساسي يوزّع، المختص ينفّذ هنا (بوابات الاشتراك محفوظة)
  if (botRole.me.role === 'quran') {
    const radio = require('./quranRadio'); const access = require('./access');
    const { RECITERS, surahName } = require('./quranData');
    const fmt = (r) => `سورة ${surahName(r.surah)} (${r.surah}/114) بصوت ${(RECITERS[r.reciter] || RECITERS.alafasy).name}`;
    const gate = async (cmd) => {
      const g = await access.familyGate('quran', cmd.guild_id, cmd.created_by, 'quran').catch(() => ({ ok: true }));
      if (!g.ok) throw new Error('👑 MeGz Islamic متاح للمشتركين فقط في السيرفر ده — اشترك من الداشبورد وهيشتغل على طول.');
      if (!(await access.ok(cmd.guild_id, 'quranradio').catch(() => false))) throw new Error('خدمة إذاعة القرآن مش مفعّلة في السيرفر ده — فعّلها من الداشبورد.');
    };
    const guildOf = (c, cmd) => { const g = c.guilds.cache.get(cmd.guild_id); if (!g) throw new Error('البوت مش في السيرفر ده'); return g; };
    register('quran_play', async (c, cmd) => { await gate(cmd); const r = await radio.playCmd(guildOf(c, cmd)); if (r.error) throw new Error(r.error); return r.queued ? `الإذاعة هتبدأ من ${fmt(r)} أول ما الموسيقى تخلص` : `الإذاعة اشتغلت 📻 ${fmt(r)}`; });
    register('quran_stop', async (c, cmd) => { await gate(cmd); const r = await radio.stopCmd(guildOf(c, cmd)); return `الإذاعة وقفت ⏹️ آخر مكان: ${fmt(r)}`; });
    register('quran_next', async (c, cmd) => { await gate(cmd); const r = await radio.skipCmd(guildOf(c, cmd), 1); return `⏭️ ${fmt(r)}`; });
    register('quran_status', async (c, cmd) => { const s = await radio.statusCmd(guildOf(c, cmd)); return `📻 إذاعة القرآن ${s.playing ? 'شغالة دلوقتي ▶️' : 'واقفة ⏹️'} · ${fmt(s)}`; });
  }
  if (botRole.me.role === 'voice') {
    register('voice_status', async (c, cmd) => {
      const access = require('./access'); const cfgMod = require('./config');
      const g = c.guilds.cache.get(cmd.guild_id); if (!g) throw new Error('البوت مش في السيرفر ده');
      const gate = await access.familyGate('voice', cmd.guild_id, cmd.created_by).catch(() => ({ ok: true }));
      if (!gate.ok) throw new Error('👑 MeGz Voice متاح للمشتركين فقط في السيرفر ده — اشترك من الداشبورد وهيشتغل على طول.');
      const cfg = await cfgMod.get(cmd.guild_id, 'voiceguard').catch(() => ({}));
      const inVoice = g.members.me?.voice?.channel;
      return `🛡️ حارس الصوت ${cfg.enabled ? 'مفعّل' : 'مقفول من الإعدادات'}${inVoice ? ` · موجود في روم ${inVoice.name}` : ' · مش في روم صوتي دلوقتي'}`;
    });
  }
  // أي ملف في src/features بيتحمّل تلقائيًا: module.exports = { init(client, register) }
  try {
    const fs = require('fs'), path = require('path');
    const dir = path.join(__dirname, 'features');
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && botRole.featureFileAllowed(botRole.me.role, x))) {
      try { require(path.join(dir, f)).init(client, register); console.log('[bridge] feature:', f); } catch (e) { console.error('[bridge] feature', f, e.message); }
    }
  } catch (e) { console.error('[bridge] features:', e.message); }
  let busy = false;
  const poll = async () => {
    if (busy) return; busy = true;
    try { await tick(client); } catch (e) { console.error('[bridge]', e.message); }
    busy = false;
  };
  // LISTEN/NOTIFY هو الأساسي (تنفيذ فوري)؛ الفحص ده احتياطي بس لو الـLISTEN وقع،
  // فكل 5 دقايق كفاية (تخفيض استهلاك Neon). فحص فوري مرة عند البدء عشان أي
  // أوامر معلّقة من قبل الريستارت متستناش أول دورة.
  poll();
  // احتياطي كل دقيقة (كان 5 دقايق): لو LISTEN وقع، أقصى تأخير دقيقة.
  setInterval(poll, 60000);
  // LISTEN/NOTIFY: الداشبورد بيبعت pg_notify('megz_bot_commands') بعد كل إدراج،
  // فالأمر بيتنفّذ فورًا. اتصال مخصص منفصل عن الـPool، مع إعادة اتصال
  // تلقائية لو وقع (Neon بيقفل الاتصالات الخاملة) — قبل كده الوقعة كانت
  // صامتة والتنفيذ يرجع للاستطلاع البطيء لحد الريستارت.
  const { Client } = require('pg');
  let listenDelay = 5000;
  const connectListener = async () => {
    const listener = new Client({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      keepAlive: true,
      application_name: `${db.applicationNameFor()}-listen`,
    });
    let dead = false;
    const reconnect = (why) => {
      if (dead) return; dead = true;
      console.error('[bridge] listen وقع (الاستطلاع شغال، إعادة اتصال):', why);
      listener.end().catch(() => {});
      setTimeout(connectListener, listenDelay);
      listenDelay = Math.min(listenDelay * 2, 60000);
    };
    listener.on('error', (e) => reconnect(e.message));
    listener.on('end', () => reconnect('connection ended'));
    listener.on('notification', (msg) => {
      if (msg.channel === 'megz_config') handleConfigNotify(msg.payload);
      else poll();
    });
    try {
      await listener.connect();
      await listener.query('LISTEN megz_bot_commands');
      await listener.query('LISTEN megz_config');
      listenDelay = 5000;
      console.log('[bridge] LISTEN megz_bot_commands + megz_config جاهز');
      poll(); // أي أوامر اتراكمت أثناء الوقعة
    } catch (e) { reconnect(e.message); }
  };
  connectListener();
}

module.exports = { startBridge, register, CLAIM_SQL, claimCommands, handleConfigNotify, restartTargets, fanOutFamilyRestart };
