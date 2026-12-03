// MeGz: صوت الدخول. لما شخص مربوط بمقطع يدخل روم صوتي، البوت يدخل ويشغّل المقطع ويخرج.
// البوت بيلحق صاحبه: لو بدّل روم أثناء التشغيل بنوقّف المقطع فورًا وندخل وراه الروم
// الجديدة، ولو خرج من الصوت خالص بنخرج وراه. الموسيقى ليها الأولوية دايمًا: لو في
// مقطع موسيقى شغال أو البوت قاعد في روم بجلسة موسيقى، الدخول بيتنازل وميزاحمش الجلسة.
// ملف مستقل (مفيش تعديل على أي ملف تاني). المقاطع والأشخاص بتتضاف من الداشبورد (جدولي entrance_tracks و entrance_users).
const { Events } = require('discord.js');
const { Readable } = require('stream');
const db = require('../db');
const cfg = require('../config');

let ready = false;
async function ensure() {
  if (ready) return;
  await db.q(`CREATE TABLE IF NOT EXISTS entrance_tracks (id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT, size INTEGER, seconds NUMERIC, data BYTEA NOT NULL, created_by TEXT, created_at TIMESTAMPTZ DEFAULT now(), done BOOLEAN DEFAULT true)`);
  await db.q('ALTER TABLE entrance_tracks ADD COLUMN IF NOT EXISTS done BOOLEAN DEFAULT true');
  await db.q(`CREATE TABLE IF NOT EXISTS entrance_users (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT, track_id INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id))`);
  ready = true;
}

const chain = new Map(); // guildId -> { p: Promise, n: عدد المنتظرين }
// جلسة الدخول الحالية بتاعتنا لكل سيرفر: { userId, channelId, conn, player, stopped }
// بيها بنميّز اتصالنا من أي اتصال تاني (أذان/موسيقى) وبنعرف نوقّف التشغيل فورًا
// لو صاحبه بدّل روم أو خرج، بدل ما البوت يفضل قاعد في الروم القديمة لحد آخر المقطع.
const active = new Map();

function musicActive(guild) {
  try {
    const { useQueue } = require('discord-player');
    const qu = useQueue(guild.id);
    if (qu && (qu.isPlaying() || qu.tracks.size > 0 || qu.currentTrack)) return true;
  } catch { /* مفيش discord-player */ }
  return false;
}

// بيوقّف تشغيل الدخول الحالي لو صاحبه هو userId (تبديل روم/خروج من الصوت):
// إيقاف المشغّل بيخلّي play() تلفّ وتدمّر الاتصال فورًا فالبوت يلحق صاحبه من غير انتظار.
function stopOwn(guildId, userId) {
  const s = active.get(guildId);
  if (s && s.userId === userId) {
    s.stopped = true;
    try { s.player?.stop(true); } catch { /* ignore */ }
  }
}

