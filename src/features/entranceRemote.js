// MeGz: تشغيل دخلة يدويًا من الداشبورد في أي سيرفر (جسر bot_commands).
// entrance_voice: بيرجّع JSON بقايمة اللي في الرومات الصوتية دلوقتي في السيرفر.
// entrance_play: البوت يدخل روم العضو الحالية، يشغّل المقطع المختار مرة واحدة، ويخرج.
// نفس قواعد الدخلة العادية: بيتخطى لو فيه موسيقى شغالة في السيرفر أو البوت مشغول
// باتصال صوتي (دخلة تانية مثلًا). أي فشل بيرجع كرسالة عربية واضحة ومش بيوقّع البوت.
const { Readable } = require('stream');
const db = require('../db');
const cfg = require('../config');

function musicActive(guild) {
  try {
    const { useQueue } = require('discord-player');
    const qu = useQueue(guild.id);
    if (qu && (qu.isPlaying() || qu.tracks.size > 0 || qu.currentTrack)) return true;
  } catch { /* مفيش discord-player */ }
  return false;
}

// بيشغّل البيانات الصوتية في الروم ويرجع 'ok' أو 'busy' (نفس منطق zentrance)
async function playClip(guild, channel, data, seconds) {
  const maxMs = Math.min(200, Math.max(10, Number(seconds) || 15)) * 1000 + 15000;
  const v = require('discord-voip');
  if (v.getVoiceConnection(guild.id)) return 'busy'; // البوت متوصل في روم (موسيقى أو دخلة تانية)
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

function init(client, register) {
  register('entrance_voice', async (c, cmd) => {
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const out = [];
    for (const st of guild.voiceStates.cache.values()) {
      if (!st.channelId || !st.member || st.member.user.bot) continue;
      out.push({
        id: st.member.id,
        name: st.member.displayName || st.member.user.username,
        username: st.member.user.username,
        avatar: st.member.displayAvatarURL({ size: 64 }),
        channel: st.channel?.name || '',
      });
      if (out.length >= 100) break;
    }
    return JSON.stringify(out);
  });

  register('entrance_play', async (c, cmd) => {
    const p = cmd.payload || {};
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const conf = await cfg.get(guild.id, 'entrance').catch(() => ({}));
    if (conf && conf.enabled === false) throw new Error('خدمة صوت الدخول مقفولة في السيرفر ده');
    const { rows: [track] } = await db.q(
      'SELECT id, name, seconds, data FROM entrance_tracks WHERE id=$1 AND guild_id=$2 AND done IS NOT FALSE',
      [Number(p.track_id) || 0, guild.id]);
    if (!track) throw new Error('المقطع مش موجود');
    const member = await guild.members.fetch(String(p.user_id || '')).catch(() => null);
    if (!member) throw new Error('العضو مش موجود في السيرفر ده');
    if (member.user.bot) throw new Error('مينفعش تشغّل دخلة لبوت');
    const channel = member.voice?.channel;
    if (!channel) throw new Error('العضو مش في روم صوتي دلوقتي');
    if (musicActive(guild)) throw new Error('فيه موسيقى شغالة في السيرفر ده، فالدخلة اتخطّت');
    const perms = channel.permissionsFor(guild.members.me);
    if (!perms?.has(['ViewChannel', 'Connect', 'Speak'])) throw new Error('البوت معندوش صلاحية Connect/Speak في الروم دي');
    // تأكيد أخير قبل الدخول: العضو لسه في نفس الروم
    if (member.voice?.channelId !== channel.id) throw new Error('العضو خرج من الروم قبل التشغيل');
    const r = await playClip(guild, channel, track.data, track.seconds);
    if (r === 'busy') throw new Error('البوت مشغول دلوقتي (متصل في روم تاني أو دخلة تانية شغالة)');
    return `اتشغّلت دخلة «${track.name}» لـ ${member.displayName} في 🔊 ${channel.name}`;
  });
}

module.exports = { init };
