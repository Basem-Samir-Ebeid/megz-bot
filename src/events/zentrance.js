// MeGz: صوت الدخول. لما شخص مربوط بمقطع يدخل روم صوتي، البوت يدخل ويشغّل المقطع ويخرج.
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

function musicActive(guild) {
  try {
    const { useQueue } = require('discord-player');
    const qu = useQueue(guild.id);
    if (qu && (qu.isPlaying() || qu.tracks.size > 0 || qu.currentTrack)) return true;
  } catch { /* مفيش discord-player */ }
  return false;
}

async function play(voice, guild, channel, data, seconds) {
  const maxMs = Math.min(200, Math.max(10, Number(seconds) || 15)) * 1000 + 15000;
  const v = require('discord-voip');
  if (v.getVoiceConnection(guild.id)) return 'busy'; // البوت متوصل في روم تاني (موسيقى أو غيرها)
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

async function run(guild, member, channel, track) {
  if (musicActive(guild)) return;
  const me = guild.members.me;
  const perms = channel.permissionsFor(me);
  if (!perms?.has(['ViewChannel', 'Connect', 'Speak'])) return;
  // لو الشخص خرج قبل ما نبدأ، منشغّلش
  if (member.voice?.channelId !== channel.id) return;
  try { await play(null, guild, channel, track.data, track.seconds); } catch (e) { console.error('[entrance]', e.message); }
}

module.exports = {
  name: Events.VoiceStateUpdate,
  async execute(o, n) {
    try {
      if (!n.channelId || n.channelId === o.channelId) return; // دخول أو انتقال لروم جديد بس
      const member = n.member;
      if (!member || member.user.bot) return;
      const guild = n.guild;
      await ensure();
      const c = await cfg.get(guild.id, 'entrance').catch(() => ({}));
      if (c && c.enabled === false) return;
      const { rows: [row] } = await db.q('SELECT t.data, t.name, t.seconds FROM entrance_users u JOIN entrance_tracks t ON t.id=u.track_id AND t.guild_id=u.guild_id WHERE u.guild_id=$1 AND u.user_id=$2 AND t.done IS NOT FALSE', [guild.id, member.id]);
      if (!row) return;
      const st = chain.get(guild.id) || { p: Promise.resolve(), n: 0 };
      if (st.n >= 3) return; // طابور قصير عشان ميتراكمش
      st.n++;
      const channel = n.channel;
      st.p = st.p.then(() => run(guild, member, channel, row)).catch(() => {}).then(() => { st.n--; });
      chain.set(guild.id, st);
    } catch (e) { console.error('[entrance]', e.message); }
  },
};