async function play(guild, channel, data, seconds, userId) {
  const maxMs = Math.min(200, Math.max(10, Number(seconds) || 15)) * 1000 + 15000;
  const v = require('discord-voip');
  const session = { userId, channelId: channel.id, conn: null, player: null, stopped: false };
  let conn = v.getVoiceConnection(guild.id);
  if (conn) {
    const ours = active.get(guild.id)?.conn === conn;
    if (!ours) {
      // اتصال مش بتاعنا (الأذان المخصوص بيستخدم نفس المكتبة ونفس مجموعة الاتصالات):
      // لو بيشتغل دلوقتي منلمسوش خالص، ولو فاضي فهو بقايا/يتيم — بننضّفه وندخل إحنا.
      const sub = conn.state && conn.state.subscription;
      const playing = !!(sub && sub.player && sub.player.state.status === v.AudioPlayerStatus.Playing);
      if (playing) return 'busy';
    }
    // اتصالنا إحنا (بقايا جلسة لسه بتتلفّ) أو اتصال فاضي مش بتاعنا: تدمير ودخول نضيف
    // في الروم الهدف — اتصال واحد بس في أي لحظة، مفيش اتصالات يتيمة.
    try { conn.destroy(); } catch { /* ignore */ }
    conn = null;
  }
  // فحص على مستوى ديسكورد نفسه: نظام الموسيقى بيدخل بمجموعة اتصالات مختلفة
  // (group = رقم البوت) فـ getVoiceConnection اللي فوق مش بيشوف جلسته. لو البوت
  // قاعد في روم صوتي بأي وسيلة تانية (جلسة موسيقى شغالة أو قاعدة بـ stay247)
  // الدخول بيتنازل — الموسيقى أولى بالجلسة دايمًا.
  if (guild.members.me?.voice?.channelId) return 'busy';
  conn = v.joinVoiceChannel({ channelId: channel.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
  session.conn = conn;
  active.set(guild.id, session);
  try {
    const player = v.createAudioPlayer();
    session.player = player;
    await v.entersState(conn, v.VoiceConnectionStatus.Ready, 10000);
    if (session.stopped) return 'ok'; // صاحب المقطع بدّل روم/خرج أثناء ما كنا بنتصل
    const res = v.createAudioResource(Readable.from([data]));
    conn.subscribe(player);
    player.play(res);
    try {
      await Promise.race([
        v.entersState(player, v.AudioPlayerStatus.Playing, 8000).then(() => v.entersState(player, v.AudioPlayerStatus.Idle, maxMs)),
        new Promise((r) => setTimeout(r, maxMs + 10000)),
      ]);
    } catch (e) {
      if (!session.stopped) throw e; // الإيقاف المقصود (تبديل/خروج) مش خطأ
    }
    player.stop(true);
    return 'ok';
  } finally {
    // بنخرج وبنفضّي الجلسة في الآخر زي ما هو: المقطع خلص فالبوت ميقعدش في الروم.
    // ولو جلسة أحدث أخدت مكاننا (تبديلات سريعة) فهي المسؤولة عن التنضيف.
    if (active.get(guild.id) === session) {
      active.delete(guild.id);
      try { conn.destroy(); } catch { /* ignore */ }
    }
  }
}

async function run(guild, member, channel, track) {
  if (musicActive(guild)) return;
  const me = guild.members.me;
  const perms = channel.permissionsFor(me);
  if (!perms?.has(['ViewChannel', 'Connect', 'Speak'])) return;
  // لو الشخص خرج قبل ما نبدأ، منشغّلش
  if (member.voice?.channelId !== channel.id) return;
  try { await play(guild, channel, track.data, track.seconds, member.id); } catch (e) { console.error('[entrance]', e.message); }
}

module.exports = {
  name: Events.VoiceStateUpdate,
  async execute(o, n) {
    try {
      const guild = n.guild;
      // خروج نهائي من الصوت: لو اللي خرج هو صاحب المقطع اللي شغال دلوقتي، بنوقّفه
      // فورًا فالبوت يخرج وراه بدل ما يكمّل المقطع في روم فاضية (الموسيقى مش
      // بتتأثر: الإيقاف ده بيطال مشغّل الدخول بتاعنا بس).
      if (!n.channelId) {
        const m = n.member || o.member;
        if (o.channelId && m && !m.user.bot) stopOwn(guild.id, m.id);
        return;
      }
      if (n.channelId === o.channelId) return; // دخول أو انتقال لروم جديد بس
      const member = n.member;
      if (!member || member.user.bot) return;
      await ensure();
      const c = await cfg.get(guild.id, 'entrance').catch(() => ({}));
      if (c && c.enabled === false) return;
      const { rows: [row] } = await db.q('SELECT t.data, t.name, t.seconds FROM entrance_users u JOIN entrance_tracks t ON t.id=u.track_id AND t.guild_id=u.guild_id WHERE u.guild_id=$1 AND u.user_id=$2 AND t.done IS NOT FALSE', [guild.id, member.id]);
      if (!row) return;
      // تبديل روم أثناء ما مقطع الشخص نفسه شغال في الروم القديمة: بنقطع التشغيل
      // الحالي فورًا (مش بنستنى المقطع يخلص) عشان الطابور يتحرك وندخل وراه الروم
      // الجديدة على طول. ولو موسيقى شغالة فالقطع مش بيحصل أصلًا لأن run بتتنازل.
      const cur = active.get(guild.id);
      if (cur && cur.userId === member.id && cur.channelId !== n.channelId && !musicActive(guild)) stopOwn(guild.id, member.id);
      const st = chain.get(guild.id) || { p: Promise.resolve(), n: 0 };
      if (st.n >= 3) return; // طابور قصير عشان ميتراكمش
      st.n++;
      const channel = n.channel;
      st.p = st.p.then(() => run(guild, member, channel, row)).catch(() => {}).then(() => { st.n--; });
      chain.set(guild.id, st);
    } catch (e) { console.error('[entrance]', e.message); }
  },
};
