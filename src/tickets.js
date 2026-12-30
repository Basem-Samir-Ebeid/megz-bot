const { ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder, AttachmentBuilder } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const msgs = require('./message');
const { embed, ok, err, EPH } = require('./utils');
const staffTools = require('./ticketStaff'); // Wave2/STAFF: ردود الداشبورد + روابط نسخ عامة + إحصائيات الطاقم

const panelOf = (c, id) => (c.panels || []).find((p) => p.id === id);
const isStaff = (m, panel) => m.permissions.has(P.ManageChannels) || (panel?.staff_roles || []).some((r) => m.roles.cache.has(r));
const row = (i) => db.q('SELECT * FROM tickets WHERE channel_id=$1', [i.channelId]).then((r) => r.rows[0]);
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });
const isThreadT = (t) => t?.kind === 'thread';

// أعمدة إضافية لجدول tickets (تُنشأ كسولًا هنا — db.js مش بيتمس)
let _ensured = null;
function ensure() {
  if (!_ensured) {
    _ensured = (async () => {
      await db.q('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS answers JSONB');
      await db.q('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS last_activity TIMESTAMPTZ');
      await db.q('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS warned_at TIMESTAMPTZ');
      await db.q("ALTER TABLE tickets ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'channel'");
      await db.q('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS rating SMALLINT');
      await db.q('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS rated_at TIMESTAMPTZ');
      await db.q('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS rating_asked_at TIMESTAMPTZ');
      await db.q('ALTER TABLE ticket_ratings ADD COLUMN IF NOT EXISTS voided BOOLEAN DEFAULT false');
      await db.q('UPDATE tickets SET last_activity = created_at WHERE last_activity IS NULL');
    })().catch((e) => { _ensured = null; throw e; });
  }
  return _ensured;
}

// ===== نموذج أسئلة ما قبل الفتح (نفس نموذج التقديمات: حتى 5 أسئلة لكل لوحة) =====
const panelQuestions = (panel) => (panel?.questions || []).filter((x) => x && x.q).slice(0, 5);

function formModal(panel, panelId, reasonIdx) {
  const modal = new ModalBuilder().setCustomId(`tkform:${panelId}:${reasonIdx}`)
    .setTitle(String(panel.title || panel.name || 'فتح تذكرة').slice(0, 45));
  panelQuestions(panel).forEach((x, n) => {
    const input = new TextInputBuilder().setCustomId(`q${n}`).setLabel(String(x.q).slice(0, 45))
      .setStyle(x.style === 'short' ? TextInputStyle.Short : TextInputStyle.Paragraph)
      .setRequired(x.required !== false).setMaxLength(1000);
    if (x.placeholder) input.setPlaceholder(String(x.placeholder).slice(0, 100));
    modal.addComponents(new ActionRowBuilder().addComponents(input));
  });
  return modal;
}

async function submitForm(i) {
  const [, panelId, rIdx] = i.customId.split(':');
  const c = await cfg.get(i.guild.id, 'tickets');
  const panel = panelOf(c, panelId);
  if (!panel) return deny(i, 'اللوحة دي اتحذفت.');
  const answers = panelQuestions(panel).map((x, n) => ({ q: x.q, a: i.fields.getTextInputValue(`q${n}`) || '-' }));
  return open(i, panelId, Number(rIdx) || 0, answers);
}

// ===== ساعات الدعم المجدولة =====
function hoursState(c, now = new Date()) {
  const sh = c?.support_hours;
  if (!sh || sh.enabled !== true) return { open: true };
  const tz = sh.timezone || 'Africa/Cairo';
  let hh = 0; let mm = 0; let wd = null;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(now);
    for (const p of parts) {
      if (p.type === 'hour') hh = Number(p.value) % 24;
      if (p.type === 'minute') mm = Number(p.value);
      if (p.type === 'weekday') wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.value];
    }
  } catch { return { open: true }; }
  if (Array.isArray(sh.days) && sh.days.length && wd !== null && !sh.days.map(Number).includes(wd)) return { open: false, sh };
  const parse = (s, dft) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : dft; };
  const start = parse(sh.start, 9 * 60);
  const end = parse(sh.end, 17 * 60);
  const cur = hh * 60 + mm;
  const openNow = start === end ? true : (start < end ? (cur >= start && cur < end) : (cur >= start || cur < end));
  return { open: openNow, sh };
}
const hoursText = (sh) => `ساعات الدعم: من ${sh?.start || '09:00'} إلى ${sh?.end || '17:00'}${sh?.timezone ? ` (${sh.timezone})` : ''}`;

