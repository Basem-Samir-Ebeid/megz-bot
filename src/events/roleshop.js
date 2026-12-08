// تفاعلات متجر الرتب: قائمة اختيار العروض، زراير الشراء/الدفع، مودال إثبات InstaPay،
// زراير موافقة/رفض الإدارة في روم المراجعة، استقبال صورة الإثبات في الخاص (DM)،
// وsweep انتهاء الرتب المؤقتة. ملف مستقل بيتلود تلقائيًا من مجلد events — customIds بتبدأ بـ rshop.
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits: P } = require('discord.js');
const { embed, ok, err, EPH } = require('../utils');
const rs = require('../roleshop');
const { listingLine } = require('../commands/roleshop')._ui;

const isStaff = async (i) => {
  if (!i.guild || !i.member) return false;
  if (i.member.permissions?.has(P.ManageRoles) || i.member.permissions?.has(P.ManageGuild)) return true;
  const conf = await rs.getConfig(i.guild.id);
  return !!(conf.staff_role_id && i.member.roles?.cache?.has(conf.staff_role_id));
};

const grantFor = (guild, member) => async (roleId) => {
  if (!rs.safeGrant(guild, roleId)) throw new Error('الرتبة دي خطرة أو أعلى من رتبة البوت.');
  await member.roles.add(roleId, 'متجر الرتب');
};

function detailPayload(l, bal) {
  const rows = [];
  const btns = [];
  if (Number(l.price_coins) > 0) btns.push(new ButtonBuilder().setCustomId(`rshop_buy:${l.id}`).setLabel(`شراء بـ ${Number(l.price_coins).toLocaleString()} عملة`).setStyle(ButtonStyle.Success));
  if (Number(l.price_egp) > 0) btns.push(new ButtonBuilder().setCustomId(`rshop_pay:${l.id}`).setLabel(`شراء بـ ${Number(l.price_egp)} ج.م (InstaPay)`).setStyle(ButtonStyle.Primary));
  if (btns.length) rows.push(new ActionRowBuilder().addComponents(btns));
  return {
    embeds: [embed(`${listingLine(l)}${bal !== null && bal !== undefined ? `\n\nرصيد عملاتك: **${Number(bal).toLocaleString()}**` : ''}`, '🛒 تفاصيل العرض')],
    components: rows, flags: EPH, allowedMentions: { parse: [] },
  };
}

