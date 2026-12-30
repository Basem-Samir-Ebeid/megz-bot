// رسائل الإدارة الرسمية: الإدارة تبعت رسالة رسمية لعضو في الخاص (من أمر /staffdm أو من الداشبورد)،
// العضو يرد من زرار أو بكتابة رد في الخاص خلال المدة، والرد يوصل لروم الإدارة بأزرار (رد / تمديد / إغلاق / سجل).
// مقفولة افتراضيًا (enabled=false). Official staff DMs with a reply window.
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits: P, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');

const EPH = 64;
const BLURPLE = 0x5865f2, GREEN = 0x23a559, AMBER = 0xf0b232, GREY = 0x80848e, RED = 0xed4245;
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS staffdm_threads (id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT, staff_id TEXT, staff_name TEXT,
        subject TEXT, display_name TEXT, hours INTEGER DEFAULT 48, status TEXT DEFAULT 'waiting', dm_channel_id TEXT, dm_message_id TEXT,
        created_at TIMESTAMPTZ DEFAULT now(), expires_at TIMESTAMPTZ, last_reply_at TIMESTAMPTZ, source TEXT DEFAULT 'command')`);
      await db.q(`CREATE TABLE IF NOT EXISTS staffdm_msgs (id SERIAL PRIMARY KEY, thread_id INTEGER, dir TEXT, author_id TEXT, author_name TEXT, content TEXT, at TIMESTAMPTZ DEFAULT now())`);
      await db.q("CREATE INDEX IF NOT EXISTS staffdm_user ON staffdm_threads (user_id) WHERE status IN ('waiting','replied')");
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const clip = (s, n) => String(s || '').slice(0, n);
const unix = (d) => Math.floor(new Date(d).getTime() / 1000);
const btn = (id, label, style, dis = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(dis);
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const sid = (t) => 'S-' + t.id;
const live = (t) => (t.status === 'waiting' || t.status === 'replied') && new Date(t.expires_at) > new Date();

async function conf(gid) {
  const c = await cfg.get(gid, 'staffdm');
  if (!c || !c.enabled || !c.staff_channel) return null;
  if (!(await access.ok(gid, 'staffdm').catch(() => true))) return null;
  return c;
}
async function isStaff(member, c) {
  return !!member && (member.permissions.has(P.ManageMessages) || member.permissions.has(P.Administrator) || (c?.staff_role && member.roles.cache.has(c.staff_role)));
}

// الخط الزمني: اتبعتت / مستني / اتقفلت
function timeline(st) {
  const a = '🟢 اتبعتت · Sent';
  if (st === 'waiting') return `${a}  ▬  🟡 مستني ردك · Awaiting your reply  ▬  ⚪ اتقفلت · Closed`;
  if (st === 'replied') return `${a}  ▬  🟢 وصل ردك · Reply received  ▬  ⚪ اتقفلت · Closed`;
  return `${a}  ▬  ⚫ ${st === 'expired' ? 'انتهت المدة · Expired' : 'اتقفلت · Closed'}`;
}
const ftr = (t) => ({ text: `رسالة رسمية من إدارة السيرفر | Official message from the server staff · ${sid(t)}` });

function dmEmbed(t, g, kind) {
  const name = clip(t.display_name, 60) || 'فريق الإدارة';
  const closed = t.status === 'closed' || t.status === 'expired';
  const title = kind === 'reply' ? 'رد من الإدارة | Reply from staff' : (t.subject ? `موضوع: ${clip(t.subject, 200)}` : 'رسالة من الإدارة | Message from staff');
  return {
    author: { name: `${g.name} · OFFICIAL STAFF MESSAGE`, icon_url: g.iconURL?.() || undefined },
    title, description: clip(t.body, 3500), color: closed ? GREY : BLURPLE,
    thumbnail: g.iconURL?.() ? { url: g.iconURL() } : undefined,
    fields: [
      { name: 'من | From', value: `${name} · ${g.name}`, inline: true },
      { name: 'الرد متاح حتى | Reply until', value: closed ? 'انتهى / Ended' : `<t:${unix(t.expires_at)}:R> (<t:${unix(t.expires_at)}:f>)`, inline: true },
      { name: 'الحالة | Status', value: timeline(t.status), inline: false },
    ],
    footer: ftr(t),
  };
}
const userButtons = (t, dis = false) => [row(btn('stfU:' + t.id, 'رد على الإدارة | Reply', ButtonStyle.Primary, dis), btn('stfN:' + t.id, 'تم، مفيش رد | No reply needed', ButtonStyle.Secondary, dis))];

async function addMsg(tid, dir, aid, aname, content) {
  await db.q('INSERT INTO staffdm_msgs (thread_id, dir, author_id, author_name, content) VALUES ($1,$2,$3,$4,$5)', [tid, dir, aid, aname, clip(content, 4000)]);
}
async function getT(id) { await init(); return (await db.q('SELECT * FROM staffdm_threads WHERE id=$1', [id])).rows[0]; }

// ---------- إرسال رسمية جديدة ----------
async function sendStaffDM(client, { guild, user, staffUser, subject, message, hours, display, source }) {
  await init();
  const c = await conf(guild.id);
  if (!c) return { ok: false, error: 'الخدمة مقفولة أو روم الإدارة مش متحدد. | Service is off or staff channel is not set.' };
  if (user.bot) return { ok: false, error: 'مينفعش تبعت لبوت. | Cannot DM a bot.' };
  const hrs = Math.min(720, Math.max(1, Number(hours) || Number(c.default_hours) || 48));
  const dn = clip(display, 60) || clip(c.display_name, 60) || 'فريق الإدارة';
  const ins = await db.q(`INSERT INTO staffdm_threads (guild_id,user_id,user_name,staff_id,staff_name,subject,display_name,hours,status,expires_at,source)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'waiting', now() + make_interval(hours => $8::int), $9) RETURNING *`,
  [guild.id, user.id, user.username, staffUser.id, staffUser.username, clip(subject, 200) || null, dn, hrs, source || 'command']);
  const t = ins.rows[0]; t.body = clip(message, 3500);
  let m;
  try { m = await user.send({ embeds: [dmEmbed(t, guild)], components: userButtons(t) }); } catch { m = null; }
  if (!m) {
    await db.q("UPDATE staffdm_threads SET status='failed' WHERE id=$1", [t.id]);
    return { ok: false, error: 'الخاص مقفول عند العضو. | The member has DMs closed.', thread: t };
  }
  await db.q('UPDATE staffdm_threads SET dm_channel_id=$2, dm_message_id=$3 WHERE id=$1', [t.id, m.channelId, m.id]);
  await addMsg(t.id, 'out', staffUser.id, staffUser.username, message);
  const ch = await guild.channels.fetch(c.staff_channel).catch(() => null);
  if (ch) await ch.send({ embeds: [{ title: `📤 رسالة رسمية ${sid(t)}`, color: BLURPLE, description: `<@${staffUser.id}> بعت لـ <@${user.id}> (${user.username})${t.subject ? `\nالموضوع: ${clip(t.subject, 100)}` : ''}\n>>> ${clip(message, 900)}`, footer: { text: `الرد متاح لحد ${hrs} ساعة` }, timestamp: new Date().toISOString() }], allowedMentions: { parse: [] } }).catch(() => {});
  return { ok: true, thread: t };
}

// ---------- رد العضو -> روم الإدارة ----------
const staffRow = (t, dis = false) => row(
  btn('stfR:' + t.id, 'رد | Reply', ButtonStyle.Primary, dis),
  btn('stfE:' + t.id, 'تمديد 48 ساعة', ButtonStyle.Secondary, dis),
  btn('stfC:' + t.id, 'إغلاق + نسخة', ButtonStyle.Secondary, dis),
  btn('stfL:' + t.id, 'سجل العضو', ButtonStyle.Secondary));

async function relayToStaff(client, t, user, text, files) {
  const c = await conf(t.guild_id); if (!c) return false;
  const g = client.guilds.cache.get(t.guild_id); const ch = g && await g.channels.fetch(c.staff_channel).catch(() => null);
  if (!ch) return false;
  const body = clip(text, 1800) + (files.length ? '\n' + files.join('\n') : '');
  await addMsg(t.id, 'in', user.id, user.username, body);
  await db.q("UPDATE staffdm_threads SET status='replied', last_reply_at=now() WHERE id=$1", [t.id]);
  const secs = Math.max(1, Math.round((Date.now() - new Date(t.created_at).getTime()) / 1000));
  const took = secs < 3600 ? `${Math.max(1, Math.round(secs / 60))} دقيقة` : `${Math.round(secs / 3600)} ساعة`;
  const left = Math.max(0, Math.round((new Date(t.expires_at) - Date.now()) / 36e5));
  await ch.send({
    content: c.staff_role ? `<@&${c.staff_role}>` : undefined,
    embeds: [{
      title: `رد على #${sid(t)}`, color: GREEN, description: '>>> ' + (body.trim() || '(فاضي)'),
      fields: [
        { name: 'أرسلها', value: `<@${t.staff_id}> (${t.staff_name || ''})`, inline: true },
        { name: 'رد بعد', value: took, inline: true },
        { name: 'باقي', value: `${left} ساعة`, inline: true },
      ],
      footer: { text: `${user.username} · ID ${user.id}` }, author: { name: user.username, icon_url: user.displayAvatarURL?.() },
    }],
    components: [staffRow(t)], allowedMentions: { roles: c.staff_role ? [c.staff_role] : [], users: [] },
  });
  // تحديث رسالة الخاص: الحالة "وصل ردك"
  const dm = await client.channels.fetch(t.dm_channel_id).catch(() => null);
  const dmm = dm && await dm.messages.fetch(t.dm_message_id).catch(() => null);
  if (dmm) { const nt = { ...t, status: 'replied', body: dmm.embeds[0]?.description || '' }; await dmm.edit({ embeds: [dmEmbed(nt, g)], components: userButtons(nt) }).catch(() => {}); }
  return true;
}

