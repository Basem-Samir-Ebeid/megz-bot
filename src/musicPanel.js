const { useQueue, QueueRepeatMode } = require('discord-player');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const { embed, ok, err, EPH } = require('./utils');

const B = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`mp:${id}`).setLabel(label).setStyle(style);
const rows = () => [
  new ActionRowBuilder().addComponents(B('rewind', '⏪'), B('prev', '⏮️'), B('toggle', '⏯️', ButtonStyle.Primary), B('skip', '⏭️'), B('forward', '⏩')),
  new ActionRowBuilder().addComponents(B('queue', '📃'), B('voldown', '🔉'), B('like', '❤️'), B('volup', '🔊'), B('repeat', '🔁')),
  new ActionRowBuilder().addComponents(B('f_bassboost', '🔊 Bass'), B('f_nightcore', '⚡ Night'), B('f_8d', '🎧 8D'), B('f_karaoke', '🎤 Karaoke'), B('f_off', '🚫 فلتر')),
];

async function addLiked(gid, uid, t) {
  const track = { title: t.title, url: t.url, duration: t.duration };
  const { rows: r } = await db.q("SELECT id, tracks FROM playlists WHERE guild_id=$1 AND user_id=$2 AND name='liked'", [gid, uid]);
  if (!r[0]) await db.q("INSERT INTO playlists(guild_id,user_id,name,tracks) VALUES($1,$2,'liked',$3)", [gid, uid, JSON.stringify([track])]);
  else if (!r[0].tracks.some((x) => x.url === track.url)) await db.q('UPDATE playlists SET tracks=$2 WHERE id=$1', [r[0].id, JSON.stringify([...r[0].tracks, track])]);
}

async function onButton(i) {
  const q = useQueue(i.guild.id);
  const vc = i.member?.voice?.channel;
  if (!q || !q.currentTrack) return i.reply({ embeds: [err('مفيش حاجة شغالة.')], flags: EPH });
  if (!vc || vc.id !== i.guild.members.me?.voice?.channelId) return i.reply({ embeds: [err('لازم تكون معايا في نفس الروم الصوتي.')], flags: EPH });
  const mc = await cfg.get(i.guild.id, 'music');
  const action = i.customId.split(':')[1];
  const step = (Number(mc.seek_step) || 10) * 1000;
  const session = require('./musicSession');
  // أزرار التحكم (غير العرض/الإعجاب) بتخضع لوضع DJ لو مفعّل
  const CONTROL = ['toggle', 'skip', 'prev', 'rewind', 'forward', 'voldown', 'volup', 'repeat'];
  if ((CONTROL.includes(action) || action.startsWith('f_')) && !session.canControl(i.member, q, mc)) {
    // زر التخطي بالذات بيتحوّل لتصويت بدل الرفض الكامل
    if (action !== 'skip') return i.reply({ embeds: [err(session.DJ_DENY_MSG)], flags: EPH });
  }
  if (action.startsWith('f_')) {
    const key = action.slice(2);
    try {
      const active = await session.applyFilter(q, key === 'off' ? 'off' : key);
      return i.reply({ embeds: [ok(active.length ? `🎚️ الفلاتر الشغالة: ${active.join('، ')}` : '🚫 اتقفلت كل الفلاتر')], flags: EPH });
    } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
  }
  switch (action) {
    case 'toggle': q.node.isPaused() ? q.node.resume() : q.node.pause(); session.scheduleSave(i.guild.id); return i.reply({ embeds: [ok(q.node.isPaused() ? '⏸️ إيقاف مؤقت' : '▶️ كملنا')], flags: EPH });
    case 'skip': {
      const r = await session.requestSkip(q, i.member, mc);
      if (r.skipped) return i.reply({ embeds: [ok('⏭️ تخطّي')], flags: EPH });
      return i.reply({ embeds: [embed(`🗳️ تصويت التخطي: ${r.votes}/${r.needed} — محتاجين ${r.needed - r.votes} صوت كمان.`, 'تصويت التخطي')], flags: EPH });
    }
    case 'prev': await q.history.previous().catch(() => {}); return i.reply({ embeds: [ok('⏮️ السابق')], flags: EPH });
    case 'rewind': await q.node.seek(Math.max(0, q.node.streamTime - step)); return i.reply({ embeds: [ok(`⏪ -${step / 1000}ث`)], flags: EPH });
    case 'forward': await q.node.seek(q.node.streamTime + step); return i.reply({ embeds: [ok(`⏩ +${step / 1000}ث`)], flags: EPH });
    case 'voldown': case 'volup': {
      const v = Math.min(100, Math.max(1, q.node.volume + (action === 'volup' ? 1 : -1) * (Number(mc.vol_step) || 10)));
      q.node.setVolume(v); return i.reply({ embeds: [ok(`🔊 الصوت ${v}%`)], flags: EPH });
    }
    case 'repeat': {
      const next = q.repeatMode === QueueRepeatMode.OFF ? QueueRepeatMode.TRACK : q.repeatMode === QueueRepeatMode.TRACK ? QueueRepeatMode.QUEUE : QueueRepeatMode.OFF;
      q.setRepeatMode(next); session.scheduleSave(i.guild.id); return i.reply({ embeds: [ok(`🔁 ${['مقفول', 'الأغنية', 'القائمة'][next]}`)], flags: EPH });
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
