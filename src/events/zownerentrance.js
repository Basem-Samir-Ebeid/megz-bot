// MeGz: دخلة المالك العالمية. لما مالك البوت نفسه يدخل أي روم صوتي في أي سيرفر البوت
// موجود فيه، البوت يدخل ويشغّل مقطع الدخلة الخاص بالمالك مرة واحدة ويخرج — حتى لو
// المالك مش صاحب السيرفر ده، وبغض النظر عن تفعيل خدمة «صوت الدخول» في السيرفر.
// الإعداد من لوحة المالك في الداشبورد (جدول owner_entrance، صف واحد id=1).
// ملف مستقل تمامًا: لو الجدول مش موجود أو الدخلة مقفولة/مفيش مقطع، مفيش أي سلوك.
// نفس قواعد أمان الدخلة العادية: تخطي لو فيه موسيقى شغالة في السيرفر أو البوت
// مشغول باتصال صوتي، + كول داون 60 ثانية لكل سيرفر ضد التنقل السريع بين الرومات.
const { Events } = require('discord.js');
const { Readable } = require('stream');
const db = require('../db');
const access = require('../access');

const COOLDOWN_MS = 60 * 1000;
const lastPlay = new Map(); // guildId -> timestamp آخر تشغيل

let tableReady = false;
async function ensure() {
  if (tableReady) return;
  await db.q(`CREATE TABLE IF NOT EXISTS owner_entrance (id INTEGER PRIMARY KEY, enabled BOOLEAN DEFAULT false, name TEXT, mime TEXT, size INTEGER DEFAULT 0, seconds NUMERIC, data BYTEA, done BOOLEAN DEFAULT true, created_by TEXT, updated_at TIMESTAMPTZ DEFAULT now())`);
  tableReady = true;
}

// كاش مقطع الدخلة العالمية (30 ثانية — نفس نمط كاش الإعدادات في config/access)
let clipCache = { set: false, t: 0, v: null };
async function loadClip() {
  if (clipCache.set && Date.now() - clipCache.t < 30000) return clipCache.v;
  let v = null;
  try {
    await ensure();
    const { rows: [row] } = await db.q('SELECT enabled, seconds, data FROM owner_entrance WHERE id=1 AND done IS NOT FALSE');
    if (row && row.enabled && row.data) v = { seconds: row.seconds, data: row.data };
  } catch { v = null; } // الجدول لسه مش موجود (الداشبورد ما أنشأهوش) = الدخلة مقفولة
  clipCache = { set: true, t: Date.now(), v };
  return v;
}

// مين هو مالك البوت؟ مصدرين موجودين أصلًا في المشروع:
// ١) platform_settings.notify_user_id — الـ ID اللي المالك كاتبه في لوحة المالك (نفس اللي بيستثنيه وضع الصيانة).
// ٢) مالك تطبيق ديسكورد نفسه (client.application.owner) — ولو التطبيق ملك فريق بناخد كل أعضائه.
let appOwners = null; // Set بعد أول جلب ناجح
async function ownerIds(client) {
  const ids = new Set();
  try {
    const p = await access.platform();
    if (p && p.notify_user_id) ids.add(String(p.notify_user_id));
  } catch { /* تجاهل */ }
  if (client) {
    if (appOwners === null) {
      try {
        const app = client.application && client.application.owner ? client.application : await client.application.fetch();
        const o = app && app.owner;
        const set = new Set();
        if (o) {
          if (o.members) for (const m of o.members.values()) set.add(String(m.user ? m.user.id : m.id));
          else if (o.id) set.add(String(o.id));
        }
        if (set.size) appOwners = set;
      } catch { /* هنحاول تاني في الحدث الجاي */ }
    }
    if (appOwners) for (const id of appOwners) ids.add(id);
  }
  return ids;
}

function musicActive(guild) {
  try {
    const { useQueue } = require('discord-player');
    const qu = useQueue(guild.id);
    if (qu && (qu.isPlaying() || qu.tracks.size > 0 || qu.currentTrack)) return true;
  } catch { /* مفيش discord-player */ }
  return false;
}

async function play(guild, channel, data, seconds) {
  const maxMs = Math.min(200, Math.max(10, Number(seconds) || 15)) * 1000 + 15000;
  const v = require('discord-voip');
  if (v.getVoiceConnection(guild.id)) return 'busy'; // البوت متوصل في روم تاني (موسيقى أو دخلة تانية)
  const conn = v.joinVoiceChannel({ channelId: channel.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
  try {
    await v.entersState(conn, v.VoiceConnectionStatus.Ready, 10000);
    const player = v.createAudioPlayer();
    const res = v.createAudioResource(Readable.from([data]));
    conn.subscribe(player);
    player.play(res);
    await Promise.race([
      v.entersState(player, v.AudioPlayerStatus.Playing, 8000).then(() => v.entersState(player, v.AudioPlayerStatus.Idle, maxMs)),
      new Promise((r) => setTimeout(r, maxMs + 10000)),
    ]);
    player.stop(true);
    return 'ok';
  } finally {
    try { conn.destroy(); } catch { /* ignore */ }
  }
}

module.exports = {
  name: Events.VoiceStateUpdate,
  async execute(o, n) {
    try {
      if (!n.channelId || n.channelId === o.channelId) return; // دخول أو انتقال لروم جديد بس
      const member = n.member;
      if (!member || member.user.bot) return;
      const guild = n.guild;
      if (!guild) return;
      const owners = await ownerIds(n.client || guild.client);
      if (!owners.has(String(member.id))) return;
      const clip = await loadClip();
      if (!clip) return; // مقفولة أو مفيش مقطع
      if (Date.now() - (lastPlay.get(guild.id) || 0) < COOLDOWN_MS) return; // ضد سبام التنقل بين الرومات
      if (musicActive(guild)) return;
      const channel = n.channel;
      if (!channel) return;
      const perms = channel.permissionsFor(guild.members.me);
      if (!perms?.has(['ViewChannel', 'Connect', 'Speak'])) return;
      // لو المالك خرج قبل ما نبدأ، منشغّلش
      if (member.voice?.channelId !== channel.id) return;
      lastPlay.set(guild.id, Date.now());
      await play(guild, channel, clip.data, clip.seconds);
    } catch (e) { console.error('[owner-entrance]', e.message); }
  },
  // للهارنس بس
  _t: {
    COOLDOWN_MS,
    lastPlay,
    loadClip,
    ownerIds,
    reset() { clipCache = { set: false, t: 0, v: null }; appOwners = null; lastPlay.clear(); tableReady = false; },
  },
};
