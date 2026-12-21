// مودميل: العضو يكلم البوت في الخاص فيتفتح روم خاص عند الإدارة. الرد في الروم بيوصل للعضو في الخاص.
// مقفول افتراضيًا (enabled=false). محتاج GatewayIntentBits.DirectMessages في index.js.
const { Events, ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');

let ready = null;
function init() {
  if (!ready) {
    ready = db.q('CREATE TABLE IF NOT EXISTS modmail_threads (channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, opened_at TIMESTAMPTZ DEFAULT now(), closed BOOLEAN DEFAULT false)')
      .then(() => db.q('CREATE INDEX IF NOT EXISTS modmail_user ON modmail_threads (user_id) WHERE closed = false'))
      .catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const pending = new Map(); // userId -> { text, files, exp } (رسالة مستنية اختيار السيرفر)
const cool = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of pending) if (v.exp < n) pending.delete(k); for (const [k, v] of cool) if (v < n) cool.delete(k); }, 60000).unref();

async function active(gid) {
  const c = await cfg.get(gid, 'modmail');
  if (!c.enabled || !c.category) return null;
  if (!(await access.ok(gid, 'modmail').catch(() => true))) return null;
  return c;
}
const clip = (s, n) => String(s || '').slice(0, n);
const files = (m) => [...m.attachments.values()].slice(0, 5).map((a) => a.url);
function payload(m) {
  const f = files(m);
  const content = clip(m.content, 1800) + (f.length ? '\n' + f.join('\n') : '');
  return content.trim() || '(رسالة فاضية)';
}

async function openThreads(uid) {
  const r = await db.q('SELECT * FROM modmail_threads WHERE user_id=$1 AND closed=false', [uid]);
  return r.rows || r;
}

async function eligibleGuilds(client, uid) {
  const out = [];
  for (const g of client.guilds.cache.values()) {
    try {
      const c = await active(g.id); if (!c) continue;
      const mem = await g.members.fetch(uid).catch(() => null); if (!mem) continue;
      out.push({ g, c, mem });
    } catch { /* */ }
  }
  return out;
}

async function openThread(client, g, c, user, first) {
  const ow = [
    { id: g.id, deny: [P.ViewChannel] },
    { id: client.user.id, allow: [P.ViewChannel, P.SendMessages, P.ManageChannels, P.AttachFiles, P.EmbedLinks, P.ReadMessageHistory] },
  ];
  if (c.staff_role) ow.push({ id: c.staff_role, allow: [P.ViewChannel, P.SendMessages, P.AttachFiles, P.ReadMessageHistory] });
  const name = ('mail-' + (user.username || user.id)).toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 40) || 'mail-' + user.id;
  const ch = await g.channels.create({ name, type: ChannelType.GuildText, parent: c.category, topic: 'modmail:' + user.id, permissionOverwrites: ow });
  await db.q('INSERT INTO modmail_threads (channel_id, guild_id, user_id) VALUES ($1,$2,$3)', [ch.id, g.id, user.id]);
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('mmclose:' + ch.id).setLabel('إغلاق المحادثة').setStyle(ButtonStyle.Danger));
  await ch.send({
    content: c.staff_role ? `<@&${c.staff_role}>` : undefined,
    embeds: [{ title: '📨 محادثة مودميل جديدة', description: `العضو: <@${user.id}> (${user.tag || user.username})\nأي رسالة هنا بتتبعت للعضو. ابدأ بـ // لملاحظة داخلية.`, color: 0x5865f2 }],
    components: [row], allowedMentions: { roles: c.staff_role ? [c.staff_role] : [] },
  });
  if (first) await ch.send({ embeds: [{ author: { name: user.username }, description: first, color: 0x2b2d31 }] }).catch(() => {});
  await user.send({ embeds: [{ title: g.name, description: clip(c.greeting, 600) || 'وصلت رسالتك للإدارة.', color: 0x57f287 }] }).catch(() => {});
  return ch;
}

async function onDM(m) {
  if (m.guild || m.author.bot) return;
  await init();
  const uid = m.author.id;
  const text = payload(m);
  const open = await openThreads(uid);
  if (open.length) {
    // لو في أكتر من واحدة مفتوحة بنبعت لأحدث واحدة
    const t = open[open.length - 1];
    const ch = await m.client.channels.fetch(t.channel_id).catch(() => null);
    if (ch) { await ch.send({ embeds: [{ author: { name: m.author.username, iconURL: m.author.displayAvatarURL?.() }, description: text, color: 0x2b2d31 }], allowedMentions: { parse: [] } }); return m.react('📨').catch(() => {}); }
    await db.q('UPDATE modmail_threads SET closed=true WHERE channel_id=$1', [t.channel_id]);
  }
  if ((cool.get(uid) || 0) > Date.now()) return;
  const el = await eligibleGuilds(m.client, uid);
  if (!el.length) return;
  if (el.length === 1) { cool.set(uid, Date.now() + 15000); const { g, c } = el[0]; await openThread(m.client, g, c, m.author, text); return; }
  pending.set(uid, { text, exp: Date.now() + 5 * 60000 });
  const menu = new StringSelectMenuBuilder().setCustomId('mmsel:' + uid).setPlaceholder('اختار السيرفر')
    .addOptions(el.slice(0, 25).map(({ g }) => ({ label: clip(g.name, 90), value: g.id })));
  await m.reply({ content: 'تحب تبعت الرسالة لإدارة أنهي سيرفر؟', components: [new ActionRowBuilder().addComponents(menu)] }).catch(() => {});
}