async function findLive(uid) {
  await init();
  const r = await db.q("SELECT * FROM staffdm_threads WHERE user_id=$1 AND status IN ('waiting','replied') AND expires_at > now() ORDER BY id DESC LIMIT 1", [uid]);
  return r.rows[0] || null;
}

// رد مكتوب في الخاص
async function onDM(m) {
  if (m.guild || m.author.bot) return;
  const t = await findLive(m.author.id); if (!t) return;
  const files = [...m.attachments.values()].slice(0, 5).map((a) => a.url);
  if (!m.content.trim() && !files.length) return;
  const ok = await relayToStaff(m.client, t, m.author, m.content, files);
  if (ok) await m.react('📨').catch(() => {});
}

// ---------- التفاعلات ----------
const T = (id, label, ph, max = 1500) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(max).setPlaceholder(ph));

async function disableDm(client, t, status) {
  const g = client.guilds.cache.get(t.guild_id);
  const dm = t.dm_channel_id && await client.channels.fetch(t.dm_channel_id).catch(() => null);
  const dmm = dm && await dm.messages.fetch(t.dm_message_id).catch(() => null);
  if (dmm && g) { const nt = { ...t, status, body: dmm.embeds[0]?.description || '' }; await dmm.edit({ embeds: [dmEmbed(nt, g)], components: userButtons(nt, true) }).catch(() => {}); }
}

