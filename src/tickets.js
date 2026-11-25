const { ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const msgs = require('./message');
const { embed, ok, err, EPH } = require('./utils');

const panelOf = (c, id) => (c.panels || []).find((p) => p.id === id);
const isStaff = (m, panel) => m.permissions.has(P.ManageChannels) || (panel?.staff_roles || []).some((r) => m.roles.cache.has(r));
const row = (i) => db.q('SELECT * FROM tickets WHERE channel_id=$1', [i.channelId]).then((r) => r.rows[0]);
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

async function logTicket(guild, c, title, text) {
  const ch = c.log_channel && guild.channels.cache.get(c.log_channel);
  if (ch) ch.send({ embeds: [embed(text, title).setColor(msgs.colorOf(c.log_color))] }).catch(() => {});
}

async function transcript(channel) {
  let last, all = [];
  for (let k = 0; k < 5; k++) {
    const b = await channel.messages.fetch({ limit: 100, before: last }).catch(() => null);
    if (!b?.size) break;
    all.push(...b.values()); last = b.last().id;
  }
  all.reverse();
  const lines = all.map((m) => `[${m.createdAt.toISOString().replace('T', ' ').slice(0, 19)}] ${m.author.tag}: ${m.content}${m.attachments.size ? ` (${[...m.attachments.values()].map((a) => a.url).join(' ')})` : ''}`);
  return Buffer.from(lines.join('\n') || '(فاضي)', 'utf8');
}
async function sendTranscript(channel, c, t) {
  const target = c.transcript_channel && channel.guild.channels.cache.get(c.transcript_channel);
  if (!target) return;
  const buf = await transcript(channel);
  target.send({ embeds: [embed(`**التذكرة:** #${t.number}\n**صاحبها:** <@${t.owner_id}>${t.reason ? `\n**السبب:** ${t.reason}` : ''}`, '📄 نص حوار التذكرة').setColor(msgs.colorOf(c.log_color))], files: [new AttachmentBuilder(buf, { name: `ticket-${t.number}.txt` })] }).catch(() => {});
}

const controls = (panel, closed) => new ActionRowBuilder().addComponents(...(closed
  ? [new ButtonBuilder().setCustomId('tkr').setLabel('إعادة فتح').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('tkd').setLabel('حذف').setStyle(ButtonStyle.Danger)]
  : [new ButtonBuilder().setCustomId('tkc').setLabel('إغلاق').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    ...(panel?.claim ? [new ButtonBuilder().setCustomId('tkcl').setLabel('استلام').setEmoji('🙋').setStyle(ButtonStyle.Success)] : []),
    new ButtonBuilder().setCustomId('tka').setLabel('إضافة عضو').setStyle(ButtonStyle.Secondary)]));

async function open(i, panelId, reasonIdx = 0) {
  const gid = i.guild.id;
  if (!(await access.ok(gid, 'tickets', i.user.id))) return deny(i, 'خدمة التذاكر غير متاحة حاليًا.');
  const c = await cfg.get(gid, 'tickets');
  const panel = panelOf(c, panelId);
  if (!panel) return deny(i, 'اللوحة دي اتحذفت.');
  if ((panel.blocked_roles || []).some((r) => i.member.roles.cache.has(r))) return deny(i, 'مش مسموحلك تفتح تذاكر.');
  const limit = Math.max(1, Number(panel.limit_per_user) || 1);
  const { rows } = await db.q("SELECT channel_id FROM tickets WHERE guild_id=$1 AND owner_id=$2 AND panel_id=$3 AND status IN ('open','closed')", [gid, i.user.id, panelId]);
  const live = rows.filter((r) => i.guild.channels.cache.has(r.channel_id));
  if (live.length >= limit) return deny(i, `وصلت للحد الأقصى من التذاكر (${limit}). ${live[0] ? `<#${live[0].channel_id}>` : ''}`);
  await i.deferReply({ flags: EPH });

  const { rows: [n] } = await db.q('SELECT COALESCE(MAX(number),0)+1 AS n FROM tickets WHERE guild_id=$1', [gid]);
  const reason = panel.reasons?.[reasonIdx]?.label || '';
  const vars = { user: `<@${i.user.id}>`, userName: i.user.username, userId: i.user.id, serverName: i.guild.name, count: String(n.n).padStart(4, '0'), reason };
  const name = msgs.fill(panel.name_template || '{userName}-{count}', vars).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || `ticket-${n.n}`;
  const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
  const overwrites = [
    { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
    { id: i.user.id, allow },
    { id: i.client.user.id, allow: [...allow, P.ManageChannels, P.ManageMessages] },
    ...(panel.staff_roles || []).map((id) => ({ id, allow: [...allow, P.ManageMessages] })),
  ];
  const ch = await i.guild.channels.create({
    name, type: ChannelType.GuildText, parent: panel.open_category || null, topic: `ticket:${i.user.id}`, permissionOverwrites: overwrites,
  }).catch(() => null);
  if (!ch) return i.editReply({ embeds: [err('معرفتش أعمل الروم — تأكد من صلاحيات البوت (Manage Channels) وإن الكاتيجوري مش ممتلية.')] });
  await db.q('INSERT INTO tickets(guild_id,panel_id,channel_id,owner_id,number,reason) VALUES($1,$2,$3,$4,$5,$6)', [gid, panelId, ch.id, i.user.id, n.n, reason]);

  const payload = msgs.build(panel.open_msg, vars) || { embeds: [embed('اكتب مشكلتك أو طلبك وفريق الدعم هيرد عليك قريب.', '🎫 تذكرة جديدة')] };
  const mentions = `${i.user}${(panel.staff_roles || []).map((r) => ` <@&${r}>`).join('')}`;
  await ch.send({ ...payload, content: `${mentions}${payload.content ? `\n${payload.content}` : ''}`, components: [controls(panel, false)], allowedMentions: { parse: ['users', 'roles'] } });
  await logTicket(i.guild, c, '🎫 تذكرة جديدة', `**التذكرة:** ${ch} #${n.n}\n**صاحبها:** ${i.user}${reason ? `\n**السبب:** ${reason}` : ''}`);
  return i.editReply({ embeds: [ok(`تم فتح تذكرتك: ${ch}`)] });
}

async function ctx(i) {
  const t = await row(i);
  if (!t) { await deny(i, 'ده مش روم تذكرة.'); return null; }
  const c = await cfg.get(i.guild.id, 'tickets');
  const panel = panelOf(c, t.panel_id);
  return { t, c, panel, staff: isStaff(i.member, panel), owner: t.owner_id === i.user.id };
}

async function close(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff && !x.owner) return deny(i, 'مش مسموحلك تقفل التذكرة دي.');
  if (x.t.status !== 'open') return deny(i, 'التذكرة مقفولة بالفعل.');
  await db.q("UPDATE tickets SET status='closed', closed_at=NOW() WHERE id=$1", [x.t.id]);
  await i.channel.permissionOverwrites.edit(x.t.owner_id, { SendMessages: false }).catch(() => {});
  if (x.panel?.closed_category) await i.channel.setParent(x.panel.closed_category, { lockPermissions: false }).catch(() => {});
  await sendTranscript(i.channel, x.c, x.t);
  askRating(i.guild, x.t).catch(() => {});
  await logTicket(i.guild, x.c, '🔒 إغلاق تذكرة', `**التذكرة:** ${i.channel} #${x.t.number}\n**أُغلقت بواسطة:** ${i.user}`);
  return i.reply({ embeds: [embed(`🔒 تم إغلاق التذكرة بواسطة ${i.user}`)], components: [controls(x.panel, true)] });
}
// تقييم من 1 لـ 5 بيتبعت لصاحب التذكرة في الخاص بعد الإغلاق
async function askRating(guild, t) {
  const owner = await guild.members.fetch(t.owner_id).catch(() => null);
  if (!owner) return;
  const row = new ActionRowBuilder().addComponents([1, 2, 3, 4, 5].map((n) =>
    new ButtonBuilder().setCustomId(`tkrate:${t.id}:${n}`).setLabel('⭐'.repeat(n)).setStyle(ButtonStyle.Secondary)));
  await owner.send({ embeds: [embed(`تذكرتك رقم **#${t.number}** في **${guild.name}** اتقفلت.\nقيّم الدعم من 1 لـ 5:`, '⭐ قيّم تجربتك')], components: [row] });
}
async function rate(i) {
  const [, id, n] = i.customId.split(':');
  const { rows: [t] } = await db.q('SELECT * FROM tickets WHERE id=$1', [Number(id)]);
  if (!t || t.owner_id !== i.user.id) return i.reply({ embeds: [err('التقييم ده مش ليك.')], flags: EPH });
  if (t.rating) return i.update({ embeds: [embed(`اتسجل تقييمك قبل كده (${'⭐'.repeat(t.rating)}). شكرًا!`)], components: [] });
  const rating = Math.min(5, Math.max(1, Number(n) || 0));
  await db.q('UPDATE tickets SET rating=$2 WHERE id=$1', [t.id, rating]);
  const guild = i.client.guilds.cache.get(t.guild_id);
  if (guild) {
    const c = await cfg.get(t.guild_id, 'tickets');
    await logTicket(guild, c, '⭐ تقييم تذكرة', `**التذكرة:** #${t.number}\n**العضو:** <@${t.owner_id}>\n**التقييم:** ${'⭐'.repeat(rating)} (${rating}/5)`);
  }
  return i.update({ embeds: [embed(`شكرًا على تقييمك ${'⭐'.repeat(rating)}`)], components: [] });
}
async function reopen(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  await db.q("UPDATE tickets SET status='open', closed_at=NULL WHERE id=$1", [x.t.id]);
  await i.channel.permissionOverwrites.edit(x.t.owner_id, { SendMessages: true }).catch(() => {});
  if (x.panel?.open_category) await i.channel.setParent(x.panel.open_category, { lockPermissions: false }).catch(() => {});
  return i.reply({ embeds: [ok(`تمت إعادة فتح التذكرة بواسطة ${i.user}`)] });
}
async function del(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  await sendTranscript(i.channel, x.c, x.t);
  await logTicket(i.guild, x.c, '🗑️ حذف تذكرة', `**التذكرة:** #${x.t.number}\n**حُذفت بواسطة:** ${i.user}`);
  await db.q("UPDATE tickets SET status='deleted' WHERE id=$1", [x.t.id]);
  await i.reply({ embeds: [embed('🗑️ هيتم حذف التذكرة بعد 5 ثواني...')] });
  setTimeout(() => i.channel.delete().catch(() => {}), 5000);
}
async function claim(i, release = false) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  if (release) {
    await db.q('UPDATE tickets SET claimed_by=NULL WHERE id=$1', [x.t.id]);
    return i.reply({ embeds: [ok(`${i.user} ترك مسؤولية التذكرة`)] });
  }
  if (x.t.claimed_by && x.t.claimed_by !== i.user.id) return deny(i, `التذكرة مستلمة بالفعل بواسطة <@${x.t.claimed_by}>`);
  await db.q('UPDATE tickets SET claimed_by=$2 WHERE id=$1', [x.t.id, i.user.id]);
  return i.reply({ embeds: [ok(`🙋 ${i.user} استلم التذكرة`)] });
}
async function addUser(i, userId, remove = false) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff && !(x.owner && !remove)) return deny(i, 'مش مسموحلك.');
  if (remove) await i.channel.permissionOverwrites.delete(userId).catch(() => {});
  else await i.channel.permissionOverwrites.edit(userId, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }).catch(() => {});
  return i.reply({ embeds: [ok(`${remove ? 'تمت إزالة' : 'تمت إضافة'} <@${userId}> ${remove ? 'من' : 'إلى'} التذكرة`)] });
}
async function rename(i, name) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  await i.channel.setName(name.slice(0, 90));
  return i.reply({ embeds: [ok('تم تغيير اسم التذكرة')], flags: EPH });
}
async function notify(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  const owner = await i.guild.members.fetch(x.t.owner_id).catch(() => null);
  const sent = await owner?.send(`🔔 فيه تحديث على تذكرتك في **${i.guild.name}**: ${i.channel.url}`).then(() => true, () => false);
  return i.reply({ embeds: [sent ? ok('تم إرسال إشعار لصاحب التذكرة') : err('معرفتش أبعت رسالة خاصة (الخاص مقفول).')], flags: EPH });
}
const addModal = () => new ModalBuilder().setCustomId('tka_submit').setTitle('إضافة عضو للتذكرة').addComponents(
  new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('uid').setLabel('ID العضو').setStyle(TextInputStyle.Short).setRequired(true)));

module.exports = { rate, open, close, reopen, del, claim, addUser, rename, notify, addModal, isStaff };
