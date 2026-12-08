// 🃏 أوامر تجميع الكروت العربية: /cards — سحب، مجموعة، تفاصيل، أمنيات، تبادل، حرق المكرر
// الأزرار بتتوصّل في src/buttons.js (شوف snippets/cards.md): module.exports.buttons تحت.
const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const cfg = require('../config');
const { embed, ok, err, EPH, fmtMs } = require('../utils');
const engine = require('../cards');

const category = '🃏 الكروت';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);
const conf = async (gid) => ({ ...engine.DEFAULTS, ...(await cfg.get(gid, 'cards')) });
const cardLine = (c) => `${c.emoji} **${c.name}** — ${engine.RARITY_LABEL[c.rarity]} · ${engine.THEMES[c.theme]}`;
const cardEmbed = (c, extra = '') => embed(`${cardLine(c)}\n${c.description}${extra}`, '🃏 كارت جديد ظهر!');

async function announceMilestones(i, gid, uid) {
  try {
    const { earned } = await engine.checkMilestones(null, gid, uid);
    if (earned.length) {
      const c = await conf(gid);
      if (c.milestone_announce) {
        await i.followUp({ embeds: [ok(`🏅 إنجاز جديد لـ <@${uid}>: ${earned.map(engine.milestoneLabel).join('، ')}`)], allowedMentions: { users: [uid] } }).catch(() => {});
      }
    }
  } catch (e) { console.warn('[cards] milestones:', e.message); }
}