async function transcript(tid) {
  const { rows } = await db.q('SELECT * FROM staffdm_msgs WHERE thread_id=$1 ORDER BY id', [tid]);
  return rows.map((r) => `[${new Date(r.at).toISOString()}] ${r.dir === 'out' ? 'STAFF' : 'MEMBER'} ${r.author_name || r.author_id}: ${r.content}`).join('\n') || '(فاضية)';
}

async function closeThread(client, t, byName, status = 'closed') {
  await db.q('UPDATE staffdm_threads SET status=$2 WHERE id=$1', [t.id, status]);
  await disableDm(client, t, status);
}

async function onInteraction(i) {
  try {
    const id = i.customId || ''; if (!id.startsWith('stf')) return;
    const [kind, tid] = id.split(':');
    const t = await getT(Number(tid));
    if (!t) return i.reply({ content: 'مش لاقي الرسالة دي. | Not found.', flags: EPH });

    // --- العضو ---
    if (kind === 'stfU' || kind === 'stfN' || kind === 'stfM') {
      if (i.user.id !== t.user_id) return i.reply({ content: 'الرسالة دي مش ليك. | Not your message.', flags: EPH });
      if (kind === 'stfU') {
        if (!live(t)) { await i.reply({ content: 'انتهت مدة الرد. | The reply window has ended.', flags: EPH }); return disableDm(i.client, t, 'expired'); }
        return i.showModal(new ModalBuilder().setCustomId('stfM:' + t.id).setTitle(`الرد على ${sid(t)}`).addComponents(T('text', 'ردك على الإدارة | Your reply', 'اكتب ردك هنا... / Type your reply...')));
      }
      if (kind === 'stfM') {
        if (!live(t)) return i.reply({ content: 'انتهت مدة الرد. | The reply window has ended.', flags: EPH });
        await i.deferReply({ flags: EPH });
        const ok = await relayToStaff(i.client, t, i.user, i.fields.getTextInputValue('text'), []);
        return i.editReply({ embeds: [{ description: ok ? '✅ وصل ردك للإدارة. | Your reply was sent to the staff.' : '⚠️ الإدارة مش مستقبلة دلوقتي. | Staff are not receiving replies right now.', color: ok ? GREEN : AMBER }] });
      }
      // stfN
      await i.deferUpdate().catch(() => {});
      await closeThread(i.client, t, i.user.username);
      const c = await conf(t.guild_id); const g = i.client.guilds.cache.get(t.guild_id); const ch = c && g && await g.channels.fetch(c.staff_channel).catch(() => null);
      if (ch) await ch.send({ embeds: [{ description: `✅ <@${t.user_id}> قال إنه مش محتاج يرد على ${sid(t)}. الرسالة اتقفلت.`, color: GREY }], allowedMentions: { parse: [] } }).catch(() => {});
      return;
    }

    // --- الإدارة ---
    const c = await cfg.get(t.guild_id, 'staffdm');
    if (!i.guild || i.guild.id !== t.guild_id) return i.reply({ content: 'مش هنا. | Not here.', flags: EPH });
    if (!(await isStaff(i.member, c))) return i.reply({ content: 'للإدارة بس (صلاحية إدارة الرسائل Manage Messages أو رتبة الطاقم). | Staff only (Manage Messages permission or the staff role).', flags: EPH });
    if (kind === 'stfR') {
      if (t.status === 'closed' || t.status === 'failed') return i.reply({ content: 'الرسالة دي مقفولة. | This thread is closed.', flags: EPH });
      return i.showModal(new ModalBuilder().setCustomId('stfS:' + t.id).setTitle(`رد على ${sid(t)}`).addComponents(T('text', 'رد الإدارة للعضو | Your reply to the member', 'اكتب الرد...', 1800)));
    }
    if (kind === 'stfS') {
      await i.deferReply({ flags: EPH });
      const g = i.guild; const user = await i.client.users.fetch(t.user_id).catch(() => null);
      const text = clip(i.fields.getTextInputValue('text'), 1800);
      const nt = { ...t, status: 'waiting', body: text };
      nt.expires_at = new Date(Date.now() + (t.hours || 48) * 36e5);
      await disableOld(i.client, t);
      const m = user && await user.send({ embeds: [dmEmbed(nt, g, 'reply')], components: userButtons(nt) }).catch(() => null);
      if (!m) return i.editReply({ content: '⚠️ مقدرتش أبعت للعضو (الخاص مقفول). | Could not DM the member.' });
      await db.q("UPDATE staffdm_threads SET status='waiting', expires_at=$2, dm_channel_id=$3, dm_message_id=$4 WHERE id=$1", [t.id, nt.expires_at, m.channelId, m.id]);
      await addMsg(t.id, 'out', i.user.id, i.user.username, text);
      await i.message?.edit({ components: [staffRow(t, true)] }).catch(() => {});
      return i.editReply({ content: `✅ اتبعت الرد لـ ${user.username} (مدة الرد اتجددت ${t.hours || 48} ساعة). | Sent.` });
    }
    if (kind === 'stfE') {
      if (t.status === 'closed' || t.status === 'failed') return i.reply({ content: 'الرسالة دي مقفولة. | Closed.', flags: EPH });
      await i.deferReply({ flags: EPH });
      const base = new Date(t.expires_at) > new Date() ? new Date(t.expires_at) : new Date();
      const ne = new Date(base.getTime() + 48 * 36e5);
      await db.q("UPDATE staffdm_threads SET expires_at=$2, status=CASE WHEN status='expired' THEN 'waiting' ELSE status END WHERE id=$1", [t.id, ne]);
      const nt = { ...t, expires_at: ne, status: t.status === 'expired' ? 'waiting' : t.status };
      const g = i.guild; const dm = await i.client.channels.fetch(t.dm_channel_id).catch(() => null); const dmm = dm && await dm.messages.fetch(t.dm_message_id).catch(() => null);
      if (dmm) await dmm.edit({ embeds: [dmEmbed({ ...nt, body: dmm.embeds[0]?.description || '' }, g)], components: userButtons(nt) }).catch(() => {});
      return i.editReply({ content: `⏳ اتمدد 48 ساعة. الرد متاح حتى <t:${unix(ne)}:f>.` });
    }
    if (kind === 'stfC') {
      await i.deferReply({ flags: EPH });
      await closeThread(i.client, t, i.user.username);
      const text = await transcript(t.id);
      const u = await i.client.users.fetch(t.user_id).catch(() => null);
      if (u) await u.send({ embeds: [{ description: `اتقفلت الرسالة ${sid(t)}. لو محتاج حاجة تانية كلّم الإدارة. | Closed. Contact the staff if you need anything else.`, color: GREY }] }).catch(() => {});
      await i.message?.edit({ components: [staffRow(t, true)] }).catch(() => {});
      await i.channel.send({ content: `🔒 ${sid(t)} اتقفلت بواسطة ${i.user}`, files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `staffdm-${sid(t)}.txt` })], allowedMentions: { parse: [] } }).catch(() => {});
      return i.editReply({ content: 'تم. | Done.' });
    }
    if (kind === 'stfL') {
      await i.deferReply({ flags: EPH });
      const { rows } = await db.q('SELECT id, status, subject, created_at FROM staffdm_threads WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 10', [t.guild_id, t.user_id]);
      let w = 0; try { w = (await db.q('SELECT COUNT(*)::int AS c FROM warnings WHERE guild_id=$1 AND user_id=$2', [t.guild_id, t.user_id])).rows[0].c; } catch { /* */ }
      const ST = { waiting: 'مستني رد', replied: 'رد', closed: 'مقفولة', expired: 'انتهت', failed: 'الخاص مقفول' };
      return i.editReply({ embeds: [{ title: 'سجل العضو', color: BLURPLE, description: `<@${t.user_id}> (${t.user_name || ''})\nتحذيرات: **${w}**\n\n` + (rows.map((r) => `**S-${r.id}** · ${ST[r.status] || r.status} · <t:${unix(r.created_at)}:d>${r.subject ? ' · ' + clip(r.subject, 40) : ''}`).join('\n') || 'مفيش رسائل سابقة.') }] });
    }
  } catch (e) {
    console.error('[staffdm] interaction', e.message);
    if (!i.replied && !i.deferred) i.reply({ content: 'حصل خطأ. | Something went wrong.', flags: EPH }).catch(() => {});
    else if (i.deferred) i.editReply({ content: 'حصل خطأ. | Something went wrong.' }).catch(() => {});
  }
}
async function disableOld(client, t) {
  const dm = t.dm_channel_id && await client.channels.fetch(t.dm_channel_id).catch(() => null);
  const dmm = dm && await dm.messages.fetch(t.dm_message_id).catch(() => null);
  if (dmm) await dmm.edit({ components: userButtons(t, true) }).catch(() => {});
}

