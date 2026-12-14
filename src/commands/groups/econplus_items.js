const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../../db');
const cfg = require('../../config');
const { embed, ok, err, EPH, fmtMs } = require('../../utils');
const econ = require('../../features/econitems');
const stocks = require('../../stocks');

const eco = '💰 الاقتصاد';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const num = (n) => Number(n).toLocaleString();

// تطبيق نتيجة استخدام صنف (رتبة على ديسكورد) — بيرجع سطر نصي يتلحق بالرد
async function applyOutcome(i, outcome) {
  if (!outcome || outcome.kind !== 'role') return '';
  try {
    const role = i.guild.roles.cache.get(outcome.role_id);
    if (!role) return '\n⚠️ الرتبة المرتبطة بالصنف مش موجودة، بلّغ الإدارة.';
    const member = await i.guild.members.fetch(i.user.id).catch(() => null);
    if (!member) return '';
    if (!member.roles.cache.has(outcome.role_id)) await member.roles.add(outcome.role_id, 'استخدام صنف من متجر العملات');
    return `\n🎭 خدت رتبة ${role}${outcome.hours > 0 ? ` لمدة ${outcome.hours} ساعة` : ' بشكل دائم'}.`;
  } catch { return '\n⚠️ البوت مش قادر يدّي الرتبة (لازم رتبته تكون أعلى منها)، بلّغ الإدارة.'; }
}

function outcomeText(outcome) {
  if (!outcome) return '';
  if (outcome.kind === 'coins') return ` وكسبت **${num(outcome.amount)}** عملة 🎉`;
  if (outcome.kind === 'item') return ` وكسبت **${outcome.prize.name}**${outcome.qty > 1 ? ` ×${outcome.qty}` : ''} — اتضاف لمخزونك 🎉`;
  if (outcome.kind === 'xpboost') return ` — XP الرسائل بقى ×${outcome.mult} لمدة ${outcome.hours} ساعة ⚡`;
  return '';
}
const outcomesText = (r) => (r.outcomes || [r.outcome]).map(outcomeText).join('');

async function doUse(i, itemId) {
  const r = await econ.useItem(i.guild.id, i.user.id, itemId);
  let extra = outcomesText(r);
  for (const o of r.outcomes || [r.outcome]) extra += await applyOutcome(i, o);
  return `استخدمت **${r.item.name}**${extra}`;
}

function buyRow(items) {
  const rows = [];
  for (let s = 0; s < items.length; s += 5) {
    rows.push(new ActionRowBuilder().addComponents(items.slice(s, s + 5).map((it) =>
      new ButtonBuilder().setCustomId(`estore:${it.id}`).setLabel(`شراء #${it.id}`).setEmoji('🛒').setStyle(ButtonStyle.Primary))));
    if (rows.length >= 2) break;
  }
  return rows;
}

