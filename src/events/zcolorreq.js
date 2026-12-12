// MeGz: ألوان بموافقة الإدارة. لوحة الألوان (لو فيها "الاختيار بموافقة الإدارة") بتبعت أزرار rq:
// العضو بيضغط على لون → طلب في روم المراجعة → الإدارة تقبل/ترفض → العضو يتبلّغ في الخاص.
// ملف مستقل: بيضيف معالجات الأزرار rq / rqok / rqno على كائن buttons، مفيش تعديل على أي ملف تاني.
const { Events, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { ok, err, EPH } = require('../utils');
const { buttons } = require('../buttons');

const TTL_MS = 7 * 24 * 3600e3;
let ready = false;
async function ensure() {
  if (ready) return;
  await db.q(`CREATE TABLE IF NOT EXISTS color_requests (
    id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, panel_id TEXT, role_id TEXT NOT NULL,
    status TEXT DEFAULT 'pending', channel_id TEXT, message_id TEXT, decided_by TEXT, created_at TIMESTAMPTZ DEFAULT now(), decided_at TIMESTAMPTZ)`);
  ready = true;
}

async function panelOf(gid, id) {
  const c = await cfg.get(gid, 'colors');
  return (c.panels || []).find((x) => x.id === id) || null;
}
const isStaff = (i, panel) => i.member.permissions.has(P.ManageRoles) || i.member.permissions.has(P.ManageGuild)
  || (panel?.approver_role && i.member.roles.cache.has(panel.approver_role));

buttons.rq = async (i) => {
  await i.deferReply({ flags: EPH });
  try {
    await ensure();
    const [, panelId, roleId] = i.customId.split(':');
    const panel = await panelOf(i.guild.id, panelId);
    if (!panel || !(panel.roles || []).includes(roleId) || !(await access.ok(i.guild.id, 'colors', i.user.id))) return i.editReply({ embeds: [err('اللوحة دي اتغيّرت أو اتحذفت.')] });
    const role = i.guild.roles.cache.get(roleId);
    if (!role) return i.editReply({ embeds: [err('الرتبة دي مش موجودة.')] });
    const mine = (panel.roles || []).filter((r) => i.member.roles.cache.has(r));
    // إزالة لونك الحالي مش محتاجة موافقة
    if (i.member.roles.cache.has(roleId)) {
      await i.member.roles.remove(roleId);
      return i.editReply({ embeds: [ok(`تم إزالة ${role}`)] });
    }
    // صاحب السيرفر بس بيعدّي من غير موافقة
    if (i.guild.ownerId === i.user.id) {
      const others = mine.filter((r) => r !== roleId);
      if (others.length) await i.member.roles.remove(others);
      await i.member.roles.add(roleId);
      return i.editReply({ embeds: [ok(`تم إعطاؤك ${role}`)] });
    }
    const ch = panel.review_channel && await i.guild.channels.fetch(panel.review_channel).catch(() => null);
    if (!ch || !ch.isTextBased()) return i.editReply({ embeds: [err('روم مراجعة الطلبات مش متحدد. كلّم الإدارة.')] });
    // طلب واحد معلّق لكل عضو في اللوحة: الجديد بيستبدل القديم
    const { rows: old } = await db.q("SELECT * FROM color_requests WHERE guild_id=$1 AND user_id=$2 AND panel_id=$3 AND status='pending'", [i.guild.id, i.user.id, panelId]);
    for (const o of old) {
      await db.q("UPDATE color_requests SET status='replaced', decided_at=now() WHERE id=$1", [o.id]);
      const oc = o.channel_id && await i.guild.channels.fetch(o.channel_id).catch(() => null);
      const om = oc && o.message_id && await oc.messages.fetch(o.message_id).catch(() => null);
      om?.edit({ content: '🔁 العضو غيّر طلبه لون تاني.', components: [] }).catch(() => {});
    }
    const { rows: [r] } = await db.q('INSERT INTO color_requests(guild_id,user_id,panel_id,role_id) VALUES($1,$2,$3,$4) RETURNING id', [i.guild.id, i.user.id, panelId, roleId]);
    const e = new EmbedBuilder().setColor(role.color || 0x7c5cff).setTitle('🎨 طلب لون جديد')
      .setDescription(`العضو: ${i.user} (${i.user.tag})\nاللون المطلوب: ${role}\nلونه الحالي: ${mine.length ? mine.map((x) => `<@&${x}>`).join(' ') : 'مفيش'}`)
      .setFooter({ text: `طلب #${r.id}` }).setTimestamp();
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rqok:${r.id}`).setLabel('قبول').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`rqno:${r.id}`).setLabel('رفض').setStyle(ButtonStyle.Danger));
    try {
      const msg = await ch.send({ content: panel.approver_role ? `<@&${panel.approver_role}>` : undefined, embeds: [e], components: [row], allowedMentions: { roles: panel.approver_role ? [panel.approver_role] : [], users: [] } });
      await db.q('UPDATE color_requests SET channel_id=$2, message_id=$3 WHERE id=$1', [r.id, ch.id, msg.id]);
    } catch (x) {
      await db.q("UPDATE color_requests SET status='failed' WHERE id=$1", [r.id]);
      return i.editReply({ embeds: [err('معرفتش أبعت الطلب للإدارة (البوت مالوش صلاحية في روم المراجعة).')] });
    }
    return i.editReply({ embeds: [ok(`طلبك للون ${role} اتبعت للإدارة. هتوصلك رسالة بالنتيجة.`)] });
  } catch (e) {
    console.error('[colorreq]', e.message);
    return i.editReply({ embeds: [err('حصل خطأ، جرّب تاني.')] }).catch(() => {});
  }
};

const decide = (accept) => async (i) => {
  await i.deferUpdate().catch(() => {});
  try {
    await ensure();
    const id = Number(i.customId.split(':')[1]);
    const { rows: [r] } = await db.q('SELECT * FROM color_requests WHERE id=$1 AND guild_id=$2', [id, i.guild.id]);
    if (!r) return i.followUp({ embeds: [err('الطلب مش موجود.')], flags: EPH });
    const panel = await panelOf(i.guild.id, r.panel_id);
    if (!isStaff(i, panel)) return i.followUp({ embeds: [err('للإدارة بس (صلاحية إدارة الرتب Manage Roles أو إدارة السيرفر Manage Server أو رتبة الموافقة).')], flags: EPH });
    if (r.status !== 'pending') return i.followUp({ embeds: [err('الطلب ده اتقرر فيه قبل كده.')], flags: EPH });
    if (Date.now() - new Date(r.created_at).getTime() > TTL_MS) {
      await db.q("UPDATE color_requests SET status='expired', decided_at=now() WHERE id=$1", [id]);
      return i.editReply({ content: '⌛ الطلب انتهت صلاحيته (أكتر من 7 أيام).', components: [] });
    }
    const member = await i.guild.members.fetch(r.user_id).catch(() => null);
    const role = i.guild.roles.cache.get(r.role_id);
    if (accept) {
      if (!member) { await db.q("UPDATE color_requests SET status='failed', decided_at=now() WHERE id=$1", [id]); return i.editReply({ content: '⚠️ العضو مش في السيرفر.', components: [] }); }
      if (!role || !panel) return i.followUp({ embeds: [err('الرتبة أو اللوحة اتغيّرت.')], flags: EPH });
      try {
        const others = (panel.roles || []).filter((x) => x !== r.role_id && member.roles.cache.has(x));
        if (others.length) await member.roles.remove(others);
        await member.roles.add(r.role_id);
      } catch {
        return i.followUp({ embeds: [err('معرفتش أدّي الرتبة. رتبة البوت لازم تكون أعلى من رتب الألوان.')], flags: EPH });
      }
    }
    await db.q('UPDATE color_requests SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1', [id, accept ? 'approved' : 'rejected', i.user.id]);
    member?.send(accept ? `🎨 اتقبل طلبك في **${i.guild.name}**: لونك الجديد **${role?.name || ''}**.` : `🎨 للأسف الإدارة رفضت طلب اللون في **${i.guild.name}**.`).catch(() => {});
    return i.editReply({ content: `${accept ? '✅ تم القبول' : '❌ تم الرفض'} بواسطة ${i.user}`, components: [] });
  } catch (e) {
    console.error('[colorreq]', e.message);
    return i.followUp({ embeds: [err('حصل خطأ، جرّب تاني.')], flags: EPH }).catch(() => {});
  }
};
buttons.rqok = decide(true);
buttons.rqno = decide(false);

// الملف بيتحمّل كحدث عشان نظام الأحداث يشغّله؛ التسجيل الفعلي فوق عند التحميل.
module.exports = { name: Events.ClientReady, once: true, async execute() { try { await ensure(); } catch (e) { console.error('[colorreq]', e.message); } } };
