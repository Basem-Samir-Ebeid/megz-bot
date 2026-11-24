const { SlashCommandBuilder: B, PermissionFlagsBits: P, ChannelType, InteractionContextType } = require('discord.js');
const db = require('../db');
const sv = require('../services');
const { embed, ok, EPH } = require('../utils');

const svcOpt = (o) => o.setName('service').setDescription('الخدمة').setRequired(true)
  .addChoices(...sv.SERVICES.map((s) => ({ name: s.label, value: s.key })));
const chOpt = (o) => o.setName('channel').setDescription('الروم (الافتراضي: الروم الحالي)')
  .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);

module.exports = [
  {
    category: '⚙️ الإعدادات',
    data: new B().setName('channels').setDescription('تحديد الخدمات المسموحة في كل روم')
      .setDefaultMemberPermissions(P.ManageGuild).setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('view').setDescription('عرض أماكن تشغيل كل خدمة'))
      .addSubcommand((s) => s.setName('enable').setDescription('تفعيل خدمة في روم').addStringOption(svcOpt).addChannelOption(chOpt))
      .addSubcommand((s) => s.setName('disable').setDescription('تعطيل خدمة في روم').addStringOption(svcOpt).addChannelOption(chOpt))
      .addSubcommand((s) => s.setName('only').setDescription('تشغيل الخدمة في الروم ده بس وتعطيلها في الباقي').addStringOption(svcOpt).addChannelOption(chOpt))
      .addSubcommand((s) => s.setName('default').setDescription('الرومات الجديدة: الخدمات شغالة فيها ولا لأ')
        .addBooleanOption((o) => o.setName('enabled').setDescription('true = شغالة تلقائيًا').setRequired(true)))
      .addSubcommand((s) => s.setName('reset').setDescription('مسح كل القواعد (كل الخدمات شغالة في كل الرومات)')),
    async execute(i) {
      const gid = i.guild.id;
      const sub = i.options.getSubcommand();
      const text = [...i.guild.channels.cache.values()].filter(sv.isText);

      if (sub === 'view') {
        const e = embed('الخدمة بتشتغل في الرومات دي 👇', '📡 الخدمات لكل روم');
        for (const s of sv.SERVICES) {
          const on = [];
          for (const c of text) if ((await sv.enabledSet(gid, c.id)).has(s.key)) on.push(c);
          const val = on.length === text.length ? 'كل الرومات' : on.length ? on.map((c) => `<#${c.id}>`).join(' ') : 'مفيش روم';
          e.addFields({ name: s.label, value: val.length > 1000 ? `${val.slice(0, 990)}…` : val });
        }
        return i.reply({ embeds: [e], flags: EPH });
      }

      if (sub === 'default') {
        await db.setSetting(gid, 'channels_default_off', !i.options.getBoolean('enabled'));
        sv.invalidate(gid);
        return i.reply({ embeds: [ok(i.options.getBoolean('enabled') ? 'الرومات الجديدة: كل الخدمات شغالة.' : 'الرومات الجديدة: كل الخدمات مقفولة لحد ما تفعّلها.')], flags: EPH });
      }

      if (sub === 'reset') {
        await db.q('DELETE FROM channel_rules WHERE guild_id=$1', [gid]);
        await db.setSetting(gid, 'channels_default_off', false);
        sv.invalidate(gid);
        return i.reply({ embeds: [ok('تم المسح — كل الخدمات شغالة في كل الرومات.')], flags: EPH });
      }

      const key = i.options.getString('service');
      const ch = i.options.getChannel('channel') || i.channel;
      const cid = sv.chanId(ch, i.channelId);

      if (sub === 'only') {
        const entries = [];
        for (const c of text) {
          const set = new Set(await sv.enabledSet(gid, c.id));
          c.id === cid ? set.add(key) : set.delete(key);
          entries.push({ channelId: c.id, services: [...set] });
        }
        await sv.setRules(gid, entries);
        return i.reply({ embeds: [ok(`${sv.LABEL[key]} بقت شغالة في <#${cid}> بس.`)], flags: EPH });
      }

      const set = new Set(await sv.enabledSet(gid, cid));
      sub === 'enable' ? set.add(key) : set.delete(key);
      await sv.setRules(gid, [{ channelId: cid, services: [...set] }]);
      return i.reply({ embeds: [ok(`${sv.LABEL[key]} ${sub === 'enable' ? 'اتفعّلت' : 'اتعطّلت'} في <#${cid}>`)], flags: EPH });
    },
  },
];
