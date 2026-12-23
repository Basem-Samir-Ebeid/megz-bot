const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { useMainPlayer, useQueue, QueueRepeatMode } = require('discord-player');
const cfg = require('../../config');
const session = require('../../musicSession');
const ops = require('../../musicOps');
const guardSvc = require('../../musicGuard');
const { embed, ok, err, EPH } = require('../../utils');

const category = '🎵 الموسيقى';
const cmd = (n, d) => new B().setName(n).setDescription(d).setContexts(InteractionContextType.Guild);

function guard(i, needQueue = true) {
  const vc = i.member?.voice?.channel;
  if (!vc) return 'لازم تدخل روم صوتي الأول 🎧';
  const mine = i.guild.members.me?.voice?.channelId;
  if (mine && mine !== vc.id) return 'لازم تكون معايا في نفس الروم الصوتي.';
  if (needQueue && !useQueue(i.guild.id)) return 'مفيش حاجة شغالة دلوقتي.';
  return null;
}
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

// بوابة DJ/مالك الجلسة لأوامر التحكم — بتشتغل بس لما dj_mode مفعّل في إعدادات الموسيقى
async function djDeny(i) {
  const mc = await cfg.get(i.guild.id, 'music');
  if (!session.canControl(i.member, useQueue(i.guild.id), mc)) return session.DJ_DENY_MSG;
  return null;
}

