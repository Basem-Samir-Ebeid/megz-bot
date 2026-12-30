const { ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const cfg = require('./config');
const access = require('./access');
const db = require('./db');
const { embed, ok, err, EPH } = require('./utils');

const buttons = {
  async ticket_open(i) {
    if (!(await access.ok(i.guild.id, 'tickets', i.user.id))) return i.reply({ embeds: [err('خدمة التذاكر غير متاحة حاليًا (متوقفة أو للمشتركين فقط).')], flags: EPH });
    const s = await db.getSettings(i.guild.id);
    const existing = i.guild.channels.cache.find((c) => c.topic === `ticket:${i.user.id}`);
    if (existing) return i.reply({ embeds: [err(`عندك تذكرة مفتوحة بالفعل: ${existing}`)], flags: EPH });

    const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
    const overwrites = [
      { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: i.user.id, allow },
      { id: i.client.user.id, allow: [...allow, P.ManageChannels] },
    ];
    if (s.ticket_role) overwrites.push({ id: s.ticket_role, allow });

    const ch = await i.guild.channels.create({
      name: `ticket-${i.user.username}`.slice(0, 90),
      type: ChannelType.GuildText,
      parent: s.ticket_category || null,
      topic: `ticket:${i.user.id}`,
      permissionOverwrites: overwrites,
    });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_close').setLabel('إغلاق التذكرة').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    );
    await ch.send({
      content: `${i.user}${s.ticket_role ? ` <@&${s.ticket_role}>` : ''}`,
      embeds: [embed('اكتب مشكلتك أو طلبك وفريق الدعم هيرد عليك قريب.', '🎫 تذكرة جديدة')],
      components: [row],
    });
    return i.reply({ embeds: [ok(`تم فتح تذكرتك: ${ch}`)], flags: EPH });
  },

  async ticket_close(i) {
    const topic = i.channel.topic || '';
    if (!topic.startsWith('ticket:')) return;
    const s = await db.getSettings(i.guild.id);
    const allowed = topic === `ticket:${i.user.id}`
      || i.member.permissions.has(P.ManageChannels)
      || (s.ticket_role && i.member.roles.cache.has(s.ticket_role));
    if (!allowed) return i.reply({ embeds: [err('مش مسموحلك تقفل التذكرة دي.')], flags: EPH });
    await i.reply({ embeds: [embed('🔒 هيتم حذف التذكرة بعد 5 ثواني...')] });
    setTimeout(() => i.channel.delete().catch(() => {}), 5000);
  },

  async gw_join(i) {
    // الرد المؤجل أول حاجة خالص: ديسكورد بيدي 3 ثواني بس للرد الأول، وشغل الداتابيز
    // اللي تحت (استعلامات Neon متتابعة) كان بيعدّي المهلة فتظهر «didn't respond in time».
    await i.deferReply({ flags: EPH }).catch(() => {});
    const id = Number(i.customId.split(':')[1]);
    const { rows } = await db.q('SELECT * FROM giveaways WHERE id=$1', [id]);
    const g = rows[0];
    if (!g || g.ended) return i.editReply({ embeds: [err('السحب ده انتهى.')] });
    const gc = await cfg.get(i.guild.id, 'giveaways');
    const { effectiveSettings, checkEligibility, refreshCounter } = require('./giveaway');
    const s = effectiveSettings(g, gc);
    const chk = checkEligibility(
      { roleIds: [...(i.member?.roles?.cache?.keys?.() || [])], createdTimestamp: i.user?.createdTimestamp || 0 }, s);
    if (!chk.ok) return i.editReply({ embeds: [err(chk.msg)] });
    // تبديل دخول/خروج ذرّي في استعلام واحد: حذف لو موجود، إضافة لو مش موجود.
    // ضغطة مزدوجة أو ضغطتين متزامنين مستحيل يعملوا صف مكرر أو خطأ مفتاح أساسي
    // (اللي كان بيقتل المعالج قبل الرد)، والحالة النهائية دايمًا متّسقة.
    const { rows: t } = await db.q(
      `WITH del AS (DELETE FROM giveaway_entries WHERE giveaway_id=$1 AND user_id=$2 RETURNING 1),
            ins AS (INSERT INTO giveaway_entries(giveaway_id,user_id)
                    SELECT $1,$2 WHERE NOT EXISTS (SELECT 1 FROM del) ON CONFLICT DO NOTHING RETURNING 1)
       SELECT (SELECT COUNT(*)::int FROM del) AS removed, (SELECT COUNT(*)::int FROM ins) AS added`,
      [id, i.user.id]);
    const entered = (t[0]?.added || 0) > 0;
    refreshCounter(i.client, g).catch(() => {}); // برّه مسار الرد: مش بيأخّر حاجة
    return i.editReply({ embeds: [entered ? ok('اتسجل اشتراكك في السحب 🎉 بالتوفيق!') : ok('اتشال اشتراكك من السحب.')] });
  },
};

// ===== ريأكشن رولز / الألوان =====
async function findPanel(gid, id) {
  for (const svc of ['reactionroles', 'colors']) {
    const c = await cfg.get(gid, svc);
    const p = (c.panels || []).find((x) => x.id === id);
    if (p) return { ...p, exclusive: svc === 'colors' ? true : !!p.exclusive };
  }
  return null;
}

// ===== التقديمات =====
const staff = (i) => i.member.permissions.has(P.ManageRoles) || i.member.permissions.has(P.ManageGuild);
const decide = (accept) => async (i) => {
  if (!staff(i)) return i.reply({ embeds: [err('للإدارة بس (صلاحية إدارة الرتب Manage Roles أو إدارة السيرفر Manage Server).')], flags: EPH });
  const uid = i.customId.split(':')[1];
  const a = await cfg.get(i.guild.id, 'applications');
  const member = await i.guild.members.fetch(uid).catch(() => null);
  let note = '';
  if (accept && member && a.accept_role && access.guardRoleGrant(i.guild, a.accept_role, 'application-accept')) {
    await member.roles.add(a.accept_role).then(() => {}, () => { note = '\n⚠️ معرفتش أدّي الرتبة (رتبتي لازم تكون أعلى).'; });
  } else if (accept && member && a.accept_role) note = '\n⚠️ تم تخطي منح رتبة خطرة.';
  member?.send(accept ? `🎉 تم قبول تقديمك في **${i.guild.name}**!` : `للأسف تم رفض تقديمك في **${i.guild.name}**.`).catch(() => {});
  return i.update({ content: `${accept ? '✅ تم القبول' : '❌ تم الرفض'} بواسطة ${i.user}${note}`, components: [] });
};

Object.assign(buttons, {
  async rr(i) {
    return require('./features/reactionRoles').handlePanelClick(i);
  },

  async app_open(i) {
    const a = await cfg.get(i.guild.id, 'applications');
    const qs = (a.questions || []).filter((x) => x.q).slice(0, 5);
    if (!(await access.ok(i.guild.id, 'applications', i.user.id))) return i.reply({ embeds: [err('خدمة التقديمات غير متاحة حاليًا.')], flags: EPH });
    if (!a.review_channel || !qs.length) return i.reply({ embeds: [err('التقديم مش مفعّل لسه.')], flags: EPH });
    const modal = new ModalBuilder().setCustomId('app_submit').setTitle(String(a.title || 'طلب تقديم').slice(0, 45));
    qs.forEach((x, n) => modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(`q${n}`).setLabel(String(x.q).slice(0, 45))
        .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000))));
    return i.showModal(modal);
  },
  app_ok: decide(true),
  app_no: decide(false),
});

