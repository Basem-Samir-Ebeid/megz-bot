const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const { useMainPlayer, useQueue } = require('discord-player');
const db = require('../db');
const cfg = require('../config');
const { embed, ok, err, EPH } = require('../utils');
const mg = require('../musicGuard');
const vs = require('../voiceState');

const category = '🎵 الموسيقى';
const cmd = (n, d) => new B().setName(n).setDescription(d).setContexts(InteractionContextType.Guild);
const q0 = (o) => o.setName('query').setDescription('اسم الأغنية أو الرابط').setRequired(true).setAutocomplete(true);
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

function guard(i, needQueue = true) {
  const vc = i.member.voice.channel;
  if (!vc) return 'لازم تدخل روم صوتي الأول 🎧';
  const mine = i.guild.members.me.voice.channelId;
  if (mine && mine !== vc.id) {
    // نفس استثناء الدخلة اللي في music.js: وجود البوت في روم تانية عشان مقطع
    // دخلة بس مش بيمنع الاستيلاء، وجلسات الموسيقى القائمة محميّة
    const s = vs.getSession(i.guild.id);
    if (!(s && s.owner === 'entrance' && !vs.musicOwns(i.guild))) return 'لازم تكون معايا في نفس الروم الصوتي.';
  }
  if (needQueue && !useQueue(i.guild.id)) return 'مفيش حاجة شغالة دلوقتي.';
  return null;
}
async function nodeOpts(i) {
  const mc = await cfg.get(i.guild.id, 'music');
  vs.setStay247(i.guild.id, mc.stay247); // تحديث علم طبقة الصوت: بيفرّق بين وقوف stay247 وهيكل قائمة ميت
  return { metadata: { channel: i.channel }, volume: Number(mc.default_volume) || 50, selfDeaf: true, leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000, leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000 };
}

