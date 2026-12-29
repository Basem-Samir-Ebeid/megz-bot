// أحداث Apollo-style: /event create|list|cancel|end + أزرار RSVP وتقارير حية.
// مقفولة افتراضيًا (events.enabled=false). الأزرار بتتوصل في buttons.js (شوف INTEGRATION.md).
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ChannelType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const core = require('../eventsCore');
const { parseEventTime, DEFAULT_TZ } = require('../timeParse');
const { embed, ok, err, EPH } = require('../utils');

let ready = null;
const init = () => { if (!ready) ready = core.initDb(db.q).catch((e) => { ready = null; throw e; }); return ready; };

async function active(gid) {
  const c = await cfg.get(gid, 'events');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'events').catch(() => true))) return null;
  return c;
}
const isHost = (i, ev) => i.user.id === ev.host_id
  || i.member.permissions.has(P.ManageEvents) || i.member.permissions.has(P.ManageGuild)
  || (Array.isArray(i._hostRoles) && i._hostRoles.some((r) => i.member.roles.cache.has(r)));

function rowFor(id, closed = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`ev:rsvp:going:${id}`).setLabel('حاضر').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(closed),
    new ButtonBuilder().setCustomId(`ev:rsvp:maybe:${id}`).setLabel('ربما').setEmoji('🤔').setStyle(ButtonStyle.Secondary).setDisabled(closed),
    new ButtonBuilder().setCustomId(`ev:rsvp:no:${id}`).setLabel('مش جاي').setEmoji('❌').setStyle(ButtonStyle.Danger).setDisabled(closed),
    new ButtonBuilder().setCustomId(`ev:leave:${id}`).setLabel('شيل اسمي').setStyle(ButtonStyle.Secondary).setDisabled(closed),
  );
}
function hostRowFor(id) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`ev:end:${id}`).setLabel('إنهاء الحدث').setEmoji('🏁').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`ev:cancel:${id}`).setLabel('إلغاء الحدث').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
  );
}
function toEmbed(data) {
  return new EmbedBuilder().setColor(0x7c5cff).setTitle(data.title).setDescription(data.description)
    .addFields(data.fields).setFooter({ text: data.footer });
}
async function refreshMessage(client, ev) {
  if (!ev.message_id || !ev.channel_id) return;
  const ch = client.channels.cache.get(ev.channel_id);
  const msg = ch ? await ch.messages.fetch(ev.message_id).catch(() => null) : null;
  if (!msg) return;
  const lists = await core.getLists(db.q, ev.id);
  await msg.edit({ embeds: [toEmbed(core.embedData(ev, lists))], components: ev.status === 'open' ? [rowFor(ev.id), hostRowFor(ev.id)] : [rowFor(ev.id, true)] }).catch(() => {});
}