async function logTicket(guild, c, title, text) {
  const ch = c.log_channel && guild.channels.cache.get(c.log_channel);
  if (ch) ch.send({ embeds: [embed(text, title).setColor(msgs.colorOf(c.log_color))] }).catch(() => {});
}

async function fetchAllMessages(channel, cap = 500) {
  let last; const all = [];
  while (all.length < cap) {
    const b = await channel.messages.fetch({ limit: Math.min(100, cap - all.length), before: last }).catch(() => null);
    if (!b?.size) break;
    all.push(...b.values()); last = b.last().id;
    if (b.size < 100) break;
  }
  all.reverse();
  return all;
}
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function transcript(channel) {
  const all = await fetchAllMessages(channel, 500); // TXT: حتى 500 رسالة (السلوك الحالي)
  const lines = all.map((m) => `[${m.createdAt.toISOString().replace('T', ' ').slice(0, 19)}] ${m.author.tag}: ${m.content}${m.attachments.size ? ` (${[...m.attachments.values()].map((a) => a.url).join(' ')})` : ''}`);
  return Buffer.from(lines.join('\n') || '(فاضي)', 'utf8');
}
async function transcriptHtml(channel, t) {
  const all = await fetchAllMessages(channel, 1000); // HTML: حتى 1000 رسالة، ملف قائم بذاته
  const rowsHtml = all.map((m) => {
    const atts = [...m.attachments.values()].map((a) => `<div><a href="${escHtml(a.url)}">${escHtml(a.name || 'attachment')}</a></div>`).join('');
    return `<div class="msg"><span class="time">${escHtml(m.createdAt.toISOString().replace('T', ' ').slice(0, 19))}</span> <b>${escHtml(m.author.tag)}</b><div class="content">${escHtml(m.content)}</div>${atts}</div>`;
  }).join('\n');
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>Ticket #${escHtml(t?.number ?? '')}</title><style>body{font-family:system-ui,sans-serif;background:#1e1f22;color:#e3e5e8;padding:16px}.msg{padding:8px 0;border-bottom:1px solid #333}.time{color:#949ba4;font-size:12px}.content{white-space:pre-wrap;word-break:break-word}a{color:#00a8fc}</style></head><body><h2>📄 تذكرة #${escHtml(t?.number ?? '')}</h2>${rowsHtml || '<p>(فاضي)</p>'}</body></html>`;
  return Buffer.from(html, 'utf8');
}
// بيبني النسخ مرة واحدة ويرسلها لقناة النسخ (لو مضبوطة) + خاص صاحب التذكرة (اختياري)
async function sendTranscript(channel, c, t, { dmOwner = false } = {}) {
  const format = c.transcript_format || 'both'; // txt | html | both
  const files = [];
  if (format !== 'html') files.push(new AttachmentBuilder(await transcript(channel), { name: `ticket-${t.number}.txt` }));
  if (format !== 'txt') { const h = await transcriptHtml(channel, t).catch(() => null); if (h) files.push(new AttachmentBuilder(h, { name: `ticket-${t.number}.html` })); }
  if (!files.length) return;
  const e = embed(`**التذكرة:** #${t.number}\n**صاحبها:** <@${t.owner_id}>${t.reason ? `\n**السبب:** ${t.reason}` : ''}`, '📄 نص حوار التذكرة').setColor(msgs.colorOf(c.log_color));
  const target = c.transcript_channel && channel.guild.channels.cache.get(c.transcript_channel);
  if (target) await target.send({ embeds: [e], files }).catch(() => {});
  if (dmOwner && c.dm_transcript_on_close !== false) {
    const owner = await channel.client.users.fetch(t.owner_id).catch(() => null);
    if (owner) await owner.send({ embeds: [embed(`دي نسخة من حوار تذكرتك #${t.number} في **${channel.guild.name}**.`, '📄 نسخة التذكرة').setColor(msgs.colorOf(c.log_color))], files }).catch(() => {});
  }
}

const controls = (panel, closed) => new ActionRowBuilder().addComponents(...(closed
  ? [new ButtonBuilder().setCustomId('tktx').setLabel('نسخة الحوار').setEmoji('📄').setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId('tkr').setLabel('إعادة فتح').setEmoji('🔓').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('tkd').setLabel('حذف').setEmoji('⛔').setStyle(ButtonStyle.Danger)]
  : [new ButtonBuilder().setCustomId('tkc').setLabel('إغلاق').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    ...(panel?.claim ? [new ButtonBuilder().setCustomId('tkcl').setLabel('استلام').setEmoji('🙋').setStyle(ButtonStyle.Success)] : []),
    new ButtonBuilder().setCustomId('tkt').setLabel('نقل / تصعيد').setEmoji('🔁').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('tka').setLabel('إضافة عضو').setStyle(ButtonStyle.Secondary)]));

