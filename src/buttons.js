const { ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const cfg = require('./config');
const access = require('./access');
const rrq = require('./rrApproval');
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
    const id = Number(i.customId.split(':')[1]);
    const { rows } = await db.q('SELECT * FROM giveaways WHERE id=$1', [id]);
    if (!rows[0] || rows[0].ended) return i.reply({ embeds: [err('السحب ده انتهى.')], flags: EPH });
    const gc = await cfg.get(i.guild.id, 'giveaways');
    if ((gc.required_roles || []).length && !gc.required_roles.some((r) => i.member.roles.cache.has(r))) return i.reply({ embeds: [err('مش عندك الرتبة المطلوبة للمشاركة.')], flags: EPH });
    const del = await db.q('DELETE FROM giveaway_entries WHERE giveaway_id=$1 AND user_id=$2', [id, i.user.id]);
    if (del.rowCount) return i.reply({ embeds: [ok('اتشال اشتراكك من السحب.')], flags: EPH });
    await db.q('INSERT INTO giveaway_entries(giveaway_id,user_id) VALUES($1,$2)', [id, i.user.id]);
    return i.reply({ embeds: [ok('اتسجل اشتراكك في السحب 🎉 بالتوفيق!')], flags: EPH });
  },
};

// ===== ريأكشن رولز / الألوان =====
async function findPanel(gid, id) {
  for (const svc of ['reactionroles', 'colors']) {
    const c = await cfg.get(gid, svc);
    const p = (c.panels || []).find((x) => x.id === id);
    if (p) return { ...p, svc, exclusive: svc === 'colors' ? true : !!p.exclusive };
  }
  return null;
}

// ===== التقديمات =====
const staff = (i) => i.member.permissions.has(P.ManageRoles) || i.member.permissions.has(P.ManageGuild);
const decide = (accept) => async (i) => {
  if (!staff(i)) return i.reply({ embeds: [err('للإدارة بس.')], flags: EPH });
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
    const [, panelId, roleId] = i.customId.split(':');
    const panel = await findPanel(i.guild.id, panelId);
    if (!panel || !panel.roles.includes(roleId) || !(await access.ok(i.guild.id, panel.exclusive ? 'colors' : 'reactionroles', i.user.id))) return i.reply({ embeds: [err('اللوحة دي اتغيّرت أو اتحذفت.')], flags: EPH });
    try {
      if (i.member.roles.cache.has(roleId)) {
        await i.member.roles.remove(roleId);
        return i.reply({ embeds: [ok(`تم إزالة <@&${roleId}>`)], flags: EPH });
      }
      // موافقة الإدارة (لوحات ريأكشن رولز بس): طلب رتبة جديدة بيروح للإدارة الأول، والإزالة فوق فورية دايمًا
      if (panel.svc === 'reactionroles') {
        const rc = await cfg.get(i.guild.id, 'reactionroles');
        if (rc.rr_require_approval) return rrq.request(i, panel, roleId, rc);
      }
      if (panel.exclusive) {
        const others = panel.roles.filter((r) => r !== roleId && i.member.roles.cache.has(r));
        if (others.length) await i.member.roles.remove(others);
      }
      if (!access.guardRoleGrant(i.guild, roleId, 'reaction-role-panel')) return i.reply({ embeds: [err('الرتبة دي خطرة ومش هتتمنح.')], flags: EPH });
      await i.member.roles.add(roleId);
      return i.reply({ embeds: [ok(`تم إعطاؤك <@&${roleId}>`)], flags: EPH });
    } catch {
      return i.reply({ embeds: [err('معرفتش أعدّل الرتب — رتبتي لازم تكون أعلى من الرتبة دي.')], flags: EPH });
    }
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
  tkc: tk.close, tkr: tk.reopen, tkd: tk.del, tkcl: (i) => tk.claim(i),
  tka: (i) => i.showModal(tk.addModal()),
  tc: tvc.onButton,
  mp: require('./musicPanel').onButton,
  async mps(i) {
    const { useMainPlayer, useQueue } = require('discord-player');
    const mg = require('./musicGuard');
    const vc = i.member.voice.channel;
    if (!vc) return i.reply({ embeds: [err('ادخل روم صوتي الأول.')], flags: EPH });
    await i.deferUpdate();
    try {
      const player = useMainPlayer();
      const mc = await mg.musicCfg(i.guild.id);
      // بوابة جاهزية يوتيوب زي /play: قيمة الاختيار رابط يوتيوب غالبًا، والبحث أثناء
      // تفعيل المستخرج بيضرب خطأ داخلي في المكتبة
      const music = require('./music');
      if (music.queryNeedsYoutube(i.values[0]) && !(await music.awaitYoutubeReady())) {
        console.error(`[music] YouTube extractor unavailable — search-select rejected early (state: ${music.youtubeState()})`);
        i.editReply({ content: '⏳ ' + music.YT_UNAVAILABLE_MSG, components: [] }); return;
      }
      // اختيار نتيجة من /search بيخضع لحدود الحماية زي /play بالظبط
      const r = await player.search(i.values[0], { requestedBy: i.user }).catch(() => null);
      const t = r?.tracks?.[0];
      if (!t) { i.editReply({ content: '❌ معرفتش أجيب المقطع ده', components: [] }); return; }
      if (mg.tooLong(t, mc)) { i.editReply({ content: `❌ المقطع ده أطول من حد ${mg.limits(mc).maxMinutes} دقيقة المسموح في السيرفر`, components: [] }); return; }
      if (mg.freeSlots(mc, useQueue(i.guild.id)) < 1) { i.editReply({ content: `❌ القائمة مليانة (آخرها ${mg.limits(mc).maxQueue} مقطع)`, components: [] }); return; }
      const vs = require('./voiceState');
      await vs.playViaPlayer(i.guild, vc, () => player.play(vc, t, { requestedBy: i.user, nodeOptions: { metadata: { channel: i.channel }, selfDeaf: true } }));
      i.editReply({ content: '▶️ اتضاف للتشغيل', components: [] });
    } catch (e) {
      console.error('[search]', e?.message || e);
      i.editReply({ content: e.code === 'VOICE_JOIN_FAILED' ? '❌ مقدرتش أدخل الروم الصوتية — جرّب تاني' : '❌ معرفتش أشغّله', components: [] });
    }
  },
  async tcu(i) {
    const action = i.customId.split(':')[1];
    const row = await tvc.rowOf(i.channelId);
    if (!row || row.owner_id !== i.user.id) return i.update({ content: 'للمالك بس.', components: [] });
    const msg = await tvc.apply(action, i.channel, row, i.user.id, i.values[0]).catch((e) => `❌ ${e.message}`);
    return i.update({ content: msg, components: [] });
  },
  ...aps.buttons,
  ...rrq.buttons,
});
Object.assign(modals, {
  async tka_submit(i) { return tk.addUser(i, String(i.fields.getTextInputValue('uid')).replace(/\D/g, '')); },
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

const extra = require('./extraHandlers');
Object.assign(buttons, extra.buttons);
Object.assign(modals, extra.modals);

module.exports = { buttons, modals };
