const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType } = require('discord.js');
const { embed, ok, EPH, fmtMs } = require('../utils');

const category = '🧰 أدوات';
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:D>`;

module.exports = [
  {
    category,
    data: new B().setName('help').setDescription('قائمة كل أوامر البوت'),
    async execute(i) {
      const groups = {};
      for (const c of i.client.commands.values()) (groups[c.category || 'أخرى'] ||= []).push(`\`/${c.data.name}\``);
      const e = embed('كل الأوامر مقسّمة حسب الفئة 👇', '📖 مساعدة MeGz');
      for (const [k, v] of Object.entries(groups)) e.addFields({ name: k, value: v.join(' ') });
      return i.reply({ embeds: [e] });
    },
  },
  {
    category,
    data: new B().setName('ping').setDescription('سرعة استجابة البوت'),
    async execute(i) {
      return i.reply({ embeds: [embed(`🏓 **${i.client.ws.ping}ms**`)] });
    },
  },
  {
    category,
    data: new B().setName('botinfo').setDescription('معلومات عن البوت'),
    async execute(i) {
      const c = i.client;
      return i.reply({
        embeds: [embed('', '✦ MeGz').addFields(
          { name: 'السيرفرات', value: `${c.guilds.cache.size}`, inline: true },
          { name: 'مدة التشغيل', value: fmtMs(process.uptime() * 1000), inline: true },
          { name: 'الرام', value: `${Math.round(process.memoryUsage().rss / 1048576)} MB`, inline: true },
          { name: 'الأوامر', value: `${c.commands.size}`, inline: true },
        )],
      });
    },
  },
  {
    category,
    data: new B().setName('serverinfo').setDescription('معلومات السيرفر').setContexts(InteractionContextType.Guild),
    async execute(i) {
      const g = i.guild;
      const owner = await g.fetchOwner();
      const e = embed('', g.name).addFields(
        { name: '👑 المالك', value: `${owner}`, inline: true },
        { name: '👥 الأعضاء', value: `${g.memberCount}`, inline: true },
        { name: '📅 الإنشاء', value: ts(g.createdTimestamp), inline: true },
        { name: '💬 القنوات', value: `${g.channels.cache.size}`, inline: true },
        { name: '🎭 الرتب', value: `${g.roles.cache.size}`, inline: true },
        { name: '🚀 البوستات', value: `${g.premiumSubscriptionCount || 0}`, inline: true },
      );
      if (g.iconURL()) e.setThumbnail(g.iconURL());
      return i.reply({ embeds: [e] });
    },
  },
  {
    category,
    data: new B().setName('userinfo').setDescription('معلومات عضو')
      .addUserOption((o) => o.setName('user').setDescription('العضو')),
    async execute(i) {
      const user = i.options.getUser('user') || i.user;
      const m = await i.guild?.members.fetch(user.id).catch(() => null);
      const e = embed('', user.tag).setThumbnail(user.displayAvatarURL()).addFields(
        { name: 'ID', value: user.id, inline: true },
        { name: '📅 أنشأ الحساب', value: ts(user.createdTimestamp), inline: true },
      );
      if (m) e.addFields(
        { name: '📥 دخل السيرفر', value: ts(m.joinedTimestamp), inline: true },
        { name: '🎭 عدد الرتب', value: `${m.roles.cache.size - 1}`, inline: true },
      );
      return i.reply({ embeds: [e] });
    },
  },
  {
    category,
    data: new B().setName('avatar').setDescription('صورة العضو')
      .addUserOption((o) => o.setName('user').setDescription('العضو')),
    async execute(i) {
      const u = i.options.getUser('user') || i.user;
      return i.reply({ embeds: [embed('', `صورة ${u.tag}`).setImage(u.displayAvatarURL({ size: 1024 }))] });
    },
  },
  {
    category,
    data: new B().setName('poll').setDescription('عمل تصويت')
      .addStringOption((o) => o.setName('question').setDescription('السؤال').setRequired(true))
      .addStringOption((o) => o.setName('option1').setDescription('الاختيار 1').setRequired(true))
      .addStringOption((o) => o.setName('option2').setDescription('الاختيار 2').setRequired(true))
      .addStringOption((o) => o.setName('option3').setDescription('الاختيار 3'))
      .addStringOption((o) => o.setName('option4').setDescription('الاختيار 4')),
    async execute(i) {
      const icons = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'];
      const opts = [1, 2, 3, 4].map((n) => i.options.getString(`option${n}`)).filter(Boolean);
      await i.reply({
        embeds: [embed(opts.map((o, n) => `${icons[n]} ${o}`).join('\n\n'), `📊 ${i.options.getString('question')}`)
          .setFooter({ text: `بواسطة ${i.user.tag}` })],
      });
      const msg = await i.fetchReply();
      for (let n = 0; n < opts.length; n++) await msg.react(icons[n]).catch(() => {});
    },
  },
  {
    category,
    data: new B().setName('say').setDescription('خلي البوت يكتب رسالة')
      .setDefaultMemberPermissions(P.ManageMessages)
      .addStringOption((o) => o.setName('text').setDescription('النص').setRequired(true)),
    async execute(i) {
      await i.channel.send({ content: i.options.getString('text'), allowedMentions: { parse: [] } });
      return i.reply({ embeds: [ok('تم')], flags: EPH });
    },
  },
];
