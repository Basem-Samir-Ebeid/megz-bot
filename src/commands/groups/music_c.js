const { SlashCommandBuilder: B, InteractionContextType, ChannelType } = require('discord.js');
const { useMainPlayer, useQueue } = require('discord-player');
const cfg = require('../../config');
const ops = require('../../musicOps');
const session = require('../../musicSession');
const panel = require('../../musicPanel');
const guardSvc = require('../../musicGuard');
const { embed, ok, err, EPH } = require('../../utils');

const category = '🎵 الموسيقى';
const cmd = (n, d) => new B().setName(n).setDescription(d).setContexts(InteractionContextType.Guild);
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

function guard(i, needQueue = true) {
  const vc = i.member?.voice?.channel;
  if (!vc) return 'لازم تدخل روم صوتي الأول 🎧';
  const mine = i.guild.members.me?.voice?.channelId;
  if (mine && mine !== vc.id) return 'لازم تكون معايا في نفس الروم الصوتي.';
  if (needQueue && !useQueue(i.guild.id)) return 'مفيش حاجة شغالة دلوقتي.';
  return null;
}

// بوابة DJ/المالك لأوامر التحكم (بتشتغل بس لما dj_mode مفعّل)
async function djDeny(i) {
  const mc = await cfg.get(i.guild.id, 'music');
  const q = useQueue(i.guild.id);
  if (!session.canControl(i.member, q, mc)) return session.DJ_DENY_MSG;
  return null;
}