// ===== فك الحجر بزر واحد (من رسالة تأكيد /protection quarantine) =====
Object.assign(buttons, {
  async quar(i) {
    if (!i.member.permissions.has(P.ManageRoles) && !i.member.permissions.has(P.ManageGuild)) {
      return i.reply({ embeds: [err('فك الحجر للإدارة بس (صلاحية إدارة الرتب Manage Roles أو إدارة السيرفر Manage Server).')], flags: EPH });
    }
    const uid = i.customId.split(':')[1];
    const plus = require('./protectionPlus');
    const m = await i.guild.members.fetch(uid).catch(() => null);
    const r = await plus.releaseQuarantine(i.guild, m, { byId: i.user.id });
    if (!r.ok) return i.reply({ embeds: [err(r.why)], flags: EPH });
    return i.update({ embeds: [ok(`🔓 اتفك حجر <@${uid}> واترجعت ${r.restored.length} رتبة.`)], components: [] });
  },
});

const modals = {
  async app_submit(i) {
    const a = await cfg.get(i.guild.id, 'applications');
    const ch = i.guild.channels.cache.get(a.review_channel);
    if (!ch) return i.reply({ embeds: [err('روم المراجعة مش متضبط.')], flags: EPH });
    const qs = (a.questions || []).filter((x) => x.q).slice(0, 5);
    const e = embed('', `📝 ${a.title || 'طلب تقديم'}`)
      .setAuthor({ name: i.user.tag, iconURL: i.user.displayAvatarURL() })
      .addFields(qs.map((x, n) => ({ name: String(x.q).slice(0, 256), value: (i.fields.getTextInputValue(`q${n}`) || '-').slice(0, 1000) })));
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`app_ok:${i.user.id}`).setLabel('قبول').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`app_no:${i.user.id}`).setLabel('رفض').setStyle(ButtonStyle.Danger));
    await ch.send({ content: `تقديم جديد من ${i.user}`, embeds: [e], components: [row] });
    return i.reply({ embeds: [ok('تم إرسال تقديمك، هيتراجع قريب.')], flags: EPH });
  },
};