module.exports = [
  {
    category,
    data: cmd('playnext', 'إضافة مقطع ليتشغّل بعد الحالي').addStringOption(q0),
    autocomplete: (i) => mg.autocomplete(i),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      await i.deferReply();
      const query = i.options.getString('query');
      // بوابة جاهزية يوتيوب زي /play: البحث أثناء تفعيل المستخرج بيضرب خطأ داخلي في المكتبة
      const music = require('../music');
      if (music.queryNeedsYoutube(query) && !(await music.awaitYoutubeReady())) {
        console.error(`[music] YouTube extractor unavailable — /playnext rejected early (state: ${music.youtubeState()})`);
        return i.editReply({ embeds: [err(music.YT_UNAVAILABLE_MSG)] });
      }
      const r = await useMainPlayer().search(query, { requestedBy: i.user }).catch(() => null);
      const t = r?.tracks?.[0];
      if (!t) return i.editReply({ embeds: [err('مالقيتش نتيجة.')] });
      const mc = await mg.musicCfg(i.guild.id);
      if (mg.tooLong(t, mc)) return i.editReply({ embeds: [err(`المقطع ده أطول من حد ${mg.limits(mc).maxMinutes} دقيقة المسموح في السيرفر.`)] });
      const q = useQueue(i.guild.id);
      if (mg.freeSlots(mc, q) < 1) return i.editReply({ embeds: [err(`القائمة مليانة (آخرها ${mg.limits(mc).maxQueue} مقطع).`)] });
      q.insertTrack(t, 0);
      return i.editReply({ embeds: [ok(`➡️ هيتشغّل بعد الحالي: **${t.title}**`)] });
    },
  },
  {
    category,
    data: cmd('join', 'انضمام البوت لرومك الصوتي'),
    async execute(i) {
      const g = guard(i, false); if (g) return deny(i, g);
      const vc = i.member.voice.channel;
      const queue = useMainPlayer().nodes.create(i.guild, { metadata: { channel: i.channel }, ...(await nodeOpts(i)) });
      // دخول موثوق من طبقة الصوت الموحّدة (انتظار Ready + إعادة محاولة)، وبعدين
      // ربط القائمة بنفس الاتصال — وبنتأكد في الآخر إن البوت دخل فعليًا قبل الرد
      await vs.ensureJoin(i.guild, vc).catch(() => null);
      if (!queue.connection) await queue.connect(vc).catch(() => {});
      const ready = await vs.waitConnReady(i.guild, vc.id, 5000);
      if (!ready) { try { queue.delete(); } catch { /* ignore */ } return deny(i, vs.JOIN_FAIL_MSG); }
      return i.reply({ embeds: [ok(`🎧 انضممت إلى ${vc}`)] });
    },
  },
  {
    category,
    data: cmd('leave', 'مغادرة الروم الصوتي'),
    async execute(i) {
      const q = useQueue(i.guild.id);
      if (q) q.delete(); else i.guild.members.me.voice.disconnect().catch(() => {});
      return i.reply({ embeds: [ok('👋 خرجت من الروم الصوتي')] });
    },
  },
  {
    category,
    data: cmd('skipto', 'الانتقال لمقطع معين في القائمة').addIntegerOption((o) => o.setName('position').setDescription('رقمه في القائمة').setMinValue(1).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const de = mg.djError(i.member, await mg.musicCfg(i.guild.id), 'control');
      if (de) return deny(i, de);
      const q = useQueue(i.guild.id), pos = i.options.getInteger('position') - 1;
      if (pos >= q.tracks.size) return deny(i, 'الرقم ده برا القائمة.');
      q.node.skipTo(pos);
      return i.reply({ embeds: [ok(`⏭️ انتقلت للمقطع #${pos + 1}`)] });
    },
  },
  {
    category,
    data: cmd('seek', 'الانتقال لوقت داخل المقطع').addIntegerOption((o) => o.setName('seconds').setDescription('الثانية').setMinValue(0).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      await useQueue(i.guild.id).node.seek(i.options.getInteger('seconds') * 1000);
      return i.reply({ embeds: [ok(`⏩ انتقلت لـ ${i.options.getInteger('seconds')} ثانية`)] });
    },
  },
  {
    category,
    data: cmd('remove', 'إزالة مقطع من القائمة').addIntegerOption((o) => o.setName('position').setDescription('رقمه').setMinValue(1).setRequired(true)),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const de = mg.djError(i.member, await mg.musicCfg(i.guild.id), 'control');
      if (de) return deny(i, de);
      const q = useQueue(i.guild.id), pos = i.options.getInteger('position') - 1;
      const t = q.tracks.toArray()[pos];
      if (!t) return deny(i, 'الرقم ده برا القائمة.');
      q.removeTrack(pos);
      return i.reply({ embeds: [ok(`🗑️ اتشال **${t.title}**`)] });
    },
  },
  {
    category,
    data: cmd('24h', 'إبقاء البوت في الروم الصوتي 24 ساعة (شغّال/مقفول)').addBooleanOption((o) => o.setName('enabled').setDescription('تفعيل').setRequired(true)),
    async execute(i) {
      const on = i.options.getBoolean('enabled');
      await cfg.set(i.guild.id, 'music', { stay247: on });
      vs.setStay247(i.guild.id, on); // علم طبقة الصوت بيتبدّل فورًا مع الإعداد
      const q = useQueue(i.guild.id);
      if (q) { q.options.leaveOnEnd = !on; q.options.leaveOnEmpty = !on; }
      return i.reply({ embeds: [ok(on ? 'هفضل في الروم الصوتي.' : 'هخرج لما أخلّص.')] });
    },
  },
  {
    category,
    data: cmd('search', 'البحث عن مقطع واختياره').addStringOption(q0),
    autocomplete: (i) => mg.autocomplete(i),
    async execute(i) {
      const g = guard(i, false); if (g) return deny(i, g);
      await i.deferReply({ flags: EPH });
      const query = i.options.getString('query');
      // بوابة جاهزية يوتيوب زي /play: البحث أثناء تفعيل المستخرج بيضرب خطأ داخلي في المكتبة
      const music = require('../music');
      if (music.queryNeedsYoutube(query) && !(await music.awaitYoutubeReady())) {
        console.error(`[music] YouTube extractor unavailable — /search rejected early (state: ${music.youtubeState()})`);
        return i.editReply({ embeds: [err(music.YT_UNAVAILABLE_MSG)] });
      }
      const r = await useMainPlayer().search(query, { requestedBy: i.user }).catch(() => null);
      const tracks = (r?.tracks || []).slice(0, 10);
      if (!tracks.length) return i.editReply({ embeds: [err('مالقيتش نتائج.')] });
      const menu = new StringSelectMenuBuilder().setCustomId('mps').setPlaceholder('اختار مقطع')
        .addOptions(tracks.map((t) => ({ label: t.title.slice(0, 100), description: `${t.author} · ${t.duration}`.slice(0, 100), value: t.url.slice(0, 100) })));
      return i.editReply({ components: [new ActionRowBuilder().addComponents(menu)] });
    },
  },
  {
    category,
    data: cmd('filter', 'فلاتر الصوت (bassboost / nightcore / vaporwave / 8d)')
      .addStringOption((o) => o.setName('name').setDescription('الفلتر').setRequired(true)
        .addChoices(
          { name: 'إيقاف الفلاتر', value: 'off' },
          { name: 'Bassboost 🔊', value: 'bassboost' },
          { name: 'Nightcore ⚡', value: 'nightcore' },
          { name: 'Vaporwave 🌆', value: 'vaporwave' },
          { name: '8D 🎧', value: '8d' })),
    async execute(i) {
      const g = guard(i); if (g) return deny(i, g);
      const q = useQueue(i.guild.id);
      const ff = q.filters?.ffmpeg;
      if (!ff || typeof ff.toggle !== 'function') return deny(i, 'فلاتر الصوت مش متاحة في النسخة دي.');
      const name = i.options.getString('name');
      try {
        const enabled = typeof ff.getFiltersEnabled === 'function' ? ff.getFiltersEnabled() : [];
        for (const e of enabled) if (e !== name) await ff.toggle(e);
        if (name !== 'off' && !enabled.includes(name)) await ff.toggle(name);
      } catch (e) {
        console.error('[filter]', e.message);
        return deny(i, 'معرفتش أطبّق الفلتر ده.');
      }
      const labels = { off: 'اتقفلت كل الفلاتر', bassboost: 'Bassboost 🔊 اتفعّل', nightcore: 'Nightcore ⚡ اتفعّل', vaporwave: 'Vaporwave 🌆 اتفعّل', '8d': '8D 🎧 اتفعّل' };
      return i.reply({ embeds: [ok(labels[name])] });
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
        let cleanTitle = String(title || '').replace(/\[[^\]]*\]|\([^)]*\)/gi, '').trim();
        let cleanArtist = String(artist || '').replace(/\s*-\s*Topic$/i, '').trim();
        const dash = cleanTitle.indexOf(' - ');
        if (dash > 0) { cleanArtist = cleanTitle.slice(0, dash).trim(); cleanTitle = cleanTitle.slice(dash + 3).trim(); }
        if (!cleanArtist || !cleanTitle) throw new Error('no artist/title');
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 10000);
        let data = null;
        try {
          const res = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTitle)}`, { signal: ctl.signal });
          if (res.ok) data = await res.json();
        } finally { clearTimeout(timer); }
        const lyrics = String(data?.lyrics || '').trim();
        if (!lyrics) return i.editReply({ embeds: [err(`مالقيتش كلمات لـ **${cleanTitle}** — جرّب تكتب اسم الأغنية والمغني في query.`)] });
        return i.editReply({
          embeds: [embed(lyrics.slice(0, 3900), `🎤 كلمات: ${cleanTitle} — ${cleanArtist}`)],
        });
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
      .addSubcommand((s) => s.setName('list').setDescription('عرض كل قوائمك')),
    async execute(i) {
      const gid = i.guild.id, uid = i.user.id, sub = i.options.getSubcommand();
      const name = i.options.getString('name');
      const get = async () => (await db.q('SELECT * FROM playlists WHERE guild_id=$1 AND user_id=$2 AND name=$3', [gid, uid, name])).rows[0];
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
        pl.tracks.push({ title: t.title, url: t.url, duration: t.duration });
        await db.q('UPDATE playlists SET tracks=$2 WHERE id=$1', [pl.id, JSON.stringify(pl.tracks)]);
        const r = { embeds: [ok(`➕ اتضافت **${t.title}** لـ ${pl.name}`)] };
        return i.deferred ? i.editReply(r) : i.reply({ ...r, flags: EPH });
      }
      // play — بنحمّل أول 50 مقطع بحد أقصى، مع تطبيق حدود الحماية (المدة + سعة قائمة الانتظار)
      const g = guard(i, false); if (g) return deny(i, g);
      if (!pl.tracks.length) return deny(i, 'القائمة فاضية.');
      const mc = await mg.musicCfg(gid);
      let droppedLong = 0;
      const batch = pl.tracks.slice(0, 50).filter((t) => {
        if (mg.tooLong({ duration: t.duration }, mc)) { droppedLong++; return false; }
        return true;
      });
      const take = batch.slice(0, mg.freeSlots(mc, useQueue(gid)));
      const lim = { droppedLong, droppedCap: batch.length - take.length };
      if (!take.length) {
        return deny(i, droppedLong
          ? `كل مقاطع القائمة أطول من حد ${mg.limits(mc).maxMinutes} دقيقة المسموح في السيرفر.`
          : `قائمة الانتظار مليانة (آخرها ${mg.limits(mc).maxQueue} مقطع).`);
      }
      await i.deferReply();
      try {
        const player = useMainPlayer();
        const vc = i.member.voice.channel;
        const res = await vs.playViaPlayer(i.guild, vc, async () => player.play(vc, take[0].url, { requestedBy: i.user, nodeOptions: await nodeOpts(i) }));
        for (const t of take.slice(1)) { const r = await player.search(t.url, { requestedBy: i.user }).catch(() => null); if (r?.tracks?.[0]) res.queue.addTrack(r.tracks[0]); }
        return i.editReply({ embeds: [ok(`▶️ تشغيل قائمة **${pl.name}** (${take.length} مقطع)${mg.trimNote(lim, mc)}`)] });
      } catch (e) {
        if (e.code === 'VOICE_JOIN_FAILED') return i.editReply({ embeds: [err(vs.JOIN_FAIL_MSG)] });
        return i.editReply({ embeds: [err('معرفتش أشغّل القائمة.')] });
      }
    },
  },
];