async function command(i) {
  const c = await active(i.guild.id);
  if (!c) return i.reply({ embeds: [err('الأحداث مش مفعّلة في السيرفر ده.')], flags: EPH });
  await init();
  const sub = i.options.getSubcommand();

  if (sub === 'create') {
    const title = i.options.getString('العنوان', true).slice(0, 100);
    const whenRaw = i.options.getString('الوقت', true);
    const startsMs = parseEventTime(whenRaw, Date.now(), DEFAULT_TZ);
    if (!startsMs) return i.reply({ embeds: [err('مفهمتش الوقت. جرّب: `2h` أو `غدًا 8م` أو `2026-12-10 20:00`.')], flags: EPH });
    if (startsMs < Date.now() + 30000) return i.reply({ embeds: [err('الوقت ده عدّى خلاص — اختار وقت في المستقبل.')], flags: EPH });
    const ch = i.options.getChannel('الروم') || i.channel;
    const capacity = Math.max(0, Math.min(1000, i.options.getInteger('السعة') || Number(c.default_capacity) || 0));
    const recurring = i.options.getBoolean('متكرر') ? 'weekly' : null;
    const reminder = Math.max(0, Math.min(1440, i.options.getInteger('تذكير_قبل') ?? Number(c.default_reminder_minutes ?? 30)));
    const desc = (i.options.getString('الوصف') || '').slice(0, 1000);
    const { rows: [ev] } = await db.q(
      `INSERT INTO events(guild_id,channel_id,host_id,title,description,starts_at,capacity,recurring,reminder_minutes)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [i.guild.id, ch.id, i.user.id, title, desc, new Date(startsMs), capacity, recurring, reminder]);
    const data = core.embedData(ev, { going: [], maybe: [], no: [], waitlist: [] });
    const msg = await ch.send({ embeds: [toEmbed(data)], components: [rowFor(ev.id), hostRowFor(ev.id)] });
    await db.q('UPDATE events SET message_id=$1 WHERE id=$2', [msg.id, ev.id]);
    // events.announcement_channel: إعلان في روم الإعلانات لو مضبوط ومختلف عن روم الحدث
    if (c.announcement_channel && String(c.announcement_channel) !== String(ch.id)) {
      const ann = i.guild.channels.cache.get(String(c.announcement_channel))
        || await i.guild.channels.fetch(String(c.announcement_channel)).catch(() => null);
      if (ann?.isTextBased?.()) {
        await ann.send({ embeds: [toEmbed(data)], content: `📅 حدث جديد في ${ch} — سجّل حضورك من رسالة الحدث: ${msg.url}` }).catch(() => {});
      }
    }
    return i.reply({ embeds: [ok(`اتعمل الحدث **${title}** في ${ch} — اضغط حاضر/ربما/مش جاي من رسالة الحدث.`)], flags: EPH });
  }

  if (sub === 'list') {
    const { rows } = await db.q(
      "SELECT * FROM events WHERE guild_id=$1 AND status='open' AND starts_at > NOW() - INTERVAL '3 hours' ORDER BY starts_at LIMIT 15", [i.guild.id]);
    if (!rows.length) return i.reply({ embeds: [embed('مفيش أحداث جاية.')], flags: EPH });
    const lines = [];
    for (const ev of rows) {
      const lists = await core.getLists(db.q, ev.id);
      lines.push(`**#${ev.id} ${ev.title}** · <t:${Math.floor(new Date(ev.starts_at).getTime() / 1000)}:R> · ✅ ${lists.going.length}${Number(ev.capacity) > 0 ? `/${ev.capacity}` : ''} 🤔 ${lists.maybe.length}${ev.recurring ? ' 🔁' : ''}`);
    }
    return i.reply({ embeds: [embed(lines.join('\n'), '📅 الأحداث الجاية')], flags: EPH });
  }

  // cancel | end
  const id = i.options.getInteger('الرقم', true);
  const ev = await core.getEvent(db.q, id);
  if (!ev || ev.guild_id !== i.guild.id) return i.reply({ embeds: [err('مفيش حدث بالرقم ده هنا.')], flags: EPH });
  i._hostRoles = c.host_roles || [];
  if (!isHost(i, ev)) return i.reply({ embeds: [err('إنهاء/إلغاء الحدث للمضيف أو الإدارة بس.')], flags: EPH });
  if (ev.status !== 'open') return i.reply({ embeds: [err('الحدث ده اتقفل خلاص.')], flags: EPH });
  const status = sub === 'cancel' ? 'cancelled' : 'ended';
  await db.q('UPDATE events SET status=$1 WHERE id=$2', [status, id]);
  await refreshMessage(i.client, { ...ev, status });
  return i.reply({ embeds: [ok(sub === 'cancel' ? 'اتلغى الحدث 🗑️' : 'انتهى الحدث 🏁')], flags: EPH });
}

