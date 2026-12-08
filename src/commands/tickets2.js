const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P } = require('discord.js');
const t = require('../tickets');
const staffTools = require('../ticketStaff');
const { embed, fmtMs, EPH } = require('../utils');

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
    .addSubcommand((s) => s.setName('notify').setDescription('إرسال إشعار لصاحب التذكرة'))
    .addSubcommand((s) => s.setName('transfer').setDescription('نقل / تصعيد التذكرة للوحة تانية')),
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
      case 'transfer': return t.transferMenu(i);
      default: return t.notify(i);
    }
  },
},
{
  // Wave2/STAFF: إحصائيات طاقم التذاكر — مستلمة/مقفولة + متوسط زمن أول رد
  category,
  data: new B().setName('ticketstats').setDescription('إحصائيات طاقم التذاكر (استلام/إغلاق/أول رد)')
    .setDefaultMemberPermissions(P.ManageChannels).setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('user').setDescription('موظف معين (اختياري — الافتراضي: الكل)')),
  async execute(i) {
    const rows = await staffTools.statsFor(i.guild.id, 25).catch(() => []);
    const only = i.options.getUser('user');
    const list = (only ? rows.filter((r) => r.user_id === only.id) : rows).slice(0, 15);
    if (!list.length) return i.reply({ embeds: [embed('لسه مفيش إحصائيات متسجلة لطاقم التذاكر 📊')], flags: EPH });
    const lines = list.map((r, n) => {
      const s = staffTools._test.summarizeRow(r);
      const avg = s.avgFirstResponseSeconds == null ? '—' : fmtMs(s.avgFirstResponseSeconds * 1000);
      return `**${n + 1}.** <@${s.userId}> — 🙋 استلم: **${s.handled}** · 🔒 قفل: **${s.closed}** · ⚡ أول رد: **${s.firstResponses}** (متوسط ${avg})`;
    });
    return i.reply({ embeds: [embed(lines.join('\n'), '📊 إحصائيات طاقم التذاكر')], flags: EPH });
  },
}];
