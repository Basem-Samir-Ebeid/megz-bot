const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const { embed, ok, err, EPH } = require('./utils');

// طلبات رتب «ريأكشن رولز» بموافقة الإدارة (rr_require_approval): العضو يضغط زر رتبة جديدة
// فالطلب بيروح للإدارة الأول — موافقة = منح الرتبة عبر guardRoleGrant، رفض = مفيش أي تغيير.
// إزالة رتبة مع العضو أصلًا بتفضل فورية من غير موافقة (في معالج rr نفسه).

const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

// روم الطلبات: روم الموافقة المضبوطة، وإلا روم السجلات العامة للسيرفر، وإلا خاص صاحب السيرفر
async function targetChannel(guild, rc) {
  if (rc.rr_approval_channel) {
    const ch = await guild.channels.fetch(rc.rr_approval_channel).catch(() => null);
    if (ch && ch.isTextBased()) return ch;
  }
  const s = await db.getSettings(guild.id).catch(() => null);
  if (s?.log_channel) {
    const ch = await guild.channels.fetch(s.log_channel).catch(() => null);
    if (ch && ch.isTextBased()) return ch;
  }
  return null;
}

// بيتنادى من معالج زر اللوحة (rr في buttons.js) لما العضو يطلب رتبة جديدة والموافقة مفعّلة
async function request(i, panel, roleId, rc) {
  try {
    const role = i.guild.roles.cache.get(roleId);
    if (!role) return deny(i, 'الرتبة دي مش موجودة.');
    if (!access.guardRoleGrant(i.guild, roleId, 'reaction-role-request')) return deny(i, 'الرتبة دي خطرة ومش هتتمنح.');
    const { rows: dup } = await db.q(
      "SELECT id FROM rr_requests WHERE guild_id=$1 AND user_id=$2 AND role_id=$3 AND status='pending'",
      [i.guild.id, i.user.id, roleId]);
    if (dup[0]) return deny(i, `طلبك لرتبة ${role} لسه عند الإدارة، استنى القرار.`);
    const { rows: [r] } = await db.q(
      'INSERT INTO rr_requests(guild_id,panel_id,user_id,role_id) VALUES($1,$2,$3,$4) RETURNING id',
      [i.guild.id, panel.id, i.user.id, roleId]);
    const e = embed('', '🛡️ طلب رتبة جديد')
      .setAuthor({ name: i.user.tag, iconURL: i.user.displayAvatarURL() })
      .addFields(
        { name: 'العضو', value: `${i.user}`, inline: true },
        { name: 'الرتبة المطلوبة', value: `${role}`, inline: true },
        { name: 'اللوحة', value: String(panel.title || 'اختار رتبتك').slice(0, 256) },
      )
      .setFooter({ text: `طلب #${r.id}` })
      .setTimestamp();
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rrok:${r.id}`).setLabel('موافقة').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`rrno:${r.id}`).setLabel('رفض').setEmoji('❌').setStyle(ButtonStyle.Danger));
    const ch = await targetChannel(i.guild, rc);
    let sent = null;
    if (ch) {
      sent = await ch.send({
        content: rc.rr_approver_role ? `<@&${rc.rr_approver_role}>` : undefined,
        embeds: [e], components: [row],
        allowedMentions: { roles: rc.rr_approver_role ? [rc.rr_approver_role] : [], users: [] },
      }).catch(() => null);
    }
    if (!sent) { // مفيش روم متاحة أو البوت مقدرش يبعت فيها: خاص صاحب السيرفر
      const owner = await i.client.users.fetch(i.guild.ownerId).catch(() => null);
      if (owner) sent = await owner.send({ embeds: [e], components: [row] }).catch(() => null);
    }
    if (!sent) {
      await db.q("UPDATE rr_requests SET status='failed' WHERE id=$1", [r.id]).catch(() => {});
      return deny(i, 'معرفتش أبعت طلبك للإدارة. كلّم الإدارة.');
    }
    await db.q('UPDATE rr_requests SET channel_id=$2, message_id=$3 WHERE id=$1', [r.id, sent.channelId, sent.id]);
    return i.reply({ embeds: [ok('طلبك اتبعت للإدارة، هتوصلك النتيجة.')], flags: EPH });
  } catch (e2) {
    console.error('[rr-approval]', e2.message);
    return deny(i, 'حصل خطأ، جرّب تاني.');
  }
}

// مين يقدر يقرر: صاحب السيرفر، أو معاه Administrator/ManageRoles، أو عضو في رتبة المُوافقين المضبوطة
function canDecide(guild, member, userId, rc) {
  if (userId === guild.ownerId) return true;
  if (!member) return false;
  if (member.permissions.has(P.Administrator) || member.permissions.has(P.ManageRoles)) return true;
  return !!(rc.rr_approver_role && member.roles.cache.has(rc.rr_approver_role));
}

const decide = (accept) => async (i) => {
  const id = Number(i.customId.split(':')[1]);
  const { rows: [r] } = await db.q('SELECT * FROM rr_requests WHERE id=$1', [id]);
  if (!r) return deny(i, 'الطلب مش موجود.');
  // الكارت ممكن يكون في خاص صاحب السيرفر (البديل الأخير): بنجيب السيرفر والعضو من الطلب نفسه
  const guild = i.guild?.id === r.guild_id ? i.guild : i.client.guilds.cache.get(r.guild_id);
  if (!guild) return deny(i, 'السيرفر مش متاح دلوقتي.');
  const member = i.member?.guild?.id === r.guild_id ? i.member : await guild.members.fetch(i.user.id).catch(() => null);
  const rc = await cfg.get(r.guild_id, 'reactionroles');
  if (!canDecide(guild, member, i.user.id, rc)) return deny(i, 'القرار ده للإدارة بس (صلاحية المسؤول Administrator أو إدارة الرتب Manage Roles).');
  if (r.status !== 'pending') return deny(i, 'الطلب ده اتعالج قبل كده.');
  // حجز الطلب ذريًا قبل أي تنفيذ: ضغطتين موافقة في نفس اللحظة مينفذوش المنح مرتين
  const claim = await db.q(
    "UPDATE rr_requests SET status=$2, decided_by=$3, decided_at=NOW() WHERE id=$1 AND status='pending'",
    [id, accept ? 'approved' : 'rejected', i.user.id]);
  if (!claim.rowCount) return deny(i, 'الطلب ده اتعالج قبل كده.');

  const target = await guild.members.fetch(r.user_id).catch(() => null);
  const role = guild.roles.cache.get(r.role_id);
  let note = '';
  let status = accept ? 'approved' : 'rejected';
  if (accept) {
    if (!target) { status = 'failed'; note = '\n⚠️ العضو مش موجود في السيرفر دلوقتي.'; }
    else if (!role) { status = 'failed'; note = '\n⚠️ الرتبة المطلوبة اتحذفت.'; }
    else if (target.roles.cache.has(r.role_id)) { note = '\nℹ️ العضو معاه الرتبة بالفعل.'; }
    else if (!access.guardRoleGrant(guild, r.role_id, 'reaction-role-approval')) { status = 'failed'; note = '\n⚠️ تم تخطي المنح: الرتبة خطرة أو أعلى من رتبة البوت.'; }
    else {
      const panel = (rc.panels || []).find((x) => x.id === r.panel_id);
      if (panel?.exclusive) { // لوحات الرتبة الواحدة: شيل باقي رتب اللوحة وقت المنح مش وقت الطلب
        const others = (panel.roles || []).filter((x) => x !== r.role_id && target.roles.cache.has(x));
        if (others.length) await target.roles.remove(others).catch(() => {});
      }
      await target.roles.add(r.role_id).catch(() => { status = 'failed'; note = '\n⚠️ معرفتش أدّي الرتبة (رتبة البوت لازم تكون أعلى منها).'; });
    }
    if (status === 'failed') await db.q("UPDATE rr_requests SET status='failed' WHERE id=$1", [id]);
  }
  if (target) {
    const roleName = role?.name || 'الرتبة المطلوبة';
    target.send(status === 'approved'
      ? `🎉 الإدارة وافقت على طلبك في **${guild.name}** وبقيت معاك رتبة **${roleName}**.`
      : status === 'rejected'
        ? `للأسف الإدارة رفضت طلب رتبة **${roleName}** في **${guild.name}**، وفضلت زي ما انت.`
        : `حصلت مشكلة في تنفيذ موافقة الإدارة على طلب رتبتك في **${guild.name}**، كلّم الإدارة.`).catch(() => {});
  }
  const head = status === 'approved' ? '✅ تمت الموافقة' : status === 'rejected' ? '❌ تم الرفض' : '⚠️ فشل تنفيذ الطلب';
  return i.update({ content: `${head} بواسطة ${i.user}${note}`, components: [] });
};

module.exports = { request, buttons: { rrok: decide(true), rrno: decide(false) } };
