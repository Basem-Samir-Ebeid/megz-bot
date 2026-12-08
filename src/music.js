const { Player } = require('discord-player');
const { DefaultExtractors } = require('@discord-player/extractor');
const { embed, err } = require('./utils');
const cfg = require('./config');
const panel = require('./musicPanel');
const session = require('./musicSession');
const ops = require('./musicOps');

async function initMusic(client) {
  try {
    const fs = require('fs');
    const { execFileSync } = require('child_process');
    let bin = process.env.FFMPEG_PATH || '';
    if (!bin) { try { bin = require('ffmpeg-static') || ''; } catch { /* ffmpeg-static مش متثبت */ } }
    if (!bin || !fs.existsSync(bin)) {
      console.error('[music] ⚠️ ملف ffmpeg مش موجود (' + (bin || 'بدون مسار') + '). غالبًا سكربت تثبيت ffmpeg-static اتمنع. بجرب ffmpeg بتاع النظام.');
      bin = 'ffmpeg';
    }
    try {
      const v = execFileSync(bin, ['-version'], { timeout: 5000 }).toString().split('\n')[0];
      process.env.FFMPEG_PATH = bin;
      console.log('🎞️ ffmpeg شغال:', v);
    } catch (e) {
      console.error('[music] ❌ ffmpeg مش شغال، مفيش صوت من غيره:', e.message);
    }
  } catch (e) { console.error('[music] فحص ffmpeg فشل:', e.message); }

  const player = new Player(client);
  player.on('error', (e) => console.error('[music:player]', e.message));
  player.extractors.on?.('error', (e) => console.error('[music:extractor]', e?.message || e));

  try {
    require('@snazzah/davey');
    let dv = '?';
    try { dv = JSON.parse(require('fs').readFileSync(require('path').join(require('path').dirname(require.resolve('@snazzah/davey')), 'package.json'), 'utf8')).version; } catch { /* ignore */ }
    console.log('🔐 DAVE (davey) متحمّل، نسخة', dv);
    if (dv !== '?' && !/^0\.1\./.test(dv)) console.error('[music] ⚠️ davey ' + dv + ' مش متوافق مع discord-player 7.2 (الصوت بيطلع صامت). شغّل: npm install @snazzah/davey@0.1.9 --save-exact');
  } catch { console.error('[music] @snazzah/davey مش متثبت: الصوت مش هيشتغل. شغّل: npm install @snazzah/davey'); }

  const ev = player.events;
  ev.on('error', (q, e) => console.error('[music:error]', e.message));
  ev.on('playerError', (q, e) => {
    console.error('[music:playerError]', e.message);
    q.metadata?.channel?.send({ embeds: [err('حصل خطأ في تشغيل المقطع، هتخطاه.')] }).catch(() => {});
  });
  ev.on('playerStart', async (q, t) => {
    session.resetVotes(q.guild.id);
    session.ensureOwner(q, t.requestedBy?.id);
    try { q.setMetadata({ ...q.metadata, lastTrack: ops.trackToPlain(t), autoplayCount: q.metadata?.autoplayCount || 0 }); } catch { /* ignore */ }
    session.scheduleSave(q.guild.id);
    const mc = await cfg.get(q.guild.id, 'music').catch(() => ({}));
    q.metadata?.channel?.send({
      embeds: [embed(`**[${t.title}](${t.url})**\n${t.author} · ${t.duration}`, '🎶 دلوقتي شغال').setThumbnail(t.thumbnail || null)],
      components: mc.auto_panel === false ? [] : panel.rows(),
    }).catch(() => {});
  });
  ev.on('emptyQueue', async (q) => {
    const mc = await cfg.get(q.guild.id, 'music').catch(() => ({}));
    if (mc.autoplay) {
      const started = await session.autoplayNext(q).catch(() => false);
      if (started) return; // playerStart هيبعت إعلان المقطع الجديد
    }
    session.clearSession(q.guild.id).catch(() => {});
    q.metadata?.channel?.send({ embeds: [embed('✅ القائمة خلصت.')] }).catch(() => {});
  });
  ev.on('disconnect', (q) => session.clearSession(q.guild.id).catch(() => {}));
  ev.on('emptyChannel', (q) => { if (!q.options.leaveOnEmpty) session.scheduleSave(q.guild.id); });

  session.init(client);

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
  // Spotify / SoundCloud صراحةً (تشغيل مُجسَّر من غير أي مفاتيح API): لو المصدر
  // متسجل بالفعل من DefaultExtractors بنتخطاه، ولو مش موجود بنسجّله لوحده.
  try {
    const ext = require('@discord-player/extractor');
    for (const [label, Ext] of [['Spotify', ext.SpotifyExtractor], ['SoundCloud', ext.SoundCloudExtractor]]) {
      if (!Ext) continue;
      const already = [...player.extractors.store.values()].some((e) => e?.constructor === Ext || (Ext.identifier && e?.identifier === Ext.identifier));
      if (already) continue;
      try { await player.extractors.register(Ext, {}); console.log(`[music] مصدر ${label} اتسجّل`); }
      catch (e) { console.error(`[music] مصدر ${label} فشل تسجيله:`, e.message); }
    }
  } catch (e) { console.error('[music] فحص مصادر Spotify/SoundCloud:', e.message); }
  console.log('🎵 نظام الموسيقى جاهز');
}

module.exports = { initMusic };
