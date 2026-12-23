const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { useMainPlayer, useQueue } = require('discord-player');
const db = require('../../db');
const cfg = require('../../config');
const session = require('../../musicSession');
const ops = require('../../musicOps');
const lyricsSvc = require('../../musicLyrics');
const guardSvc = require('../../musicGuard');
const guildPlaylists = require('../../guildPlaylists');
const { embed, ok, err, EPH } = require('../../utils');

const category = '🎵 الموسيقى';
const cmd = (n, d) => new B().setName(n).setDescription(d).setContexts(InteractionContextType.Guild);
const q0 = (o) => o.setName('query').setDescription('اسم الأغنية أو الرابط').setRequired(true);
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

function guard(i, needQueue = true) {
  const vc = i.member?.voice?.channel;
  if (!vc) return 'لازم تدخل روم صوتي الأول 🎧';
  const mine = i.guild.members.me?.voice?.channelId;
  if (mine && mine !== vc.id) return 'لازم تكون معايا في نفس الروم الصوتي.';
  if (needQueue && !useQueue(i.guild.id)) return 'مفيش حاجة شغالة دلوقتي.';
  return null;
}
// بوابة DJ/مالك الجلسة لأوامر التحكم — بتشتغل بس لما dj_mode مفعّل
async function djDeny(i) {
  const mc = await cfg.get(i.guild.id, 'music');
  if (!session.canControl(i.member, useQueue(i.guild.id), mc)) return session.DJ_DENY_MSG;
  return null;
}
async function nodeOpts(i) {
  const mc = await cfg.get(i.guild.id, 'music');
  return { metadata: { channel: i.channel }, volume: Number(mc.default_volume) || 50, selfDeaf: true, leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000, leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000 };
}