async function dmTo(client, userId, payload) {
  const u = await client.users.fetch(userId).catch(() => null);
  if (u) await u.send(payload).catch(() => {});
}

async function open(i, panelId, reasonIdx = 0, preAnswers = null) {
  const gid = i.guild.id;
  if (!(await access.ok(gid, 'tickets', i.user.id))) return deny(i, 'خدمة التذاكر غير متاحة حاليًا.');
  const c = await cfg.get(gid, 'tickets');
  const panel = panelOf(c, panelId);
  if (!panel) return deny(i, 'اللوحة دي اتحذفت.');
  // لوحة واحدة أساسية مجانية؛ أي لوحة إضافية متقدمة بالاشتراك (المشترك
  // الحالي ما بيتأثرش، ولو التذاكر مش premium أصلًا الكل مفتوح زي ما كان).
  const isFirstPanel = (c.panels || [])[0]?.id === panelId;
  if (!isFirstPanel && !(await access.hasAccess(gid, 'tickets', i.user.id, { advanced: true }).catch(() => true))) {
    const url = access.dashboardUrl(gid);
    return deny(i, `🎫 اللوحة دي من اللوحات الإضافية المتقدمة ومتاحة للمشتركين فقط — اللوحة الأساسية الأولى مجانية دايمًا.${url ? `\nللاشتراك: ${url}` : ''}`);
  }
  if ((panel.blocked_roles || []).some((r) => i.member.roles.cache.has(r))) return deny(i, 'مش مسموحلك تفتح تذاكر.');
  // ساعات الدعم: الحظر قبل عرض النموذج، والإشعار بيظهر جوه التذكرة
  const hs = hoursState(c);
  if (!hs.open && (c.support_hours?.mode || 'notice') === 'block') {
    return deny(i, `⏰ الدعم مقفول دلوقتي. ${hoursText(hs.sh)}${c.support_hours?.closed_message ? `\n${c.support_hours.closed_message}` : ''}`);
  }
  // نموذج الأسئلة (لو اللوحة فيها أسئلة ولسه متجاوبش عليها)
  const qs = panelQuestions(panel);
  if (qs.length && !preAnswers && typeof i.showModal === 'function' && !i.isModalSubmit?.()) {
    return i.showModal(formModal(panel, panelId, reasonIdx));
  }
  const limit = Math.max(1, Number(panel.limit_per_user) || 1);
  const { rows } = await db.q("SELECT channel_id FROM tickets WHERE guild_id=$1 AND owner_id=$2 AND panel_id=$3 AND status='open'", [gid, i.user.id, panelId]);
  const live = rows.filter((r) => i.guild.channels.cache.has(r.channel_id));
  if (live.length >= limit) return deny(i, `وصلت للحد الأقصى من التذاكر (${limit}). ${live[0] ? `<#${live[0].channel_id}>` : ''}`);
  await i.deferReply({ flags: EPH });
  await ensure();

  const { rows: [n] } = await db.q('INSERT INTO ticket_counters(guild_id,last_number) VALUES($1,(SELECT COALESCE(MAX(number),0)+1 FROM tickets WHERE guild_id=$1)) ON CONFLICT (guild_id) DO UPDATE SET last_number=ticket_counters.last_number+1 RETURNING last_number', [gid]);
  const reason = panel.reasons?.[reasonIdx]?.label || '';
  const vars = { user: `<@${i.user.id}>`, userName: i.user.username, userId: i.user.id, serverName: i.guild.name, count: String(n.last_number).padStart(4, '0'), reason };
  const name = msgs.fill(panel.name_template || '{userName}-{count}', vars).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || `ticket-${n.last_number}`;
  const useThread = panel.mode === 'thread' && panel.thread_channel;
  let ch = null; let kind = 'channel';
  if (useThread) {
    const parent = i.guild.channels.cache.get(panel.thread_channel);
    if (parent?.threads) {
      ch = await parent.threads.create({ name, type: ChannelType.PrivateThread, autoArchiveDuration: 10080, reason: `ticket #${n.last_number}` }).catch(() => null);
      if (ch) {
        kind = 'thread';
        await ch.members.add(i.user.id).catch(() => {});
        // الثريد الخاص: بنضيف أعضاء رتب الدعم فرديًا (بحد أقصى 25) عشان يقدروا يشوفوه
        const staffIds = new Set();
        for (const rid of panel.staff_roles || []) { const role = i.guild.roles.cache.get(rid); role?.members?.forEach((m) => { if (!m.user.bot) staffIds.add(m.id); }); }
        for (const uid of [...staffIds].slice(0, 25)) await ch.members.add(uid).catch(() => {});
      }
    }
  }
  if (!ch) {
    const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
    const overwrites = [
      { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: i.user.id, allow },
      { id: i.client.user.id, allow: [...allow, P.ManageChannels, P.ManageMessages] },
      ...(panel.staff_roles || []).map((id) => ({ id, allow: [...allow, P.ManageMessages] })),
    ];
    ch = await i.guild.channels.create({
      name, type: ChannelType.GuildText, parent: panel.open_category || null, topic: `ticket:${i.user.id}`, permissionOverwrites: overwrites,
    }).catch(() => null);
  }
  if (!ch) return i.editReply({ embeds: [err('معرفتش أعمل الروم — تأكد من صلاحيات البوت (Manage Channels) وإن الكاتيجوري مش ممتلية.')] });
  await db.q('INSERT INTO tickets(guild_id,panel_id,channel_id,owner_id,number,reason,answers,kind,last_activity) VALUES($1,$2,$3,$4,$5,$6,$7,$8,NOW())',
    [gid, panelId, ch.id, i.user.id, n.last_number, reason, preAnswers ? JSON.stringify(preAnswers) : null, kind]);

  // إجابات النموذج = أول إمبد في التذكرة
  if (preAnswers?.length) {
    const ae = embed('', `📝 إجابات نموذج فتح التذكرة #${n.last_number}`).setAuthor({ name: i.user.tag, iconURL: i.user.displayAvatarURL() })
      .addFields(preAnswers.map((x) => ({ name: String(x.q).slice(0, 256), value: String(x.a || '-').slice(0, 1000) })));
    await ch.send({ embeds: [ae] }).catch(() => {});
  }
  const payload = msgs.build(panel.open_msg, vars) || { embeds: [embed('اكتب مشكلتك أو طلبك وفريق الدعم هيرد عليك قريب.', '🎫 تذكرة جديدة')] };
  const mentions = `${i.user}${(panel.staff_roles || []).map((r) => ` <@&${r}>`).join('')}`;
  const notice = !hs.open ? `\n⏰ **تنبيه:** إحنا بره ساعات الدعم دلوقتي (${hoursText(hs.sh)}) — الرد ممكن يتأخر لحد ما الدعم يرجع.` : '';
  await ch.send({ ...payload, content: `${mentions}${payload.content ? `\n${payload.content}` : ''}${notice}`, components: [controls(panel, false)], allowedMentions: { parse: ['users', 'roles'] } });
  await logTicket(i.guild, c, '🎫 تذكرة جديدة', `**التذكرة:** ${ch} #${n.last_number}\n**صاحبها:** ${i.user}${reason ? `\n**السبب:** ${reason}` : ''}`);
  // خاص لصاحب التذكرة عند الفتح
  if (c.dm_open !== false) {
    const dm = msgs.build(c.dm_open_msg, vars) || { embeds: [embed(`فتحت تذكرة جديدة #${n.last_number} في **${i.guild.name}**: ${ch.url}`, '🎫 تذكرتك اتفتحت')] };
    await dmTo(i.client, i.user.id, dm);
  }
  return i.editReply({ embeds: [ok(`تم فتح تذكرتك: ${ch}${!hs.open ? `\n⏰ تنبيه: بره ساعات الدعم (${hoursText(hs.sh)}) — الرد ممكن يتأخر.` : ''}`)] });
}

async function ctx(i) {
  const t = await row(i);
  if (!t) { await deny(i, 'ده مش روم تذكرة.'); return null; }
  const c = await cfg.get(i.guild.id, 'tickets');
  const panel = panelOf(c, t.panel_id);
  return { t, c, panel, staff: isStaff(i.member, panel), owner: t.owner_id === i.user.id };
}

// إغلاق فعلي مشترك بين الإغلاق اليدوي والأوتوماتيك: تحديث + نسخة + لوج + خاص + حالة الروم/الثريد
async function finalizeClose(guild, channel, c, t, actorText) {
  await db.q("UPDATE tickets SET status='closed', closed_at=NOW() WHERE id=$1", [t.id]);
  await sendTranscript(channel, c, t, { dmOwner: true });
  // Wave2/STAFF: إحصائيات الطاقم (إغلاق بيتحسب للمستلم) + رابط نسخة عام (لو السيرفر مفعّله)
  await staffTools.onClose(t).catch(() => {});
  const pub = await staffTools.publishPublicTranscript({
    guild, channel, config: c, ticket: t, buildHtml: () => transcriptHtml(channel, t),
  }).catch((e) => { console.error('[tickets:public-transcript]', e.message); return null; });
  if (pub) {
    const linkText = `🔗 **نسخة عامة (للقراءة فقط):** ${pub.url}${pub.expires_at ? `\n⏳ الرابط صالح لحد <t:${Math.floor(new Date(pub.expires_at).getTime() / 1000)}:F>` : ''}`;
    const target = c.transcript_channel && guild.channels.cache.get(c.transcript_channel);
    if (target) await target.send({ content: linkText, allowedMentions: { parse: [] } }).catch(() => {});
    if (c.dm_transcript_on_close !== false) await dmTo(channel.client, t.owner_id, { content: `🔗 نسخة تذكرتك #${t.number} في **${guild.name}** برابط عام:\n${pub.url}`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  if (c.dm_close !== false) {
    await dmTo(channel.client, t.owner_id, { embeds: [embed(`تذكرتك #${t.number} في **${guild.name}** اتقفلت. ${actorText}`, '🔒 إغلاق التذكرة')] });
  }
  if (isThreadT(t)) {
    await channel.setLocked(true).catch(() => {});
    await channel.setArchived(true).catch(() => {});
  } else {
    await channel.permissionOverwrites.edit(t.owner_id, { SendMessages: false }).catch(() => {});
    const panel = panelOf(c, t.panel_id);
    if (panel?.closed_category) await channel.setParent(panel.closed_category, { lockPermissions: false }).catch(() => {});
  }
  await logTicket(guild, c, '🔒 إغلاق تذكرة', `**التذكرة:** ${channel} #${t.number}\n**أُغلقت:** ${actorText}`);
}

async function close(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff && !x.owner) return deny(i, 'مش مسموحلك تقفل التذكرة دي.');
  if (x.t.status !== 'open') return deny(i, 'التذكرة مقفولة بالفعل.');
  // الإغلاق بياخد وقت (تجهيز نسخة الحوار والنشر) — لازم نأكّد التفاعل الأول قبل الشغل التقيل،
  // وإلا مهلة رد ديسكورد (3 ثواني) بتخلص وزراير «إعادة فتح/حذف» عمرها ما بتوصل للقناة
  await i.deferReply();
  await ensure();
  await finalizeClose(i.guild, i.channel, x.c, x.t, `بواسطة ${i.user}`);
  if (isThreadT(x.t)) {
    const doneT = await i.editReply({ embeds: [embed(`🔒 تم إغلاق التذكرة بواسطة ${i.user} وأرشفتها.`)] });
    await sendRatingRequest(i.guild, i.channel, x.c, x.t).catch(() => {});
    return doneT;
  }
  const done = await i.editReply({ embeds: [embed(`أُغلقت التذكرة بواسطة ${i.user}\n🛡️ **تحكّم فريق الدعم بالتذكرة** — الأزرار بالأسفل`, '🔒 إغلاق التذكرة')], components: [controls(x.panel, true)] });
  await sendRatingRequest(i.guild, i.channel, x.c, x.t).catch(() => {});
  return done;
}
async function reopen(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  await db.q("UPDATE tickets SET status='open', closed_at=NULL, warned_at=NULL, last_activity=NOW(), rating=NULL, rated_at=NULL, rating_asked_at=NULL WHERE id=$1", [x.t.id]);
  await db.q('UPDATE ticket_ratings SET voided=true WHERE ticket_id=$1', [x.t.id]).catch(() => {}); // تقييم القفل اللي فات بيتلغي (voided) مع إعادة الفتح — بيتحفظ في السجل وبيتستبعد من إحصائيات الداشبورد
  if (isThreadT(x.t)) {
    await i.channel.setArchived(false).catch(() => {});
    await i.channel.setLocked(false).catch(() => {});
  } else {
    await i.channel.permissionOverwrites.edit(x.t.owner_id, { SendMessages: true }).catch(() => {});
    if (x.panel?.open_category) await i.channel.setParent(x.panel.open_category, { lockPermissions: false }).catch(() => {});
  }
  return i.reply({ embeds: [ok(`تمت إعادة فتح التذكرة بواسطة ${i.user}`)] });
}
async function del(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  if (x.t.status !== 'closed') return deny(i, 'الحذف لتذكرة مقفولة بس — اقفلها الأول.');
  // بوابة التقييم: الروم ما يتمسحش غير لو صاحب التذكرة قيّم — أو عدى 24 ساعة على القفل من غير تقييم
  // (لو خدمة «تقييم التذاكر» مقفولة من الداشبورد مفيش بوابة أصلًا — مفيش طلب بيتبعت فمفيش انتظار)
  if (!x.t.rating && await ratingOn(i.guild.id)) {
    const closedMs = x.t.closed_at ? Date.now() - new Date(x.t.closed_at).getTime() : Infinity;
    if (closedMs < 24 * 36e5) {
      // الرد الأول قبل أي إرسال — طلب التقييم شغل تقيل ممكن يعدّي مهلة رد ديسكورد (3 ثواني)
      const r = deny(i, 'الحذف مقفول لحد ما صاحب التذكرة يقيّم الدعم — طلب التقييم اتبعتله عند قفل التذكرة. (بيفتح تلقائيًا بعد 24 ساعة من القفل لو ما قيّمش.)');
      await sendRatingRequest(i.guild, i.channel, x.c, x.t).catch(() => {});
      return r;
    }
  }
  await i.deferReply(); // نفس سبب الإغلاق: تجهيز النسخة بياخد وقت ولازم التفاعل يتأكد الأول
  await sendTranscript(i.channel, x.c, x.t);
  await logTicket(i.guild, x.c, '🗑️ حذف تذكرة', `**التذكرة:** #${x.t.number}\n**حُذفت بواسطة:** ${i.user}`);
  await db.q("UPDATE tickets SET status='deleted' WHERE id=$1", [x.t.id]);
  await i.editReply({ embeds: [embed('🗑️ هيتم حذف التذكرة بعد 5 ثواني...')] });
  setTimeout(() => i.channel.delete().catch(() => {}), 5000);
}
async function transcriptBtn(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  await i.deferReply();
  const format = x.c.transcript_format || 'both';
  const files = [];
  if (format !== 'html') files.push(new AttachmentBuilder(await transcript(i.channel), { name: `ticket-${x.t.number}.txt` }));
  if (format !== 'txt') { const h = await transcriptHtml(i.channel, x.t).catch(() => null); if (h) files.push(new AttachmentBuilder(h, { name: `ticket-${x.t.number}.html` })); }
  if (!files.length) return i.editReply({ embeds: [err('معرفتش أجهّز نسخة الحوار.')] });
  return i.editReply({ embeds: [embed(`**التذكرة:** #${x.t.number}\n**طُلبت بواسطة:** ${i.user}`, '📄 نسخة حوار التذكرة')], files });
}
// ===== تقييم التذكرة: الحذف مقفول لحد ما صاحب التذكرة يقيّم (أو تعدي 24 ساعة من القفل) =====
const ratingRow = (t) => new ActionRowBuilder().addComponents(
  ...[1, 2, 3, 4, 5].map((n) => new ButtonBuilder().setCustomId(`tkrt:${t.id}:${n}`).setEmoji('⭐').setLabel(String(n)).setStyle(ButtonStyle.Secondary)));

// خدمة «تقييم التذاكر» في الداشبورد (ticketrating) هي مفتاح التشغيل: مقفولة = مفيش طلبات ولا بوابة حذف
async function ratingOn(gid) {
  const rc = await cfg.get(gid, 'ticketrating').catch(() => null);
  return !rc || rc.enabled !== false;
}

async function sendRatingRequest(guild, channel, c, t, { dm = true } = {}) {
  if (t.rating_asked_at) return; // طلب التقييم بيتبعت مرة واحدة بس مهما اتكرر ضغط الحذف
  if (!(await ratingOn(guild.id))) return; // الخدمة مقفولة من الداشبورد
  await db.q('UPDATE tickets SET rating_asked_at=NOW() WHERE id=$1', [t.id]).catch(() => {});
  const e = embed(`تذكرتك #${t.number} اتقفلت. قيّم تجربة الدعم من 1 لـ 5 نجوم — تقييمك بيساعدنا نحسّن الخدمة، وروم التذكرة مش هيتمسح غير بعد التقييم.`, '⭐ قيّم تجربة الدعم');
  if (channel && !isThreadT(t)) await channel.send({ content: `<@${t.owner_id}>`, embeds: [e], components: [ratingRow(t)], allowedMentions: { parse: ['users'] } }).catch(() => {});
  if (dm && c.dm_close !== false) await dmTo(channel?.client || guild.client, t.owner_id, { embeds: [e], components: [ratingRow(t)] });
}

async function rate(i) {
  const tid = Number(i.customId.split(':')[1]); const n = Number(i.customId.split(':')[2]);
  if (!tid || !(n >= 1 && n <= 5)) return;
  await ensure();
  const { rows: [t] } = await db.q('SELECT * FROM tickets WHERE id=$1', [tid]);
  if (!t) return i.reply({ embeds: [err('التذكرة دي مش موجودة.')], flags: EPH }).catch(() => {});
  if (t.owner_id !== i.user.id) return i.reply({ embeds: [err('صاحب التذكرة بس هو اللي يقدر يقيّمها.')], flags: EPH }).catch(() => {});
  if (t.rating) {
    return i.update({ embeds: [embed(`قيّمت الدعم بـ ${'⭐'.repeat(t.rating)} (${t.rating}/5) — شكرًا!`, '⭐ تقييمك متسجل')], components: [] }).catch(() => {});
  }
  await db.q('UPDATE tickets SET rating=$2, rated_at=NOW() WHERE id=$1', [tid, n]);
  // توحيد النظام: نفس التقييم بينزل في ticket_ratings عشان يظهر في إحصائيات الداشبورد زي ما هو متعود
  await db.q(`INSERT INTO ticket_ratings(ticket_id, guild_id, user_id, claimed_by, number, stars, rated_at)
    VALUES($1,$2,$3,$4,$5,$6,now()) ON CONFLICT (ticket_id) DO UPDATE SET stars=EXCLUDED.stars, rated_at=now(), claimed_by=EXCLUDED.claimed_by, voided=false`,
  [tid, t.guild_id, t.owner_id, t.claimed_by, t.number, n]).catch(() => {});
  await i.update({ embeds: [embed(`شكرًا لتقييمك! قيّمت الدعم بـ ${'⭐'.repeat(n)} (${n}/5)`, '⭐ تم استلام تقييمك')], components: [] }).catch(() => {});
  if (t.claimed_by) await staffTools.onRate({ ...t, rating: n }).catch(() => {});
  const guild = i.guild || i.client.guilds.cache.get(t.guild_id);
  if (guild) {
    const c = await cfg.get(t.guild_id, 'tickets').catch(() => null);
    if (c) await logTicket(guild, c, '⭐ تقييم تذكرة', `**التذكرة:** #${t.number}\n**التقييم:** ${'⭐'.repeat(n)} (${n}/5)\n**صاحب التذكرة:** <@${t.owner_id}>${t.claimed_by ? `\n**الدعم:** <@${t.claimed_by}>` : ''}`);
  }
}

async function claim(i, release = false) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  if (release) {
    await db.q('UPDATE tickets SET claimed_by=NULL WHERE id=$1', [x.t.id]);
    return i.reply({ embeds: [ok(`${i.user} ترك مسؤولية التذكرة`)] });
  }
  if (x.t.claimed_by && x.t.claimed_by !== i.user.id) return deny(i, `التذكرة مستلمة بالفعل بواسطة <@${x.t.claimed_by}>`);
  const wasClaimedByMe = x.t.claimed_by === i.user.id;
  await db.q('UPDATE tickets SET claimed_by=$2 WHERE id=$1', [x.t.id, i.user.id]);
  if (!wasClaimedByMe) await staffTools.onClaim(i.guild.id, i.user.id).catch(() => {}); // Wave2/STAFF: عدّاد «مستلمة»
  // استلام أعمق: نقل لكاتيجوري «قيد المعالجة» لو مضبوطة (قنوات بس — الثريد ملهوش كاتيجوري)
  const proc = x.panel?.processing_category || x.c.processing_category;
  if (proc && !isThreadT(x.t)) await i.channel.setParent(proc, { lockPermissions: false }).catch(() => {});
  return i.reply({ embeds: [ok(`🙋 ${i.user} استلم التذكرة${proc && !isThreadT(x.t) ? ' واتنقلت لقيد المعالجة' : ''}`)] });
}
async function addUser(i, userId, remove = false) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff && !(x.owner && !remove)) return deny(i, 'مش مسموحلك.');
  if (isThreadT(x.t)) {
    if (remove) await i.channel.members.remove(userId).catch(() => {});
    else await i.channel.members.add(userId).catch(() => {});
  } else if (remove) await i.channel.permissionOverwrites.delete(userId).catch(() => {});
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

// ===== نقل / تصعيد التذكرة بين اللوحات =====
async function transferMenu(i) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  const others = (x.c.panels || []).filter((p) => p.id !== x.t.panel_id);
  if (!others.length) return deny(i, 'مفيش لوحات تانية تنقل ليها.');
  const menu = new StringSelectMenuBuilder().setCustomId('tktp').setPlaceholder('اختار اللوحة الهدف للنقل / التصعيد')
    .addOptions(others.slice(0, 25).map((p) => ({ label: String(p.title || p.name || p.id).slice(0, 100), value: String(p.id), description: String(p.id).slice(0, 100) })));
  return i.reply({ embeds: [embed('اختار اللوحة اللي التذكرة هتتنقل ليها — الروم هيتنقل لكاتيجوري اللوحة الجديدة وصلاحيات الدعم هتتحدث.', '🔁 نقل / تصعيد التذكرة')], components: [new ActionRowBuilder().addComponents(menu)], flags: EPH });
}

