const { SlashCommandBuilder: B, PermissionFlagsBits: P, ChannelType, InteractionContextType } = require('discord.js');
const db = require('../db');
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
      .addSubcommand((s) => s.setName('view').setDescription('عرض الإعدادات الحالية')),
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
        if (role.managed || role.id === g || role.position >= i.guild.members.me.roles.highest.position)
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
