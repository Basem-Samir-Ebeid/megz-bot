// 🎙️ حارس الصوت: البوت يقعد في روم صوتية محددة، يسمع لحظيًا (بلا تسجيل دائم)،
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

async function syncGuild(client, guild) {
  const cfg = { ...core.DEFAULTS, ...(await config.get(guild.id, 'voiceguard').catch(() => ({}))) };
  const cur = sessions.get(guild.id);
  if (!cfg.enabled || !cfg.channel) {
    if (cur) { cur.conn.destroy(); sessions.delete(guild.id); }
    return;
  }
  if (!voiceLib) { console.error('[voiceguard] @discordjs/voice غير متاح'); return; }
  const channel = guild.channels.cache.get(cfg.channel);
  if (!channel?.isVoiceBased?.()) return;
  const existing = voiceLib.getVoiceConnection(guild.id);
  if (existing && existing.joinConfig.channelId !== cfg.channel && !cur) {
    // الموسيقى/الإذاعة مستخدمة الاتصال في روم تانية — منزاحمش.
    console.log(`[voiceguard] ${guild.name}: الاتصال الصوتي مشغول (موسيقى/إذاعة)، الحارس مستني`);
    return;
  }
  if (cur && cur.channelId === cfg.channel) return;
  if (cur) cur.conn.destroy();
  const conn = voiceLib.joinVoiceChannel({
    channelId: cfg.channel, guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator, selfDeaf: false, selfMute: true,
  });
  sessions.set(guild.id, { conn, channelId: cfg.channel });
  listen(guild, conn, cfg);
  if (cfg.notice && cfg.log_channel) {
    const logCh = guild.channels.cache.get(cfg.log_channel);
    if (logCh?.isTextBased?.()) logCh.send(`🎙️ حارس الصوت شغال في <#${cfg.channel}>: الروم مراقب لحظيًا ضد الشتائم (بلا تسجيل دائم).`).catch(() => {});
  }
  if (!process.env.AI_API_KEY) console.error('[voiceguard] AI_API_KEY غير مضبوط — المراقبة بلا نسخ/إجراءات');
  if (!prism?.opus?.Decoder) console.error('[voiceguard] prism-media غير متاح — فك الصوت مش شغال');
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    await ensureTable().catch(() => {});
    const tick = async () => { for (const g of client.guilds.cache.values()) await syncGuild(client, g).catch(() => {}); };
    await tick();
    setInterval(tick, 60000).unref?.();
  },
};