// ---------- عرض المجموعة (مقسّمة لصفحات، تُستخدم من الأمر والأزرار) ----------
const PAGE_SIZE = 10;
async function collectionPage(gid, uid, page) {
  const rows = await engine.listCollection(null, gid, uid);
  const comp = await engine.completion(null, gid, uid);
  const byCard = new Map();
  for (const r of rows) {
    if (!byCard.has(r.card_id)) byCard.set(r.card_id, []);
    byCard.get(r.card_id).push(r);
  }
  const distinct = [...byCard.values()].sort((a, b) => {
    const ca = engine.BY_ID.get(a[0].card_id), cb = engine.BY_ID.get(b[0].card_id);
    return (ca?.theme || '').localeCompare(cb?.theme || '') || (ca?.name || '').localeCompare(cb?.name || '');
  });
  const pages = Math.max(1, Math.ceil(distinct.length / PAGE_SIZE));
  const p = Math.min(Math.max(0, page), pages - 1);
  const slice = distinct.slice(p * PAGE_SIZE, p * PAGE_SIZE + PAGE_SIZE);
  const lines = slice.map((insts) => {
    const c = engine.BY_ID.get(insts[0].card_id);
    if (!c) return null;
    const ids = insts.map((x) => `#${x.instance_id}`).join('، ');
    return `${c.emoji} **${c.name}** (${engine.RARITY_LABEL[c.rarity]} · ${engine.THEMES[c.theme]})${insts.length > 1 ? ` ×${insts.length}` : ''}\n> نسخ: ${ids}${insts.some((x) => x.escrow_trade_id) ? ' · 🔒 نسخة محجوزة في تبادل' : ''}`;
  }).filter(Boolean);
  const e = embed(
    `الإكمال: **${comp.distinct}/${comp.total}** كارت مختلف (**${comp.pct}%**) · إجمالي النسخ: **${rows.length}**\n\n${lines.join('\n') || 'لسه مفيش كروت — جرّب `/cards roll`'}`,
    `🗂️ مجموعة <@${uid}> — صفحة ${p + 1}/${pages}`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cc_page:${uid}:${p - 1}`).setLabel('السابق').setStyle(ButtonStyle.Secondary).setDisabled(p <= 0),
    new ButtonBuilder().setCustomId(`cc_page:${uid}:${p + 1}`).setLabel('التالي').setStyle(ButtonStyle.Secondary).setDisabled(p >= pages - 1));
  return { embeds: [e], components: pages > 1 ? [row] : [], allowedMentions: { parse: [] } };
}

const tradeSummary = (t) => {
  const parts = [];
  if (t.give_instance) parts.push(`نسخة #${t.give_instance}`);
  if (Number(t.give_coins) > 0) parts.push(`**${Number(t.give_coins)}** عملة`);
  const want = [];
  if (t.want_instance) want.push(`نسخة #${t.want_instance}`);
  if (Number(t.want_coins) > 0) want.push(`**${Number(t.want_coins)}** عملة`);
  return `يعرض: ${parts.join(' + ') || '—'} ↔ يطلب: ${want.join(' + ') || 'هدية 🎁'}`;
};

module.exports = [
  {
    category,
    data: guildOnly(new B().setName('cards').setDescription('تجميع الكروت العربية: اسحب واجمع وبادل')
      .addSubcommand((s) => s.setName('roll').setDescription('اسحب كارت (مجاني كل كام ساعة أو مدفوع بالعملات)')
        .addStringOption((o) => o.setName('type').setDescription('نوع السحبة')
          .addChoices({ name: 'مجانية', value: 'free' }, { name: 'مدفوعة', value: 'paid' })))
      .addSubcommand((s) => s.setName('collection').setDescription('مجموعتك أو مجموعة عضو')
        .addUserOption((o) => o.setName('user').setDescription('العضو')))
      .addSubcommand((s) => s.setName('view').setDescription('تفاصيل كارت')
        .addStringOption((o) => o.setName('card').setDescription('اسم الكارت أو رقمه (id)').setRequired(true)))
      .addSubcommand((s) => s.setName('burn').setDescription('احرق نسخة مكررة واسترد عملات')
        .addIntegerOption((o) => o.setName('instance').setDescription('رقم النسخة (من مجموعتك)').setMinValue(1).setRequired(true)))
      .addSubcommandGroup((g) => g.setName('wishlist').setDescription('قائمة أمنياتك')
        .addSubcommand((s) => s.setName('add').setDescription('ضيف كارت لأمنياتك')
          .addStringOption((o) => o.setName('card').setDescription('اسم الكارت أو رقمه (id)').setRequired(true)))
        .addSubcommand((s) => s.setName('remove').setDescription('شيل كارت من أمنياتك')
          .addStringOption((o) => o.setName('card').setDescription('اسم الكارت أو رقمه (id)').setRequired(true)))
        .addSubcommand((s) => s.setName('list').setDescription('عرض أمنياتك')))
      .addSubcommandGroup((g) => g.setName('trade').setDescription('تبادل الكروت والعملات')
        .addSubcommand((s) => s.setName('propose').setDescription('اعرض تبادل على عضو')
          .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
          .addIntegerOption((o) => o.setName('my_instance').setDescription('رقم نسختك اللي بتعرضها').setMinValue(1))
          .addIntegerOption((o) => o.setName('their_instance').setDescription('رقم نسخته اللي بتطلبها').setMinValue(1))
          .addIntegerOption((o) => o.setName('my_coins').setDescription('عملات من عندك').setMinValue(0))
          .addIntegerOption((o) => o.setName('their_coins').setDescription('عملات مطلوبة منه').setMinValue(0)))
        .addSubcommand((s) => s.setName('history').setDescription('سجل تبادلاتك الأخيرة')))),
    async execute(i) {
      const gid = i.guild.id;
      const c = await conf(gid);
      const group = i.options.getSubcommandGroup(false);
      const sub = i.options.getSubcommand();

      if (group === 'wishlist') {
        if (sub === 'list') {
          const ids = await engine.wishlistList(null, gid, i.user.id);
          if (!ids.length) return i.reply({ embeds: [embed('قائمة أمنياتك فاضية. ضيف كروت بـ `/cards wishlist add`')], flags: EPH });
          return i.reply({ embeds: [embed(ids.map((id) => { const cd = engine.BY_ID.get(id); return cd ? cardLine(cd) : id; }).join('\n'), '🌠 قائمة أمنياتك')], flags: EPH });
        }
        const card = engine.findCard(i.options.getString('card'));
        if (!card) return i.reply({ embeds: [err('مش لاقي الكارت ده — جرّب الاسم أو الـ id من `/cards view`.')], flags: EPH });
        if (sub === 'add') {
          const added = await engine.wishlistAdd(null, gid, i.user.id, card.id);
          return i.reply({ embeds: [added ? ok(`اتضاف ${card.emoji} **${card.name}** لأمنياتك — هيتعملك منشن لو ظهر.`) : err('الكارت ده في أمنياتك أصلًا.')], flags: EPH });
        }
        const removed = await engine.wishlistRemove(null, gid, i.user.id, card.id);
        return i.reply({ embeds: [removed ? ok(`اتشال ${card.emoji} **${card.name}** من أمنياتك.`) : err('الكارت ده مش في أمنياتك.')], flags: EPH });
      }

      if (group === 'trade') {
        if (!c.trade_enabled) return i.reply({ embeds: [err('التبادل متوقف حاليًا من لوحة التحكم.')], flags: EPH });
        if (sub === 'history') {
          const rows = await engine.listTrades(null, gid, i.user.id);
          if (!rows.length) return i.reply({ embeds: [embed('لسه معملتش أي تبادل.')], flags: EPH });
          const label = { pending: '⏳ معلّق', completed: '✅ تم', rejected: '❌ اترفض', cancelled: '🚫 اتلغى' };
          return i.reply({ embeds: [embed(rows.map((t) => `#${t.id} ${label[t.status] || t.status} — مع <@${t.from_user === i.user.id ? t.to_user : t.from_user}>\n> ${tradeSummary(t)}`).join('\n'), '🔁 سجل التبادلات')], flags: EPH, allowedMentions: { parse: [] } });
        }
        const to = i.options.getUser('user');
        if (!to || to.bot || to.id === i.user.id) return i.reply({ embeds: [err('اختار عضو حقيقي غيرك للتبادل.')], flags: EPH });
        try {
          const t = await engine.proposeTrade(null, {
            gid, from: i.user.id, to: to.id,
            giveInstance: i.options.getInteger('my_instance'),
            wantInstance: i.options.getInteger('their_instance'),
            giveCoins: i.options.getInteger('my_coins') || 0,
            wantCoins: i.options.getInteger('their_coins') || 0,
          });
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`cc_ta:${t.id}`).setLabel('قبول التبادل').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`cc_tr:${t.id}`).setLabel('رفض').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId(`cc_tc:${t.id}`).setLabel('إلغاء (من العارض)').setStyle(ButtonStyle.Secondary));
          return i.reply({
            content: `${to} عندك عرض تبادل من ${i.user} 🔁`,
            embeds: [embed(`${tradeSummary(t)}\n\nالنسخة والعملات المعروضة محجوزة في ضمان لحد ما التبادل يتحسم.`, `🔁 تبادل #${t.id}`)],
            components: [row], allowedMentions: { users: [to.id, i.user.id] },
          });
        } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
      }

      if (sub === 'roll') {
        const paid = i.options.getString('type') === 'paid';
        if (paid) {
          if (!(await engine.payForRoll(null, gid, i.user.id, c.paid_roll_cost))) {
            return i.reply({ embeds: [err(`رصيدك مش كفاية — السحبة المدفوعة بـ **${c.paid_roll_cost}** عملة.`)], flags: EPH });
          }
        } else {
          const free = await engine.claimFreeRoll(null, gid, i.user.id, Math.max(1, Number(c.free_roll_hours)) * 36e5);
          if (!free.ok) return i.reply({ embeds: [err(`سحبتك المجانية الجاية بعد ${fmtMs(free.waitMs)} — أو جرّب سحبة مدفوعة بـ **${c.paid_roll_cost}** عملة.`)], flags: EPH });
        }
        const card = engine.rollCard(Math.random, engine.weightsOf(c));
        const drop = await engine.createDrop(null, gid, i.channelId, card.id, Math.max(10, Number(c.claim_window_seconds)));
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`cc_claim:${drop.id}`).setLabel('استلام الكارت').setEmoji('🙋').setStyle(ButtonStyle.Success));
        const msg = await i.reply({
          embeds: [cardEmbed(card, `\n\n⏳ أول واحد يضغط «استلام الكارت» خلال **${c.claim_window_seconds}** ثانية ياخده!`)],
          components: [row], fetchReply: true,
        });
        await engine.setDropMessage(null, drop.id, msg.id).catch(() => {});
        if (c.wishlist_ping) {
          const wishers = (await engine.wishlistersOf(null, gid, card.id)).filter((u) => u !== i.user.id);
          if (wishers.length) {
            await i.followUp({ content: `🔔 ${card.emoji} **${card.name}** في قائمة أمنيات: ${wishers.map((u) => `<@${u}>`).join(' ')}`, allowedMentions: { users: wishers } }).catch(() => {});
          }
        }
        setTimeout(async () => {
          try {
            if (await engine.expireDrop(null, drop.id)) {
              await msg.edit({ embeds: [cardEmbed(card, '\n\n⌛ انتهت المهلة ومحدش استلم الكارت.')], components: [] }).catch(() => {});
            }
          } catch { /* */ }
        }, Math.max(10, Number(c.claim_window_seconds)) * 1000).unref?.();
        return;
      }

      if (sub === 'collection') {
        const u = i.options.getUser('user') || i.user;
        return i.reply({ ...(await collectionPage(gid, u.id, 0)) });
      }

      if (sub === 'view') {
        const card = engine.findCard(i.options.getString('card'));
        if (!card) return i.reply({ embeds: [err('مش لاقي الكارت ده — جرّب الاسم أو الـ id.')], flags: EPH });
        const rows = await engine.listCollection(null, gid, i.user.id);
        const mine = rows.filter((r) => r.card_id === card.id);
        const wished = (await engine.wishlistList(null, gid, i.user.id)).includes(card.id);
        return i.reply({
          embeds: [embed(`${cardLine(card)}\n${card.description}\n\nالـ id: \`${card.id}\`\nعندك منه: **${mine.length}** نسخة${mine.length ? ` (${mine.map((r) => `#${r.instance_id}`).join('، ')})` : ''}${wished ? '\n🌠 في قائمة أمنياتك' : ''}`, `${card.emoji} ${card.name}`)],
          flags: EPH,
        });
      }

      if (sub === 'burn') {
        if (!c.burn_enabled) return i.reply({ embeds: [err('حرق الكروت متوقف حاليًا من لوحة التحكم.')], flags: EPH });
        try {
          const { card, refund } = await engine.burnDuplicate(null, gid, i.user.id, i.options.getInteger('instance'), c);
          await i.reply({ embeds: [ok(`حرقت نسخة مكررة من ${card.emoji} **${card.name}** واسترديت **${refund}** عملة 🔥`)] });
          return announceMilestones(i, gid, i.user.id);
        } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
      }
    },
  },
];