module.exports = [
  {
    category,
    data: cmd('move', 'نقل مقطع لمكان تاني في القائمة')
      .addIntegerOption((o) => o.setName('from').setDescription('رقم المقطع الحالي').setMinValue(1).setRequired(true))
      .addIntegerOption((o) => o.setName('to').setDescription('المكان الجديد').setMinValue(1).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      const q = useQueue(i.guild.id);
      const from = i.options.getInteger('from') - 1, to = i.options.getInteger('to') - 1;
      const tracks = q.tracks.toArray();
      if (!tracks[from] || !tracks[to]) return deny(i, 'الأرقام دي برا القائمة.');
      const t = tracks[from];
      session.rebuildQueue(q, ops.moveTrack(tracks, from, to));
      return i.reply({ embeds: [ok(`↕️ اتنقل **${t.title}** لمكان #${to + 1}`)] });
    },
  },
  {
    category,
    data: cmd('swap', 'تبديل مكان مقطعين في القائمة')
      .addIntegerOption((o) => o.setName('first').setDescription('رقم المقطع الأول').setMinValue(1).setRequired(true))
      .addIntegerOption((o) => o.setName('second').setDescription('رقم المقطع التاني').setMinValue(1).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      const q = useQueue(i.guild.id);
      const a = i.options.getInteger('first') - 1, b = i.options.getInteger('second') - 1;
      const tracks = q.tracks.toArray();
      if (!tracks[a] || !tracks[b]) return deny(i, 'الأرقام دي برا القائمة.');
      session.rebuildQueue(q, ops.swapTracks(tracks, a, b));
      return i.reply({ embeds: [ok(`🔀 اتبدّل #${a + 1} مع #${b + 1}`)] });
    },
  },
  {
    category,
    data: cmd('sortqueue', 'فرز القائمة (بالاسم / المدة / الطالب)')
      .addStringOption((o) => o.setName('by').setDescription('الفرز حسب').setRequired(true)
        .addChoices(
          { name: 'الاسم أ-ي', value: 'title' },
          { name: 'المدة: الأقصر أولاً', value: 'duration' },
          { name: 'المدة: الأطول أولاً', value: 'duration-desc' },
          { name: 'اسم الطالب', value: 'requester' })),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      const q = useQueue(i.guild.id);
      session.rebuildQueue(q, ops.sortTracks(q.tracks.toArray(), i.options.getString('by')));
      return i.reply({ embeds: [ok('🔤 اتفرزت القائمة')] });
    },
  },
  {
    category,
    data: cmd('reversequeue', 'عكس ترتيب القائمة'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      const q = useQueue(i.guild.id);
      session.rebuildQueue(q, ops.reverseTracks(q.tracks.toArray()));
      return i.reply({ embeds: [ok('🔃 اتعكس ترتيب القائمة')] });
    },
  },
  {
    category,
    data: cmd('removerange', 'إزالة مدى من المقاطع من القائمة')
      .addIntegerOption((o) => o.setName('from').setDescription('من رقم').setMinValue(1).setRequired(true))
      .addIntegerOption((o) => o.setName('to').setDescription('لحد رقم').setMinValue(1).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      const q = useQueue(i.guild.id);
      const from = i.options.getInteger('from') - 1, to = i.options.getInteger('to') - 1;
      if (to < from) return deny(i, 'رقم النهاية لازم يكون أكبر من أو يساوي البداية.');
      const { tracks, removed } = ops.removeRange(q.tracks.toArray(), from, to);
      if (!removed.length) return deny(i, 'المدى ده برا القائمة.');
      session.rebuildQueue(q, tracks);
      return i.reply({ embeds: [ok(`🗑️ اتشال ${removed.length} مقطع من القائمة`)] });
    },
  },
  {
    category,
    data: cmd('voteskip', 'تصويت على تخطي الأغنية الحالية (أغلبية المستمعين)'),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const q = useQueue(i.guild.id);
      const mc = await cfg.get(i.guild.id, 'music');
      const r = await session.requestSkip(q, i.member, mc);
      if (r.skipped) return i.reply({ embeds: [ok(r.bypass ? '⏭️ تم التخطي (DJ/مالك الجلسة)' : `⏭️ تم التخطي بالتصويت (${r.votes}/${r.needed})`)] });
      return i.reply({ embeds: [embed(`🗳️ صوتك اتسجّل: ${r.votes}/${r.needed} — محتاجين ${r.needed - r.votes} صوت كمان للتخطي.`, 'تصويت التخطي')] });
    },
  },
  {
    category,
    data: cmd('playskip', 'تشغيل مقطع فورًا مع تخطي الحالي (DJ/مالك الجلسة)')
      .addStringOption((o) => o.setName('query').setDescription('اسم الأغنية أو الرابط').setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      await i.deferReply();
      const q = useQueue(i.guild.id);
      const mc = await cfg.get(i.guild.id, 'music');
      const { tracks, lim } = await guardSvc.prepareQuery(useMainPlayer(), i.options.getString('query'), i.user, mc, q);
      const t = tracks[0];
      if (!t) return i.editReply({ embeds: [err(lim.blocked ? ops.blockedMessage(lim.blocked.track, lim.blocked.reason) : 'مالقيتش نتيجة مسموحة.')] });
      q.insertTrack(t, 0);
      session.resetVotes(i.guild.id);
      q.node.skip();
      session.scheduleSave(i.guild.id);
      return i.editReply({ embeds: [ok(`⏭️🎶 هيتشغّل دلوقتي: **${t.title}**`)] });
    },
  },
  {
    category,
    data: cmd('autoplay', 'التشغيل التلقائي: اقتراحات لما القائمة تخلص (شغّال/مقفول)')
      .addBooleanOption((o) => o.setName('enabled').setDescription('تفعيل (فاضي = تبديل الحالة)')),
    async execute(i) {
      const mc = await cfg.get(i.guild.id, 'music');
      const want = i.options.getBoolean('enabled');
      const next = want === null || want === undefined ? !mc.autoplay : want;
      await cfg.set(i.guild.id, 'music', { autoplay: next });
      return i.reply({ embeds: [ok(next ? '▶️ التشغيل التلقائي شغّال: لما القائمة تخلص هكمّل بمقاطع مشابهة.' : '⏹️ التشغيل التلقائي اتقفل.')], flags: EPH });
    },
  },
  {
    category: '⚙️ الإعدادات',
    data: cmd('requestchannel', 'روم طلبات الأغاني: أي رسالة فيه تعتبر طلب تشغيل')
      .addSubcommand((s) => s.setName('set').setDescription('تعيين روم الطلبات ونشر اللوحة فيه')
        .addChannelOption((o) => o.setName('channel').setDescription('الروم النصي').addChannelTypes(ChannelType.GuildText).setRequired(true)))
      .addSubcommand((s) => s.setName('disable').setDescription('إيقاف وضع روم الطلبات')),
    async execute(i) {
      if (!session.isAdmin(i.member)) return deny(i, 'الأمر ده للإدارة بس (صلاحية المسؤول Administrator أو إدارة السيرفر Manage Server).');
      const sub = i.options.getSubcommand();
      if (sub === 'disable') {
        await cfg.set(i.guild.id, 'music', { request_channel_id: null });
        await session.clearPanelRow(i.guild.id);
        return i.reply({ embeds: [ok('اتقفل وضع روم الطلبات.')], flags: EPH });
      }
      const ch = i.options.getChannel('channel');
      const perms = ch.permissionsFor(i.guild.members.me);
      if (!perms?.has(['SendMessages', 'ViewChannel'])) return deny(i, 'معنديش صلاحية الكتابة في الروم ده.');
      await cfg.set(i.guild.id, 'music', { request_channel_id: ch.id });
      const msg = await ch.send({
        embeds: [embed('اكتب اسم أي أغنية أو رابط هنا وهيتضاف لقائمة التشغيل تلقائيًا 🎶\nلازم تكون في روم صوتي مع البوت عشان طلبك يتنفذ.', '🎵 روم طلبات الأغاني')],
        components: panel.rows(),
      });
      await msg.pin().catch(() => {});
      await session.setPanelRow(i.guild.id, ch.id, msg.id);
      return i.reply({ embeds: [ok(`🎵 روم الطلبات بقى ${ch} واللوحة اتنشرت واتثبتت فيه.`)], flags: EPH });
    },
  },
];
