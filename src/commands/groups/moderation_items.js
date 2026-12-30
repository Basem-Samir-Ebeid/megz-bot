const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../../db');
const { ok, err, embed, EPH, parseDuration, fmtMs } = require('../../utils');
const { log } = require('../../log');
const cfg = require('../../config');
const purge = require('../../purge');
const { buildFilter } = require('../../purgeFilters');
const modCases = require('../../modCases'); // Wave2/STAFF: mod_cases + case_notes (db.createCase كان مفقود أصلًا)

const category = '🛡️ الإدارة';
const base = (name, desc, perm) =>
  new B().setName(name).setDescription(desc).setDefaultMemberPermissions(perm).setContexts(InteractionContextType.Guild);
const userOpt = (o) => o.setName('user').setDescription('العضو').setRequired(true);
const reasonOpt = (o) => o.setName('reason').setDescription('السبب');
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

function canAct(i, m) {
  if (m.id === i.guild.ownerId) return false;
  if (i.user.id === i.guild.ownerId) return true;
  return (i.member.roles?.highest?.position ?? 0) > m.roles.highest.position;
}
async function target(i) {
  const user = i.options.getUser('user');
  if (user.id === i.user.id) return { error: 'مينفعش تعمل كده على نفسك.' };
  if (user.id === i.client.user.id) return { error: 'مينفعش تعمل كده عليا 😅' };
  const member = await i.guild.members.fetch(user.id).catch(() => null);
  if (member && !canAct(i, member)) return { error: 'رتبة العضو دي أعلى منك أو تساويك.' };
  return { user, member };
}
// بيسجّل case برقم لكل عقوبة ويبعت اللوج
// Wave2/STAFF: db.createCase مكانتش موجودة في db.js أصلًا — التنفيذ بقى في modCases
async function modLog(i, action, user, reason) {
  const no = await modCases.createCase(i.guild.id, user.id, i.user.id, action, reason)
    .catch((e) => { console.error('[case]', e.message); return null; });
  log(i.guild, embed(`**العضو:** ${user.tag} (${user.id})\n**بواسطة:** ${i.user}\n**السبب:** ${reason}`, `${action}${no ? ` · Case #${no}` : ''}`), 'moderation');
  return no;
}

module.exports = [
  {
    category,
    data: base('ban', 'حظر عضو', P.BanMembers).addUserOption(userOpt).addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      const reason = i.options.getString('reason') || 'بدون سبب';
      if (t.member && !t.member.bannable) return deny(i, 'مقدرش أحظر العضو ده (رتبته أعلى مني).');
      await i.guild.members.ban(t.user, { reason: `${i.user.tag} | ${reason}` });
      await i.reply({ embeds: [ok(`تم حظر **${t.user.tag}**\nالسبب: ${reason}`)] });
      modLog(i, '🔨 حظر', t.user, reason);
    },
  },
  {
    category,
    data: base('tempban', 'حظر مؤقت (بيتفك لوحده)', P.BanMembers)
      .addUserOption(userOpt)
      .addStringOption((o) => o.setName('duration').setDescription('المدة: 1h أو 3d (من دقيقة لـ 365 يوم)').setRequired(true))
      .addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      const ms = parseDuration(i.options.getString('duration'));
      if (!ms || ms < 6e4 || ms > 365 * 864e5) return deny(i, 'المدة غلط. أمثلة: 12h ، 3d (من دقيقة لسنة).');
      if (t.member && !t.member.bannable) return deny(i, 'مقدرش أحظر العضو ده (رتبته أعلى مني).');
      const reason = i.options.getString('reason') || 'بدون سبب';
      await i.guild.members.ban(t.user, { reason: `${i.user.tag} | tempban ${fmtMs(ms)} | ${reason}` });
      await db.q(`INSERT INTO tempbans(guild_id,user_id,expires_at) VALUES($1,$2,NOW() + ($3 || ' milliseconds')::interval)
        ON CONFLICT (guild_id,user_id) DO UPDATE SET expires_at=EXCLUDED.expires_at`, [i.guild.id, t.user.id, String(ms)]);
      await i.reply({ embeds: [ok(`تم حظر **${t.user.tag}** لمدة ${fmtMs(ms)}\nالسبب: ${reason}`)] });
      modLog(i, '⏱️ حظر مؤقت', t.user, `${reason} (${fmtMs(ms)})`);
    },
  },
  {
    category,
    data: base('cases', 'سجل عقوبات عضو', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      const { rows } = await db.q('SELECT * FROM mod_cases WHERE guild_id=$1 AND user_id=$2 ORDER BY case_no DESC LIMIT 15', [i.guild.id, user.id]);
      if (!rows.length) return i.reply({ embeds: [embed(`${user.tag} ملوش عقوبات مسجلة ✨`)], flags: EPH });
      const lines = rows.map((c) => `**#${c.case_no}** ${c.action} — ${c.reason || '-'} (<@${c.mod_id}>, <t:${Math.floor(new Date(c.created_at) / 1000)}:R>)`);
      return i.reply({ embeds: [embed(lines.join('\n'), `📁 سجل ${user.tag}`)], flags: EPH });
    },
  },
  {
    category,
    data: base('unban', 'فك حظر عضو', P.BanMembers)
      .addStringOption((o) => o.setName('id').setDescription('ID العضو').setRequired(true)),
    async execute(i) {
      const id = i.options.getString('id').trim();
      const u = await i.guild.members.unban(id, `by ${i.user.tag}`).catch(() => null);
      if (!u) return deny(i, 'العضو ده مش محظور أو الـ ID غلط.');
      await i.reply({ embeds: [ok(`تم فك الحظر عن **${u.tag}**`)] });
      await db.q('DELETE FROM tempbans WHERE guild_id=$1 AND user_id=$2', [i.guild.id, id]).catch(() => {});
      modLog(i, '🔓 فك حظر', u, '-');
    },
  },
  {
    category,
    data: base('kick', 'طرد عضو', P.KickMembers).addUserOption(userOpt).addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      if (!t.member || !t.member.kickable) return deny(i, 'مقدرش أطرد العضو ده.');
      const reason = i.options.getString('reason') || 'بدون سبب';
      await t.member.kick(`${i.user.tag} | ${reason}`);
      await i.reply({ embeds: [ok(`تم طرد **${t.user.tag}**\nالسبب: ${reason}`)] });
      modLog(i, '👢 طرد', t.user, reason);
    },
  },
  {
    category,
    data: base('timeout', 'كتم عضو لفترة (تايم أوت)', P.ModerateMembers)
      .addUserOption(userOpt)
      .addStringOption((o) => o.setName('duration').setDescription('المدة: 10m أو 2h أو 1d').setRequired(true))
      .addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      const ms = parseDuration(i.options.getString('duration'));
      if (!ms || ms > 28 * 864e5) return deny(i, 'المدة غلط. أمثلة: 10m ، 2h ، 1d (الحد الأقصى 28 يوم).');
      if (!t.member || !t.member.moderatable) return deny(i, 'مقدرش أعمل تايم أوت للعضو ده.');
      const reason = i.options.getString('reason') || 'بدون سبب';
      await t.member.timeout(ms, `${i.user.tag} | ${reason}`);
      await i.reply({ embeds: [ok(`تم كتم **${t.user.tag}** لمدة ${fmtMs(ms)}\nالسبب: ${reason}`)] });
      modLog(i, '⏳ تايم أوت', t.user, `${reason} (${fmtMs(ms)})`);
    },
  },
  {
    category,
    data: base('untimeout', 'إلغاء التايم أوت عن عضو', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      if (!t.member || !t.member.moderatable) return deny(i, 'مقدرش أعدّل على العضو ده.');
      await t.member.timeout(null);
      await i.reply({ embeds: [ok(`تم إلغاء التايم أوت عن **${t.user.tag}**`)] });
    },
  },
  {
    category,
    data: base('warn', 'تحذير عضو (إجراء تلقائي من الداشبورد)', P.ModerateMembers)
      .addUserOption(userOpt)
      .addStringOption((o) => o.setName('reason').setDescription('السبب').setRequired(true)),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      const reason = i.options.getString('reason');
      await db.q('INSERT INTO warnings(guild_id,user_id,mod_id,reason) VALUES($1,$2,$3,$4)',
        [i.guild.id, t.user.id, i.user.id, reason]);
      const { rows } = await db.q('SELECT COUNT(*)::int AS c FROM warnings WHERE guild_id=$1 AND user_id=$2',
        [i.guild.id, t.user.id]);
      let extra = '';
      const mc = await cfg.get(i.guild.id, 'moderation');
      if (mc.warn_action !== 'none' && rows[0].c >= mc.warn_threshold && t.member) {
        const why = `وصل لـ ${mc.warn_threshold} تحذيرات`;
        if (mc.warn_action === 'timeout' && t.member.moderatable) {
          await t.member.timeout(mc.timeout_minutes * 60000, why).catch(() => {});
          extra = `\n⏳ تايم أوت ${mc.timeout_minutes} دقيقة (${why}).`;
        } else if (mc.warn_action === 'kick' && t.member.kickable) {
          await t.member.kick(why).catch(() => {});
          extra = `\n👢 تم الطرد (${why}).`;
        } else if (mc.warn_action === 'ban' && t.member.bannable) {
          await t.member.ban({ reason: why }).catch(() => {});
          extra = `\n🔨 تم الحظر (${why}).`;
        }
      }
      t.user.send(`⚠️ اتحذرت في **${i.guild.name}**\nالسبب: ${reason}`).catch(() => {});
      await i.reply({ embeds: [ok(`تم تحذير **${t.user.tag}** (التحذير رقم ${rows[0].c})\nالسبب: ${reason}${extra}`)] });
      modLog(i, '⚠️ تحذير', t.user, reason);
    },
  },
  {
    category,
    data: base('warnings', 'عرض تحذيرات عضو', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      const { rows } = await db.q(
        'SELECT * FROM warnings WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 10', [i.guild.id, user.id]);
      if (!rows.length) return i.reply({ embeds: [embed(`${user.tag} نضيف، مفيش تحذيرات ✨`)], flags: EPH });
      const lines = rows.map((w) => `**#${w.id}** — ${w.reason} (بواسطة <@${w.mod_id}>، <t:${Math.floor(new Date(w.created_at) / 1000)}:R>)`);
      return i.reply({ embeds: [embed(lines.join('\n'), `⚠️ تحذيرات ${user.tag}`)], flags: EPH });
    },
  },
  {
    category,
    data: base('clearwarns', 'مسح كل تحذيرات عضو', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      const r = await db.q('DELETE FROM warnings WHERE guild_id=$1 AND user_id=$2', [i.guild.id, user.id]);
      return i.reply({ embeds: [ok(`تم مسح ${r.rowCount} تحذير عن **${user.tag}**`)] });
    },
  },
  {
    category,
    data: base('clear', 'مسح رسائل (فلاتر: عضو/نوع/نص)', P.ManageMessages)
      .addIntegerOption((o) => o.setName('amount').setDescription('أقصى عدد رسائل للمسح (1-500)').setMinValue(1).setMaxValue(500).setRequired(true))
      .addUserOption((o) => o.setName('user').setDescription('رسائل عضو معين بس (اختياري)'))
      .addStringOption((o) => o.setName('type').setDescription('نوع المحتوى (اختياري)')
        .addChoices(
          { name: 'الكل', value: 'all' },
          { name: 'روابط', value: 'links' },
          { name: 'صور ومرفقات', value: 'images' },
          { name: 'إمبد (Embeds)', value: 'embeds' },
          { name: 'رسائل البوتات', value: 'bots' },
          { name: 'فيها نص معين', value: 'text' }))
      .addStringOption((o) => o.setName('text').setDescription('نص داخل الرسالة (اختياري)'))
      .addIntegerOption((o) => o.setName('older_than_hours').setDescription('الأقدم من كذا ساعة بس (اختياري)').setMinValue(1).setMaxValue(8760))
      .addBooleanOption((o) => o.setName('keep_pinned').setDescription('حفظ المثبتة وعدم مسحها (اختياري)')),
    async execute(i) {
      const amount = i.options.getInteger('amount');
      const user = i.options.getUser('user');
      const type = i.options.getString('type') || 'all';
      const text = i.options.getString('text');
      const olderH = i.options.getInteger('older_than_hours');
      if (type === 'text' && !text) return deny(i, 'اختارت نوع «فيها نص معين» — اكتب النص في خيار «text».');
      const mc = await cfg.get(i.guild.id, 'moderation');
      const filter = buildFilter({
        userId: user?.id || undefined,
        type,
        text: text || undefined,
        before: olderH ? Date.now() - olderH * 36e5 : undefined,
        keepPinned: i.options.getBoolean('keep_pinned') || false,
      });
      await i.deferReply({ flags: EPH });
      const scanCap = Math.min(2000, Math.max(amount, Number(mc.purge_scan_limit) || 500));
      const got = await purge.collect(i.channel, filter, amount, scanCap).catch(() => null);
      if (!got) return i.editReply({ embeds: [err('معرفتش أقرأ رسائل الروم (صلاحيات قراءة السجل؟).')] });
      if (!got.matched.length) {
        return i.editReply({ embeds: [embed(`مفيش رسائل مطابقة للفلاتر دي (اتفحص ${got.scanned} رسالة) 🧹`)] });
      }
      const res = await purge.remove(i.channel, got.matched, { oldCap: Number(mc.purge_old_individual_cap) || 20 });
      const summary = purge.summarize(res.deleted);
      const notes = [];
      if (res.skippedOld) notes.push(`⚠️ ${res.skippedOld} رسالة أقدم من 14 يوم اتخطّت (عدّت حد المسح الفردي) — امسحها بدفعات أصغر.`);
      if (res.failed) notes.push(`⚠️ فشل حذف ${res.failed} رسالة.`);
      if (!got.exhausted && got.matched.length >= amount) notes.push('ℹ️ وصلت للعدد المطلوب؛ ممكن يكون فيه مطابقة أكتر.');
      const desc = `تم مسح **${res.total}** رسالة من أصل ${got.matched.length} مطابقة (اتفحص ${got.scanned})`
        + (purge.summaryLines(summary).length ? `\n${purge.summaryLines(summary).join('\n')}` : '')
        + (notes.length ? `\n${notes.join('\n')}` : '');
      await i.editReply({ embeds: [ok(desc)] });
      log(i.guild, embed(
        `**الروم:** ${i.channel}\n**بواسطة:** ${i.user}\n**المطلوب:** ${amount}`
        + (user ? `\n**العضو:** ${user.tag} (${user.id})` : '')
        + `\n**النوع:** ${type}${text ? `\n**النص:** ${text}` : ''}${olderH ? `\n**أقدم من:** ${olderH} ساعة` : ''}\n${desc}`,
        '🧹 مسح رسائل (مفلتر)'), 'moderation', { actor: i.user.id, summary: `clear: deleted ${res.total} in #${i.channel.name || i.channel.id}` });
    },
  },
  {
    category,
    data: base('autopurge', 'مسح تلقائي دوري للرسائل القديمة بالرومات', P.ManageMessages)
      .addSubcommand((s) => s.setName('add').setDescription('إضافة/تعديل قاعدة تطهير لروم')
        .addChannelOption((o) => o.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addIntegerOption((o) => o.setName('interval_hours').setDescription('كل كام ساعة يشتغل (1-720)').setMinValue(1).setMaxValue(720).setRequired(true))
        .addIntegerOption((o) => o.setName('max_age_days').setDescription('احذف الأقدم من كذا يوم (1-365، افتراضي 7)').setMinValue(1).setMaxValue(365))
        .addBooleanOption((o) => o.setName('keep_pinned').setDescription('حفظ المثبتة (افتراضي: نعم)')))
      .addSubcommand((s) => s.setName('list').setDescription('عرض قواعد التطهير التلقائي'))
      .addSubcommand((s) => s.setName('remove').setDescription('حذف قاعدة تطهير')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم القاعدة').setMinValue(1).setRequired(true)))
      .addSubcommand((s) => s.setName('run').setDescription('تشغيل قاعدة دلوقتي يدويًا')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم القاعدة').setMinValue(1).setRequired(true))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'add') {
        const ch = i.options.getChannel('channel');
        const interval = i.options.getInteger('interval_hours');
        const days = i.options.getInteger('max_age_days') || 7;
        const keepPinned = i.options.getBoolean('keep_pinned');
        const rule = await purge.addRule(i.guild.id, ch.id, {
          intervalHours: interval, maxAgeHours: days * 24,
          keepPinned: keepPinned === null ? true : keepPinned, createdBy: i.user.id,
        }).catch(() => null);
        if (!rule) return deny(i, 'معرفتش أحفظ القاعدة.');
        await i.reply({ embeds: [ok(`تم حفظ قاعدة التطهير **#${rule.id}** لروم ${ch}\nكل ${interval} ساعة هيمسح اللي أقدم من ${days} يوم${rule.keep_pinned ? ' (المثبتة محفوظة 📌)' : ''} — بحد أقصى آمن لكل تشغيلة.`)], flags: EPH });
        return log(i.guild, embed(`**الروم:** ${ch}\n**بواسطة:** ${i.user}\n**كل:** ${interval} ساعة · **أقدم من:** ${days} يوم · **حفظ المثبتة:** ${rule.keep_pinned ? 'أيوه' : 'لأ'}`, `🧹 قاعدة تطهير #${rule.id}`), 'moderation', { actor: i.user.id, summary: `autopurge rule #${rule.id} saved` });
      }
      if (sub === 'list') {
        const rules = await purge.listRules(i.guild.id).catch(() => []);
        if (!rules.length) return i.reply({ embeds: [embed('مفيش قواعد تطهير تلقائي لسه. ضيف واحدة بـ /autopurge add 🧹')], flags: EPH });
        const lines = rules.map((r) => `**#${r.id}** <#${r.channel_id}> — كل ${r.interval_hours} ساعة · أقدم من ${Math.round(r.max_age_hours / 24)} يوم · مثبتة: ${r.keep_pinned ? 'محفوظة 📌' : 'تتمسح'} · آخر تشغيل: ${r.last_run ? `<t:${Math.floor(new Date(r.last_run) / 1000)}:R> (مسح ${r.last_deleted})` : 'لسه مشتغلش'}`);
        return i.reply({ embeds: [embed(lines.join('\n'), '🧹 قواعد التطهير التلقائي')], flags: EPH });
      }
      if (sub === 'remove') {
        const id = i.options.getInteger('id');
        const gone = await purge.removeRule(i.guild.id, id).catch(() => false);
        return i.reply({ embeds: [gone ? ok(`تم حذف قاعدة التطهير #${id}`) : err(`مفيش قاعدة برقم #${id} هنا.`)], flags: EPH });
      }
      // run
      const id = i.options.getInteger('id');
      const rules = await purge.listRules(i.guild.id).catch(() => []);
      const rule = rules.find((r) => r.id === id);
      if (!rule) return deny(i, `مفيش قاعدة برقم #${id} هنا.`);
      await i.deferReply({ flags: EPH });
      const res = await purge.runRule(i.guild, rule, { manual: true, actorId: i.user.id }).catch(() => null);
      if (!res || !res.ok) return i.editReply({ embeds: [err('معرفتش أشغّل القاعدة (الروم مش موجود أو مفيش صلاحيات).')] });
      return i.editReply({ embeds: [ok(`اتشغّلت قاعدة #${id}: اتمسح **${res.deleted}** رسالة (اتفحص ${res.scanned})${res.skippedOld ? `\n⚠️ اتخطّى ${res.skippedOld} رسالة قديمة فوق حد المسح الفردي` : ''}`)] });
    },
  },
  {
    category,
    data: base('lock', 'قفل الروم الحالي', P.ManageChannels),
    async execute(i) {
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false });
      return i.reply({ embeds: [embed('🔒 تم قفل الروم.')] });
    },
  },
  {
    category,
    data: base('unlock', 'فتح الروم الحالي', P.ManageChannels),
    async execute(i) {
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null });
      return i.reply({ embeds: [embed('🔓 تم فتح الروم.')] });
    },
  },
  {
    // Wave2/STAFF: ملاحظات القضايا + البحث فيها
    category,
    data: base('case', 'ملاحظات القضايا والبحث فيها', P.ModerateMembers)
      .addSubcommand((s) => s.setName('note').setDescription('إضافة ملاحظة لقضية')
        .addIntegerOption((o) => o.setName('number').setDescription('رقم القضية').setMinValue(1).setRequired(true))
        .addStringOption((o) => o.setName('text').setDescription('نص الملاحظة').setMaxLength(1000).setRequired(true)))
      .addSubcommand((s) => s.setName('notes').setDescription('عرض ملاحظات قضية')
        .addIntegerOption((o) => o.setName('number').setDescription('رقم القضية').setMinValue(1).setRequired(true)))
      .addSubcommand((s) => s.setName('search').setDescription('بحث في القضايا (عضو/إجراء/كلمة)')
        .addUserOption((o) => o.setName('user').setDescription('العضو (اختياري)'))
        .addStringOption((o) => o.setName('action').setDescription('نوع الإجراء (جزء من الاسم يكفي)').setMaxLength(50))
        .addStringOption((o) => o.setName('keyword').setDescription('كلمة في السبب أو الإجراء (اختياري)').setMaxLength(100))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'note') {
        const no = i.options.getInteger('number');
        const note = await modCases.addNote(i.guild.id, no, i.user.id, i.options.getString('text'))
          .catch((e) => { deny(i, e.message); return null; });
        if (!note) return;
        return i.reply({ embeds: [ok(`تمت إضافة ملاحظة للقضية **#${no}** 📝`)], flags: EPH });
      }
      if (sub === 'notes') {
        const no = i.options.getInteger('number');
        const c = await modCases.getCase(i.guild.id, no).catch(() => null);
        if (!c) return deny(i, `مفيش قضية برقم #${no} هنا.`);
        const notes = await modCases.listNotes(i.guild.id, no).catch(() => []);
        const head = `**#${c.case_no}** ${c.action} — <@${c.user_id}> بواسطة <@${c.mod_id}>\nالسبب: ${c.reason || '-'}`;
        const body = notes.length
          ? notes.map((n) => `• <@${n.author_id}> · <t:${Math.floor(new Date(n.created_at) / 1000)}:R>\n${n.note}`).join('\n')
          : 'مفيش ملاحظات لسه — ضيف واحدة بـ /case note';
        return i.reply({ embeds: [embed(`${head}\n\n📝 **الملاحظات (${notes.length}):**\n${body}`, `📁 قضية #${no}`)], flags: EPH });
      }
      // search
      const user = i.options.getUser('user');
      const rows = await modCases.searchCases(i.guild.id, {
        userId: user?.id || null,
        action: i.options.getString('action'),
        keyword: i.options.getString('keyword'),
      }).catch(() => []);
      if (!rows.length) return i.reply({ embeds: [embed('مفيش قضايا مطابقة للبحث ده 🔍')], flags: EPH });
      const lines = rows.map((c) => `**#${c.case_no}** ${c.action} — <@${c.user_id}> · ${c.reason || '-'} (<@${c.mod_id}>, <t:${Math.floor(new Date(c.created_at) / 1000)}:R>)`);
      return i.reply({ embeds: [embed(lines.join('\n'), '🔍 نتائج بحث القضايا')], flags: EPH });
    },
  },
  {
    // Wave2/STAFF: حظر جماعي بقائمة IDs — تأكيد بزر + تنفيذ بمعدّل محدود + قضية لكل عضو
    category,
    data: base('massban', 'حظر جماعي بقائمة IDs (بتأكيد)', P.BanMembers)
      .addStringOption((o) => o.setName('ids').setDescription('IDs مفصولة بمسافات أو فواصل').setRequired(true).setMaxLength(1900))
      .addStringOption(reasonOpt),
    async execute(i) {
      const mc = await cfg.get(i.guild.id, 'moderation');
      const cap = Number(mc.massban_max) || 25;
      const parsed = modCases.parseIdList(i.options.getString('ids'), cap);
      if (!parsed.ids.length) return deny(i, 'مفيش IDs صالحة في القائمة (الـ ID من 17 لـ 20 رقم).');
      const reason = i.options.getString('reason') || 'حظر جماعي';
      const notes = [
        parsed.truncated ? `⚠️ القائمة فيها ${parsed.total} ID — هيتنفّذ أول ${parsed.ids.length} بس (حد الإعدادات ${cap}).` : '',
        parsed.invalid.length ? `⚠️ اتخطّى ${parsed.invalid.length} قيمة مش ID صالح.` : '',
      ].filter(Boolean).join('\n');
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('massban_yes').setLabel(`تأكيد حظر ${parsed.ids.length}`).setStyle(ButtonStyle.Danger).setEmoji('🔨'),
        new ButtonBuilder().setCustomId('massban_no').setLabel('إلغاء').setStyle(ButtonStyle.Secondary));
      const msg = await i.reply({
        embeds: [embed(`هيتم حظر **${parsed.ids.length}** حساب:\n${parsed.ids.map((id) => `<@${id}> \`${id}\``).join('\n').slice(0, 3500)}\n**السبب:** ${reason}${notes ? `\n${notes}` : ''}`, '🔨 تأكيد الحظر الجماعي')],
        components: [row], flags: EPH, fetchReply: true,
      });
      const click = await msg.awaitMessageComponent({ filter: (c) => c.user.id === i.user.id, time: 60000 }).catch(() => null);
      if (!click || click.customId !== 'massban_yes') {
        return i.editReply({ embeds: [embed('اتلغى الحظر الجماعي — مفيش حاجة اتنفذت.')], components: [] }).catch(() => {});
      }
      await click.deferUpdate().catch(() => {});
      const done = []; const failed = [];
      for (const id of parsed.ids) {
        try {
          await i.guild.members.ban(id, { reason: `${i.user.tag} | massban | ${reason}` });
          done.push(id);
          await modCases.createCase(i.guild.id, id, i.user.id, '🔨 حظر (جماعي)', reason).catch(() => {});
        } catch (e) { failed.push(`${id}: ${String(e.message || e).slice(0, 60)}`); }
        if (parsed.ids.length > 1) await new Promise((r) => setTimeout(r, 1200)); // حد معدّل آمن ضد الـ rate limit
      }
      await i.editReply({
        embeds: [embed(`**اتحظر:** ${done.length}\n**فشل:** ${failed.length}${failed.length ? `\n${failed.map((f) => `• ${f}`).join('\n').slice(0, 1500)}` : ''}`, '🔨 نتيجة الحظر الجماعي')],
        components: [],
      }).catch(() => {});
      return log(i.guild, embed(`**بواسطة:** ${i.user}\n**السبب:** ${reason}\n**ناجح:** ${done.length} · **فاشل:** ${failed.length}`, '🔨 حظر جماعي'), 'moderation', { actor: i.user.id, summary: `massban: ${done.length} ناجح / ${failed.length} فاشل` });
    },
  },
  {
    // Wave2/STAFF: سوفت بان = حظر + فك فوري (بينضّف رسائل العضو الحديثة)
    category,
    data: base('softban', 'حظر وفك فوري لمسح رسائل العضو', P.BanMembers)
      .addUserOption(userOpt)
      .addIntegerOption((o) => o.setName('days').setDescription('مسح رسائل آخر كام يوم (0-7)').setMinValue(0).setMaxValue(7))
      .addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      if (t.member && !t.member.bannable) return deny(i, 'مقدرش أعمل سوفت بان للعضو ده (رتبته أعلى مني).');
      const days = i.options.getInteger('days') ?? 1;
      const reason = i.options.getString('reason') || 'سوفت بان';
      await i.guild.members.ban(t.user, { deleteMessageSeconds: days * 86400, reason: `${i.user.tag} | softban | ${reason}` });
      await i.guild.members.unban(t.user.id, `${i.user.tag} | softban unban`).catch(() => {});
      await i.reply({ embeds: [ok(`تم السوفت بان لـ **${t.user.tag}** — اتمسحت رسائل آخر ${days} يوم والعضو يقدر يرجع بدعوة جديدة.\nالسبب: ${reason}`)] });
      return modLog(i, '🧹 سوفت بان', t.user, `${reason} (مسح ${days} يوم)`);
    },
  },
  {
    category,
    data: base('slowmode', 'ضبط السلو مود للروم', P.ManageChannels)
      .addIntegerOption((o) => o.setName('seconds').setDescription('بالثواني (0 للإلغاء)').setMinValue(0).setMaxValue(21600).setRequired(true)),
    async execute(i) {
      const s = i.options.getInteger('seconds');
      await i.channel.setRateLimitPerUser(s);
      return i.reply({ embeds: [ok(s ? `السلو مود بقى ${s} ثانية` : 'تم إلغاء السلو مود')] });
    },
  },
];