// ---------- الأزرار (تتوصّل في buttons.js) ----------
const buttons = {
  async cc_claim(i) {
    const dropId = Number(i.customId.split(':')[1]);
    const res = await engine.claimDrop(null, i.guild.id, dropId, i.user.id);
    if (!res.ok) {
      const msg = res.reason === 'claimed' ? `الكارت اتاخد خلاص${res.by ? ` بواسطة <@${res.by}>` : ''}.`
        : res.reason === 'expired' ? 'مهلة الاستلام انتهت.' : 'الكارت ده مش موجود.';
      return i.reply({ embeds: [err(msg)], flags: EPH, allowedMentions: { parse: [] } });
    }
    const card = engine.BY_ID.get(res.drop.card_id);
    await i.update({
      embeds: [cardEmbed(card, `\n\n🎉 استلمه ${i.user} — بقى في مجموعته!`)],
      components: [], allowedMentions: { users: [i.user.id] },
    }).catch(() => {});
    return announceMilestones(i, i.guild.id, i.user.id);
  },
  async cc_page(i) {
    const [, uid, page] = i.customId.split(':');
    if (uid !== i.user.id && !i.member.permissions.has(0x8n)) { /* المشاهدة العامة مسموحة من الأمر نفسه */ }
    const payload = await collectionPage(i.guild.id, uid, Number(page) || 0);
    return i.update(payload);
  },
  async cc_ta(i) {
    const tradeId = Number(i.customId.split(':')[1]);
    try {
      const t = await engine.acceptTrade(null, i.guild.id, tradeId, i.user.id);
      await i.update({ embeds: [embed(`${tradeSummary(t)}\n\n✅ تم التبادل بنجاح بواسطة ${i.user}`, `🔁 تبادل #${t.id}`)], components: [], allowedMentions: { parse: [] } });
      await announceMilestones(i, i.guild.id, t.from_user);
      return announceMilestones(i, i.guild.id, t.to_user);
    } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
  },
  async cc_tr(i) {
    const tradeId = Number(i.customId.split(':')[1]);
    try {
      const cur = await engine.getTrade(null, i.guild.id, tradeId);
      if (!cur) return i.reply({ embeds: [err('التبادل ده مش موجود.')], flags: EPH });
      if (cur.to_user !== i.user.id) return i.reply({ embeds: [err('الرفض للطرف التاني في التبادل بس.')], flags: EPH });
      const t = await engine.cancelTrade(null, i.guild.id, tradeId, i.user.id);
      return i.update({ embeds: [embed('❌ اترفض التبادل — الإسكرو رجع للعارض.', `🔁 تبادل #${t.id}`)], components: [] });
    } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
  },
  async cc_tc(i) {
    const tradeId = Number(i.customId.split(':')[1]);
    try {
      const cur = await engine.getTrade(null, i.guild.id, tradeId);
      if (!cur) return i.reply({ embeds: [err('التبادل ده مش موجود.')], flags: EPH });
      if (cur.from_user !== i.user.id) return i.reply({ embeds: [err('الإلغاء لعارض التبادل بس.')], flags: EPH });
      const t = await engine.cancelTrade(null, i.guild.id, tradeId, i.user.id);
      return i.update({ embeds: [embed('🚫 العارض لغى التبادل — الإسكرو رجعله.', `🔁 تبادل #${t.id}`)], components: [] });
    } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
  },
};

module.exports.buttons = buttons;
module.exports._t = { collectionPage, tradeSummary };
