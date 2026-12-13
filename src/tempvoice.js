const { ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder } = require('discord.js');
const db = require('./db');
const msgs = require('./message');
const { embed, ok, err, EPH } = require('./utils');

const BTN = [
  [['lock', '🔒 قفل'], ['unlock', '🔓 فتح'], ['hide', '🙈 إخفاء'], ['reveal', '👁️ إظهار'], ['limit', '👥 الحد']],
  [['rename', '✏️ اسم'], ['kick', '👢 طرد'], ['ban', '⛔ حظر'], ['unban', '✅ رفع حظر'], ['trust', '🤝 سماح']],
  [['untrust', '🚫 إلغاء سماح'], ['transfer', '👑 نقل'], ['claim', '🙋 استلام'], ['delete', '🗑️ حذف']],
];
const panelRows = () => BTN.map((r) => new ActionRowBuilder().addComponents(r.map(([id, label]) =>
  new ButtonBuilder().setCustomId(`tc:${id}`).setLabel(label).setStyle(id === 'delete' ? ButtonStyle.Danger : ButtonStyle.Secondary))));

// ---------- بروفايلات محفوظة لكل عضو (ITEM 6) ----------
// tempvoice_profiles: بروفايل واحد لكل (سيرفر، عضو) — بيتطبّق تلقائيًا لما العضو يعمل روم جديد.
// ملحوظة SQL: اسم العمودين "user" و "limit" كلمات محجوزة في PostgreSQL فبيتكتبوا بين علامات تنصيص دايمًا.
let profilesReady = null;
function initProfiles() {
  if (!profilesReady) {
    profilesReady = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS tempvoice_profiles (
        guild_id TEXT, "user" TEXT, name_template TEXT, "limit" INTEGER, bitrate INTEGER,
        locked BOOLEAN DEFAULT FALSE, region TEXT, status TEXT,
        updated_at TIMESTAMPTZ DEFAULT now(), PRIMARY KEY (guild_id, "user"))`);
    })().catch((e) => { profilesReady = null; throw e; });
  }
  return profilesReady;
}

const clampInt = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };
// تطبيع بروفايل خام (من DB أو من إدخال مستخدم) لقيم آمنة. null في حقل = «مش متظبط» (يرجع لافتراضي المركز).
function normalizeProfile(row) {
  if (!row) return null;
  const region = String(row.region || '').trim().toLowerCase();
  return {
    guild_id: row.guild_id != null ? String(row.guild_id) : undefined,
    user: row.user != null ? String(row.user) : undefined,
    name_template: row.name_template ? String(row.name_template).slice(0, 100) : null,
    limit: row.limit == null ? null : clampInt(row.limit, 0, 99),
    bitrate: row.bitrate == null ? null : clampInt(row.bitrate, 8000, 384000),
    locked: row.locked === true || row.locked === 'true' || row.locked === 1,
    region: !region || region === 'automatic' ? null : region.slice(0, 32),
    status: row.status ? String(row.status).slice(0, 500) : null,
  };
}

async function getProfile(guildId, userId) {
  await initProfiles();
  const r = await db.q('SELECT * FROM tempvoice_profiles WHERE guild_id=$1 AND "user"=$2', [guildId, userId]);
  return normalizeProfile(r.rows[0]);
}

async function saveProfile(guildId, userId, patch) {
  await initProfiles();
  const cur = (await getProfile(guildId, userId)) || { name_template: null, limit: null, bitrate: null, locked: false, region: null, status: null };
  const next = normalizeProfile({ ...cur, ...patch, guild_id: guildId, user: userId });
  await db.q(
    `INSERT INTO tempvoice_profiles (guild_id, "user", name_template, "limit", bitrate, locked, region, status, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
     ON CONFLICT (guild_id, "user") DO UPDATE SET name_template=EXCLUDED.name_template, "limit"=EXCLUDED."limit",
       bitrate=EXCLUDED.bitrate, locked=EXCLUDED.locked, region=EXCLUDED.region, status=EXCLUDED.status, updated_at=now()`,
    [guildId, userId, next.name_template, next.limit, next.bitrate, next.locked, next.region, next.status]);
  return next;
}

async function deleteProfile(guildId, userId) {
  await initProfiles();
  await db.q('DELETE FROM tempvoice_profiles WHERE guild_id=$1 AND "user"=$2', [guildId, userId]);
}

// بيحوّل البروفايل لخيارات إنشاء/تطبيق روم. الأولوية: البروفايل > إعدادات المركز (hub).
// vars: متغيرات الاسم ({user} …) من msgs.fill. بيرجع كائن نقي قابل للتجربة.
function profileToChannelOptions(profile, hub = {}, vars = {}) {
  const p = normalizeProfile(profile) || {};
  const template = p.name_template || hub.name_template || '🔊 {user}';
  const out = {
    name: msgs.fill(template, vars).slice(0, 100),
    userLimit: p.limit != null ? p.limit : (Number(hub.user_limit) || 0),
    locked: !!p.locked,
    status: p.status || hub.status || null,
  };
  const bitrate = p.bitrate != null ? p.bitrate : (Number(hub.bitrate) || null);
  if (bitrate) out.bitrate = bitrate;
  const region = p.region || hub.region || null;
  if (region) out.rtcRegion = region;
  return out;
}

// بيقرا إعدادات روم حالي ويحوّلها لبروفايل (لأمر profile save من غير خيارات).
function profileFromChannel(channel, ownerDisplayName) {
  const ev = channel.permissionOverwrites?.cache?.get(channel.guild.roles.everyone.id);
  let nameTemplate = channel.name || null;
  if (nameTemplate && ownerDisplayName && nameTemplate.includes(ownerDisplayName)) {
    nameTemplate = nameTemplate.split(ownerDisplayName).join('{user}');
  }
  return normalizeProfile({
    name_template: nameTemplate,
    limit: channel.userLimit ?? null,
    bitrate: channel.bitrate ?? null,
    locked: ev ? ev.deny.has(P.Connect) : false,
    region: channel.rtcRegion ?? null,
    status: null,
  });
}

// حالة الروم الصوتي (النص اللي بيظهر تحت اسم الروم): discord.js 14.28.1 (المثبتة) مفيهاش
// VoiceChannel.setStatus — فبنكتشف الدعم وقت التشغيل: setStatus لو موجودة، وإلا REST مباشر
// (PUT /channels/:id/voice-status)، وأي فشل بيتبتلع عشان ما يوقّعش إنشاء الروم.
function statusStrategy(channel) {
  if (!channel) return 'none';
  if (typeof channel.setStatus === 'function') return 'method';
  if (channel.client?.rest?.put) return 'rest';
  return 'none';
}
async function setChannelStatus(channel, text) {
  const status = String(text || '').slice(0, 500);
  if (!status || !channel) return false;
  try {
    const s = statusStrategy(channel);
    if (s === 'method') { await channel.setStatus(status); return true; }
    if (s === 'rest') { await channel.client.rest.put(`/channels/${channel.id}/voice-status`, { body: { status } }); return true; }
  } catch { /* الحالة تجميلية — الفشل مش خطأ */ }
  return false;
}

// بيطبّق بروفايل على روم موجود (لأمر profile load + بعد الإنشاء).
async function applyProfileToChannel(channel, profile, ownerId) {
  const p = normalizeProfile(profile);
  if (!p || !channel) return [];
  const done = [];
  const vars = { user: channel.guild.members.cache.get(ownerId)?.displayName || '', displayName: '', userName: '', userId: ownerId };
  if (p.name_template) { await channel.setName(msgs.fill(p.name_template, vars).slice(0, 100) || channel.name); done.push('الاسم'); }
  if (p.limit != null) { await channel.setUserLimit(p.limit); done.push('الحد'); }
  if (p.bitrate != null && typeof channel.setBitrate === 'function') { await channel.setBitrate(p.bitrate); done.push('الجودة'); }
  if (p.region !== undefined && typeof channel.setRTCRegion === 'function') { await channel.setRTCRegion(p.region); done.push('المنطقة'); }
  const ev = channel.guild.roles.everyone;
  if (p.locked) { await channel.permissionOverwrites.edit(ev, { Connect: false }); done.push('القفل'); }
  if (p.status) { if (await setChannelStatus(channel, p.status)) done.push('الحالة'); }
  return done;
}

async function create(guild, member, hub) {
  const vars = { user: member.displayName, displayName: member.displayName, userName: member.user.username, userId: member.id };
  // بروفايل العضو (لو موجود) بيغلّب إعدادات المركز — وأي خطأ فيه مش لازم يمنع إنشاء الروم
  let profile = null;
  try { profile = await getProfile(guild.id, member.id); } catch (e) { console.error('[tempvoice:profile]', e.message); }
  const opts = profileToChannelOptions(profile, hub, vars);
  const hubCh = guild.channels.cache.get(hub.channel);
  const createOpts = {
    name: opts.name, type: ChannelType.GuildVoice, parent: hub.category || hubCh?.parentId || null, userLimit: opts.userLimit,
    permissionOverwrites: [{ id: member.id, allow: [P.ManageChannels, P.MoveMembers, P.Connect, P.ViewChannel] }],
  };
  if (opts.bitrate) createOpts.bitrate = opts.bitrate;
  if (opts.rtcRegion) createOpts.rtcRegion = opts.rtcRegion;
  if (opts.locked) createOpts.permissionOverwrites.push({ id: guild.roles.everyone.id, deny: [P.Connect] });
  const ch = await guild.channels.create(createOpts);
  await db.q('INSERT INTO temp_voice(channel_id,guild_id,owner_id,delay) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [ch.id, guild.id, member.id, Number(hub.delete_delay) || 0]);
  await member.voice.setChannel(ch).catch(() => {});
  if (opts.status) await setChannelStatus(ch, opts.status);
  if (hub.send_panel) ch.send({ content: `${member}`, embeds: [embed('تحكم في رومك الصوتي بالأزرار تحت 👇\n(للمالك بس)', '🎛️ لوحة الروم المؤقت')], components: panelRows() }).catch(() => {});
  return ch;
}

const rowOf = (channelId) => db.q('SELECT * FROM temp_voice WHERE channel_id=$1', [channelId]).then((r) => r.rows[0]);

// بينفّذ إجراء على الروم — بيرجع رسالة النتيجة
async function apply(action, channel, row, actor, targetId, value) {
  const guild = channel.guild;
  const ev = guild.roles.everyone;
  switch (action) {
    case 'lock': await channel.permissionOverwrites.edit(ev, { Connect: false }); return '🔒 اتقفل الروم';
    case 'unlock': await channel.permissionOverwrites.edit(ev, { Connect: null }); return '🔓 اتفتح الروم';
    case 'hide': await channel.permissionOverwrites.edit(ev, { ViewChannel: false }); return '🙈 اتخفى الروم';
    case 'reveal': await channel.permissionOverwrites.edit(ev, { ViewChannel: null }); return '👁️ اتظهر الروم';
    case 'limit': { const n = Math.min(99, Math.max(0, parseInt(value, 10) || 0)); await channel.setUserLimit(n); return `👥 الحد بقى ${n || 'بدون حد'}`; }
    case 'rename': await channel.setName(String(value || '').slice(0, 100) || channel.name); return '✏️ تم تغيير الاسم';
    case 'status': { const done = await setChannelStatus(channel, value); return done ? '💬 اتظبطت حالة الروم' : '⚠️ حالة الروم مش مدعومة في إصدار المكتبة الحالي'; }
    case 'kick': { const m = guild.members.cache.get(targetId); if (m?.voice.channelId === channel.id) await m.voice.disconnect(); return '👢 تم الطرد من الروم'; }
    case 'ban': {
      await channel.permissionOverwrites.edit(targetId, { Connect: false, ViewChannel: false });
      const m = guild.members.cache.get(targetId); if (m?.voice.channelId === channel.id) await m.voice.disconnect();
      return '⛔ تم حظره من الروم';
    }
    case 'unban': await channel.permissionOverwrites.delete(targetId); return '✅ تم رفع الحظر';
    case 'trust': await channel.permissionOverwrites.edit(targetId, { Connect: true, ViewChannel: true }); return '🤝 تم السماح له بالدخول';
    case 'untrust': await channel.permissionOverwrites.delete(targetId); return '🚫 تم إلغاء السماح';
    case 'transfer':
      await db.q('UPDATE temp_voice SET owner_id=$2 WHERE channel_id=$1', [channel.id, targetId]);
      await channel.permissionOverwrites.edit(targetId, { ManageChannels: true, MoveMembers: true, Connect: true, ViewChannel: true });
      await channel.permissionOverwrites.delete(row.owner_id).catch(() => {});
      return `👑 اتنقلت الملكية إلى <@${targetId}>`;
    case 'claim': {
      const owner = guild.members.cache.get(row.owner_id);
      if (owner?.voice.channelId === channel.id) return '❌ المالك لسه في الروم.';
      await db.q('UPDATE temp_voice SET owner_id=$2 WHERE channel_id=$1', [channel.id, actor]);
      await channel.permissionOverwrites.edit(actor, { ManageChannels: true, MoveMembers: true, Connect: true, ViewChannel: true });
      return '🙋 بقيت مالك الروم';
    }
    case 'delete': await db.q('DELETE FROM temp_voice WHERE channel_id=$1', [channel.id]); await channel.delete('M̷e̷G̷z̷: حذف بواسطة المالك'); return '🗑️ اتحذف الروم';
    default: return '❌ إجراء غير معروف';
  }
}

const NEEDS_USER = new Set(['kick', 'ban', 'unban', 'trust', 'untrust', 'transfer']);
const NEEDS_VALUE = { limit: 'العدد (0-99)', rename: 'الاسم الجديد', status: 'نص الحالة' };

// من زر في لوحة الروم
async function onButton(i) {
  const action = i.customId.split(':')[1];
  const row = await rowOf(i.channelId);
  if (!row) return i.reply({ embeds: [err('ده مش روم مؤقت.')], flags: EPH });
  if (row.owner_id !== i.user.id && action !== 'claim') return i.reply({ embeds: [err('للمالك بس.')], flags: EPH });
  if (NEEDS_USER.has(action)) {
    return i.reply({ content: 'اختار العضو:', flags: EPH, components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`tcu:${action}`).setPlaceholder('اختار عضو').setMaxValues(1))] });
  }
  if (NEEDS_VALUE[action]) {
    return i.showModal(new ModalBuilder().setCustomId(`tcm:${action}`).setTitle('تحكم في الروم').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('v').setLabel(NEEDS_VALUE[action]).setStyle(TextInputStyle.Short).setRequired(true))));
  }
  const msg = await apply(action, i.channel, row, i.user.id).catch((e) => `❌ ${e.message}`);
  return i.reply({ embeds: [embed(msg)], flags: EPH }).catch(() => {});
}

// ---------- اللوحة المركزية (ITEM 6) ----------
// لوحة واحدة ثابتة في روم مضبوط (tempvoice.panel_channel): أي مالك روم مؤقت يتحكم في رومه منها
// من أي مكان. الأزرار بتشتغل على روم «المُستدعي» نفسه (مش روم اللوحة)، و claim متاح لغير المالك.
const PANEL_ACTIONS = ['rename', 'limit', 'lock', 'unlock', 'claim', 'kick', 'status'];
function centralPanelPayload() {
  const mk = (id, label, style) => new ButtonBuilder().setCustomId(`tvp:${id}`).setLabel(label).setStyle(style || ButtonStyle.Secondary);
  return {
    embeds: [embed('لوحة التحكم المركزية في رومك الصوتي المؤقت.\nادخل روم الإنشاء عشان يتعملك روم، وبعدين اتحكم فيه من هنا — الأزرار بتشتغل على رومك انت بس.', '🎛️ لوحة الرومات المؤقتة')],
    components: [
      new ActionRowBuilder().addComponents(mk('rename', '✏️ تغيير الاسم'), mk('limit', '👥 حد الأعضاء'), mk('status', '💬 حالة الروم')),
      new ActionRowBuilder().addComponents(mk('lock', '🔒 قفل'), mk('unlock', '🔓 فتح'), mk('kick', '👢 طرد عضو'), mk('claim', '🙋 استلام روم')),
    ],
  };
}

// بيلاقي روم المستدعي: الروم اللي هو فيه دلوقتي لو مؤقت وبتاعه، وإلا أي روم مؤقت مالكه في السيرفر
async function ownedRow(i) {
  const vc = i.member?.voice?.channel;
  if (vc) { const r = await rowOf(vc.id); if (r && r.owner_id === i.user.id) return r; }
  const r = await db.q('SELECT * FROM temp_voice WHERE guild_id=$1 AND owner_id=$2 LIMIT 1', [i.guild.id, i.user.id]);
  return r.rows[0] || null;
}

async function onPanelButton(i) {
  const action = i.customId.split(':')[1];
  let row = await ownedRow(i);
  if (!row && action === 'claim') {
    // الاستلام: بنبص على الروم الصوتي اللي المستدعي واقف فيه
    const vc = i.member?.voice?.channel;
    if (vc) row = await rowOf(vc.id);
  }
  if (!row) return i.reply({ embeds: [err('مفيش روم مؤقت ليك. ادخل روم الإنشاء الأول.')], flags: EPH });
  if (row.owner_id !== i.user.id && action !== 'claim') return i.reply({ embeds: [err('للمالك بس.')], flags: EPH });
  const channel = i.guild.channels.cache.get(row.channel_id);
  if (!channel) return i.reply({ embeds: [err('الروم اتحذف.')], flags: EPH });
  if (action === 'kick') {
    return i.reply({ content: 'اختار العضو اللي هيتطرد من رومك:', flags: EPH, components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId('tvpu:kick').setPlaceholder('اختار عضو').setMaxValues(1))] });
  }
  if (NEEDS_VALUE[action]) {
    return i.showModal(new ModalBuilder().setCustomId(`tvpm:${action}`).setTitle('تحكم في الروم').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('v').setLabel(NEEDS_VALUE[action]).setStyle(TextInputStyle.Short).setRequired(true))));
  }
  const msg = await apply(action, channel, row, i.user.id).catch((e) => `❌ ${e.message}`);
  return i.reply({ embeds: [embed(msg)], flags: EPH }).catch(() => {});
}

async function onPanelUser(i) {
  const action = i.customId.split(':')[1];
  const row = await ownedRow(i);
  if (!row || row.owner_id !== i.user.id) return i.update({ content: 'للمالك بس.', components: [] });
  const channel = i.guild.channels.cache.get(row.channel_id);
  if (!channel) return i.update({ content: 'الروم اتحذف.', components: [] });
  const msg = await apply(action, channel, row, i.user.id, i.values[0]).catch((e) => `❌ ${e.message}`);
  return i.update({ content: msg, components: [] });
}

async function onPanelModal(i) {
  const action = i.customId.split(':')[1];
  const row = await ownedRow(i);
  if (!row || row.owner_id !== i.user.id) return i.reply({ embeds: [err('للمالك بس.')], flags: EPH });
  const channel = i.guild.channels.cache.get(row.channel_id);
  if (!channel) return i.reply({ embeds: [err('الروم اتحذف.')], flags: EPH });
  const msg = await apply(action, channel, row, i.user.id, null, i.fields.getTextInputValue('v')).catch((e) => `❌ ${e.message}`);
  return i.reply({ embeds: [embed(msg)], flags: EPH });
}

// بينشر اللوحة المركزية في الروم المضبوط (بيتنده من /tempvoice panel)
async function postPanel(guild, channelId) {
  const ch = guild.channels.cache.get(channelId) || (await guild.channels.fetch(channelId).catch(() => null));
  if (!ch || typeof ch.send !== 'function') return null;
  return ch.send(centralPanelPayload());
}

module.exports = {
  create, apply, rowOf, panelRows, onButton, NEEDS_USER,
  initProfiles, getProfile, saveProfile, deleteProfile, normalizeProfile,
  profileToChannelOptions, profileFromChannel, applyProfileToChannel,
  setChannelStatus, statusStrategy, centralPanelPayload, postPanel,
  onPanelButton, onPanelUser, onPanelModal, PANEL_ACTIONS,
};
module.exports._t = { normalizeProfile, profileToChannelOptions, profileFromChannel, statusStrategy, centralPanelPayload };
