// MeGz: صوت الدخول. لما شخص مربوط بمقطع يدخل روم صوتي، البوت يدخل ويشغّل المقطع ويخرج.
// البوت بيلحق صاحبه: لو بدّل روم أثناء التشغيل بنوقّف المقطع فورًا وندخل وراه الروم
// الجديدة، ولو خرج من الصوت خالص بنخرج وراه. الموسيقى ليها الأولوية دايمًا: لو في
// جلسة موسيقى (شغالة أو قاعدة في روم) الدخول بيتنازل وميزاحمش الجلسة، والأذان
// المخصوص مبيتقطعش أبدًا. كل ده بيعدّي على طبقة الصوت الموحّدة (voiceState):
// مجموعة اتصالات واحدة للبوت كله، فمفيش اتصالين متنافسين على نفس الجيتواي.
// ملف مستقل. المقاطع والأشخاص بتتضاف من الداشبورد (جدولي entrance_tracks و entrance_users).
const { Events } = require('discord.js');
const { Readable } = require('stream');
const db = require('../db');
const cfg = require('../config');
const vs = require('../voiceState');

let ready = false;
async function ensure() {
  if (ready) return;
  await db.q(`CREATE TABLE IF NOT EXISTS entrance_tracks (id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT, size INTEGER, seconds NUMERIC, data BYTEA NOT NULL, created_by TEXT, created_at TIMESTAMPTZ DEFAULT now(), done BOOLEAN DEFAULT true)`);
  await db.q('ALTER TABLE entrance_tracks ADD COLUMN IF NOT EXISTS done BOOLEAN DEFAULT true');
  await db.q(`CREATE TABLE IF NOT EXISTS entrance_users (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT, track_id INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id))`);
  ready = true;
}

const chain = new Map(); // guildId -> { p: Promise, n: عدد المنتظرين }

// بيوقّف تشغيل الدخول الحالي لو صاحبه هو userId (تبديل روم/خروج من الصوت):
// إيقاف المشغّل بيخلّي play() تلفّ وتنضّف فورًا فالبوت يلحق صاحبه من غير انتظار.
function stopOwn(guildId, userId) {
  const s = vs.getSession(guildId);
  if (s && s.owner === 'entrance' && s.userId === userId) vs.stopSession(guildId);
}

async function play(guild, channel, data, seconds, userId) {
  const maxMs = Math.min(200, Math.max(10, Number(seconds) || 15)) * 1000 + 15000;
  const v = require('discord-voip');
  // تنازل كامل قبل أي خطوة: جلسة موسيقى قائمة (شغالة أو قاعدة) أو أذان بيشتغل —
  // الدخلة مبتزاحمش الاتنين دول أبدًا.
  if (vs.musicOwns(guild)) return 'busy';
  const sess = vs.getSession(guild.id);
  if (sess) {
    if (sess.owner === 'adhan') return 'busy';
    if (sess.owner === 'entrance' && sess.userId !== userId) return 'busy'; // مقطع دخول لشخص تاني لسه شغال
  }
  // اتصال موجود بيشتغل عليه صوت من مصدر مباشر تاني (من غير جلسة مسجّلة): منلمسوش
  const existing = vs.getConn(guild);
  if (existing && !sess && vs.connPlayback(existing) === 'playing') return 'busy';

  const session = { owner: 'entrance', userId, channelId: channel.id, conn: null, player: null, stopped: false, keepConn: false };
  let conn;
  try {
    // دخول موثوق: انتظار Ready + إعادة محاولة واحدة باتصال نضيف لو الأولى وقعت
    conn = await vs.ensureJoin(guild, channel);
  } catch (e) {
    console.error('[entrance] مقدرتش أدخل الروم:', e.message);
    return 'fail';
  }
  session.conn = conn;
  vs.startSession(guild.id, session);
  const player = v.createAudioPlayer();
  session.player = player;
  try {
    if (session.stopped) return 'ok'; // صاحب المقطع بدّل روم/خرج أثناء ما كنا بنتصل
    conn.subscribe(player);
    player.play(v.createAudioResource(Readable.from([data])));
    try {
      await Promise.race([
        v.entersState(player, v.AudioPlayerStatus.Playing, 8000).then(() => v.entersState(player, v.AudioPlayerStatus.Idle, maxMs)),
        new Promise((r) => setTimeout(r, maxMs + 10000)),
      ]);
    } catch (e) {
      if (!session.stopped) throw e; // الإيقاف المقصود (تبديل/خروج/استيلاء الموسيقى) مش خطأ
    }
    try { player.stop(true); } catch { /* ignore */ }
    return 'ok';
  } finally {
    vs.endSession(guild.id, session);
    // بنخرج وبنفضّي الجلسة في الآخر: المقطع خلص فالبوت ميقعدش في الروم.
    // الاستثناء الوحيد: لو الموسيقى استولت على الاتصال (keepConn) بنسيبه لها،
    // ولو جلسة موسيقى بدأت في النص منلمسش اتصالها.
    if (!session.keepConn && vs.getConn(guild) === conn && !vs.musicOwns(guild)) {
      try { conn.destroy(); } catch { /* ignore */ }
    }
  }
}

async function run(guild, member, channel, track) {
  if (vs.musicOwns(guild)) return;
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
      const cur = vs.getSession(guild.id);
      if (cur && cur.owner === 'entrance' && cur.userId === member.id && cur.channelId !== n.channelId && !vs.musicOwns(guild)) stopOwn(guild.id, member.id);
      const st = chain.get(guild.id) || { p: Promise.resolve(), n: 0 };
      if (st.n >= 3) return; // طابور قصير عشان ميتراكمش
      st.n++;
      const channel = n.channel;
      st.p = st.p.then(() => run(guild, member, channel, row)).catch(() => {}).then(() => { st.n--; });
      chain.set(guild.id, st);
    } catch (e) { console.error('[entrance]', e.message); }
  },
};