async function onInteraction(i) {
  const id = i.customId || '';
  if (!id.startsWith('rshop')) return;
  try {
    // اختيار عرض من قائمة التصفح
    if (i.isStringSelectMenu() && id === 'rshop_pick') {
      const l = await rs.getListing(i.guild.id, Number(i.values[0]));
      if (!l || !l.active) return i.reply({ embeds: [err('العرض ده مش متاح دلوقتي.')], flags: EPH });
      const db = require('../db');
      const u = await db.getUser(i.guild.id, i.user.id).catch(() => null);
      return i.reply(detailPayload(l, u ? u.balance : null));
    }
    if (!i.isButton() && !i.isModalSubmit()) return;
    const [key, arg] = id.split(':');
    const num = Number(arg);

    if (i.isButton() && key === 'rshop_buy') {
      await i.deferReply({ flags: EPH });
      const r = await rs.buyWithCoins({
        gid: i.guild.id, uid: i.user.id, listingId: num,
        grantRole: grantFor(i.guild, i.member), hasRole: (roleId) => i.member.roles.cache.has(roleId),
      });
      return i.editReply({ embeds: [ok(`اشتريت <@&${r.listing.role_id}> بـ **${Number(r.listing.price_coins).toLocaleString()}** عملة${r.expiresAt ? ` (لمدة ${r.listing.duration_days} يوم)` : ''}.\nرصيدك دلوقتي: **${Number(r.balance).toLocaleString()}** عملة`)], allowedMentions: { parse: [] } });
    }

    if (i.isButton() && key === 'rshop_pay') {
      await i.deferReply({ flags: EPH });
      const { order, listing, conf } = await rs.createOrder({ gid: i.guild.id, uid: i.user.id, listingId: num });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`rshop_proofbtn:${order.id}`).setLabel('تقديم إثبات الدفع').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`rshop_cancel:${order.id}`).setLabel('إلغاء الطلب').setStyle(ButtonStyle.Secondary));
      const txt = `طلبك **#${order.id}**: <@&${listing.role_id}> مقابل **${Number(order.amount_egp)} ج.م**\nحوّل على InstaPay: \`${order.instapay_address}\`${conf.instapay_name ? ` (${conf.instapay_name})` : ''}${conf.instructions ? `\n${conf.instructions}` : ''}\nبعد التحويل اضغط «تقديم إثبات الدفع»، أو ابعت صورة التحويل في الخاص للبوت.`;
      await i.user.send({ content: txt, components: [row] }).catch(() => {});
      return i.editReply({ embeds: [ok(`${txt}\n\n(بعتلك نفس التفاصيل في الخاص كمان)`)], components: [row], allowedMentions: { parse: [] } });
    }

    if (i.isButton() && key === 'rshop_proofbtn') {
      const order = await rs.getOrder(num);
      if (!order || order.user_id !== i.user.id) return i.reply({ embeds: [err('الطلب ده مش بتاعك.')], flags: EPH });
      const modal = new ModalBuilder().setCustomId(`rshop_proof:${order.id}`).setTitle(`إثبات دفع الطلب #${order.id}`);
      modal.addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reference').setLabel('رقم عملية InstaPay / المرجع').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('proof_url').setLabel('رابط صورة الإثبات (اختياري لو هتبعتها في الخاص)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(1000)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('note').setLabel('ملحوظة للإدارة (اختياري)').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500)));
      return i.showModal(modal);
    }

    if (i.isModalSubmit() && key === 'rshop_proof') {
      const order = await rs.submitProof({
        orderId: num, uid: i.user.id,
        reference: i.fields.getTextInputValue('reference') || '',
        proofUrl: i.fields.getTextInputValue('proof_url') || '',
        note: i.fields.getTextInputValue('note') || '',
      });
      await rs.notifyReview(i.client, order, 'proof');
      const msg = { embeds: [ok(`وصل إثبات طلبك **#${order.id}** للإدارة. هيتراجع وهتوصلك النتيجة هنا.`)] };
      return i.guild ? i.reply({ ...msg, flags: EPH }) : i.reply(msg);
    }

    if (i.isButton() && key === 'rshop_cancel') {
      const o = await rs.cancelOrder({ orderId: num, uid: i.user.id });
      const msg = { embeds: [ok(`اتلغى الطلب **#${o.id}**. مفيش أي مبلغ اتخصم منك عندنا.`)] };
      if (i.guild) return i.reply({ ...msg, flags: EPH });
      return i.update({ content: `🚫 اتلغى الطلب #${o.id}.`, components: [] }).catch(() => i.reply(msg));
    }

    // ===== قرارات الإدارة =====
    if (i.isButton() && (key === 'rshop_ok' || key === 'rshop_no')) {
      if (!(await isStaff(i))) return i.reply({ embeds: [err('لإدارة المتجر بس.')], flags: EPH });
      await i.deferReply({ flags: EPH });
      const pre = await rs.getOrder(num);
      if (!pre || pre.guild_id !== i.guild.id) return i.editReply({ embeds: [err('الطلب ده مش موجود في السيرفر ده.')] });
      if (key === 'rshop_no') {
        const o = await rs.rejectOrder({ orderId: num, staffId: i.user.id, reason: '' });
        await i.client.users.fetch(o.user_id).then((u) => u.send(`❌ طلبك **#${o.id}** لشراء رتبة في **${i.guild.name}** اترفض.\nملحوظة: البوت مخصمش منك أي حاجة — لو كنت حوّلت فعلًا، كلّم إدارة السيرفر مباشرة للتسوية.`)).catch(() => {});
        await i.message?.edit({ components: [] }).catch(() => {});
        return i.editReply({ embeds: [ok(`اترفض الطلب #${o.id}.`)] });
      }
      const member = await i.guild.members.fetch(pre.user_id).catch(() => null);
      if (!member) return i.editReply({ embeds: [err('العضو مش في السيرفر دلوقتي.')] });
      const r = await rs.approveOrder({ orderId: num, staffId: i.user.id, grantRole: grantFor(i.guild, member) });
      await member.user.send(`✅ طلبك **#${num}** في **${i.guild.name}** اتوافق عليه وخدت الرتبة${r.expiresAt ? ' (لمدة محدودة)' : ''}. مبروك!`).catch(() => {});
      await i.message?.edit({ components: [] }).catch(() => {});
      return i.editReply({ embeds: [ok(`اتوافق على الطلب #${num} واتمنحت الرتبة لـ <@${pre.user_id}>.`)], allowedMentions: { parse: [] } });
    }

    if (i.isButton() && key === 'rshop_rej') {
      if (!(await isStaff(i))) return i.reply({ embeds: [err('لإدارة المتجر بس.')], flags: EPH });
      const modal = new ModalBuilder().setCustomId(`rshop_rejm:${num}`).setTitle(`رفض الطلب #${num}`);
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('reason').setLabel('سبب الرفض').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(300)));
      return i.showModal(modal);
    }

    if (i.isModalSubmit() && key === 'rshop_rejm') {
      if (!(await isStaff(i))) return i.reply({ embeds: [err('لإدارة المتجر بس.')], flags: EPH });
      const o = await rs.rejectOrder({ orderId: num, staffId: i.user.id, reason: i.fields.getTextInputValue('reason') || '' });
      await i.client.users.fetch(o.user_id).then((u) => u.send(`❌ طلبك **#${o.id}** لشراء رتبة في **${i.guild.name}** اترفض.\nالسبب: ${o.decision_reason}\nملحوظة: البوت مخصمش منك أي حاجة — لو كنت حوّلت فعلًا، كلّم إدارة السيرفر مباشرة للتسوية.`)).catch(() => {});
      return i.reply({ embeds: [ok(`اترفض الطلب #${o.id} مع السبب.`)], flags: EPH });
    }
  } catch (e) {
    const payload = { embeds: [err(e.message || 'حصل خطأ.')], flags: EPH };
    if (i.replied || i.deferred) await i.followUp(payload).catch(() => {});
    else await i.reply(payload).catch(() => {});
  }
}

