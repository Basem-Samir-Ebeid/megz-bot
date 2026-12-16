// 🎙️ حارس الصوت: البوت يقعد في روم صوتية محددة أو يتنقل بين كل الرومات للأكثر نشاطًا
// (وضع all)، يسمع لحظيًا (بلا تسجيل دائم)،
// يحوّل الكلام لنص عبر Gemini، ولو فيه شتيمة/إهانة: تحذير ثم طرد حسب إعدادات الأدمن.
//
// حدود صريحة:
// - النسخ الصوتي تقريبي (لهجات/ضوضاء/كلام متداخل) — عشان كده الافتراضي تحذير أولًا.
// - يحتاج AI_API_KEY (Gemini) في .env؛ من غيره الخدمة تقعد في الروم وتلوّج بس، بلا إجراءات.
// - تعارض الصوت: البوت له اتصال صوتي واحد لكل سيرفر؛ لو الموسيقى/إذاعة القرآن شغالة
//   في روم تانية، الحارس مش هيزاحمها (بيستنى/يتنازل) ويلوّج التعارض.
// - الخصوصية: المقطع في الذاكرة فقط لحد النسخ ثم يُرمى؛ النص المسموع بيتسجل في لوج
//   الإجراء فقط عند مخالفة، وتنبيه «الروم مراقب» يتبعت عند بدء المراقبة.
const { Events, PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const db = require('../db');
const core = require('../voiceGuardCore');

let voiceLib = null; let prism = null;
try { voiceLib = require('@discordjs/voice'); } catch { /* موجود عادة مع discord-player */ }
try { prism = require('prism-media'); } catch { /* فك Opus */ }

const sessions = new Map(); // guildId -> { conn, channelId }
const strikes = new Map();  // guildId:userId -> { n, t }
const STRIKE_WINDOW_MS = 30 * 60 * 1000;
const MAX_SEGMENT_MS = 15000;

async function ensureTable() {
  await db.q(`CREATE TABLE IF NOT EXISTS voice_guard_log (
    id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, channel_id TEXT,
    word TEXT, transcript TEXT, action TEXT, created_at TIMESTAMPTZ DEFAULT now())`);
}

async function transcribe(wav) {
  const key = process.env.AI_API_KEY;
  if (!key) return null;
  const model = process.env.VOICE_GUARD_MODEL || 'gemini-2.5-flash-lite';
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [
        { text: 'انسخ الكلام في المقطع الصوتي حرفيًا كما قيل (عربي أو إنجليزي). لو مفيش كلام واضح ارجع بسطر فاضي. النص فقط بلا شرح.' },
        { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } },
      ] }],
      generationConfig: { temperature: 0 },
    }),
  });
  if (!res.ok) { console.error('[voiceguard] Gemini', res.status); return null; }
  const j = await res.json().catch(() => null);
  return j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ').trim() || null;
}

async function act(guild, member, cfg, detection, transcript, channelId) {
  const key = `${guild.id}:${member.id}`;
  const now = Date.now();
  const s = strikes.get(key);
  const prev = s && now - s.t < STRIKE_WINDOW_MS ? s.n : 0;
  const action = core.decide({ detection, strikes: prev, cfg });
  strikes.set(key, { n: prev + 1, t: now });
  await db.q('INSERT INTO voice_guard_log(guild_id,user_id,channel_id,word,transcript,action) VALUES($1,$2,$3,$4,$5,$6)',
    [guild.id, member.id, channelId, detection.word, String(transcript).slice(0, 500), action]).catch(() => {});
  const logCh = cfg.log_channel ? guild.channels.cache.get(cfg.log_channel) : null;
  const line = `🎙️ حارس الصوت: <@${member.id}> قال «${String(transcript).slice(0, 200)}» (لفظ: ${detection.word}) — الإجراء: ${action === 'kick' ? 'طرد' : 'تحذير'}`;
  if (logCh?.isTextBased?.()) logCh.send(line).catch(() => {});
  if (action === 'kick') {
    if (member.kickable) await member.kick(`حارس الصوت: إهانة صوتية (${detection.word})`).catch(() => {});
    else if (logCh?.isTextBased?.()) logCh.send('⚠️ مقدرتش أطرد العضو (روله أعلى من رول البوت أو مفيش صلاحية طرد).').catch(() => {});
  } else {
    member.send(`⚠️ تحذير من حارس الصوت في **${guild.name}**: اتسمعت إهانة («${detection.word}»). التكرار ممكن يؤدي للطرد.`).catch(() => {});
  }
}

function listen(guild, conn, cfg) {
  const receiver = conn.receiver;
  receiver.speaking.on('start', (userId) => {
    cfg = sessions.get(guild.id)?.cfg || cfg; // أحدث إعدادات من آخر مزامنة
    const member = guild.members.cache.get(userId);
    if (!member || core.isExempt({
      bot: member.user.bot, isOwner: guild.ownerId === userId,
      isAdmin: member.permissions.has(PermissionFlagsBits.Administrator),
      roleIds: [...member.roles.cache.keys()],
    }, cfg)) return;
    if (!prism?.opus?.Decoder) return;
    const opus = receiver.subscribe(userId, { end: { behavior: voiceLib.EndBehaviorType.AfterSilence, duration: 800 } });
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    const chunks = []; let bytes = 0;
    const cap = 48000 * 2 * 2 * (MAX_SEGMENT_MS / 1000);
    opus.pipe(decoder);
    decoder.on('data', (d) => { if (bytes < cap) { chunks.push(d); bytes += d.length; } });
    decoder.on('end', async () => {
      if (bytes < 48000 * 2 * 2 * 0.7) return; // أقصر من 0.7 ثانية: ضوضاء
      const wav = core.pcmToWav(Buffer.concat(chunks));
      const text = await transcribe(wav).catch(() => null);
      if (!text) return;
      const detection = core.detect(text, cfg);
      if (detection) await act(guild, member, cfg, detection, text, conn.joinConfig.channelId).catch(() => {});
    });
    decoder.on('error', () => {});
  });
}