async function transfer(i, targetPanelId) {
  const x = await ctx(i); if (!x) return;
  if (!x.staff) return deny(i, 'للدعم الفني بس.');
  const target = panelOf(x.c, targetPanelId);
  if (!target || target.id === x.t.panel_id) return deny(i, 'اللوحة الهدف مش صالحة.');
  await db.q('UPDATE tickets SET panel_id=$2 WHERE id=$1', [x.t.id, target.id]);
  if (!isThreadT(x.t)) {
    const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
    for (const rid of x.panel?.staff_roles || []) if (!(target.staff_roles || []).includes(rid)) await i.channel.permissionOverwrites.delete(rid).catch(() => {});
    for (const rid of target.staff_roles || []) await i.channel.permissionOverwrites.edit(rid, { allow: [...allow, P.ManageMessages] }).catch(() => {});
    if (target.open_category) await i.channel.setParent(target.open_category, { lockPermissions: false }).catch(() => {});
  }
  await i.channel.send({ embeds: [embed(`🔁 التذكرة اتنقلت من لوحة «${x.panel?.title || x.panel?.name || x.t.panel_id}» للوحة «${target.title || target.name || target.id}» بواسطة ${i.user}`)] }).catch(() => {});
  await logTicket(i.guild, x.c, '🔁 نقل تذكرة', `**التذكرة:** ${i.channel} #${x.t.number}\n**من لوحة:** ${x.t.panel_id}\n**إلى لوحة:** ${target.id}\n**بواسطة:** ${i.user}`);
  const done = { embeds: [ok(`تم نقل التذكرة للوحة «${target.title || target.name || target.id}»`)], components: [] };
  if (i.isStringSelectMenu?.()) return i.update(done);
  return i.reply({ ...done, flags: EPH });
}

