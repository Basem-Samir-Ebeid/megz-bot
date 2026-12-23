const { SlashCommandBuilder: B, PermissionFlagsBits: P, ChannelType, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const { mapImport } = require('../importer');
const { embed, ok, err, EPH } = require('../utils');

const textCh = (o) => o.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildText).setRequired(true);
const onOff = (v) => (v ? '✅ شغال' : '❌ مقفول');
const mention = (id, pre) => (id ? `<${pre}${id}>` : '—');

module.exports = [
  {
    category: '⚙️ الإعدادات',
    data: new B().setName('setup').setDescription('إعدادات البوت للسيرفر')
      .setDefaultMemberPermissions(P.ManageGuild).setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('welcome').setDescription('روم الترحيب').addChannelOption(textCh)
        .addStringOption((o) => o.setName('message').setDescription('رسالة مخصصة: {user} {server} {count}')))
      .addSubcommand((s) => s.setName('leave').setDescription('روم المغادرة').addChannelOption(textCh))
      .addSubcommand((s) => s.setName('logs').setDescription('روم اللوجات').addChannelOption(textCh))
      .addSubcommand((s) => s.setName('autorole').setDescription('رتبة تلقائية للأعضاء الجدد')
        .addRoleOption((o) => o.setName('role').setDescription('الرتبة').setRequired(true)))
      .addSubcommand((s) => s.setName('automod').setDescription('الحماية التلقائية')
        .addBooleanOption((o) => o.setName('links').setDescription('منع الروابط'))
        .addBooleanOption((o) => o.setName('spam').setDescription('منع السبام'))
        .addStringOption((o) => o.setName('words').setDescription('كلمات ممنوعة مفصولة بفاصلة (- لمسحها)')))
      .addSubcommand((s) => s.setName('disable').setDescription('تعطيل ميزة')
        .addStringOption((o) => o.setName('feature').setDescription('الميزة').setRequired(true).addChoices(
          { name: 'الترحيب', value: 'welcome_channel' }, { name: 'المغادرة', value: 'leave_channel' },
          { name: 'اللوجات', value: 'log_channel' }, { name: 'الرتبة التلقائية', value: 'autorole' })))
      .addSubcommand((s) => s.setName('view').setDescription('عرض الإعدادات الحالية'))
      .addSubcommand((s) => s.setName('import').setDescription('استيراد إعدادات من بوت تاني (ملف JSON)')
        .addAttachmentOption((o) => o.setName('file').setDescription('ملف JSON فيه الإعدادات').setRequired(true))
        .addBooleanOption((o) => o.setName('apply').setDescription('تطبيق فعلي (من غيرها معاينة بس)'))),
    async execute(i) {
      const g = i.guild.id;
      const sub = i.options.getSubcommand();

      if (sub === 'welcome') {
        await db.setSetting(g, 'welcome_channel', i.options.getChannel('channel').id);
        const m = i.options.getString('message');
        if (m) await db.setSetting(g, 'welcome_message', m);
        return i.reply({ embeds: [ok('تم ضبط روم الترحيب.')], flags: EPH });
      }
      if (sub === 'leave' || sub === 'logs') {
        await db.setSetting(g, sub === 'leave' ? 'leave_channel' : 'log_channel', i.options.getChannel('channel').id);
        return i.reply({ embeds: [ok(`تم ضبط ${sub === 'leave' ? 'روم المغادرة' : 'روم اللوجات'}.`)], flags: EPH });
      }
      if (sub === 'autorole') {
        const role = i.options.getRole('role');
        if (role.managed || role.id === g || role.position >= (i.guild.members.me?.roles.highest.position ?? 0))
          return i.reply({ embeds: [err('مقدرش أدّي الرتبة دي (أعلى مني أو رتبة بوت).')], flags: EPH });
        await db.setSetting(g, 'autorole', role.id);
        return i.reply({ embeds: [ok(`الرتبة التلقائية: ${role}`)], flags: EPH });
      }
      if (sub === 'automod') {
        const links = i.options.getBoolean('links'), spam = i.options.getBoolean('spam'), words = i.options.getString('words');
        if (links !== null) await db.setSetting(g, 'automod_links', links);
        if (spam !== null) await db.setSetting(g, 'automod_spam', spam);
        if (words !== null) await db.setSetting(g, 'automod_words', words === '-' ? '' : words);
        return i.reply({ embeds: [ok('تم تحديث إعدادات الحماية.')], flags: EPH });
      }
      if (sub === 'disable') {
        await db.setSetting(g, i.options.getString('feature'), null);
        return i.reply({ embeds: [ok('تم التعطيل.')], flags: EPH });
      }
      if (sub === 'import') {
        const file = i.options.getAttachment('file');
        if (!file || file.size > 256 * 1024) return i.reply({ embeds: [err('الملف كبير (الحد 256KB).')], flags: EPH });
        await i.deferReply({ flags: EPH });
        let parsed;
        try {
          const res = await fetch(file.url, { signal: AbortSignal.timeout(10000) });
          parsed = JSON.parse(await res.text());
        } catch { return i.editReply({ embeds: [err('مقدرتش أقرأ الملف — لازم يكون JSON صالح.')] }); }
        const m = mapImport(parsed);
        if (m.error) return i.editReply({ embeds: [err(m.error)] });
        const lines = [
          `🛠️ أوامر مخصصة: **${m.customcmds.length}**${m.customcmds.length ? ` (${m.customcmds.slice(0, 8).map((c) => c.name).join('، ')}${m.customcmds.length > 8 ? '…' : ''})` : ''}`,
          `👋 ترحيب: **${Object.keys(m.welcome).length ? 'رسالة جاهزة' : '—'}**`,
          `⭐ مستويات: **${Object.keys(m.levels).length ? JSON.stringify(m.levels) : '—'}**`,
          `🚫 كلمات ممنوعة: **${m.bannedWords.length}**`,
          ...(m.skipped.length ? ['', '⚠️ اتخطّى:', ...m.skipped.map((x) => `• ${x}`)] : []),
        ];
        if (!i.options.getBoolean('apply')) {
          return i.editReply({ embeds: [embed([...lines, '', 'دي معاينة بس — شغّل نفس الأمر بـ `apply: True` للتطبيق.'].join('\n'), '📥 معاينة الاستيراد')] });
        }
        let added = 0;
        if (m.customcmds.length) {
          const cur = await cfg.get(g, 'customcmds');
          const have = new Set((cur.commands || []).map((c) => String(c.name || '').toLowerCase()));
          const fresh = m.customcmds.filter((c) => !have.has(c.name));
          added = fresh.length;
          if (fresh.length) await cfg.set(g, 'customcmds', { commands: [...(cur.commands || []), ...fresh] });
        }
        if (Object.keys(m.welcome).length) await cfg.set(g, 'welcome', m.welcome);
        if (Object.keys(m.levels).length) await cfg.set(g, 'levels', m.levels);
        if (m.bannedWords.length) {
          const cur = await db.getSettings(g);
          const merged = [...new Set([...String(cur.automod_words || '').split(/[,،]/).map((x) => x.trim()).filter(Boolean), ...m.bannedWords])];
          await db.setSetting(g, 'automod_words', merged.join(', '));
        }
        return i.editReply({ embeds: [ok([...lines, '', `✅ اتطبّق الاستيراد (أوامر جديدة: ${added} — الموجود بنفس الاسم متلمسش).`].join('\n'))] });
      }
      const s = await db.getSettings(g);
      return i.reply({
        embeds: [embed([
          `**الترحيب:** ${mention(s.welcome_channel, '#')}`,
          `**المغادرة:** ${mention(s.leave_channel, '#')}`,
          `**اللوجات:** ${mention(s.log_channel, '#')}`,
          `**الرتبة التلقائية:** ${mention(s.autorole, '@&')}`,
          `**منع الروابط:** ${onOff(s.automod_links)}`,
          `**منع السبام:** ${onOff(s.automod_spam)}`,
          `**كلمات ممنوعة:** ${s.automod_words ? s.automod_words : '—'}`,
          `**التذاكر:** ${s.ticket_category ? `<#${s.ticket_category}>` : '—'}`,
        ].join('\n'), '⚙️ إعدادات M̷e̷G̷z̷')],
        flags: EPH,
      });
    },
  },
];
