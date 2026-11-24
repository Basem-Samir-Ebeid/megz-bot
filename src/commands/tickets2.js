const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const t = require('../tickets');

const category = '🎫 التذاكر';
module.exports = [{
  category,
  data: new B().setName('ticket').setDescription('إدارة التذكرة الحالية').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('close').setDescription('إغلاق التذكرة'))
    .addSubcommand((s) => s.setName('reopen').setDescription('إعادة فتح التذكرة'))
    .addSubcommand((s) => s.setName('add_user').setDescription('إضافة عضو للتذكرة').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('remove_user').setDescription('إزالة عضو من التذكرة').addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('claim').setDescription('استلام مسؤولية التذكرة'))
    .addSubcommand((s) => s.setName('unclaim').setDescription('ترك مسؤولية التذكرة'))
    .addSubcommand((s) => s.setName('rename').setDescription('تغيير اسم التذكرة').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true)))
    .addSubcommand((s) => s.setName('delete').setDescription('حذف التذكرة'))
    .addSubcommand((s) => s.setName('notify').setDescription('إرسال إشعار لصاحب التذكرة')),
  async execute(i) {
    switch (i.options.getSubcommand()) {
      case 'close': return t.close(i);
      case 'reopen': return t.reopen(i);
      case 'add_user': return t.addUser(i, i.options.getUser('user').id);
      case 'remove_user': return t.addUser(i, i.options.getUser('user').id, true);
      case 'claim': return t.claim(i);
      case 'unclaim': return t.claim(i, true);
      case 'rename': return t.rename(i, i.options.getString('name'));
      case 'delete': return t.del(i);
      default: return t.notify(i);
    }
  },
}];
