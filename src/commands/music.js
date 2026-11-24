const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const { useMainPlayer, useQueue, QueueRepeatMode } = require('discord-player');
const { embed, ok, err, EPH } = require('../utils');

const category = '🎵 الموسيقى';
const cmd = (n, d) => new B().setName(n).setDescription(d).setContexts(InteractionContextType.Guild);

function guard(i, needQueue = true) {
  const vc = i.member.voice.channel;
  if (!vc) return 'لازم تدخل روم صوتي الأول 🎧';
  const mine = i.guild.members.me.voice.channelId;
  if (mine && mine !== vc.id) return 'لازم تكون معايا في نفس الروم الصوتي.';
  if (needQueue && !useQueue(i.guild.id)) return 'مفيش حاجة شغالة دلوقتي.';
  return null;
}
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

module.exports = [
  {
    category, cooldown: 3,
    data: cmd('play', 'تشغيل أغنية (اسم أو رابط YouTube / SoundCloud / Spotify)')
      .addStringOption((o) => o.setName('query').setDescription('اسم الأغنية أو الرابط').setRequired(true)),
    async execute(i) {
      const g = guard(i, false);
      if (g) return deny(i, g);
      const vc = i.member.voice.channel;
      const perms = vc.permissionsFor(i.guild.members.me);
      if (!perms.has(['Connect', 'Speak'])) return deny(i, 'معنديش صلاحية دخول أو تكلم في الروم ده.');
      await i.deferReply();
      const mc = await require('../config').get(i.guild.id, 'music');
      try {
        const res = await useMainPlayer().play(vc, i.options.getString('query'), {
          requestedBy: i.user,
          nodeOptions: {
            metadata: { channel: i.channel },
            volume: Number(mc.default_volume) || 50,
            selfDeaf: true,
            leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000,
            leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000,
          },
        });
        const pl = res.searchResult?.playlist;
        const text = pl ? `📃 أُضيفت قائمة **${pl.title}** (${pl.tracks.length} مقطع)` : `🎶 أُضيف: **${res.track.title}**\n${res.track.author} · ${res.track.duration}`;
        return i.editReply({ embeds: [embed(text)] });
      } catch (e) {
        console.error('[play]', e.message);
        return i.editReply({ embeds: [err('معرفتش أشغّل الطلب ده. جرّب اسم تاني أو رابط مختلف.')] });
      }
    },
  },
  {
    category,
    data: cmd('pause', 'إيقاف مؤقت'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      useQueue(i.guild.id).node.pause();
      return i.reply({ embeds: [ok('⏸️ تم الإيقاف المؤقت')] });
    },
  },
  {
    category,
    data: cmd('resume', 'استكمال التشغيل'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      useQueue(i.guild.id).node.resume();
      return i.reply({ embeds: [ok('▶️ كملنا')] });
    },
  },
  {
    category,
    data: cmd('skip', 'تخطي الأغنية الحالية'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const q = useQueue(i.guild.id);
      const t = q.currentTrack;
      q.node.skip();
      return i.reply({ embeds: [ok(`⏭️ تم تخطي **${t?.title || 'المقطع'}**`)] });
    },
  },
  {
    category,
    data: cmd('stop', 'إيقاف الموسيقى ومسح القائمة'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      useQueue(i.guild.id).delete();
      return i.reply({ embeds: [ok('⏹️ تم الإيقاف وخروج من الروم')] });
    },
  },
  {
    category,
    data: cmd('queue', 'عرض قائمة التشغيل'),
    async execute(i) {
      const q = useQueue(i.guild.id);
      if (!q?.currentTrack) return deny(i, 'مفيش حاجة شغالة دلوقتي.');
      const next = q.tracks.toArray().slice(0, 10).map((t, n) => `**${n + 1}.** ${t.title} — ${t.duration}`);
      const rest = q.tracks.size - next.length;
      return i.reply({
        embeds: [embed(`**دلوقتي:** ${q.currentTrack.title}\n\n${next.join('\n') || 'مفيش مقاطع تانية.'}${rest > 0 ? `\n…و ${rest} كمان` : ''}`, '📃 قائمة التشغيل')],
      });
    },
  },
  {
    category,
    data: cmd('nowplaying', 'الأغنية الشغالة دلوقتي'),
    async execute(i) {
      const q = useQueue(i.guild.id);
      const t = q?.currentTrack;
      if (!t) return deny(i, 'مفيش حاجة شغالة دلوقتي.');
      return i.reply({
        embeds: [embed(`**[${t.title}](${t.url})**\n${t.author}\n\n${q.node.createProgressBar() || ''}`, '🎧 الشغال دلوقتي').setThumbnail(t.thumbnail || null)],
      });
    },
  },
  {
    category,
    data: cmd('volume', 'ضبط مستوى الصوت')
      .addIntegerOption((o) => o.setName('level').setDescription('من 1 إلى 100').setMinValue(1).setMaxValue(100).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const v = i.options.getInteger('level');
      useQueue(i.guild.id).node.setVolume(v);
      return i.reply({ embeds: [ok(`🔊 الصوت بقى ${v}%`)] });
    },
  },
  {
    category,
    data: cmd('loop', 'تكرار')
      .addStringOption((o) => o.setName('mode').setDescription('النمط').setRequired(true)
        .addChoices({ name: 'إيقاف', value: 'off' }, { name: 'الأغنية', value: 'track' }, { name: 'القائمة كلها', value: 'queue' })),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const mode = i.options.getString('mode');
      const map = { off: QueueRepeatMode.OFF, track: QueueRepeatMode.TRACK, queue: QueueRepeatMode.QUEUE };
      useQueue(i.guild.id).setRepeatMode(map[mode]);
      return i.reply({ embeds: [ok(`🔁 التكرار: ${{ off: 'مقفول', track: 'الأغنية', queue: 'القائمة' }[mode]}`)] });
    },
  },
  {
    category,
    data: cmd('shuffle', 'خلط ترتيب القائمة'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      useQueue(i.guild.id).tracks.shuffle();
      return i.reply({ embeds: [ok('🔀 تم خلط القائمة')] });
    },
  },
];
