// /staffdm: رسالة رسمية من الإدارة لعضو في الخاص، والعضو يرد خلال مدة. بتشتغل لما الخدمة تتفعّل من الداشبورد.
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P } = require('discord.js');
const cfg = require('../config');
const sd = require('../events/staffdm');

const EPH = 64;
const cool = new Map();
module.exports = {
  data: new B().setName('staffdm').setDescription('ابعت رسالة رسمية من الإدارة لعضو في الخاص | Send an official staff DM')
    .setContexts(InteractionContextType.Guild).setDefaultMemberPermissions(P.ManageMessages)
    .addUserOption((o) => o.setName('user').setDescription('العضو | Member').setRequired(true))
    .addStringOption((o) => o.setName('message').setDescription('الرسالة | Message').setRequired(true).setMaxLength(1800))
    .addStringOption((o) => o.setName('subject').setDescription('الموضوع (اختياري) | Subject').setMaxLength(100))
    .addIntegerOption((o) => o.setName('window').setDescription('مدة الرد | Reply window')
      .addChoices({ name: '24 ساعة / 24h', value: 24 }, { name: '48 ساعة / 48h', value: 48 }, { name: '72 ساعة / 72h', value: 72 }, { name: 'أسبوع / 7 days', value: 168 })),
  async execute(i) {
    await i.deferReply({ flags: EPH });
    const c = await sd.conf(i.guild.id);
    if (!c) return i.editReply('رسائل الإدارة مقفولة أو روم الإدارة مش متحدد. فعّلها من الداشبورد. | Staff DMs are off or the staff channel is not set.');
    const conf = await cfg.get(i.guild.id, 'staffdm');
    if (!(await sd.isStaff(i.member, conf))) return i.editReply('للإدارة بس (صلاحية إدارة الرسائل Manage Messages أو رتبة الطاقم). | Staff only (Manage Messages permission or the staff role).');
    if ((cool.get(i.user.id) || 0) > Date.now()) return i.editReply('استنى ثواني قبل الرسالة اللي بعدها. | Slow down a little.');
    cool.set(i.user.id, Date.now() + 5000);
    const user = i.options.getUser('user');
    const r = await sd.sendStaffDM(i.client, {
      guild: i.guild, user, staffUser: i.user, subject: i.options.getString('subject'), message: i.options.getString('message'),
      hours: i.options.getInteger('window'), source: 'command',
    });
    if (!r.ok) return i.editReply('⚠️ ' + r.error);
    return i.editReply(`✅ اتبعتت الرسالة S-${r.thread.id} لـ ${user.username}. الرد متاح لحد <t:${Math.floor(new Date(r.thread.expires_at).getTime() / 1000)}:f>. | Sent.`);
  },
};