const tk = require('./tickets');
const tvc = require('./tempvoice');
const aps = require('./applications');
const { ModalBuilder: _MB } = require('discord.js');
const { UserSelectMenuBuilder: _U } = require('discord.js');

Object.assign(buttons, {
  tko: (i) => tk.open(i, i.customId.split(':')[1], Number(i.customId.split(':')[2]) || 0),
  tkm: (i) => tk.open(i, i.customId.split(':')[1], Number(i.values?.[0]) || 0),
  tkc: tk.close, tkr: tk.reopen, tkd: tk.del, tktx: tk.transcriptBtn, tkrt: tk.rate, tkcl: (i) => tk.claim(i),
  tkt: (i) => tk.transferMenu(i), tktp: (i) => tk.transfer(i, i.values?.[0]),
  tka: (i) => i.showModal(tk.addModal()),
  tc: tvc.onButton,
  tvp: tvc.onPanelButton,
  tvpu: tvc.onPanelUser,
  mp: require('./musicPanel').onButton,
  async mps(i) {
    const { useMainPlayer, useQueue } = require('discord-player');
    const cfg = require('./config');
    const guardSvc = require('./musicGuard');
    const vc = i.member?.voice?.channel;
    if (!vc) return i.reply({ embeds: [err('ادخل روم صوتي الأول.')], flags: EPH });
    await i.deferUpdate();
    try {
      const mc = await cfg.get(i.guild.id, 'music');
      await guardSvc.playFiltered({ player: useMainPlayer(), vc, query: i.values[0], requestedBy: i.user, mc, queue: useQueue(i.guild.id), nodeOptions: { metadata: { channel: i.channel }, selfDeaf: true } });
      i.editReply({ content: '▶️ اتضاف للتشغيل', components: [] });
    } catch (e) { i.editReply({ content: `❌ ${e.message || 'معرفتش أشغّله'}`, components: [] }); }
  },
  async tcu(i) {
    const action = i.customId.split(':')[1];
    const row = await tvc.rowOf(i.channelId);
    if (!row || row.owner_id !== i.user.id) return i.update({ content: 'للمالك بس.', components: [] });
    const msg = await tvc.apply(action, i.channel, row, i.user.id, i.values[0]).catch((e) => `❌ ${e.message}`);
    return i.update({ content: msg, components: [] });
  },
  ...aps.buttons,
});
Object.assign(modals, {
  async tka_submit(i) { return tk.addUser(i, String(i.fields.getTextInputValue('uid')).replace(/\D/g, '')); },
  tkform: (i) => tk.submitForm(i),
  tvpm: tvc.onPanelModal,
  async tcm(i) {
    const action = i.customId.split(':')[1];
    const row = await tvc.rowOf(i.channelId);
    if (!row || row.owner_id !== i.user.id) return i.reply({ content: 'للمالك بس.', flags: 64 });
    const msg = await tvc.apply(action, i.channel, row, i.user.id, null, i.fields.getTextInputValue('v')).catch((e) => `❌ ${e.message}`);
    return i.reply({ content: msg, flags: 64 });
  },
  ...aps.modals,
});

Object.assign(buttons, require('./commands/games').buttons);
Object.assign(buttons, require('./automod').buttons); // أزرار تأكيد الرقابة الذكية (aimod:*)

const extra = require('./extraHandlers');
Object.assign(buttons, extra.buttons);
Object.assign(modals, extra.modals);

Object.assign(buttons, require('./commands/cards').buttons);
Object.assign(buttons, require('./commands/events').buttons);
Object.assign(buttons, require('./events/reminders').buttons);
Object.assign(buttons, require('./commands/quests').buttons);
Object.assign(buttons, require('./commands/partner').buttons);
Object.assign(buttons, {
  wrp: (i) => require('./cardPager').onButton(i),
  bdg: (i) => require('./cardPager').onButton(i),
});

module.exports = { buttons, modals };