module.exports = [
  {
    category, cooldown: 3,
    data: cmd('play', 'تشغيل أغنية (اسم أو رابط YouTube / SoundCloud / Spotify)')
      .addStringOption((o) => o.setName('query').setDescription('اسم الأغنية أو الرابط').setRequired(true)),
    async execute(i) {
      const g = guard(i, false);
      if (g) return deny(i, g);
      const vc = i.member?.voice?.channel;
      const perms = vc.permissionsFor(i.guild.members.me);
      if (!perms.has(['Connect', 'Speak'])) return deny(i, 'معنديش صلاحية دخول أو تكلم في الروم ده.');
      await i.deferReply();
      const mc = await require('../../config').get(i.guild.id, 'music');
      try {
        const res = await guardSvc.playFiltered({
          player: useMainPlayer(), vc, query: i.options.getString('query'), requestedBy: i.user, mc,
          queue: useQueue(i.guild.id),
          nodeOptions: {
            metadata: { channel: i.channel },
            volume: Number(mc.default_volume) || 50,
            selfDeaf: true,
            leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000,
            leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000,
          },
        });
        const pl = res.playlist;
        if (res.queue) { session.ensureOwner(res.queue, i.user.id); session.scheduleSave(i.guild.id); }
        const text = (pl ? `📃 أُضيفت قائمة **${pl.title}** (${res.lim.tracks.length} مقطع)` : `🎶 أُضيف: **${res.track.title}**\n${res.track.author} · ${res.track.duration}`) + guardSvc.trimNote(res.lim, mc);
        return i.editReply({ embeds: [embed(text)] });
      } catch (e) {
        console.error('[play]', e.message);
        return i.editReply({ embeds: [err(e.message || 'معرفتش أشغّل الطلب ده. جرّب اسم تاني أو رابط مختلف.')] });
      }
    },
  },
  {
    category,
    data: cmd('pause', 'إيقاف مؤقت'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      useQueue(i.guild.id).node.pause();
      session.scheduleSave(i.guild.id);
      return i.reply({ embeds: [ok('⏸️ تم الإيقاف المؤقت')] });
    },
  },
  {
    category,
    data: cmd('resume', 'استكمال التشغيل'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      useQueue(i.guild.id).node.resume();
      session.scheduleSave(i.guild.id);
      return i.reply({ embeds: [ok('▶️ كملنا')] });
    },
  },
  {
    category,
    data: cmd('skip', 'تخطي الأغنية الحالية (أو تصويت لو وضع DJ شغّال)'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const q = useQueue(i.guild.id);
      const t = q.currentTrack;
      const mc = await cfg.get(i.guild.id, 'music');
      const r = await session.requestSkip(q, i.member, mc);
      if (r.skipped) return i.reply({ embeds: [ok(`⏭️ تم تخطي **${t?.title || 'المقطع'}**`)] });
      return i.reply({ embeds: [embed(`🗳️ تصويت التخطي: ${r.votes}/${r.needed} — محتاجين ${r.needed - r.votes} صوت كمان. استخدم /voteskip أو زرار التخطي في اللوحة.`, 'تصويت التخطي')] });
    },
  },
  {
    category,
    data: cmd('stop', 'إيقاف الموسيقى ومسح القائمة'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      useQueue(i.guild.id).delete();
      session.clearSession(i.guild.id).catch(() => {});
      return i.reply({ embeds: [ok('⏹️ تم الإيقاف وخروج من الروم')] });
    },
  },
  {
    category,
    data: cmd('queue', 'عرض قائمة التشغيل (مقسّمة صفحات)'),
    async execute(i) {
      const q = useQueue(i.guild.id);
      if (!q?.currentTrack) return deny(i, 'مفيش حاجة شغالة دلوقتي.');
      const PER = 10;
      const render = (page) => {
        const all = q.tracks.toArray();
        const p = ops.paginate(all, page, PER);
        const lines = p.items.map((t, n) => `**${p.page * PER + n + 1}.** ${t.title} — ${t.duration}${t.requestedBy ? ` · طلب: ${t.requestedBy.username || ''}` : ''}`);
        return {
          embeds: [embed(`**دلوقتي:** ${q.currentTrack.title}\n\n${lines.join('\n') || 'مفيش مقاطع تانية.'}`, `📃 قائمة التشغيل — صفحة ${p.page + 1}/${p.pages} (${p.total} مقطع)`)],
          components: p.pages > 1 ? [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('mqpage:prev').setLabel('◀ السابق').setStyle(ButtonStyle.Secondary).setDisabled(p.page === 0),
            new ButtonBuilder().setCustomId('mqpage:next').setLabel('التالي ▶').setStyle(ButtonStyle.Secondary).setDisabled(p.page >= p.pages - 1),
          )] : [],
          _page: p.page,
        };
      };
      let page = 0;
      const first = render(0);
      const msg = await i.reply({ embeds: first.embeds, components: first.components, fetchReply: true });
      if (!first.components.length) return;
      const collector = msg.createMessageComponentCollector({ time: 120000 });
      collector.on('collect', async (b) => {
        if (b.user.id !== i.user.id) return b.reply({ embeds: [err('الصفحات دي لصاحب الأمر بس.')], flags: EPH }).catch(() => {});
        page += b.customId.endsWith('next') ? 1 : -1;
        const r = render(page); page = r._page;
        await b.update({ embeds: r.embeds, components: r.components }).catch(() => {});
      });
      collector.on('end', () => { msg.edit({ components: [] }).catch(() => {}); });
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
      const d = await djDeny(i); if (d) return deny(i, d);
      const v = i.options.getInteger('level');
      useQueue(i.guild.id).node.setVolume(v);
      session.scheduleSave(i.guild.id);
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
      const d = await djDeny(i); if (d) return deny(i, d);
      const mode = i.options.getString('mode');
      const map = { off: QueueRepeatMode.OFF, track: QueueRepeatMode.TRACK, queue: QueueRepeatMode.QUEUE };
      useQueue(i.guild.id).setRepeatMode(map[mode]);
      session.scheduleSave(i.guild.id);
      return i.reply({ embeds: [ok(`🔁 التكرار: ${{ off: 'مقفول', track: 'الأغنية', queue: 'القائمة' }[mode]}`)] });
    },
  },
  {
    category,
    data: cmd('shuffle', 'خلط ترتيب القائمة'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      useQueue(i.guild.id).tracks.shuffle();
      session.scheduleSave(i.guild.id);
      return i.reply({ embeds: [ok('🔀 تم خلط القائمة')] });
    },
  },
];
