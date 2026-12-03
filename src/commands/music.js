const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const { useMainPlayer, useQueue, QueueRepeatMode } = require('discord-player');
const { embed, ok, err, EPH } = require('../utils');
const mg = require('../musicGuard');
const vs = require('../voiceState');

const category = '🎵 الموسيقى';
const cmd = (n, d) => new B().setName(n).setDescription(d).setContexts(InteractionContextType.Guild);

function guard(i, needQueue = true) {
  const vc = i.member.voice.channel;
  if (!vc) return 'لازم تدخل روم صوتي الأول 🎧';
  const mine = i.guild.members.me.voice.channelId;
  if (mine && mine !== vc.id) {
    // استثناء وحيد: لو وجود البوت في الروم التانية مجرد مقطع دخلة شغال، فالموسيقى
    // بتستولي على الجلسة (المقطع بيقف والاتصال بيتنقل) — لكن أي جلسة موسيقى
    // قائمة (قائمة/قاعدة) بتفضل محميّة من الخطف من روم تانية
    const s = vs.getSession(i.guild.id);
    if (!(s && s.owner === 'entrance' && !vs.musicOwns(i.guild))) return 'لازم تكون معايا في نفس الروم الصوتي.';
  }
  if (needQueue && !useQueue(i.guild.id)) return 'مفيش حاجة شغالة دلوقتي.';
  return null;
}
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

module.exports = [
  {
    category, cooldown: 3,
    data: cmd('play', 'تشغيل أغنية (اسم أو رابط YouTube / SoundCloud / Spotify)')
      .addStringOption((o) => o.setName('query').setDescription('اسم الأغنية أو الرابط').setRequired(true).setAutocomplete(true)),
    autocomplete: (i) => mg.autocomplete(i),
    async execute(i) {
      const g = guard(i, false);
      if (g) return deny(i, g);
      const vc = i.member.voice.channel;
      const perms = vc.permissionsFor(i.guild.members.me);
      if (!perms.has(['Connect', 'Speak'])) return deny(i, 'معنديش صلاحية دخول أو تكلم في الروم ده.');
      await i.deferReply();
      const mc = await require('../config').get(i.guild.id, 'music');
      vs.setStay247(i.guild.id, mc.stay247); // تحديث علم طبقة الصوت: بيفرّق بين وقوف stay247 وهيكل قائمة ميت
      const query = i.options.getString('query');
      // بوابة جاهزية يوتيوب: لو المستخرج لسه بيتفعّل أو مش متاح، منبحثش أصلًا —
      // البحث في الفترة دي بيضرب خطأ داخلي في المكتبة وبيوهِم المستخدم إن الطلب مش موجود
      const music = require('../music');
      if (music.queryNeedsYoutube(query) && !(await music.awaitYoutubeReady())) {
        console.error(`[music] YouTube extractor unavailable — /play rejected early (state: ${music.youtubeState()})`);
        return i.editReply({ embeds: [err(music.YT_UNAVAILABLE_MSG)] });
      }
      try {
        const player = useMainPlayer();
        // بندوّر الأول عشان نطبّق حدود الحماية (مدة المقطع + سعة القائمة) قبل ما أي حاجة تتحط في القائمة
        const result = await player.search(query, { requestedBy: i.user });
        if (!result?.tracks?.length) return i.editReply({ embeds: [err('معرفتش ألاقي الطلب ده. جرّب اسم تاني أو رابط مختلف.')] });
        const isPl = !!result.playlist;
        const lim = mg.applyLimits(mc, useQueue(i.guild.id), result.tracks, isPl);
        if (!lim.tracks.length) {
          return i.editReply({
            embeds: [err(lim.droppedLong
              ? `المقطع ده أطول من حد ${mg.limits(mc).maxMinutes} دقيقة المسموح في السيرفر.`
              : `القائمة مليانة (آخرها ${mg.limits(mc).maxQueue} مقطع).`)],
          });
        }
        if (isPl) result.setTracks(lim.tracks);
        // التشغيل بيعدّي على طبقة الصوت الموحّدة: بتتحقق إن البوت دخل الروم فعليًا
        // (المشغّل بيعتبر الإضافة نجاح حتى لو الاتصال ميت) وبتعيد المحاولة مرة قبل
        // ما تستسلم — والفشل النهائي بيوصّل للمستخدم رسالة صادقة بدل قائمة وهمية
        const res = await vs.playViaPlayer(i.guild, vc, () => player.play(vc, isPl ? result : lim.tracks[0], {
          requestedBy: i.user,
          nodeOptions: {
            metadata: { channel: i.channel },
            volume: Number(mc.default_volume) || 50,
            selfDeaf: true,
            leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000,
            leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000,
          },
        }));
        const pl = res.searchResult?.playlist;
        const text = pl ? `📃 أُضيفت قائمة **${pl.title}** (${lim.tracks.length} مقطع)` : `🎶 أُضيف: **${res.track.title}**\n${res.track.author} · ${res.track.duration}`;
        return i.editReply({ embeds: [embed(text + mg.trimNote(lim, mc))] });
      } catch (e) {
        if (e.code === 'VOICE_JOIN_FAILED') return i.editReply({ embeds: [err(vs.JOIN_FAIL_MSG)] });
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
      const de = mg.djError(i.member, await mg.musicCfg(i.guild.id), 'skip', q.currentTrack?.requestedBy?.id);
      if (de) return deny(i, de);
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
      const de = mg.djError(i.member, await mg.musicCfg(i.guild.id), 'control');
      if (de) return deny(i, de);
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
        .addChoices({ name: 'إيقاف', value: 'off' }, { name: 'الأغنية', value: 'track' }, { name: 'القائمة كلها', value: 'queue' }, { name: 'تشغيل تلقائي (أغاني مشابهة)', value: 'autoplay' })),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const mode = i.options.getString('mode');
      const map = { off: QueueRepeatMode.OFF, track: QueueRepeatMode.TRACK, queue: QueueRepeatMode.QUEUE, autoplay: QueueRepeatMode.AUTOPLAY };
      useQueue(i.guild.id).setRepeatMode(map[mode]);
      return i.reply({ embeds: [ok(`🔁 التكرار: ${{ off: 'مقفول', track: 'الأغنية', queue: 'القائمة', autoplay: 'تشغيل تلقائي — هكمّل بأغاني مشابهة لما القائمة تخلص' }[mode]}`)] });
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