module.exports = [
  {
    category: eco,
    data: guildOnly(new B().setName('store').setDescription('متجر العملات — أصناف تشتريها بعملاتك')
      .addSubcommand((s) => s.setName('list').setDescription('عرض الأصناف المتاحة'))
      .addSubcommand((s) => s.setName('buy').setDescription('شراء صنف')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم الصنف (من /store list)').setRequired(true))
        .addIntegerOption((o) => o.setName('qty').setDescription('الكمية (1-10)').setMinValue(1).setMaxValue(10)))
      .addSubcommand((s) => s.setName('sell').setDescription('بيع صنف من مخزونك بسعر راجع')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم الصنف').setRequired(true))
        .addIntegerOption((o) => o.setName('qty').setDescription('الكمية (1-10)').setMinValue(1).setMaxValue(10)))
      .addSubcommand((s) => s.setName('add').setDescription('إضافة صنف مخصص (إدارة)')
        .addStringOption((o) => o.setName('name').setDescription('اسم الصنف').setMaxLength(80).setRequired(true))
        .addIntegerOption((o) => o.setName('price').setDescription('السعر بالعملات').setMinValue(0).setRequired(true))
        .addStringOption((o) => o.setName('effect').setDescription('فعل الاستخدام').addChoices(
          { name: 'من غير فعل (للاحتفاظ/البيع)', value: 'none' }, { name: 'منح عملات', value: 'money' },
          { name: 'منح رتبة', value: 'role' }, { name: 'منح صنف تاني', value: 'item' },
          { name: 'مضاعف XP', value: 'xpboost' }, { name: 'صندوق غموض', value: 'mystery' }))
        .addIntegerOption((o) => o.setName('amount').setDescription('مبلغ العملات الممنوح (لفعل منح عملات)').setMinValue(0))
        .addRoleOption((o) => o.setName('role').setDescription('الرتبة الممنوحة (لفعل منح رتبة)'))
        .addIntegerOption((o) => o.setName('role_hours').setDescription('مدة الرتبة بالساعات (0 = دائمة)').setMinValue(0).setMaxValue(8760))
        .addIntegerOption((o) => o.setName('item_id').setDescription('رقم الصنف الممنوح (لفعل منح صنف)').setMinValue(1))
        .addIntegerOption((o) => o.setName('stock').setDescription('الكمية المتاحة (فاضي = غير محدود)').setMinValue(0))
        .addIntegerOption((o) => o.setName('max_per_user').setDescription('أقصى عدد للعضو (0 = بلا حد)').setMinValue(0))
        .addRoleOption((o) => o.setName('required_role').setDescription('رتبة مطلوبة للشراء'))
        .addRoleOption((o) => o.setName('forbidden_role').setDescription('رتبة تمنع الشراء'))
        .addStringOption((o) => o.setName('description').setDescription('وصف الصنف').setMaxLength(300)))
      .addSubcommand((s) => s.setName('toggle').setDescription('تفعيل/إيقاف صنف (إدارة)')
        .addIntegerOption((o) => o.setName('id').setDescription('رقم الصنف').setRequired(true))
        .addBooleanOption((o) => o.setName('active').setDescription('مفعّل؟').setRequired(true)))
      .addSubcommand((s) => s.setName('adminlist').setDescription('كل الأصناف بما فيها المتوقفة (إدارة)'))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'list') {
        const items = await econ.listItems(i.guild.id);
        if (!items.length) return i.reply({ embeds: [err('المتجر فاضي دلوقتي.')], flags: EPH });
        const bal = await econ.wallet(i.guild.id, i.user.id);
        const ec = await cfg.get(i.guild.id, 'economy');
        const lines = items.map((r) => `**#${r.id}** ${r.name} — **${num(r.price)}** عملة${r.stock >= 0 ? ` · متبقي ${r.stock}` : ''}${r.consumable ? ' · 🧪 بيُستخدم' : ''}${r.required_role_id ? ` · 🔐 محتاج <@&${r.required_role_id}>` : ''}${Number(r.max_per_user) > 0 ? ` · حد ${r.max_per_user} للعضو` : ''}${r.description ? `\n> ${r.description}` : ''}`);
        const foot = ec.sellback_enabled !== false ? `\n\n💡 تقدر تبيع أي صنف من مخزونك بـ ${Math.round((Number(ec.sellback_fraction) || 0) * 100)}% من سعره بـ \`/store sell\`` : '';
        return i.reply({ embeds: [embed(`رصيدك: **${num(bal)}** عملة\n\n${lines.join('\n')}${foot}`, '🛍️ متجر العملات')], components: buyRow(items.slice(0, 10)), flags: EPH, allowedMentions: { parse: [] } });
      }
      if (sub === 'add' || sub === 'toggle' || sub === 'adminlist') {
        if (!i.memberPermissions?.has('ManageGuild'))
          return i.reply({ embeds: [err('الأمر ده للإدارة بس (Manage Server).')], flags: EPH });
        try {
          if (sub === 'adminlist') {
            const rows = await econ.listAllItems(i.guild.id);
            if (!rows.length) return i.reply({ embeds: [embed('مفيش أصناف لسه.')], flags: EPH });
            const lines = rows.map((r) => `${r.active ? '🟢' : '🔴'} **#${r.id}** ${r.name} — ${num(r.price)} عملة · فعل: ${r.effect}${r.stock >= 0 ? ` · متبقي ${r.stock}` : ''}${r.config_key ? ' · من الداشبورد' : ''}`);
            return i.reply({ embeds: [embed(lines.join('\n'), '🛍️ كل الأصناف')], flags: EPH });
          }
          if (sub === 'toggle') {
            const done = await econ.setItemActive(i.guild.id, i.options.getInteger('id'), i.options.getBoolean('active'));
            return i.reply({ embeds: [done ? ok('اتعدّل الصنف.') : err('الصنف ده مش موجود.')], flags: EPH });
          }
          const it = await econ.createItem(i.guild.id, {
            name: i.options.getString('name'), price: i.options.getInteger('price'),
            effect: i.options.getString('effect') || 'none', amount: i.options.getInteger('amount') || 0,
            role_id: i.options.getRole('role')?.id || null, role_hours: i.options.getInteger('role_hours') || 0,
            item_id: i.options.getInteger('item_id') || 0, stock: i.options.getInteger('stock'),
            max_per_user: i.options.getInteger('max_per_user') || 0,
            required_role_id: i.options.getRole('required_role')?.id || null,
            forbidden_role_id: i.options.getRole('forbidden_role')?.id || null,
            description: i.options.getString('description') || '',
          });
          return i.reply({ embeds: [ok(`اتعمل الصنف **#${it.id}** ${it.name} بـ **${num(it.price)}** عملة (فعل: ${it.effect}).\nالأعضاء يشتروه بـ \`/eco store buy id:${it.id}\` — وتقدر تعدّل/تضيف أصناف من الداشبورد كمان (الاقتصاد ← أصناف مخصصة).`)], flags: EPH });
        } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
      }
      const id = i.options.getInteger('id'), qty = i.options.getInteger('qty') || 1;
      try {
        if (sub === 'buy') {
          const r = await econ.buyItem(i.guild.id, i.user.id, id, qty, i.member?.roles?.cache?.keys());
          const inv = r.item.consumable ? ' استخدمه بـ `/use`.' : '';
          return i.reply({ embeds: [ok(`اشتريت **${r.item.name}** ×${r.qty} بـ **${num(r.total)}** عملة.${inv}`)], flags: EPH });
        }
        const r = await econ.sellItem(i.guild.id, i.user.id, id, qty);
        return i.reply({ embeds: [ok(`بعت **${r.item.name}** ×${r.qty} ورجعلك **${num(r.back)}** عملة.`)], flags: EPH });
      } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('inventory').setDescription('مخزونك من أصناف المتجر')
      .addUserOption((o) => o.setName('user').setDescription('العضو'))),
    async execute(i) {
      const u = i.options.getUser('user') || i.user;
      const rows = await econ.inventoryOf(i.guild.id, u.id);
      if (!rows.length) return i.reply({ embeds: [embed(u.id === i.user.id ? 'مخزونك فاضي. اشتري من `/store list`.' : 'مخزونه فاضي.', '🎒 المخزون')], flags: EPH });
      const lines = rows.map((r) => `**#${r.item_id}** ${r.name} ×**${r.qty}**${r.consumable ? ' · 🧪 `/use`' : ''}`);
      const mine = rows.filter((r) => r.consumable).slice(0, 5);
      const comps = u.id === i.user.id && mine.length ? [new ActionRowBuilder().addComponents(mine.map((r) =>
        new ButtonBuilder().setCustomId(`euse:${r.item_id}`).setLabel(`استخدم #${r.item_id}`).setEmoji('🧪').setStyle(ButtonStyle.Success)))] : [];
      return i.reply({ embeds: [embed(lines.join('\n'), `🎒 مخزون ${u.username}`)], components: comps, flags: EPH });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('use').setDescription('استخدم صنف مستهلك من مخزونك')
      .addIntegerOption((o) => o.setName('id').setDescription('رقم الصنف (من /inventory)').setRequired(true))),
    async execute(i) {
      // فحص مسبق لأصناف الرتب: نتأكد إن الرتبة موجودة قبل ما الصنف يتصرف
      const it = await econ.getItem(i.guild.id, i.options.getInteger('id'));
      if (it?.effect === 'role' && it.role_id && !i.guild.roles.cache.has(it.role_id))
        return i.reply({ embeds: [err('رتبة الصنف ده مش موجودة في السيرفر، بلّغ الإدارة.')], flags: EPH });
      try {
        const msg = await doUse(i, i.options.getInteger('id'));
        return i.reply({ embeds: [ok(msg)], flags: EPH });
      } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('bank').setDescription('البنك — فلوسك هنا آمنة من السرقة')
      .addSubcommand((s) => s.setName('view').setDescription('رصيد بنكك'))
      .addSubcommand((s) => s.setName('deposit').setDescription('إيداع من محفظتك للبنك')
        .addIntegerOption((o) => o.setName('amount').setDescription('المبلغ (سيبه فاضي = كل اللي معاك)').setMinValue(1)))
      .addSubcommand((s) => s.setName('withdraw').setDescription('سحب من البنك لمحفظتك')
        .addIntegerOption((o) => o.setName('amount').setDescription('المبلغ (سيبه فاضي = كل اللي في البنك)').setMinValue(1)))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      try {
        if (sub === 'view') {
          const nw = await econ.netWorth(i.guild.id, i.user.id);
          return i.reply({ embeds: [embed(`👛 المحفظة: **${num(nw.wallet)}**\n🏦 البنك: **${num(nw.bank)}**\n💎 صافي الثروة: **${num(nw.net)}**`, '🏦 البنك')], flags: EPH });
        }
        if (sub === 'deposit') {
          const amt = i.options.getInteger('amount') || await econ.wallet(i.guild.id, i.user.id);
          await econ.bankDeposit(i.guild.id, i.user.id, amt);
          return i.reply({ embeds: [ok(`أودعت **${num(amt)}** عملة في البنك 🏦`)], flags: EPH });
        }
        const amt = i.options.getInteger('amount') || await econ.bankBalance(i.guild.id, i.user.id);
        await econ.bankWithdraw(i.guild.id, i.user.id, amt);
        return i.reply({ embeds: [ok(`سحبت **${num(amt)}** عملة لمحفظتك 👛`)], flags: EPH });
      } catch (e) { return i.reply({ embeds: [err(e.message)], flags: EPH }); }
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('claim').setDescription('مطالبات العملات: يومية / أسبوعية / شهرية')
      .addStringOption((o) => o.setName('type').setDescription('نوع المطالبة').setRequired(true)
        .addChoices({ name: 'يومية', value: 'daily' }, { name: 'أسبوعية', value: 'weekly' }, { name: 'شهرية', value: 'monthly' }))),
    async execute(i) {
      const type = i.options.getString('type');
      if (type === 'daily') {
        const r = await econ.claimDaily(i.guild.id, i.user.id);
        if (!r.ok) return i.reply({ embeds: [err(`طالبت بيوميتك خلاص — ارجع بعد ${fmtMs(r.wait)}`)], flags: EPH });
        const bonusTxt = r.bonus > 0 ? `\n🔥 مكافأة سلسلة ${r.streak} يوم: **+${num(r.bonus)}** عملة!` : '';
        return i.reply({ embeds: [ok(`استلمت يوميتك **${num(r.amount)}** عملة 🎁\n🔥 سلسلتك: **${r.streak}** يوم${bonusTxt}`)] });
      }
      const r = await econ.claimPeriodic(i.guild.id, i.user.id, type);
      if (!r.ok) return i.reply({ embeds: [err(`طالبت بالمكافأة ال${r.label} خلاص — ارجع بعد ${fmtMs(r.wait)}`)], flags: EPH });
      return i.reply({ embeds: [ok(`استلمت مكافأتك ال${r.label}: **${num(r.amount)}** عملة 🎁`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('streak').setDescription('سلسلة مطالبتك اليومية')
      .addUserOption((o) => o.setName('user').setDescription('العضو'))),
    async execute(i) {
      const u = i.options.getUser('user') || i.user;
      const s = await econ.getStreak(i.guild.id, u.id);
      const ec = await cfg.get(i.guild.id, 'economy');
      const next = s < 7 ? 7 : s < 30 ? 30 : (Math.floor(s / 30) + 1) * 30;
      return i.reply({ embeds: [embed(`🔥 سلسلة ${u}: **${s}** يوم متتالي\nالمكافأة الجاية عند **${next}** يوم: **${num(next % 30 === 0 ? ec.streak_bonus_30 : ec.streak_bonus_7)}** عملة\n⚠️ السلسلة بتتكسر لو عدّى أكتر من 48 ساعة من غير مطالبة يومية.`, '🔥 السلسلة')], flags: EPH });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('profile').setDescription('ملفك الاقتصادي الكامل')
      .addUserOption((o) => o.setName('user').setDescription('العضو'))),
    async execute(i) {
      const u = i.options.getUser('user') || i.user;
      const nw = await econ.netWorth(i.guild.id, u.id);
      const row = await db.getUser(i.guild.id, u.id);
      const inv = await econ.inventoryOf(i.guild.id, u.id);
      const invCount = inv.reduce((a, r) => a + r.qty, 0);
      const streak = await econ.getStreak(i.guild.id, u.id);
      return i.reply({ embeds: [embed(
        `👛 المحفظة: **${num(nw.wallet)}**\n🏦 البنك: **${num(nw.bank)}**\n💎 صافي الثروة: **${num(nw.net)}**\n🎒 أصناف في المخزون: **${invCount}** (${inv.length} نوع)\n⭐ المستوى: **${row.level}** · XP: **${num(row.xp)}**\n🔥 سلسلة اليومية: **${streak}** يوم`,
        `💰 ملف ${u.username}`).setThumbnail(u.displayAvatarURL())], flags: EPH });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('wealth').setDescription('أغنى الأعضاء بصافي الثروة (محفظة + بنك)')),
    async execute(i) {
      await econ.ensure();
      const { rows } = await db.q(`SELECT u.user_id, u.balance + COALESCE(b.balance,0) AS net, u.balance AS wallet, COALESCE(b.balance,0) AS bank
        FROM users u LEFT JOIN econ_bank b ON b.guild_id=u.guild_id AND b.user_id=u.user_id
        WHERE u.guild_id=$1 ORDER BY net DESC LIMIT 10`, [i.guild.id]);
      if (!rows.length) return i.reply({ embeds: [embed('لسه مفيش بيانات.')], flags: EPH });
      const medals = ['🥇', '🥈', '🥉'];
      const lines = rows.map((r, n) => `${medals[n] || `**${n + 1}.**`} <@${r.user_id}> — 💎 **${num(r.net)}** (👛 ${num(r.wallet)} · 🏦 ${num(r.bank)})`);
      return i.reply({ embeds: [embed(lines.join('\n'), '💎 أغنى الأعضاء')], allowedMentions: { parse: [] } });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('rob').setDescription('اسرق من محفظة عضو (فلوس البنك آمنة!)')
      .addUserOption((o) => o.setName('user').setDescription('الهدف').setRequired(true))),
    async execute(i) {
      const target = i.options.getUser('user');
      const ec = await cfg.get(i.guild.id, 'economy');
      if (ec.rob_enabled !== true) return i.reply({ embeds: [err('السرقة مقفولة في السيرفر ده (الإدارة تفعّلها من الداشبورد).')], flags: EPH });
      if (target.bot || target.id === i.user.id) return i.reply({ embeds: [err('مينفعش تسرق العضو ده.')], flags: EPH });
      const cd = await econ.tryCooldown(i.guild.id, i.user.id, 'rob', (Number(ec.rob_cooldown_minutes) || 60) * 60);
      if (!cd.ok) return i.reply({ embeds: [err(`الحرامية بتريّح — ارجع بعد ${fmtMs(cd.wait)}`)], flags: EPH });
      const r = await econ.rob(i.guild.id, i.user.id, target.id);
      if (!r.ok && r.reason === 'poor') return i.reply({ embeds: [err(`${target} معهوش فلوس كفاية في محفظته — شكله مودّعها البنك 😅`)], flags: EPH });
      if (!r.ok && r.reason === 'shield') return i.reply({ embeds: [err(`${target} اتسرق قريب ولسه في فترة حماية — جرّب بعد ${fmtMs(r.wait)} 🛡️`)], flags: EPH });
      if (!r.ok && r.reason === 'disabled') return i.reply({ embeds: [err('السرقة مقفولة في السيرفر ده.')], flags: EPH });
      if (!r.ok) return i.reply({ embeds: [err(`اتمسكت! 🚔 واتخصم منك غرامة **${num(r.fine)}** عملة.`)] });
      return i.reply({ embeds: [ok(`سرقت **${num(r.amount)}** عملة من ${target} 🥷`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('coinsearch').setDescription('دوّر في أماكن عشوائية على فلوس')),
    async execute(i) {
      const ec = await cfg.get(i.guild.id, 'economy');
      const cd = await econ.tryCooldown(i.guild.id, i.user.id, 'search', (Number(ec.search_cooldown_minutes) || 10) * 60);
      if (!cd.ok) return i.reply({ embeds: [err(`دوّرت في كل حتة — ارجع بعد ${fmtMs(cd.wait)}`)], flags: EPH });
      await db.getUser(i.guild.id, i.user.id);
      const places = ['تحت الكنبة', 'في جيب بنطلون قديم', 'ورا التلاجة', 'في عربية صديقك', 'تحت سجادة الصالة'];
      if (Math.random() < 0.2) return i.reply({ embeds: [embed(`دوّرت ${places[rand(0, places.length - 1)]} وملقيتش حاجة 😕`, '🔍 بحث')] });
      const amt = rand(ec.search_min, Math.max(ec.search_min, ec.search_max));
      await econ.credit(i.guild.id, i.user.id, amt, 'search', null);
      return i.reply({ embeds: [ok(`دوّرت ${places[rand(0, places.length - 1)]} ولقيت **${amt}** عملة 🔍`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('crime').setDescription('جريمة مخاطرة: مكسب كبير أو غرامة')),
    async execute(i) {
      const ec = await cfg.get(i.guild.id, 'economy');
      const cd = await econ.tryCooldown(i.guild.id, i.user.id, 'crime', (Number(ec.crime_cooldown_minutes) || 60) * 60);
      if (!cd.ok) return i.reply({ embeds: [err(`الشرطة بتدوّر عليك — اختفي ${fmtMs(cd.wait)}`)], flags: EPH });
      await db.getUser(i.guild.id, i.user.id);
      const crimes = ['سرقت محل حلويات', 'زوّرت تذاكر سينما', 'بعت سماعات «أصلية»', 'هربت بضاعة من الجمارك'];
      if (Math.random() < (Number(ec.crime_fail_chance) || 0.4)) {
        const fine = await econ.debitUpTo(i.guild.id, i.user.id, rand(ec.crime_fine_min, Math.max(ec.crime_fine_min, ec.crime_fine_max)), 'crime_fine');
        return i.reply({ embeds: [err(`اتمسكت وانت ${crimes[rand(0, crimes.length - 1)]}! 🚔 غرامة **${num(fine)}** عملة.`)] });
      }
      const amt = rand(ec.crime_min, Math.max(ec.crime_min, ec.crime_max));
      await econ.credit(i.guild.id, i.user.id, amt, 'crime', null);
      return i.reply({ embeds: [ok(`${crimes[rand(0, crimes.length - 1)]} وكسبت **${amt}** عملة 🕶️`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('fish').setDescription('اصطاد سمك وبيعه')),
    async execute(i) {
      const ec = await cfg.get(i.guild.id, 'economy');
      const cd = await econ.tryCooldown(i.guild.id, i.user.id, 'fish', (Number(ec.fish_cooldown_minutes) || 15) * 60);
      if (!cd.ok) return i.reply({ embeds: [err(`السمك بياكل — ارجع بعد ${fmtMs(cd.wait)}`)], flags: EPH });
      await db.getUser(i.guild.id, i.user.id);
      const catches = ['بلطي', 'بوري', 'قاروص', 'دنيس', 'جمبري'];
      if (Math.random() < 0.15) return i.reply({ embeds: [embed('الصنارة طلعت فاضية المرة دي 🎣', '🎣 صيد')] });
      const amt = rand(ec.fish_min, Math.max(ec.fish_min, ec.fish_max));
      await econ.credit(i.guild.id, i.user.id, amt, 'fish', null);
      return i.reply({ embeds: [ok(`اصطدت ${catches[rand(0, catches.length - 1)]} وبعته بـ **${amt}** عملة 🎣`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('hunt').setDescription('اطلع رحلة صيد وبيع اللي تصطاده')),
    async execute(i) {
      const ec = await cfg.get(i.guild.id, 'economy');
      const cd = await econ.tryCooldown(i.guild.id, i.user.id, 'hunt', (Number(ec.hunt_cooldown_minutes) || 20) * 60);
      if (!cd.ok) return i.reply({ embeds: [err(`الحيوانات مستخبية — ارجع بعد ${fmtMs(cd.wait)}`)], flags: EPH });
      await db.getUser(i.guild.id, i.user.id);
      const prey = ['أرنب بري', 'غزالة', 'بط بري', 'حجلة'];
      if (Math.random() < (Number(ec.hunt_fail_chance) || 0.25)) return i.reply({ embeds: [embed('رجعت من الصيد إيد ورا وإيد قدام 😕', '🏹 صيد')] });
      const amt = rand(ec.hunt_min, Math.max(ec.hunt_min, ec.hunt_max));
      await econ.credit(i.guild.id, i.user.id, amt, 'hunt', null);
      return i.reply({ embeds: [ok(`اصطدت ${prey[rand(0, prey.length - 1)]} وبعته بـ **${amt}** عملة 🏹`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('stock').setDescription('بورصة محاكاة بعملات السيرفر 📈')
      .addSubcommand((s) => s.setName('list').setDescription('أسعار الأسهم دلوقتي'))
      .addSubcommand((s) => s.setName('buy').setDescription('اشتري أسهم')
        .addStringOption((o) => o.setName('symbol').setDescription('رمز السهم (من /eco stock list)').setRequired(true))
        .addIntegerOption((o) => o.setName('qty').setDescription('عدد الأسهم').setMinValue(1).setMaxValue(10000).setRequired(true)))
      .addSubcommand((s) => s.setName('sell').setDescription('بيع أسهم من محفظتك (رسم 1%)')
        .addStringOption((o) => o.setName('symbol').setDescription('رمز السهم').setRequired(true))
        .addIntegerOption((o) => o.setName('qty').setDescription('عدد الأسهم').setMinValue(1).setMaxValue(10000).setRequired(true)))
      .addSubcommand((s) => s.setName('portfolio').setDescription('محفظتك وقيمتها ومكسبك/خسارتك')
        .addUserOption((o) => o.setName('user').setDescription('العضو')))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      const gid = i.guild.id;
      if (sub === 'list') {
        const lines = stocks.market().map((q) => `${q.change24 >= 0 ? '🟢' : '🔴'} **${q.symbol}** ${q.name} — **${num(Math.round(q.price))}** عملة (${q.change24 >= 0 ? '+' : ''}${q.change24.toFixed(1)}% آخر 24 ساعة)`);
        return i.reply({ embeds: [embed([...lines, '', 'الأسعار محاكاة وبتتغير كل ساعة — اشتري بـ `/eco stock buy`'].join('\n'), '📈 بورصة M̷e̷G̷z̷')] });
      }
      if (sub === 'portfolio') {
        const u = i.options.getUser('user') || i.user;
        const p = await stocks.portfolio(null, gid, u.id);
        if (!p.items.length) return i.reply({ embeds: [embed(`${u} معندوش أسهم لسه — شوف الأسعار بـ \`/eco stock list\``, '📈 المحفظة')], allowedMentions: { parse: [] } });
        const lines = p.items.map((x) => `**${x.symbol}** ${x.name} ×${x.qty} — قيمة **${num(x.value)}** (متوسط شراء ${num(Math.round(x.avgCost))} · دلوقتي ${num(Math.round(x.price))}) ${x.pl >= 0 ? '🟢 +' : '🔴 '}${num(x.pl)}`);
        return i.reply({ embeds: [embed([...lines, '', `💼 إجمالي القيمة: **${num(p.totalValue)}** عملة · المكسب/الخسارة: **${p.totalPl >= 0 ? '+' : ''}${num(p.totalPl)}**`].join('\n'), `📈 محفظة ${u.username}`)], allowedMentions: { parse: [] } });
      }
      const symbol = String(i.options.getString('symbol') || '').toUpperCase();
      const qty = i.options.getInteger('qty');
      if (!stocks.BY_SYMBOL.has(symbol)) return i.reply({ embeds: [err(`مفيش سهم برمز ${symbol} — شوف \`/eco stock list\``)], flags: EPH });
      if (sub === 'buy') {
        const r = await stocks.buy(null, gid, i.user.id, symbol, qty);
        if (!r.ok) return i.reply({ embeds: [err(`رصيدك مش كفاية — محتاج **${num(r.cost)}** عملة.`)], flags: EPH });
        return i.reply({ embeds: [ok(`اشتريت **${qty}** سهم ${symbol} بـ **${num(r.cost)}** عملة (السهم ${num(Math.round(r.price))}) 📈\nمعاك دلوقتي ${r.qty} سهم بمتوسط ${num(Math.round(r.avgCost))} · رصيدك ${num(r.balance)}`)] });
      }
      const r = await stocks.sell(null, gid, i.user.id, symbol, qty);
      if (!r.ok) return i.reply({ embeds: [err('معندكش العدد ده من الأسهم.')], flags: EPH });
      return i.reply({ embeds: [ok(`بعت **${qty}** سهم ${symbol} بـ **${num(r.net)}** عملة (بعد رسم ${num(r.fee)}) 💸\nفاضل معاك ${r.left} سهم · رصيدك ${num(r.balance)}`)] });
    },
  },
];
