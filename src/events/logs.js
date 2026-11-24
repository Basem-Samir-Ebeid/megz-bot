const { Events, AuditLogEvent: A, PermissionFlagsBits: P } = require('discord.js');
const { embed } = require('../utils');
const { log, actorOf } = require('../log');

const clip = (t, n = 900) => (String(t).length > n ? `${String(t).slice(0, n)}…` : String(t));
const by = (a) => (a ? `\n**بواسطة:** <@${a.id}>${a.reason ? `\n**السبب:** ${clip(a.reason, 200)}` : ''}` : '');
const names = (c) => (c.size ? c.map((r) => `<@&${r.id}>`).join(' ') : '—');

module.exports = [
  {
    name: Events.MessageDelete,
    async execute(m) {
      if (!m.guild || m.author?.bot || !m.content) return;
      log(m.guild, embed(`**الكاتب:** ${m.author}\n**الروم:** ${m.channel}\n**المحتوى:** ${clip(m.content)}`, '🗑️ رسالة اتمسحت'), 'message_delete', { actor: m.author?.id, summary: `حذف رسالة في #${m.channel?.name}: ${clip(m.content, 120)}` });
    },
  },
  {
    name: Events.MessageUpdate,
    async execute(o, n) {
      if (!n.guild || n.author?.bot || !o.content || !n.content || o.content === n.content) return;
      log(n.guild, embed(`**الكاتب:** ${n.author}\n**الروم:** ${n.channel}\n**قبل:** ${clip(o.content)}\n**بعد:** ${clip(n.content)}`, '✏️ رسالة اتعدلت'), 'message_edit', { actor: n.author?.id, summary: `تعديل رسالة في #${n.channel?.name}` });
    },
  },
  {
    name: Events.GuildBanAdd,
    async execute(b) {
      const a = await actorOf(b.guild, A.MemberBanAdd, b.user.id);
      log(b.guild, embed(`**العضو:** ${b.user.tag} (${b.user.id})${by(a)}`, '🔨 حظر'), 'bans', { actor: a?.id, target: b.user.id, summary: `حظر ${b.user.tag}` });
    },
  },
  {
    name: Events.GuildBanRemove,
    async execute(b) {
      const a = await actorOf(b.guild, A.MemberBanRemove, b.user.id);
      log(b.guild, embed(`**العضو:** ${b.user.tag} (${b.user.id})${by(a)}`, '🔓 فك حظر'), 'unban', { actor: a?.id, target: b.user.id, summary: `فك حظر ${b.user.tag}` });
    },
  },
  { name: Events.GuildMemberAdd, async execute(m) { log(m.guild, embed(`${m.user.tag} (${m.id})\nعمر الحساب: <t:${Math.floor(m.user.createdTimestamp / 1000)}:R>`, '📥 دخول عضو'), 'member_join', { target: m.id, summary: `دخول ${m.user.tag}` }); } },
  {
    name: Events.GuildMemberRemove,
    async execute(m) {
      const k = await actorOf(m.guild, A.MemberKick, m.id);
      if (k) log(m.guild, embed(`**العضو:** ${m.user.tag} (${m.id})${by(k)}`, '👢 طرد عضو'), 'kick', { actor: k.id, target: m.id, summary: `طرد ${m.user.tag}` });
      log(m.guild, embed(`${m.user.tag} (${m.id})`, '📤 خروج عضو'), 'member_leave', { target: m.id, summary: `خروج ${m.user.tag}` });
    },
  },
  {
    name: Events.GuildMemberUpdate,
    async execute(o, n) {
      if (o.partial) return;
      if (o.nickname !== n.nickname) log(n.guild, embed(`**العضو:** ${n}\n**قبل:** ${o.nickname || o.user.username}\n**بعد:** ${n.nickname || n.user.username}`, '📝 تغيير الاسم'), 'nickname', { target: n.id, summary: `تغيير اسم ${n.user.tag}` });
      const added = n.roles.cache.filter((r) => !o.roles.cache.has(r.id)), removed = o.roles.cache.filter((r) => !n.roles.cache.has(r.id));
      if (added.size || removed.size) {
        const a = await actorOf(n.guild, A.MemberRoleUpdate, n.id);
        log(n.guild, embed(`**العضو:** ${n}\n**أُضيف:** ${names(added)}\n**أُزيل:** ${names(removed)}${by(a)}`, '🎭 تعديل رتب عضو'), 'roles_update', { actor: a?.id, target: n.id, summary: `تعديل رتب ${n.user.tag}` });
      }
      if (n.communicationDisabledUntilTimestamp && n.communicationDisabledUntilTimestamp !== o.communicationDisabledUntilTimestamp) {
        const a = await actorOf(n.guild, A.MemberUpdate, n.id);
        log(n.guild, embed(`**العضو:** ${n}\n**ينتهي:** <t:${Math.floor(n.communicationDisabledUntilTimestamp / 1000)}:R>${by(a)}`, '⏳ تايم أوت'), 'timeout', { actor: a?.id, target: n.id, summary: `تايم أوت ${n.user.tag}` });
      }
    },
  },
  { name: Events.GuildRoleCreate, async execute(r) { const a = await actorOf(r.guild, A.RoleCreate, r.id); log(r.guild, embed(`**الرتبة:** ${r} (${r.name})${by(a)}`, '➕ إنشاء رتبة'), 'role_create', { actor: a?.id, target: r.id, summary: `إنشاء رتبة ${r.name}` }); } },
  {
    name: Events.GuildRoleUpdate,
    async execute(o, n) {
      const d = [];
      if (o.name !== n.name) d.push(`الاسم: ${o.name} ← ${n.name}`);
      if (o.color !== n.color) d.push(`اللون: #${o.color.toString(16)} ← #${n.color.toString(16)}`);
      if (!o.permissions.equals(n.permissions)) d.push('الصلاحيات اتغيّرت');
      if (!d.length) return;
      const a = await actorOf(n.guild, A.RoleUpdate, n.id);
      log(n.guild, embed(`**الرتبة:** ${n}\n${d.join('\n')}${by(a)}`, '✏️ تعديل رتبة'), 'role_update', { actor: a?.id, target: n.id, summary: `تعديل رتبة ${n.name}: ${d.join('، ')}` });
    },
  },
  { name: Events.GuildRoleDelete, async execute(r) { const a = await actorOf(r.guild, A.RoleDelete, r.id); log(r.guild, embed(`**الرتبة:** ${r.name}${r.permissions.has(P.Administrator) ? ' (إدارية)' : ''}${by(a)}`, '🗑️ حذف رتبة'), 'role_delete', { actor: a?.id, target: r.id, summary: `حذف رتبة ${r.name}` }); } },
  { name: Events.ChannelCreate, async execute(c) { if (!c.guild) return; const a = await actorOf(c.guild, A.ChannelCreate, c.id); log(c.guild, embed(`**الروم:** ${c} (${c.name})${by(a)}`, '➕ إنشاء روم'), 'channel_create', { actor: a?.id, target: c.id, summary: `إنشاء روم ${c.name}` }); } },
  {
    name: Events.ChannelUpdate,
    async execute(o, n) {
      if (!n.guild) return;
      const d = [];
      if (o.name !== n.name) d.push(`الاسم: ${o.name} ← ${n.name}`);
      if (o.parentId !== n.parentId) d.push('الكاتيجوري اتغيّرت');
      if (o.topic !== n.topic) d.push('الوصف اتغيّر');
      if (!d.length) return;
      const a = await actorOf(n.guild, A.ChannelUpdate, n.id);
      log(n.guild, embed(`**الروم:** ${n}\n${d.join('\n')}${by(a)}`, '✏️ تعديل روم'), 'channel_update', { actor: a?.id, target: n.id, summary: `تعديل روم ${n.name}` });
    },
  },
  { name: Events.ChannelDelete, async execute(c) { if (!c.guild) return; const a = await actorOf(c.guild, A.ChannelDelete, c.id); log(c.guild, embed(`**الروم:** ${c.name}${by(a)}`, '🗑️ حذف روم'), 'channel_delete', { actor: a?.id, target: c.id, summary: `حذف روم ${c.name}` }); } },
  {
    name: Events.VoiceStateUpdate,
    async execute(o, n) {
      const m = n.member || o.member; if (!m || m.user.bot) return;
      if (!o.channelId && n.channelId) log(n.guild, embed(`${m} دخل ${n.channel}`, '🎙️ دخول روم صوتي'), 'voice_join', { target: m.id, summary: `${m.user.tag} دخل ${n.channel?.name}` });
      else if (o.channelId && !n.channelId) log(o.guild, embed(`${m} خرج من ${o.channel}`, '🎙️ خروج من روم صوتي'), 'voice_leave', { target: m.id, summary: `${m.user.tag} خرج من ${o.channel?.name}` });
      else if (o.channelId !== n.channelId) log(n.guild, embed(`${m}\n${o.channel} ← ${n.channel}`, '🎙️ انتقال بين رومات'), 'voice_move', { target: m.id, summary: `${m.user.tag} انتقل` });
      else if (o.serverMute !== n.serverMute || o.serverDeaf !== n.serverDeaf) log(n.guild, embed(`${m}\nكتم: ${n.serverMute ? 'نعم' : 'لا'} · ديفن: ${n.serverDeaf ? 'نعم' : 'لا'}`, '🔇 كتم/ديفن إداري'), 'voice_mute', { target: m.id, summary: `كتم/ديفن ${m.user.tag}` });
    },
  },
  { name: Events.GuildEmojiCreate, async execute(e) { log(e.guild, embed(`${e} \`${e.name}\``, '😀 إنشاء إيموجي'), 'emoji_create', { target: e.id, summary: `إنشاء إيموجي ${e.name}` }); } },
  { name: Events.GuildEmojiDelete, async execute(e) { log(e.guild, embed(`\`${e.name}\``, '🗑️ حذف إيموجي'), 'emoji_delete', { target: e.id, summary: `حذف إيموجي ${e.name}` }); } },
  {
    name: Events.GuildUpdate,
    async execute(o, n) {
      const d = [];
      if (o.name !== n.name) d.push(`الاسم: ${o.name} ← ${n.name}`);
      if (o.icon !== n.icon) d.push('الصورة اتغيّرت');
      if (o.verificationLevel !== n.verificationLevel) d.push('مستوى التحقق اتغيّر');
      if (!d.length) return;
      const a = await actorOf(n, A.GuildUpdate, null);
      log(n, embed(`${d.join('\n')}${by(a)}`, '⚙️ تغيير إعدادات السيرفر'), 'guild_update', { actor: a?.id, summary: `تغيير إعدادات السيرفر: ${d.join('، ')}` });
    },
  },
];
