const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const msgs = require('./message');
const { embed, ok, err, EPH } = require('./utils');

const staff = (i) => i.member.permissions.has(P.ManageRoles) || i.member.permissions.has(P.ManageGuild);
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

async function appOf(gid, appId) {
  const c = await cfg.get(gid, 'applications');
  const a = (c.apps || []).find((x) => x.id === appId);
  return a || null;
}

async function open(i, appId) {
  if (!(await access.ok(i.guild.id, 'applications', i.user.id))) return deny(i, 'خدمة التقديمات غير متاحة حاليًا.');
  const a = await appOf(i.guild.id, appId);
  const qs = (a?.questions || []).filter((x) => x.q).slice(0, 5);
  if (!a || a.enabled === false || !a.review_channel || !qs.length) return deny(i, 'التقديم ده مش متاح دلوقتي.');
  const modal = new ModalBuilder().setCustomId(`apsub:${appId}`).setTitle(String(a.name || 'طلب تقديم').slice(0, 45));
  qs.forEach((x, n) => modal.addComponents(new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(`q${n}`).setLabel(String(x.q).slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000))));
  return i.showModal(modal);
}

async function submit(i) {
  const appId = i.customId.split(':')[1];
  const a = await appOf(i.guild.id, appId);
  const ch = a && i.guild.channels.cache.get(a.review_channel);
  if (!ch) return deny(i, 'روم المراجعة مش متضبط.');
  const qs = a.questions.filter((x) => x.q).slice(0, 5);
  const answers = qs.map((x, n) => ({ q: x.q, a: i.fields.getTextInputValue(`q${n}`) || '-' }));
  const { rows } = await db.q('INSERT INTO applications(guild_id,app_id,user_id,answers) VALUES($1,$2,$3,$4) RETURNING id', [i.guild.id, appId, i.user.id, JSON.stringify(answers)]);
  const id = rows[0].id;
  const e = embed('', `📝 ${a.name || 'طلب تقديم'} #${id}`).setAuthor({ name: i.user.tag, iconURL: i.user.displayAvatarURL() })
    .addFields(answers.map((x) => ({ name: String(x.q).slice(0, 256), value: String(x.a).slice(0, 1000) })));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`apok:${id}`).setLabel('قبول').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`apno:${id}`).setLabel('رفض').setStyle(ButtonStyle.Danger));
  const sent = await ch.send({ content: `تقديم جديد من ${i.user}`, embeds: [e], components: [row] }).catch(() => null);
  if (sent) await db.q('UPDATE applications SET message_id=$2 WHERE id=$1', [id, sent.id]);
  return i.reply({ embeds: [ok(`تم إرسال تقديمك (#${id})، هيتراجع قريب.`)], flags: EPH });
}

const decide = (accept) => async (i) => {
  if (!staff(i)) return deny(i, 'للإدارة بس (صلاحية إدارة الرتب Manage Roles أو إدارة السيرفر Manage Server).');
  const id = Number(i.customId.split(':')[1]);
  const { rows } = await db.q('SELECT * FROM applications WHERE id=$1 AND guild_id=$2', [id, i.guild.id]);
  const r = rows[0];
  if (!r || r.status !== 'pending') return deny(i, 'الطلب ده اتعالج قبل كده.');
  await db.q('UPDATE applications SET status=$2 WHERE id=$1', [id, accept ? 'accepted' : 'rejected']);
  await db.q(`INSERT INTO app_points(guild_id,user_id,points) VALUES($1,$2,1) ON CONFLICT (guild_id,user_id) DO UPDATE SET points=app_points.points+1`, [i.guild.id, i.user.id]);
  const a = await appOf(i.guild.id, r.app_id);
  const member = await i.guild.members.fetch(r.user_id).catch(() => null);
  let note = '';
  const role = accept ? a?.accept_role : a?.reject_role;
  if (member && role && access.guardRoleGrant(i.guild, typeof role === 'string' ? role : role.id, 'application-decision')) await member.roles.add(role).catch(() => { note = '\n⚠️ معرفتش أدّي الرتبة (رتبتي لازم تكون أعلى).'; });
  else if (member && role) note = '\n⚠️ تم تخطي منح رتبة خطرة.';
  if (member) {
    const dm = msgs.build(accept ? a?.accept_dm : a?.reject_dm, { ...msgs.memberVars(member), applicationName: a?.name || '' })
      || { content: accept ? `🎉 تم قبول تقديمك (${a?.name || ''}) في **${i.guild.name}**!` : `للأسف تم رفض تقديمك (${a?.name || ''}) في **${i.guild.name}**.` };
    member.send(dm).catch(() => {});
  }
  return i.update({ content: `${accept ? '✅ تم القبول' : '❌ تم الرفض'} بواسطة ${i.user}${note}`, components: [] });
};

module.exports = {
  buttons: { aps: (i) => open(i, i.customId.split(':')[1]), apok: decide(true), apno: decide(false) },
  modals: { apsub: submit },
};