const lastActivity = new Map(); // guildId:channelId -> ms (آخر دخول/حركة صوتية معروفة)
const lastNotice = new Map();   // guildId:channelId -> ms (ضد تكرار تنبيه «الروم مراقب»)
const NOTICE_COOLDOWN_MS = 30 * 60 * 1000;
let clientRef = null;
const syncTimers = new Map();

function roomsOf(guild) {
  const rooms = [];
  for (const ch of guild.channels.cache.values()) {
    if (!ch?.isVoiceBased?.() || ch.id === guild.afkChannelId) continue;
    const members = [...(ch.members?.values?.() || [])].filter((m) => !m.user.bot).length;
    rooms.push({ id: ch.id, members, lastActivity: lastActivity.get(`${guild.id}:${ch.id}`) || 0 });
  }
  return rooms;
}

async function syncGuild(client, guild) {
  const cfg = { ...core.DEFAULTS, ...(await config.get(guild.id, 'voiceguard').catch(() => ({}))) };
  const cur = sessions.get(guild.id);
  const allMode = cfg.mode === 'all';
  if (!cfg.enabled || (!allMode && !cfg.channel)) {
    if (cur) { cur.conn.destroy(); sessions.delete(guild.id); }
    return;
  }
  if (!voiceLib) { console.error('[voiceguard] @discordjs/voice غير متاح'); return; }
  // الروم المطلوبة: محددة في وضع single، أو الأكثر نشاطًا في وضع all (تنقّل لا تزامن:
  // اتصال صوتي واحد فقط لكل سيرفر، فالبوت يراقب روم واحدة في كل لحظة).
  const targetId = allMode
    ? core.pickRoom(roomsOf(guild), cfg, cur?.channelId || null, cur?.joinedAt || 0, Date.now())
    : cfg.channel;
  if (!targetId) { // كل الرومات فاضية/مستثناة: اخرج واستنى نشاط
    if (cur) { cur.conn.destroy(); sessions.delete(guild.id); }
    return;
  }
  const channel = guild.channels.cache.get(targetId);
  if (!channel?.isVoiceBased?.()) return;
  const existing = voiceLib.getVoiceConnection(guild.id);
  if (existing && (!cur || existing !== cur.conn)) {
    // الموسيقى/إذاعة القرآن مستخدمة الاتصال — الحارس يتنازل ومش بيزاحمها.
    if (cur) sessions.delete(guild.id);
    console.log(`[voiceguard] ${guild.name}: الاتصال الصوتي مشغول (موسيقى/إذاعة)، الحارس مستني`);
    return;
  }
  if (cur && cur.channelId === targetId) { cur.cfg = cfg; return; }
  if (cur) cur.conn.destroy();
  const conn = voiceLib.joinVoiceChannel({
    channelId: targetId, guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator, selfDeaf: false, selfMute: true,
  });
  sessions.set(guild.id, { conn, channelId: targetId, joinedAt: Date.now(), cfg });
  listen(guild, conn, cfg);
  const noticeKey = `${guild.id}:${targetId}`;
  if (cfg.notice && cfg.log_channel && Date.now() - (lastNotice.get(noticeKey) || 0) > NOTICE_COOLDOWN_MS) {
    lastNotice.set(noticeKey, Date.now());
    const logCh = guild.channels.cache.get(cfg.log_channel);
    if (logCh?.isTextBased?.()) logCh.send(`🎙️ حارس الصوت شغال في <#${targetId}>${allMode ? ' (وضع كل الرومات: بيتنقل للروم الأكثر نشاطًا)' : ''}: الروم مراقب لحظيًا ضد الشتائم (بلا تسجيل دائم).`).catch(() => {});
  }
  if (!process.env.AI_API_KEY) console.error('[voiceguard] AI_API_KEY غير مضبوط — المراقبة بلا نسخ/إجراءات');
  if (!prism?.opus?.Decoder) console.error('[voiceguard] prism-media غير متاح — فك الصوت مش شغال');
}

function scheduleSync(guild) {
  if (!clientRef || syncTimers.has(guild.id)) return;
  syncTimers.set(guild.id, setTimeout(() => {
    syncTimers.delete(guild.id);
    syncGuild(clientRef, guild).catch(() => {});
  }, 3000).unref?.());
}

module.exports = [
  {
    name: Events.ClientReady,
    once: true,
    async execute(client) {
      clientRef = client;
      await ensureTable().catch(() => {});
      const tick = async () => { for (const g of client.guilds.cache.values()) await syncGuild(client, g).catch(() => {}); };
      await tick();
      setInterval(tick, 30000).unref?.();
    },
  },
  {
    // نشاط صوتي جديد (دخول/تنقل/فك كتم): حدّث آخر نشاط وجدول مزامنة سريعة
    // عشان وضع «كل الرومات» يلحق الروم النشطة بدل انتظار الدورة الدورية.
    name: Events.VoiceStateUpdate,
    execute(oldState, newState) {
      const guild = newState.guild;
      if (!guild || newState.member?.user?.bot) return;
      if (newState.channelId) lastActivity.set(`${guild.id}:${newState.channelId}`, Date.now());
      if (oldState.channelId !== newState.channelId || (oldState.selfMute && !newState.selfMute)) scheduleSync(guild);
    },
  },
];
