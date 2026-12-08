// أوامر متجر الرتب: /roleshop للأعضاء (تصفح/شراء بالعملات/طلب InstaPay/طلباتي)
// و /roleshop-admin للإدارة (إضافة عروض + قائمة انتظار المراجعة + موافقة/رفض).
// المنطق كله في src/roleshop.js، والتفاعلات (زراير/مودالات/قوائم) في src/events/roleshop.js.
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P,
  ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const { embed, ok, err, EPH } = require('../utils');
const rs = require('../roleshop');

const CAT = '🛒 متجر الرتب';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);

const durTxt = (d) => (Number(d) > 0 ? `${d} يوم` : 'دائم');
const stockTxt = (s) => (s === null || s === undefined ? 'غير محدود' : Number(s) > 0 ? `${s} متبقي` : 'خلص');
function listingLine(l) {
  const prices = [];
  if (Number(l.price_coins) > 0) prices.push(`**${Number(l.price_coins).toLocaleString()}** عملة`);
  if (Number(l.price_egp) > 0) prices.push(`**${Number(l.price_egp)} ج.م** (InstaPay)`);
  return `**#${l.id}** <@&${l.role_id}> — ${prices.join(' أو ') || '—'} · ${durTxt(l.duration_days)} · الكمية: ${stockTxt(l.stock)}${l.title ? `\n📌 ${l.title}` : ''}${l.description ? `\n> ${l.description}` : ''}`;
}

async function shopOn(i) {
  const c = await rs.getConfig(i.guild.id);
  if (!c.enabled) { await i.reply({ embeds: [err('متجر الرتب متوقف حاليًا من لوحة التحكم.')], flags: EPH }); return null; }
  return c;
}

// منح رتبة فعلي مع فحص الرتب الخطرة (guardRoleGrant) — بيرمي برسالة عربي لو فشل
function grantFn(i) {
  return async (roleId) => {
    if (!rs.safeGrant(i.guild, roleId)) throw new Error('الرتبة دي خطرة أو أعلى من رتبة البوت.');
    await i.member.roles.add(roleId, 'شراء من متجر الرتب');
  };
}

const STATUS_AR = {
  pending_proof: '⏳ مستني إثبات الدفع', pending_review: '🔎 في المراجعة',
  approved: '✅ مقبول', rejected: '❌ مرفوض', cancelled: '🚫 ملغي',
};