// ===== الإغلاق الأوتوماتيك عند الخمول =====
async function touch(channelId) {
  await ensure().catch(() => {});
  await db.q("UPDATE tickets SET last_activity=NOW(), warned_at=NULL WHERE channel_id=$1 AND status='open'", [channelId]).catch(() => {});
}

async function sweep(client) {
  await ensure();
  const { rows } = await db.q("SELECT * FROM tickets WHERE status='open'");
  for (const t of rows) {
    try {
      const guild = client.guilds.cache.get(t.guild_id);
      const channel = guild?.channels.cache.get(t.channel_id);
      if (!guild || !channel) continue;
      const c = await cfg.get(t.guild_id, 'tickets');
      const panel = panelOf(c, t.panel_id);
      const hours = Number(panel?.auto_close_hours ?? c.auto_close_hours) || 0;
      if (!hours) continue;
      const warnMin = Number(panel?.auto_close_warn_minutes ?? c.auto_close_warn_minutes ?? 60) || 0;
      const last = new Date(t.last_activity || t.created_at).getTime();
      const idleMs = Date.now() - last;
      const limitMs = hours * 36e5;
      if (idleMs >= limitMs && t.warned_at) {
        await channel.send({ embeds: [embed(`⏰ التذكرة اتقفلت أوتوماتيك لعدم وجود نشاط من ${hours} ساعة. لو لسه محتاج مساعدة افتح تذكرة جديدة.`, '🔒 إغلاق تلقائي')] }).catch(() => {});
        await finalizeClose(guild, channel, c, t, 'تلقائيًا (خمول)');
      } else if (idleMs >= limitMs - warnMin * 6e4 && !t.warned_at) {
        await db.q('UPDATE tickets SET warned_at=NOW() WHERE id=$1', [t.id]);
        await channel.send({ embeds: [embed(`⚠️ **تنبيه:** التذكرة دي هتتقفل تلقائيًا بعد **${warnMin} دقيقة** لو مفيش أي نشاط. رد بأي رسالة عشان تفضل مفتوحة.`, '⏰ التذكرة خاملة')] }).catch(() => {});
      }
    } catch (e) { console.error('[tickets:sweep]', e.message); }
  }
}

const addModal = () => new ModalBuilder().setCustomId('tka_submit').setTitle('إضافة عضو للتذكرة').addComponents(
  new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('uid').setLabel('ID العضو').setStyle(TextInputStyle.Short).setRequired(true)));

module.exports = { open, close, reopen, del, transcriptBtn, rate, claim, addUser, rename, notify, addModal, isStaff, submitForm, transferMenu, transfer, sweep, touch, finalizeClose };
module.exports._test = { panelQuestions, hoursState, hoursText, escHtml, formModal, fetchAllMessages };