// ===== الأزرار: ev:rsvp:<status>:<id> | ev:leave:<id> | ev:end:<id> | ev:cancel:<id> =====
async function evButton(i) {
  const c = await active(i.guild.id);
  if (!c) return i.reply({ embeds: [err('الأحداث مش مفعّلة.')], flags: EPH });
  await init();
  const [, action, a, b] = i.customId.split(':');
  const id = Number(action === 'rsvp' ? b : a);
  const ev = await core.getEvent(db.q, id);
  if (!ev || ev.guild_id !== i.guild.id) return i.reply({ embeds: [err('الحدث ده مش موجود.')], flags: EPH });

  if (action === 'end' || action === 'cancel') {
    i._hostRoles = c.host_roles || [];
    if (!isHost(i, ev)) return i.reply({ embeds: [err('للمضيف أو الإدارة بس.')], flags: EPH });
    if (ev.status !== 'open') return i.reply({ embeds: [err('الحدث اتقفل خلاص.')], flags: EPH });
    const status = action === 'cancel' ? 'cancelled' : 'ended';
    await db.q('UPDATE events SET status=$1 WHERE id=$2', [status, id]);
    await refreshMessage(i.client, { ...ev, status });
    return i.reply({ embeds: [ok(action === 'cancel' ? 'اتلغى الحدث 🗑️' : 'انتهى الحدث 🏁')], flags: EPH });
  }

  if (ev.status !== 'open') return i.reply({ embeds: [err('الحدث ده اتقفل، مفيش RSVP تاني.')], flags: EPH });
  const status = action === 'leave' ? 'leave' : a;
  if (!['going', 'maybe', 'no', 'leave'].includes(status)) return;
  const r = await core.setRsvp(db.q, id, i.user.id, status);
  if (!r || r.closed) return i.reply({ embeds: [err('الحدث ده اتقفل.')], flags: EPH });
  await refreshMessage(i.client, ev);
  // تنبيه اللي اترقّى من الانتظار
  for (const uid of r.promoted) {
    if (uid === i.user.id) continue;
    const u = await i.client.users.fetch(uid).catch(() => null);
    if (u) u.send(`🎉 مكان فضي في حدث **${ev.title}** واترقّيت من قائمة الانتظار لـ ✅ حاضر!`).catch(() => {});
  }
  const note = status === 'leave' ? 'شيلت اسمك من الحدث.'
    : r.userStatus === 'waitlist' ? 'الحدث مليان — اتحطيت في ⏳ قائمة الانتظار، ولو مكان فضي هتترقى تلقائيًا.'
      : { going: 'تمام، سجّلتك ✅ حاضر.', maybe: 'تمام، سجّلتك 🤔 ربما.', no: 'تمام، سجّلتك ❌ مش جاي.' }[r.userStatus];
  return i.reply({ embeds: [embed(note)], flags: EPH });
}

module.exports = {
  category: '📅 الأحداث',
  data: new B().setName('event').setDescription('أحداث وRSVP').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('create').setDescription('اعمل حدث جديد')
      .addStringOption((o) => o.setName('العنوان').setDescription('عنوان الحدث').setRequired(true).setMaxLength(100))
      .addStringOption((o) => o.setName('الوقت').setDescription('إمتى؟ 2h أو غدًا 8م أو 2026-12-10 20:00').setRequired(true))
      .addStringOption((o) => o.setName('الوصف').setDescription('تفاصيل الحدث').setMaxLength(1000))
      .addChannelOption((o) => o.setName('الروم').setDescription('روم الإعلان (افتراضي: الروم الحالي)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addIntegerOption((o) => o.setName('السعة').setDescription('أقصى عدد حاضرين (0 = بلا حدود)').setMinValue(0).setMaxValue(1000))
      .addBooleanOption((o) => o.setName('متكرر').setDescription('بيتكرر أسبوعيًا؟'))
      .addIntegerOption((o) => o.setName('تذكير_قبل').setDescription('تذكير الحاضرين قبل البدء بكام دقيقة').setMinValue(0).setMaxValue(1440)))
    .addSubcommand((s) => s.setName('list').setDescription('الأحداث الجاية'))
    .addSubcommand((s) => s.setName('cancel').setDescription('إلغاء حدث (للمضيف/الإدارة)').addIntegerOption((o) => o.setName('الرقم').setDescription('رقم الحدث').setRequired(true)))
    .addSubcommand((s) => s.setName('end').setDescription('إنهاء حدث (للمضيف/الإدارة)').addIntegerOption((o) => o.setName('الرقم').setDescription('رقم الحدث').setRequired(true))),
  execute: command,
  buttons: { ev: evButton },
};