module.exports = [
  {
    category: CAT,
    data: guildOnly(new B().setName('roleshop').setDescription('متجر الرتب: اشتري رتب بعملات السيرفر أو InstaPay')
      .addSubcommand((s) => s.setName('browse').setDescription('تصفح عروض الرتب'))
      .addSubcommand((s) => s.setName('buy').setDescription('شراء رتبة بعملات السيرفر')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم العرض (من /roleshop browse)').setMinValue(1).setRequired(true)))
      .addSubcommand((s) => s.setName('pay').setDescription('طلب شراء رتبة بـ InstaPay (دفع يدوي + إثبات)')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم العرض (من /roleshop browse)').setMinValue(1).setRequired(true)))
      .addSubcommand((s) => s.setName('myorders').setDescription('طلبات InstaPay بتاعتك'))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (!(await shopOn(i))) return;
      if (sub === 'browse') {
        const rows = await rs.listListings(i.guild.id, true);
        if (!rows.length) return i.reply({ embeds: [err('المتجر فاضي دلوقتي.')], flags: EPH });
        const menu = new StringSelectMenuBuilder().setCustomId('rshop_pick').setPlaceholder('اختار عرض عشان تشوف تفاصيله وطرق الشراء')
          .addOptions(rows.slice(0, 25).map((l) => ({
            label: `#${l.id} رتبة ${durTxt(l.duration_days)}`.slice(0, 100),
            description: [Number(l.price_coins) > 0 ? `${l.price_coins} عملة` : null, Number(l.price_egp) > 0 ? `${l.price_egp} ج.م InstaPay` : null].filter(Boolean).join(' · ').slice(0, 100) || '—',
            value: String(l.id),
          })));
        return i.reply({
          embeds: [embed(`${rows.map(listingLine).join('\n\n')}\n\nاختار من القائمة تحت، أو استخدم \`/roleshop buy\` / \`/roleshop pay\``, '🛒 متجر الرتب')],
          components: [new ActionRowBuilder().addComponents(menu)], flags: EPH, allowedMentions: { parse: [] },
        });
      }
      if (sub === 'buy') {
        await i.deferReply({ flags: EPH });
        try {
          const r = await rs.buyWithCoins({
            gid: i.guild.id, uid: i.user.id, listingId: i.options.getInteger('id'),
            grantRole: grantFn(i), hasRole: (roleId) => i.member.roles.cache.has(roleId),
          });
          return i.editReply({ embeds: [ok(`اشتريت <@&${r.listing.role_id}> بـ **${Number(r.listing.price_coins).toLocaleString()}** عملة${r.expiresAt ? ` (لمدة ${r.listing.duration_days} يوم)` : ''}.\nرصيدك دلوقتي: **${Number(r.balance).toLocaleString()}** عملة`)], allowedMentions: { parse: [] } });
        } catch (e) { return i.editReply({ embeds: [err(e.message)] }); }
      }
      if (sub === 'pay') {
        await i.deferReply({ flags: EPH });
        try {
          const { order, listing, conf } = await rs.createOrder({ gid: i.guild.id, uid: i.user.id, listingId: i.options.getInteger('id') });
          const { ActionRowBuilder: AR, ButtonBuilder: BB, ButtonStyle: BS } = require('discord.js');
          const row = new AR().addComponents(
            new BB().setCustomId(`rshop_proofbtn:${order.id}`).setLabel('تقديم إثبات الدفع').setStyle(BS.Primary),
            new BB().setCustomId(`rshop_cancel:${order.id}`).setLabel('إلغاء الطلب').setStyle(BS.Secondary));
          const txt = `طلبك **#${order.id}** اتعمل: <@&${listing.role_id}> مقابل **${Number(order.amount_egp)} ج.م**`
            + `\n\nحوّل المبلغ على InstaPay:\n\`${order.instapay_address}\`${conf.instapay_name ? ` (${conf.instapay_name})` : ''}`
            + (conf.instructions ? `\n${conf.instructions}` : '')
            + '\n\nبعد التحويل اضغط «تقديم إثبات الدفع» وحط رقم العملية، أو ابعت صورة التحويل هنا في الخاص للبوت على طول.'
            + '\nالإدارة هتراجع وتوافق، والرتبة هتوصلك تلقائيًا. الفلوس بتروح لمالك السيرفر مباشرة — البوت بيتتبّع الطلب بس.';
          await i.user.send({ content: txt, components: [row] }).catch(() => {});
          return i.editReply({ embeds: [ok(`طلبك **#${order.id}** اتعمل وبعتلك التفاصيل في الخاص.\nحوّل **${Number(order.amount_egp)} ج.م** على \`${order.instapay_address}\` وبعدين قدّم الإثبات من الخاص أو من هنا.`)], components: [row], allowedMentions: { parse: [] } });
        } catch (e) { return i.editReply({ embeds: [err(e.message)] }); }
      }
      if (sub === 'myorders') {
        const rows = await rs.userOrders(i.guild.id, i.user.id);
        if (!rows.length) return i.reply({ embeds: [embed('معندكش طلبات InstaPay لسه.')], flags: EPH });
        const lines = rows.map((o) => `**#${o.id}** <@&${o.role_id}> — **${Number(o.amount_egp)} ج.م** · ${STATUS_AR[o.status] || o.status}${o.status === 'rejected' && o.decision_reason ? `\n> سبب الرفض: ${o.decision_reason}` : ''}`);
        return i.reply({ embeds: [embed(lines.join('\n'), '🧾 طلباتي')], flags: EPH, allowedMentions: { parse: [] } });
      }
    },
  },
  {
    category: CAT,
    data: guildOnly(new B().setName('roleshop-admin').setDescription('إدارة متجر الرتب (عروض + مراجعة طلبات InstaPay)')
      .setDefaultMemberPermissions(P.ManageRoles)
      .addSubcommand((s) => s.setName('add').setDescription('إضافة عرض رتبة')
        .addRoleOption((o) => o.setName('role').setDescription('الرتبة').setRequired(true))
        .addIntegerOption((o) => o.setName('price_coins').setDescription('السعر بعملات السيرفر (0 = مش متاح بالعملات)').setMinValue(0))
        .addNumberOption((o) => o.setName('price_egp').setDescription('السعر بالجنيه InstaPay (0 = مش متاح بـ InstaPay)').setMinValue(0))
        .addIntegerOption((o) => o.setName('duration_days').setDescription('المدة بالأيام (0 = دائم)').setMinValue(0).setMaxValue(3650))
        .addIntegerOption((o) => o.setName('stock').setDescription('الكمية المتاحة (سيبه فاضي = غير محدود)').setMinValue(0))
        .addStringOption((o) => o.setName('title').setDescription('عنوان العرض').setMaxLength(100))
        .addStringOption((o) => o.setName('description').setDescription('وصف العرض').setMaxLength(500)))
      .addSubcommand((s) => s.setName('list').setDescription('كل العروض (بما فيها المتوقفة)'))
      .addSubcommand((s) => s.setName('toggle').setDescription('تفعيل/إيقاف عرض')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم العرض').setMinValue(1).setRequired(true))
        .addBooleanOption((o) => o.setName('active').setDescription('مفعّل؟').setRequired(true)))
      .addSubcommand((s) => s.setName('remove').setDescription('حذف عرض')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم العرض').setMinValue(1).setRequired(true)))
      .addSubcommand((s) => s.setName('orders').setDescription('قائمة انتظار طلبات InstaPay')
        .addStringOption((o) => o.setName('status').setDescription('الحالة').addChoices(
          { name: 'في المراجعة', value: 'pending_review' }, { name: 'مستني إثبات', value: 'pending_proof' },
          { name: 'مقبول', value: 'approved' }, { name: 'مرفوض', value: 'rejected' })))
      .addSubcommand((s) => s.setName('approve').setDescription('الموافقة على طلب InstaPay ومنح الرتبة')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم الطلب').setMinValue(1).setRequired(true)))
      .addSubcommand((s) => s.setName('reject').setDescription('رفض طلب InstaPay')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم الطلب').setMinValue(1).setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('سبب الرفض').setMaxLength(300)))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'add') {
        const role = i.options.getRole('role');
        if (!rs.safeGrant(i.guild, role.id)) return i.reply({ embeds: [err('الرتبة دي خطرة أو أعلى من رتبة البوت، فمش هينفع تتباع.')], flags: EPH });
        try {
          const l = await rs.createListing(i.guild.id, {
            roleId: role.id, priceCoins: i.options.getInteger('price_coins') || 0,
            priceEgp: i.options.getNumber('price_egp') || 0, durationDays: i.options.getInteger('duration_days') || 0,
            stock: i.options.getInteger('stock'), title: i.options.getString('title') || '',
            description: i.options.getString('description') || '', createdBy: i.user.id,
          });
          const conf = await rs.getConfig(i.guild.id);
          const warn = Number(l.price_egp) > 0 && !conf.instapay_address ? '\n⚠️ العرض ده بسعر جنيه، بس عنوان InstaPay لسه مش متضبط في لوحة التحكم — الطلبات هتتفعل بعد ضبطه.' : '';
          return i.reply({ embeds: [ok(`اتعمل العرض **#${l.id}**:\n${listingLine(l)}${warn}`)], flags: EPH, allowedMentions: { parse: [] } });
        } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
      }
      if (sub === 'list') {
        const rows = await rs.listListings(i.guild.id, false);
        if (!rows.length) return i.reply({ embeds: [embed('مفيش عروض لسه. ضيف أول عرض بـ /roleshop-admin add')], flags: EPH });
        return i.reply({ embeds: [embed(rows.map((l) => `${l.active ? '🟢' : '🔴'} ${listingLine(l)}`).join('\n\n'), '🛒 كل العروض')], flags: EPH, allowedMentions: { parse: [] } });
      }
      if (sub === 'toggle') {
        const done = await rs.setListingActive(i.guild.id, i.options.getInteger('id'), i.options.getBoolean('active'), i.user.id);
        return i.reply({ embeds: [done ? ok('اتعدّل العرض.') : err('العرض ده مش موجود.')], flags: EPH });
      }
      if (sub === 'remove') {
        const done = await rs.deleteListing(i.guild.id, i.options.getInteger('id'), i.user.id);
        return i.reply({ embeds: [done ? ok('اتحذف العرض.') : err('العرض ده مش موجود.')], flags: EPH });
      }
      if (sub === 'orders') {
        const status = i.options.getString('status') || 'pending_review';
        const rows = await rs.listOrders(i.guild.id, status);
        if (!rows.length) return i.reply({ embeds: [embed('مفيش طلبات بالحالة دي.')], flags: EPH });
        const lines = rows.map((o) => `**#${o.id}** <@${o.user_id}> · <@&${o.role_id}> · **${Number(o.amount_egp)} ج.م** · ${STATUS_AR[o.status] || o.status}${o.reference ? ` · مرجع: \`${o.reference}\`` : ''}${o.proof_url ? ` · [الإثبات](${o.proof_url})` : ''}`);
        return i.reply({ embeds: [embed(`${lines.join('\n')}\n\nللموافقة: \`/roleshop-admin approve id:رقم\` · للرفض: \`/roleshop-admin reject\``, `🧾 طلبات ${STATUS_AR[status] || status}`)], flags: EPH, allowedMentions: { parse: [] } });
      }
      if (sub === 'approve' || sub === 'reject') {
        await i.deferReply({ flags: EPH });
        const id = i.options.getInteger('id');
        try {
          if (sub === 'reject') {
            const o = await rs.rejectOrder({ orderId: id, staffId: i.user.id, reason: i.options.getString('reason') || '' });
            await i.client.users.fetch(o.user_id).then((u) => u.send(`❌ طلبك **#${o.id}** لشراء رتبة في **${i.guild.name}** اترفض.${o.decision_reason ? `\nالسبب: ${o.decision_reason}` : ''}\nملحوظة: البوت مخصمش منك أي حاجة — لو كنت حوّلت فعلًا، كلّم إدارة السيرفر مباشرة للتسوية.`)).catch(() => {});
            return i.editReply({ embeds: [ok(`اترفض الطلب #${o.id}.`)] });
          }
          const pre = await rs.getOrder(id);
          if (!pre || pre.guild_id !== i.guild.id) return i.editReply({ embeds: [err('الطلب ده مش موجود في السيرفر ده.')] });
          const member = await i.guild.members.fetch(pre.user_id).catch(() => null);
          if (!member) return i.editReply({ embeds: [err('العضو مش في السيرفر دلوقتي.')] });
          const r = await rs.approveOrder({
            orderId: id, staffId: i.user.id,
            grantRole: async (roleId) => {
              if (!rs.safeGrant(i.guild, roleId)) throw new Error('الرتبة دي خطرة أو أعلى من رتبة البوت.');
              await member.roles.add(roleId, 'موافقة على طلب InstaPay في متجر الرتب');
            },
          });
          await member.user.send(`✅ طلبك **#${id}** في **${i.guild.name}** اتوافق عليه وخدت الرتبة${r.expiresAt ? ` (لمدة محدودة)` : ''}. مبروك!`).catch(() => {});
          return i.editReply({ embeds: [ok(`اتوافق على الطلب #${id} واتمنحت الرتبة لـ <@${pre.user_id}>.`)], allowedMentions: { parse: [] } });
        } catch (e) { return i.editReply({ embeds: [err(e.message)] }); }
      }
    },
  },
];

// تصدير مساعدات للملف التفاعلي
module.exports._ui = { listingLine, durTxt, STATUS_AR, grantFn };
