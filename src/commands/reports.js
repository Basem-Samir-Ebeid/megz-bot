const { SlashCommandBuilder: B, ContextMenuCommandBuilder, ApplicationCommandType, InteractionContextType } = require('discord.js');
const cfg = require('../config');
const { err, EPH } = require('../utils');
const { reportModal, reportGate } = require('../extraHandlers');

const category = '🚨 البلاغات';
const bad = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

module.exports = [
  {
    category,
    data: new B().setName('report').setDescription('الإبلاغ عن عضو للإدارة').setContexts(InteractionContextType.Guild)
      .addUserOption((o) => o.setName('user').setDescription('العضو المُبلَّغ عنه').setRequired(true)),
    async execute(i) {
      const rc = await reportGate(i, 'member'); if (!rc) return;
      const target = i.options.getUser('user');
      if (target.id === i.user.id || target.bot) return bad(i, 'مينفعش تبلّغ عن العضو ده.');
      return i.showModal(reportModal(target.id, rc.questions));
    },
  },
  {
    category,
    data: new ContextMenuCommandBuilder().setName('Report Message').setType(ApplicationCommandType.Message).setContexts(InteractionContextType.Guild),
    async execute(i) {
      const rc = await reportGate(i, 'message'); if (!rc) return;
      const m = i.targetMessage;
      if (m.author.id === i.user.id || m.author.bot) return bad(i, 'مينفعش تبلّغ عن الرسالة دي.');
      return i.showModal(reportModal(m.author.id, rc.questions, m.id));
    },
  },
  {
    category,
    data: new ContextMenuCommandBuilder().setName('Report User').setType(ApplicationCommandType.User).setContexts(InteractionContextType.Guild),
    async execute(i) {
      const rc = await reportGate(i, 'member'); if (!rc) return;
      const u = i.targetUser;
      if (u.id === i.user.id || u.bot) return bad(i, 'مينفعش تبلّغ عن العضو ده.');
      return i.showModal(reportModal(u.id, rc.questions));
    },
  },
];
void cfg;