// انتهاء المدة
async function sweep(client) {
  try {
    await init();
    const { rows } = await db.q("SELECT * FROM staffdm_threads WHERE status IN ('waiting','replied') AND expires_at < now() LIMIT 50");
    for (const t of rows) {
      await db.q("UPDATE staffdm_threads SET status='expired' WHERE id=$1 AND status IN ('waiting','replied')", [t.id]);
      await disableDm(client, t, 'expired');
      const u = await client.users.fetch(t.user_id).catch(() => null);
      if (u) await u.send({ embeds: [{ title: 'انتهت مدة الرد | Reply window ended', description: 'تقدر تكلّمنا بطلب جديد لو محتاج. | You can contact us again if you need.', color: GREY, footer: { text: sid(t) } }] }).catch(() => {});
    }
  } catch (e) { console.error('[staffdm] sweep', e.message); }
}

const wrap = (n, f) => async (...a) => { try { await f(...a); } catch (e) { console.error('[staffdm]', n, e.message); } };
module.exports = [
  { name: Events.MessageCreate, execute: wrap('dm', onDM) },
  { name: Events.InteractionCreate, execute: onInteraction },
  { name: Events.ClientReady, once: true, execute: (client) => { init().catch(() => {}); setInterval(() => sweep(client), 10 * 60000).unref(); setTimeout(() => sweep(client), 90000).unref(); } },
];
module.exports.sendStaffDM = sendStaffDM;
module.exports.conf = conf;
module.exports.isStaff = isStaff;
module.exports._t = { init, sweep, dmEmbed };