// صورة إثبات في الخاص: لو العضو عنده طلب مستني إثبات، الصورة بتتلقط كإثبات للطلب ده
async function onDmMessage(m) {
  try {
    if (m.guild || m.author?.bot) return;
    const att = m.attachments?.find?.((a) => /image\//.test(a.contentType || '') || /\.(png|jpe?g|webp)$/i.test(a.name || ''));
    if (!att) return;
    const order = await rs.pendingOrderForUser(m.author.id);
    if (!order) return;
    const updated = await rs.submitProof({ orderId: order.id, uid: m.author.id, proofUrl: att.url, reference: '' }).catch(() => null);
    // submitProof بيطلب إثبات أو مرجع — الصورة لوحدها تكفي هنا لأن proofUrl متبعت
    if (!updated) return;
    await rs.notifyReview(m.client, updated, 'proof');
    await m.reply(`✅ وصل إثبات الدفع لطلبك **#${order.id}** واتبعت للإدارة للمراجعة. هتوصلك النتيجة هنا.`).catch(() => {});
  } catch (e) { console.error('[roleshop] dm proof', e.message); }
}

module.exports = [
  { name: Events.InteractionCreate, execute: onInteraction },
  { name: Events.MessageCreate, execute: onDmMessage },
  {
    name: Events.ClientReady, once: true,
    execute: (client) => { rs.startSweep(client); },
  },
];
