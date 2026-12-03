const { useQueue, QueueRepeatMode } = require('discord-player');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const { embed, ok, err, EPH } = require('./utils');
const mg = require('./musicGuard');

const B = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`mp:${id}`).setLabel(label).setStyle(style);
const rows = () => [
  new ActionRowBuilder().addComponents(B('rewind', '⏪'), B('prev', '⏮️'), B('toggle', '⏯️', ButtonStyle.Primary), B('skip', '⏭️'), B('forward', '⏩')),
  new ActionRowBuilder().addComponents(B('queue', '📃'), B('voldown', '🔉'), B('like', '❤️'), B('volup', '🔊'), B('repeat', '🔁')),
];

async function addLiked(gid, uid, t) {
  const track = { title: t.title, url: t.url, duration: t.duration };
  const { rows: r } = await db.q("SELECT id, tracks FROM playlists WHERE guild_id=$1 AND user_id=$2 AND name='liked'", [gid, uid]);
  if (!r[0]) await db.q("INSERT INTO playlists(guild_id,user_id,name,tracks) VALUES($1,$2,'liked',$3)", [gid, uid, JSON.stringify([track])]);
  else if (!r[0].tracks.some((x) => x.url === track.url)) await db.q('UPDATE playlists SET tracks=$2 WHERE id=$1', [r[0].id, JSON.stringify([...r[0].tracks, track])]);
}

async function onButton(i) {
  const q = useQueue(i.guild.id);
  const vc = i.member.voice.channel;
  if (!q || !q.currentTrack) return i.reply({ embeds: [err('مفيش حاجة شغالة.')], flags: EPH });
  if (!vc || vc.id !== i.guild.members.me.voice.channelId) return i.reply({ embeds: [err('لازم تكون معايا في نفس الروم الصوتي.')], flags: EPH });
  const mc = await cfg.get(i.guild.id, 'music');
  const action = i.customId.split(':')[1];
  // زرار التخطي في اللوحة بيخضع لنفس قاعدة DJ بتاعة أمر /skip
  if (action === 'skip') {
    const de = mg.djError(i.member, mc, 'skip', q.currentTrack?.requestedBy?.id);
    if (de) return i.reply({ embeds: [err(de)], flags: EPH });
  }
  const step = (Number(mc.seek_step) || 10) * 1000;
  switch (action) {
    case 'toggle': q.node.isPaused() ? q.node.resume() : q.node.pause(); return i.reply({ embeds: [ok(q.node.isPaused() ? '⏸️ إيقاف مؤقت' : '▶️ كملنا')], flags: EPH });
    case 'skip': q.node.skip(); return i.reply({ embeds: [ok('⏭️ تخطّي')], flags: EPH });
    case 'prev': await q.history.previous().catch(() => {}); return i.reply({ embeds: [ok('⏮️ السابق')], flags: EPH });
    case 'rewind': await q.node.seek(Math.max(0, q.node.streamTime - step)); return i.reply({ embeds: [ok(`⏪ -${step / 1000}ث`)], flags: EPH });
    case 'forward': await q.node.seek(q.node.streamTime + step); return i.reply({ embeds: [ok(`⏩ +${step / 1000}ث`)], flags: EPH });
    case 'voldown': case 'volup': {
      const v = Math.min(100, Math.max(1, q.node.volume + (action === 'volup' ? 1 : -1) * (Number(mc.vol_step) || 10)));
      q.node.setVolume(v); return i.reply({ embeds: [ok(`🔊 الصوت ${v}%`)], flags: EPH });
    }
    case 'repeat': {
      const next = q.repeatMode === QueueRepeatMode.OFF ? QueueRepeatMode.TRACK : q.repeatMode === QueueRepeatMode.TRACK ? QueueRepeatMode.QUEUE : QueueRepeatMode.OFF;
      q.setRepeatMode(next); return i.reply({ embeds: [ok(`🔁 ${['مقفول', 'الأغنية', 'القائمة'][next]}`)], flags: EPH });
    }
    case 'like': await addLiked(i.guild.id, i.user.id, q.currentTrack); return i.reply({ embeds: [ok('❤️ اتضافت لقائمتك المفضلة (liked)')], flags: EPH });
    case 'queue': {
      const next = q.tracks.toArray().slice(0, 10).map((t, n) => `**${n + 1}.** ${t.title}`);
      return i.reply({ embeds: [embed(`**دلوقتي:** ${q.currentTrack.title}\n\n${next.join('\n') || 'مفيش مقاطع تانية.'}`, '📃 القائمة')], flags: EPH });
    }
    default: return null;
  }
}

module.exports = { rows, onButton };