module.exports = [
  {
    category,
    data: cmd('playnext', 'إضافة مقطع ليتشغّل بعد الحالي').addStringOption(q0),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      await i.deferReply();
      const mc = await cfg.get(i.guild.id, 'music');
      const { tracks, lim } = await guardSvc.prepareQuery(useMainPlayer(), i.options.getString('query'), i.user, mc, useQueue(i.guild.id));
      const t = tracks[0];
      if (!t) return i.editReply({ embeds: [err(lim.blocked ? ops.blockedMessage(lim.blocked.track, lim.blocked.reason) : 'مالقيتش نتيجة مسموحة.')] });
      useQueue(i.guild.id).insertTrack(t, 0);
      session.scheduleSave(i.guild.id);
      return i.editReply({ embeds: [ok(`➡️ هيتشغّل بعد الحالي: **${t.title}**`)] });
    },
  },
  {
    category,
    data: cmd('join', 'انضمام البوت لرومك الصوتي'),
    async execute(i) {
      const g = guard(i, false); if (g) return deny(i, g);
      const vc = i.member?.voice?.channel;
      const queue = useMainPlayer().nodes.create(i.guild, { metadata: { channel: i.channel }, ...(await nodeOpts(i)) });
      if (!queue.connection) await queue.connect(vc);
      return i.reply({ embeds: [ok(`🎧 انضممت إلى ${vc}`)] });
    },
  },
  {
    category,
    data: cmd('leave', 'مغادرة الروم الصوتي'),
    async execute(i) {
      const q = useQueue(i.guild.id);
      if (q) { const d = await djDeny(i); if (d) return deny(i, d); q.delete(); session.clearSession(i.guild.id).catch(() => {}); }
      else i.guild.members.me?.voice?.disconnect().catch(() => {});
      return i.reply({ embeds: [ok('👋 خرجت من الروم الصوتي')] });
    },
  },
  {
    category,
    data: cmd('skipto', 'الانتقال لمقطع معين في القائمة').addIntegerOption((o) => o.setName('position').setDescription('رقمه في القائمة').setMinValue(1).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      const q = useQueue(i.guild.id), pos = i.options.getInteger('position') - 1;
      if (pos >= q.tracks.size) return deny(i, 'الرقم ده برا القائمة.');
      q.node.skipTo(pos);
      session.scheduleSave(i.guild.id);
      return i.reply({ embeds: [ok(`⏭️ انتقلت للمقطع #${pos + 1}`)] });
    },
  },
  {
    category,
    data: cmd('seek', 'الانتقال لوقت داخل المقطع').addIntegerOption((o) => o.setName('seconds').setDescription('الثانية').setMinValue(0).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      await useQueue(i.guild.id).node.seek(i.options.getInteger('seconds') * 1000);
      session.scheduleSave(i.guild.id);
      return i.reply({ embeds: [ok(`⏩ انتقلت لـ ${i.options.getInteger('seconds')} ثانية`)] });
    },
  },
  {
    category,
    data: cmd('remove', 'إزالة مقطع من القائمة').addIntegerOption((o) => o.setName('position').setDescription('رقمه').setMinValue(1).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      const q = useQueue(i.guild.id), pos = i.options.getInteger('position') - 1;
      const t = q.tracks.toArray()[pos];
      if (!t) return deny(i, 'الرقم ده برا القائمة.');
      q.removeTrack(pos);
      session.scheduleSave(i.guild.id);
      return i.reply({ embeds: [ok(`🗑️ اتشال **${t.title}**`)] });
    },
  },
  {
    category,
    data: cmd('24h', 'إبقاء البوت في الروم الصوتي 24 ساعة (شغّال/مقفول)').addBooleanOption((o) => o.setName('enabled').setDescription('تفعيل').setRequired(true)),
    async execute(i) {
      const on = i.options.getBoolean('enabled');
      await cfg.set(i.guild.id, 'music', { stay247: on });
      const q = useQueue(i.guild.id);
      if (q) { q.options.leaveOnEnd = !on; q.options.leaveOnEmpty = !on; }
      return i.reply({ embeds: [ok(on ? 'هفضل في الروم الصوتي.' : 'هخرج لما أخلّص.')] });
    },
  },
  {
    category,
    data: cmd('search', 'البحث عن مقطع واختياره').addStringOption(q0),
    async execute(i) {
      const g = guard(i, false); if (g) return deny(i, g);
      await i.deferReply({ flags: EPH });
      const mc = await cfg.get(i.guild.id, 'music');
      const r = await useMainPlayer().search(i.options.getString('query'), { requestedBy: i.user }).catch(() => null);
      const tracks = (r?.tracks || []).filter((t) => !ops.blockedReason(t, mc)).slice(0, 10);
      if (!tracks.length) return i.editReply({ embeds: [err('مالقيتش نتائج.')] });
      const menu = new StringSelectMenuBuilder().setCustomId('mps').setPlaceholder('اختار مقطع')
        .addOptions(tracks.map((t) => ({ label: t.title.slice(0, 100), description: `${t.author} · ${t.duration}`.slice(0, 100), value: t.url.slice(0, 100) })));
      return i.editReply({ components: [new ActionRowBuilder().addComponents(menu)] });
    },
  },
  {
    category,
    data: cmd('filter', 'فلاتر الصوت: بدّل فلتر وسيب الباقي (دمج لحد 3 معًا)')
      .addStringOption((o) => o.setName('name').setDescription('الفلتر').setRequired(true)
        .addChoices(
          { name: 'إيقاف الفلاتر', value: 'off' },
          { name: 'Bassboost 🔊', value: 'bassboost' },
          { name: 'Nightcore ⚡', value: 'nightcore' },
          { name: '8D 🎧', value: '8d' },
          { name: 'Karaoke 🎤', value: 'karaoke' },
          { name: 'Vaporwave 🌆', value: 'vaporwave' },
          { name: 'Lo-Fi 📻', value: 'lofi' })),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const d = await djDeny(i); if (d) return deny(i, d);
      const q = useQueue(i.guild.id);
      const name = i.options.getString('name');
      try {
        // التبديل بيتم على مسار ffmpeg بتاع discord-player وبيعاد إنشاء البث
        // من نفس موضع التشغيل — والموضع بيتحقق منه جوه applyFilter.
        var activeFilters = await session.applyFilter(q, name);
      } catch (e) {
        console.error('[filter]', e.message);
        return deny(i, e.message || 'معرفتش أطبّق الفلتر ده.');
      }
      return i.reply({ embeds: [ok(activeFilters.length ? `🎚️ الفلاتر الشغالة دلوقتي: ${activeFilters.join(' + ')}` : '🚫 اتقفلت كل الفلاتر')] });
    },
  },
  {
    category,
    data: cmd('lyrics', 'كلمات الأغنية الشغالة دلوقتي (أو أغنية تكتبها)')
      .addStringOption((o) => o.setName('query').setDescription('اسم الأغنية (فاضي = الشغالة دلوقتي)')),
    async execute(i) {
      await i.deferReply();
      let title = '', artist = '';
      const query = i.options.getString('query');
      try {
        if (query) {
          const r = await useMainPlayer().search(query, { requestedBy: i.user }).catch(() => null);
          const t = r?.tracks?.[0];
          if (!t) return i.editReply({ embeds: [err('مالقيتش الأغنية دي.')] });
          title = t.title; artist = t.author;
        } else {
          const t = useQueue(i.guild.id)?.currentTrack;
          if (!t) return i.editReply({ embeds: [err('مفيش حاجة شغالة دلوقتي. شغّل أغنية أو اكتب اسمها في query.')] });
          title = t.title; artist = t.author;
        }
        // عناوين كتير بصيغة "المغني - العنوان" وبزيادات زي (Official Video)
        const clean = ops.cleanTrackTitle(title, artist);
        if (!clean.artist || !clean.title) throw new Error('no artist/title');
        // مصدران مجانيان: lyrics.ovh أولًا، وLRCLIB احتياطي (src/musicLyrics.js)
        const found = await lyricsSvc.getLyrics(clean.artist, clean.title);
        if (!found) return i.editReply({ embeds: [err(`مالقيتش كلمات لـ **${clean.title}** — جرّب تكتب اسم الأغنية والمغني في query.`)] });
        const pages = ops.splitLyrics(found.lyrics);
        const render = (p) => ({
          embeds: [embed(pages[p], `🎤 كلمات: ${clean.title} — ${clean.artist}${pages.length > 1 ? ` (${p + 1}/${pages.length})` : ''}`).setFooter({ text: `المصدر: ${found.source}` })],
          components: pages.length > 1 ? [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('lyrpage:prev').setLabel('◀ السابق').setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
            new ButtonBuilder().setCustomId('lyrpage:next').setLabel('التالي ▶').setStyle(ButtonStyle.Secondary).setDisabled(p >= pages.length - 1),
          )] : [],
        });
        let page = 0;
        const msg = await i.editReply({ ...render(0), fetchReply: true });
        if (pages.length <= 1) return;
        const collector = msg.createMessageComponentCollector({ time: 180000 });
        collector.on('collect', async (b) => {
          if (b.user.id !== i.user.id) return b.reply({ embeds: [err('الصفحات دي لصاحب الأمر بس.')], flags: EPH }).catch(() => {});
          page = Math.min(pages.length - 1, Math.max(0, page + (b.customId.endsWith('next') ? 1 : -1)));
          await b.update(render(page)).catch(() => {});
        });
        collector.on('end', () => { i.editReply({ components: [] }).catch(() => {}); });
        return;
      } catch (e) {
        console.error('[lyrics]', e.message);
        return i.editReply({ embeds: [err('حصلت مشكلة وأنا بدوّر على الكلمات، جرّب تاني.')] });
      }
    },
  },
  {
    category: '📻 قوائم التشغيل',
    data: cmd('playlist', 'قوائم التشغيل الخاصة بيك')
      .addSubcommand((s) => s.setName('create').setDescription('إنشاء قائمة').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(40)))
      .addSubcommand((s) => s.setName('delete').setDescription('حذف قائمة').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true)))
      .addSubcommand((s) => s.setName('add').setDescription('إضافة مقطع (الحالي أو بحث)').addStringOption((o) => o.setName('name').setDescription('القائمة').setRequired(true)).addStringOption((o) => o.setName('query').setDescription('اسم/رابط (فاضي = المقطع الحالي)')))
      .addSubcommand((s) => s.setName('remove').setDescription('إزالة مقطع من قائمة').addStringOption((o) => o.setName('name').setDescription('القائمة').setRequired(true)).addIntegerOption((o) => o.setName('position').setDescription('رقمه').setMinValue(1).setRequired(true)))
      .addSubcommand((s) => s.setName('view').setDescription('عرض قائمة').addStringOption((o) => o.setName('name').setDescription('القائمة').setRequired(true)))
      .addSubcommand((s) => s.setName('play').setDescription('تشغيل قائمة').addStringOption((o) => o.setName('name').setDescription('القائمة').setRequired(true)))
      .addSubcommand((s) => s.setName('edit').setDescription('تغيير اسم قائمة').addStringOption((o) => o.setName('name').setDescription('الاسم الحالي').setRequired(true)).addStringOption((o) => o.setName('new_name').setDescription('الاسم الجديد').setRequired(true)))
      .addSubcommand((s) => s.setName('list').setDescription('عرض كل قوائمك'))
      .addSubcommand((s) => s.setName('server').setDescription('تشغيل بلاي ليست سيرفر محفوظة من الداشبورد').addStringOption((o) => o.setName('name').setDescription('اسم بلاي ليست السيرفر').setRequired(true)))
      .addSubcommand((s) => s.setName('serverlist').setDescription('عرض بلاي ليستات السيرفر')),
    async execute(i) {
      const gid = i.guild.id, uid = i.user.id, sub = i.options.getSubcommand();
      const name = i.options.getString('name');
      const get = async () => (await db.q('SELECT * FROM playlists WHERE guild_id=$1 AND user_id=$2 AND name=$3', [gid, uid, name])).rows[0];
      if (sub === 'serverlist') {
        const rows = await guildPlaylists.list(gid);
        return i.reply({ embeds: [embed(rows.length ? rows.map((r) => `• **${r.name}** — ${(r.items || []).length} عنصر`).join('\n') : 'مفيش بلاي ليستات سيرفر. ضيفها من الداشبورد.', '📻 بلاي ليستات السيرفر')], flags: EPH });
      }
      if (sub === 'server') {
        const g = guard(i, false); if (g) return deny(i, g);
        const pl2 = await guildPlaylists.getByName(gid, name);
        if (!pl2) return deny(i, 'مفيش بلاي ليست سيرفر بالاسم ده. شوف /playlist serverlist');
        const perms = i.member?.voice?.channel?.permissionsFor(i.guild.members.me);
        if (!perms?.has(['Connect', 'Speak'])) return deny(i, 'معنديش صلاحية دخول أو تكلم في الروم ده.');
        await i.deferReply();
        try {
          const mc = await cfg.get(gid, 'music');
          const dj = guardSvc.djError(i.member, mc, 'control');
          if (dj) return i.editReply({ embeds: [err(dj)] });
          const res = await guildPlaylists.play({ player: useMainPlayer(), vc: i.member?.voice?.channel, playlist: pl2, requestedBy: i.user, mc, queue: useQueue(gid), nodeOptions: await nodeOpts(i) });
          if (res.queue) { session.ensureOwner(res.queue, i.user.id); session.scheduleSave(gid); }
          return i.editReply({ embeds: [ok(`▶️ تشغيل بلاي ليست السيرفر **${pl2.name}** (${res.count} مقطع)${res.droppedBlocked ? `\n⚠️ 🚫 ${res.droppedBlocked} مقطع اتشال لأنه في قائمة الحظر` : ''}`)] });
        } catch (e) { return i.editReply({ embeds: [err(e.message || 'معرفتش أشغّل البلاي ليست.')] }); }
      }
      if (sub === 'list') {
        const { rows } = await db.q('SELECT name, tracks FROM playlists WHERE guild_id=$1 AND user_id=$2 ORDER BY id', [gid, uid]);
        return i.reply({ embeds: [embed(rows.length ? rows.map((r) => `• **${r.name}** — ${r.tracks.length} مقطع`).join('\n') : 'مفيش قوائم. أنشئ واحدة بـ /playlist create', '📻 قوائمك')], flags: EPH });
      }
      if (sub === 'create') {
        if (await get()) return deny(i, 'القائمة دي موجودة.');
        const { rows } = await db.q('SELECT COUNT(*)::int AS c FROM playlists WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
        if (rows[0].c >= 10) return deny(i, 'وصلت للحد (10 قوائم).');
        await db.q('INSERT INTO playlists(guild_id,user_id,name) VALUES($1,$2,$3)', [gid, uid, name]);
        return i.reply({ embeds: [ok(`تم إنشاء **${name}**`)], flags: EPH });
      }
      const pl = await get();
      if (!pl) return deny(i, 'مفيش قائمة بالاسم ده.');
      if (sub === 'delete') { await db.q('DELETE FROM playlists WHERE id=$1', [pl.id]); return i.reply({ embeds: [ok('تم الحذف')], flags: EPH }); }
      if (sub === 'edit') { await db.q('UPDATE playlists SET name=$2 WHERE id=$1', [pl.id, i.options.getString('new_name')]); return i.reply({ embeds: [ok('تم تغيير الاسم')], flags: EPH }); }
      if (sub === 'view') return i.reply({ embeds: [embed(pl.tracks.slice(0, 25).map((t, n) => `**${n + 1}.** ${t.title}`).join('\n') || 'القائمة فاضية.', `📻 ${pl.name}`)], flags: EPH });
      if (sub === 'remove') {
        const pos = i.options.getInteger('position') - 1;
        if (!pl.tracks[pos]) return deny(i, 'الرقم برا القائمة.');
        pl.tracks.splice(pos, 1);
        await db.q('UPDATE playlists SET tracks=$2 WHERE id=$1', [pl.id, JSON.stringify(pl.tracks)]);
        return i.reply({ embeds: [ok('تمت الإزالة')], flags: EPH });
      }
      if (sub === 'add') {
        if (pl.tracks.length >= 100) return deny(i, 'القائمة ممتلئة (100).');
        let t = null;
        const query = i.options.getString('query');
        if (query) { await i.deferReply({ flags: EPH }); t = (await useMainPlayer().search(query, { requestedBy: i.user }).catch(() => null))?.tracks?.[0]; }
        else t = useQueue(gid)?.currentTrack;
        if (!t) return (i.deferred ? i.editReply({ embeds: [err('مالقيتش مقطع.')] }) : deny(i, 'مفيش مقطع شغّال. اكتب query.'));
        const mcAdd = await cfg.get(gid, 'music');
        const reasonAdd = ops.blockedReason(t, mcAdd);
        if (reasonAdd) { const m = { embeds: [err(ops.blockedMessage(t, reasonAdd))] }; return i.deferred ? i.editReply(m) : i.reply({ ...m, flags: EPH }); }
        pl.tracks.push({ title: t.title, url: t.url, author: t.author || '', duration: t.duration });({ title: t.title, url: t.url, duration: t.duration });
        await db.q('UPDATE playlists SET tracks=$2 WHERE id=$1', [pl.id, JSON.stringify(pl.tracks)]);
        const r = { embeds: [ok(`➕ اتضافت **${t.title}** لـ ${pl.name}`)] };
        return i.deferred ? i.editReply(r) : i.reply({ ...r, flags: EPH });
      }
      // play
      const g = guard(i, false); if (g) return deny(i, g);
      if (!pl.tracks.length) return deny(i, 'القائمة فاضية.');
      await i.deferReply();
      try {
        const player = useMainPlayer();
        const mc = await cfg.get(gid, 'music');
        const allowed = []; let droppedBlocked = 0; let firstBlocked = null;
        for (const saved of pl.tracks.slice(0, 50)) {
          const r = await player.search(saved.url, { requestedBy: i.user }).catch(() => null);
          const t = r?.tracks?.[0];
          if (!t) continue;
          const reason = ops.blockedReason(t, mc);
          if (reason) { droppedBlocked++; if (!firstBlocked) firstBlocked = { track: t, reason }; continue; }
          allowed.push(t);
        }
        if (!allowed.length) return i.editReply({ embeds: [err(firstBlocked ? ops.blockedMessage(firstBlocked.track, firstBlocked.reason) : 'معرفتش أشغّل القائمة.')] });
        const res = await player.play(i.member?.voice?.channel, allowed[0], { requestedBy: i.user, nodeOptions: await nodeOpts(i) });
        if (allowed.length > 1) res.queue.addTrack(allowed.slice(1));
        if (res.queue) { session.ensureOwner(res.queue, i.user.id); session.scheduleSave(i.guild.id); }
        return i.editReply({ embeds: [ok(`▶️ تشغيل قائمة **${pl.name}** (${allowed.length} مقطع)${droppedBlocked ? `\n⚠️ 🚫 ${droppedBlocked} مقطع اتشال لأنه في قائمة الحظر` : ''}`)] });
      } catch { return i.editReply({ embeds: [err('معرفتش أشغّل القائمة.')] }); }
    },
  },
];
