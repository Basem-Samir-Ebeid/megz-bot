const { Player } = require('discord-player');
const { DefaultExtractors } = require('@discord-player/extractor');
const { embed, err } = require('./utils');

async function initMusic(client) {
  try { process.env.FFMPEG_PATH ||= require('ffmpeg-static'); } catch { /* ffmpeg من النظام */ }

  const player = new Player(client);
  player.on('error', (e) => console.error('[music:player]', e.message));
  player.extractors.on?.('error', (e) => console.error('[music:extractor]', e?.message || e));

  const ev = player.events;
  ev.on('error', (q, e) => console.error('[music:error]', e.message));
  ev.on('playerError', (q, e) => {
    console.error('[music:playerError]', e.message);
    q.metadata?.channel?.send({ embeds: [err('حصل خطأ في تشغيل المقطع، هتخطاه.')] }).catch(() => {});
  });
  ev.on('playerStart', (q, t) => {
    q.metadata?.channel?.send({
      embeds: [embed(`**[${t.title}](${t.url})**\n${t.author} · ${t.duration}`, '🎶 دلوقتي شغال').setThumbnail(t.thumbnail || null)],
    }).catch(() => {});
  });
  ev.on('emptyQueue', (q) => q.metadata?.channel?.send({ embeds: [embed('✅ القائمة خلصت.')] }).catch(() => {}));

  try {
    const { YoutubeExtractor } = require('discord-player-youtubei');
    await player.extractors.register(YoutubeExtractor, {});
  } catch (e) {
    console.error('[music] مصدر YouTube مش شغال:', e.message);
  }
  try {
    await player.extractors.loadMulti(DefaultExtractors);
  } catch (e) {
    console.error('[music] فشل تحميل المصادر:', e.message);
  }
  console.log('🎵 نظام الموسيقى جاهز');
}

module.exports = { initMusic };