async function onGuildMsg(m) {
  if (!m.guild || m.author.bot || !m.channel.topic || !m.channel.topic.startsWith('modmail:')) return;
  await init();
  const r = await db.q('SELECT * FROM modmail_threads WHERE channel_id=$1 AND closed=false', [m.channelId]);
  const t = (r.rows || r)[0]; if (!t) return;
  if (m.content.startsWith('//')) return m.react('🗒️').catch(() => {});
  const user = await m.client.users.fetch(t.user_id).catch(() => null);
  try {
    await user.send({ embeds: [{ author: { name: m.guild.name + ' | ' + m.author.username }, description: payload(m), color: 0x5865f2 }] });
    await m.react('✅').catch(() => {});
  } catch { await m.reply('⚠️ مقدرتش أبعت للعضو (الخاص مقفول عنده).').catch(() => {}); }
}

async function transcript(ch) {
  const all = []; let before;
  for (let i = 0; i < 5; i++) {
    const b = await ch.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!b || !b.size) break;
    all.push(...b.values()); before = b.last().id;
  }
  return all.reverse().map((x) => `[${new Date(x.createdTimestamp).toISOString()}] ${x.author.username}: ${x.content}${x.embeds[0]?.description ? ' ' + x.embeds[0].description : ''}`).join('\n') || '(فاضية)';
}

async function onInteraction(i) {
  if (!i.customId || !i.customId.startsWith('mm')) return;
  await init();
  if (i.isStringSelectMenu() && i.customId.startsWith('mmsel:')) {
    if (i.user.id !== i.customId.split(':')[1]) return;
    await i.deferUpdate().catch(() => {});
    const p = pending.get(i.user.id); pending.delete(i.user.id);
    const g = i.client.guilds.cache.get(i.values[0]);
    const c = g && await active(g.id); if (!c) return i.editReply({ content: 'السيرفر ده مش بيستقبل رسائل دلوقتي.', components: [] }).catch(() => {});
    if ((await openThreads(i.user.id)).length) return i.editReply({ content: 'عندك محادثة مفتوحة بالفعل.', components: [] }).catch(() => {});
    await openThread(i.client, g, c, i.user, p?.text);
    return i.editReply({ content: '✅ اتفتحت محادثة مع إدارة ' + g.name, components: [] }).catch(() => {});
  }
  if (i.isButton() && i.customId.startsWith('mmclose:')) {
    const r = await db.q('SELECT * FROM modmail_threads WHERE channel_id=$1 AND closed=false', [i.channelId]);
    const t = (r.rows || r)[0];
    if (!t) return i.reply({ content: 'المحادثة دي مقفولة بالفعل.', flags: 64 }).catch(() => {});
    const c = await cfg.get(t.guild_id, 'modmail');
    const can = i.member.permissions.has(P.ManageChannels) || (c.staff_role && i.member.roles.cache.has(c.staff_role));
    if (!can) return i.reply({ content: 'للإدارة بس (صلاحية إدارة الرومات Manage Channels أو رتبة الطاقم).', flags: 64 }).catch(() => {});
    await i.deferReply({ flags: 64 }).catch(() => {});
    await db.q('UPDATE modmail_threads SET closed=true WHERE channel_id=$1', [t.channel_id]);
    const text = await transcript(i.channel);
    if (c.log_channel) {
      const lc = await i.guild.channels.fetch(c.log_channel).catch(() => null);
      if (lc) await lc.send({ content: `📨 اتقفلت محادثة مودميل مع <@${t.user_id}> بواسطة ${i.user}`, files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: 'modmail-' + t.user_id + '.txt' })], allowedMentions: { parse: [] } }).catch(() => {});
    }
    const u = await i.client.users.fetch(t.user_id).catch(() => null);
    if (u) await u.send({ embeds: [{ description: 'اتقفلت المحادثة. لو محتاج حاجة تانية ابعتلي رسالة جديدة.', color: 0xed4245 }] }).catch(() => {});
    await i.editReply({ content: 'تم. الروم هيتمسح كمان 5 ثواني.' }).catch(() => {});
    setTimeout(() => i.channel.delete().catch(() => {}), 5000).unref();
  }
}

const wrap = (n, f) => async (...a) => { try { await f(...a); } catch (e) { console.error('[modmail]', n, e.message); } };
module.exports = [
  { name: Events.MessageCreate, execute: wrap('msg', async (m) => { if (m.guild) await onGuildMsg(m); else await onDM(m); }) },
  { name: Events.InteractionCreate, execute: wrap('int', onInteraction) },
];
module.exports.init = init;
