const { ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder } = require('discord.js');
const db = require('./db');
const msgs = require('./message');
const { embed, ok, err, EPH } = require('./utils');

const BTN = [
  [['lock', '🔒 قفل'], ['unlock', '🔓 فتح'], ['hide', '🙈 إخفاء'], ['reveal', '👁️ إظهار'], ['limit', '👥 الحد']],
  [['rename', '✏️ اسم'], ['kick', '👢 طرد'], ['ban', '⛔ حظر'], ['unban', '✅ رفع حظر'], ['trust', '🤝 سماح']],
  [['untrust', '🚫 إلغاء سماح'], ['transfer', '👑 نقل'], ['claim', '🙋 استلام'], ['delete', '🗑️ حذف']],
];
const panelRows = () => BTN.map((r) => new ActionRowBuilder().addComponents(r.map(([id, label]) =>
  new ButtonBuilder().setCustomId(`tc:${id}`).setLabel(label).setStyle(id === 'delete' ? ButtonStyle.Danger : ButtonStyle.Secondary))));

async function create(guild, member, hub) {
  const vars = { user: member.displayName, displayName: member.displayName, userName: member.user.username, userId: member.id };
  const name = msgs.fill(hub.name_template || '🔊 {user}', vars).slice(0, 100);
  const hubCh = guild.channels.cache.get(hub.channel);
  const ch = await guild.channels.create({
    name, type: ChannelType.GuildVoice, parent: hub.category || hubCh?.parentId || null, userLimit: Number(hub.user_limit) || 0,
    permissionOverwrites: [{ id: member.id, allow: [P.ManageChannels, P.MoveMembers, P.Connect, P.ViewChannel] }],
  });
  await db.q('INSERT INTO temp_voice(channel_id,guild_id,owner_id,delay) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [ch.id, guild.id, member.id, Number(hub.delete_delay) || 0]);
  await member.voice.setChannel(ch).catch(() => {});
  if (hub.send_panel) ch.send({ content: `${member}`, embeds: [embed('تحكم في رومك الصوتي بالأزرار تحت 👇\n(للمالك بس)', '🎛️ لوحة الروم المؤقت')], components: panelRows() }).catch(() => {});
  return ch;
}

const rowOf = (channelId) => db.q('SELECT * FROM temp_voice WHERE channel_id=$1', [channelId]).then((r) => r.rows[0]);

// بينفّذ إجراء على الروم — بيرجع رسالة النتيجة
async function apply(action, channel, row, actor, targetId, value) {
  const guild = channel.guild;
  const ev = guild.roles.everyone;
  switch (action) {
    case 'lock': await channel.permissionOverwrites.edit(ev, { Connect: false }); return '🔒 اتقفل الروم';
    case 'unlock': await channel.permissionOverwrites.edit(ev, { Connect: null }); return '🔓 اتفتح الروم';
    case 'hide': await channel.permissionOverwrites.edit(ev, { ViewChannel: false }); return '🙈 اتخفى الروم';
    case 'reveal': await channel.permissionOverwrites.edit(ev, { ViewChannel: null }); return '👁️ اتظهر الروم';
    case 'limit': { const n = Math.min(99, Math.max(0, parseInt(value, 10) || 0)); await channel.setUserLimit(n); return `👥 الحد بقى ${n || 'بدون حد'}`; }
    case 'rename': await channel.setName(String(value || '').slice(0, 100) || channel.name); return '✏️ تم تغيير الاسم';
    case 'kick': { const m = guild.members.cache.get(targetId); if (m?.voice.channelId === channel.id) await m.voice.disconnect(); return '👢 تم الطرد من الروم'; }
    case 'ban': {
      await channel.permissionOverwrites.edit(targetId, { Connect: false, ViewChannel: false });
      const m = guild.members.cache.get(targetId); if (m?.voice.channelId === channel.id) await m.voice.disconnect();
      return '⛔ تم حظره من الروم';
    }
    case 'unban': await channel.permissionOverwrites.delete(targetId); return '✅ تم رفع الحظر';
    case 'trust': await channel.permissionOverwrites.edit(targetId, { Connect: true, ViewChannel: true }); return '🤝 تم السماح له بالدخول';
    case 'untrust': await channel.permissionOverwrites.delete(targetId); return '🚫 تم إلغاء السماح';
    case 'transfer':
      await db.q('UPDATE temp_voice SET owner_id=$2 WHERE channel_id=$1', [channel.id, targetId]);
      await channel.permissionOverwrites.edit(targetId, { ManageChannels: true, MoveMembers: true, Connect: true, ViewChannel: true });
      await channel.permissionOverwrites.delete(row.owner_id).catch(() => {});
      return `👑 اتنقلت الملكية إلى <@${targetId}>`;
    case 'claim': {
      const owner = guild.members.cache.get(row.owner_id);
      if (owner?.voice.channelId === channel.id) return '❌ المالك لسه في الروم.';
      await db.q('UPDATE temp_voice SET owner_id=$2 WHERE channel_id=$1', [channel.id, actor]);
      await channel.permissionOverwrites.edit(actor, { ManageChannels: true, MoveMembers: true, Connect: true, ViewChannel: true });
      return '🙋 بقيت مالك الروم';
    }
    case 'delete': await db.q('DELETE FROM temp_voice WHERE channel_id=$1', [channel.id]); await channel.delete('MeGz: حذف بواسطة المالك'); return '🗑️ اتحذف الروم';
    default: return '❌ إجراء غير معروف';
  }
}

const NEEDS_USER = new Set(['kick', 'ban', 'unban', 'trust', 'untrust', 'transfer']);
const NEEDS_VALUE = { limit: 'العدد (0-99)', rename: 'الاسم الجديد' };

// من زر في لوحة الروم
async function onButton(i) {
  const action = i.customId.split(':')[1];
  const row = await rowOf(i.channelId);
  if (!row) return i.reply({ embeds: [err('ده مش روم مؤقت.')], flags: EPH });
  if (row.owner_id !== i.user.id && action !== 'claim') return i.reply({ embeds: [err('للمالك بس.')], flags: EPH });
  if (NEEDS_USER.has(action)) {
    return i.reply({ content: 'اختار العضو:', flags: EPH, components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`tcu:${action}`).setPlaceholder('اختار عضو').setMaxValues(1))] });
  }
  if (NEEDS_VALUE[action]) {
    return i.showModal(new ModalBuilder().setCustomId(`tcm:${action}`).setTitle('تحكم في الروم').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('v').setLabel(NEEDS_VALUE[action]).setStyle(TextInputStyle.Short).setRequired(true))));
  }
  const msg = await apply(action, i.channel, row, i.user.id).catch((e) => `❌ ${e.message}`);
  return i.reply({ embeds: [embed(msg)], flags: EPH }).catch(() => {});
}

module.exports = { create, apply, rowOf, panelRows, onButton, NEEDS_USER };
