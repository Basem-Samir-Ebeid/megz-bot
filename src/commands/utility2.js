// أوامر أدوات إضافية: /moveme (انقل نفسك لروم صوتي) + /joinrole (رتب اختيار ذاتي)
// إعدادات joinrole: خدمة 'fun' ← joinroles: [{role:'<roleId>', label:'اسم اختياري', emoji:''}]
// (نفس فكرة لوحات الريأكشن رولز بس بأوامر نصية ومن غير لوحات — مناسبة للرتب البسيطة)
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P, ChannelType } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const { embed, ok, err, EPH } = require('../utils');

const category = '🧰 أدوات';

// ---------- منطق نقي ----------
// بيصفّي قايمة رتب الاختيار: IDs صالحة بس، من غير تكرار، بسقف 25
function cleanJoinRoles(list) {
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(list) ? list : []) {
    const id = String((r && r.role) || '').trim();
    if (!/^\d{17,20}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ role: id, label: String(r.label || '').slice(0, 50), emoji: String(r.emoji || '').slice(0, 16) });
    if (out.length >= 25) break;
  }
  return out;
}

// بيلاقي روم صوتي من اسم أو ID أو منشن — مطابقة: ID/منشن أولًا، بعدين اسم كامل، بعدين يحتوي
function findVoiceChannel(guild, query) {
  const q = String(query || '').trim();
  if (!q) return null;
  const idm = /^<#(\d{17,20})>$/.exec(q) || /^(\d{17,20})$/.exec(q);
  const chans = guild.channels.cache.filter((c) => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice);
  if (idm) return chans.get(idm[1]) || null;
  const lower = q.toLowerCase();
  return chans.find((c) => c.name.toLowerCase() === lower) || chans.find((c) => c.name.toLowerCase().includes(lower)) || null;
}

module.exports = [
  {
    category,
    data: new B().setName('moveme').setDescription('انقل نفسك لروم صوتي تاني')
      .setContexts(InteractionContextType.Guild)
      .addStringOption((o) => o.setName('channel').setDescription('اسم الروم أو الـ ID بتاعها').setRequired(true)),
    async execute(i) {
      const vs = i.member?.voice;
      if (!vs?.channelId) return i.reply({ embeds: [err('لازم تكون في روم صوتي الأول عشان أقدر أنقلك.')], flags: EPH });
      const target = findVoiceChannel(i.guild, i.options.getString('channel'));
      if (!target) return i.reply({ embeds: [err('مش لاقي روم صوتي بالاسم/الـ ID ده.')], flags: EPH });
      if (target.id === vs.channelId) return i.reply({ embeds: [err('إنت أصلًا في الروم دي 😄')], flags: EPH });
      const me = i.guild.members.me;
      if (!target.permissionsFor(me)?.has([P.Connect, P.MoveMembers])) {
        return i.reply({ embeds: [err('البوت محتاج صلاحيات Connect و Move Members في الروم الهدف.')], flags: EPH });
      }
      if (target.userLimit > 0 && target.members.size >= target.userLimit && !target.permissionsFor(me)?.has(P.Administrator)) {
        return i.reply({ embeds: [err('الروم الهدف مليانة.')], flags: EPH });
      }
      const done = await vs.setChannel(target.id, 'moveme').then(() => true, () => false);
      return i.reply({ embeds: [done ? ok(`نقلتك لـ **${target.name}** 🔊`) : err('معرفتش أنقلك — راجع صلاحيات البوت.')], flags: EPH });
    },
  },
  {
    category,
    data: new B().setName('joinrole').setDescription('رتب تختارها بنفسك: شوف المتاح وخد/سيب رتبة')
      .setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('list').setDescription('الرتب المتاحة للاختيار الذاتي'))
      .addSubcommand((s) => s.setName('join').setDescription('خد رتبة').addStringOption((o) => o.setName('role').setDescription('اسم الرتبة أو الـ ID').setRequired(true)))
      .addSubcommand((s) => s.setName('leave').setDescription('سيب رتبة').addStringOption((o) => o.setName('role').setDescription('اسم الرتبة أو الـ ID').setRequired(true))),
    async execute(i) {
      const c = await cfg.get(i.guild.id, 'fun');
      const list = cleanJoinRoles(c.joinroles);
      const sub = i.options.getSubcommand();
      if (!list.length) return i.reply({ embeds: [err('مفيش رتب اختيار ذاتي متظبطة في السيرفر ده لسه.')], flags: EPH });
      if (sub === 'list') {
        const lines = list.map((r) => {
          const role = i.guild.roles.cache.get(r.role);
          const has = i.member.roles.cache.has(r.role);
          return `${r.emoji || '🎭'} ${role ? role : `(${r.role})`}${r.label ? ` — ${r.label}` : ''} ${has ? '✅ معاك' : ''}`;
        });
        return i.reply({ embeds: [embed(lines.join('\n'), '🎭 رتب الاختيار الذاتي')], flags: EPH });
      }
      const q = i.options.getString('role').trim().toLowerCase();
      const entry = list.find((r) => r.role === q || (i.guild.roles.cache.get(r.role)?.name || '').toLowerCase() === q || r.label.toLowerCase() === q);
      if (!entry) return i.reply({ embeds: [err('الرتبة دي مش في قايمة الاختيار الذاتي. شوف /joinrole list')], flags: EPH });
      const role = i.guild.roles.cache.get(entry.role);
      if (!role) return i.reply({ embeds: [err('الرتبة دي اتحذفت من السيرفر.')], flags: EPH });
      if (sub === 'join') {
        if (i.member.roles.cache.has(role.id)) return i.reply({ embeds: [err('الرتبة دي معاك أصلًا.')], flags: EPH });
        if (!access.guardRoleGrant(i.guild, role.id, 'joinrole')) return i.reply({ embeds: [err('الرتبة دي مش متاحة للمنح الذاتي (صلاحياتها عالية).')], flags: EPH });
        const done = await i.member.roles.add(role.id).then(() => true, () => false);
        return i.reply({ embeds: [done ? ok(`خدت رتبة ${role} 🎭`) : err('فشل منح الرتبة — راجع ترتيب رتب البوت.')], flags: EPH });
      }
      if (!i.member.roles.cache.has(role.id)) return i.reply({ embeds: [err('الرتبة دي مش معاك أصلًا.')], flags: EPH });
      const done = await i.member.roles.remove(role.id).then(() => true, () => false);
      return i.reply({ embeds: [done ? ok(`سبت رتبة ${role}`) : err('فشلت إزالة الرتبة.')], flags: EPH });
    },
  },
];
module.exports._pure = { cleanJoinRoles, findVoiceChannel };
