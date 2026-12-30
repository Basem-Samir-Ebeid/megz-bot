// قفل الرومات الصوتية: أي حد يدخل روم مقفول بيتفصل، وطلب دخول بيوصل لمالك السيرفر يوافق أو يرفض.
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS room_lock_requests (
        id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, user_id TEXT, status TEXT DEFAULT 'pending',
        created_at TIMESTAMPTZ DEFAULT NOW(), decided_by TEXT, decided_at TIMESTAMPTZ)`);
      await db.q(`CREATE TABLE IF NOT EXISTS room_lock_allow (
        guild_id TEXT, channel_id TEXT, user_id TEXT, expires_at TIMESTAMPTZ, PRIMARY KEY (guild_id, channel_id, user_id))`);
      await db.q(`CREATE TABLE IF NOT EXISTS room_lock_panel (guild_id TEXT PRIMARY KEY, channel_id TEXT, message_id TEXT, sig TEXT)`);
      await db.q(`CREATE TABLE IF NOT EXISTS room_lock_applied (guild_id TEXT, channel_id TEXT, PRIMARY KEY (guild_id, channel_id))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 6 * 3600 * 1000);
  console.error('[roomlock]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ قفل الرومات: مشكلة')] }); } catch { /* */ }
}
const errTxt = (e) => String(e?.message || e);

const recent = new Map(); // guild:channel:user -> ts (تجنّب تكرار الطلبات)

async function onVoice(o, n) {
  if (!n.channelId || n.channelId === o.channelId) return;
  const member = n.member;
  const guild = n.guild;
  if (!member || member.user.bot) return;
  const c = await cfg.get(guild.id, 'roomlock');
  if (!(c.locked_channels || []).includes(n.channelId)) return;
  if (!(await access.ok(guild.id, 'roomlock').catch(() => true))) return;
  if (member.id === guild.ownerId) return;
  if ((c.bypass_roles || []).some((r) => member.roles.cache.has(r))) return;
  await init();
  const { rows } = await db.q('SELECT 1 FROM room_lock_allow WHERE guild_id=$1 AND channel_id=$2 AND user_id=$3 AND expires_at > NOW()', [guild.id, n.channelId, member.id]);
  if (rows.length) return;

  // الروم مقفول: اطرده منه وابعت طلب الدخول للمالك
  await member.voice.disconnect('M̷e̷G̷z̷: الروم مقفول').catch(() => {});
  await createRequest(guild, n.channelId, member, c);
}

async function createRequest(guild, channelId, member, c) {
  await init();
  const key = `${guild.id}:${channelId}:${member.id}`;
  if ((recent.get(key) || 0) > Date.now()) return 'dup';
  recent.set(key, Date.now() + 60000);
  setTimeout(() => recent.delete(key), 65000).unref();
  const { rows: pend } = await db.q("SELECT id FROM room_lock_requests WHERE guild_id=$1 AND channel_id=$2 AND user_id=$3 AND status='pending' AND created_at > NOW() - INTERVAL '10 minutes'", [guild.id, channelId, member.id]);
  if (pend.length) return 'dup';
  const { rows: [req] } = await db.q('INSERT INTO room_lock_requests(guild_id,channel_id,user_id) VALUES($1,$2,$3) RETURNING id', [guild.id, channelId, member.id]);
  const n = { channelId };
  const ch = guild.channels.cache.get(channelId);
  const kind = ch?.isVoiceBased?.() ? 'الروم الصوتي' : 'الشانل';
  const e = embed(`👤 ${member} (${member.user.username}) بيطلب دخول ${kind} المقفول **${ch?.name || channelId}** في سيرفر **${guild.name}**.\nتوافق على دخوله؟`, '🔒 طلب دخول');
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`rlk:ok:${req.id}`).setLabel('موافقة').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`rlk:no:${req.id}`).setLabel('رفض').setEmoji('⛔').setStyle(ButtonStyle.Danger));
  const payload = { embeds: [e], components: [row], allowedMentions: { parse: [] } };
  let sent = false;
  try { const owner = await guild.fetchOwner(); await owner.send(payload); sent = true; } catch { /* DM مقفول */ }
  if (!sent && c.request_channel) {
    const rc = guild.channels.cache.get(c.request_channel);
    if (rc?.isTextBased()) { await rc.send({ ...payload, content: `<@${guild.ownerId}>`, allowedMentions: { users: [guild.ownerId] } }).then(() => { sent = true; }).catch(() => {}); }
  }
  if (!sent) { await db.q("UPDATE room_lock_requests SET status='undelivered' WHERE id=$1", [req.id]); console.error('[roomlock] request not delivered to owner (DM closed, no request channel)', guild.id); return 'fail'; }
  if (c.notify_user !== false) member.send({ embeds: [embed(sent ? `🔒 ${kind} **${ch?.name}** مقفول. طلب دخولك اتبعت لمالك السيرفر، وهيوصلك رد لما يقرر.` : `🔒 ${kind} **${ch?.name}** مقفول.`, 'روم مقفول')] }).catch(() => {});
  return 'ok';
}

async function onInteraction(i) {
  if (!i.isButton() || !i.customId.startsWith('rlk:')) return;
  const [, action, id] = i.customId.split(':');
  if (action === 'req') {
    // رد فوري قبل أي شغل على الداتابيز (ديسكورد بيدّي 3 ثواني بس)، وأي خطأ بيتبلّغ بدل ما الزرار يفشل
    await i.deferReply({ ephemeral: true }).catch(() => {});
    try { await init(); return await onRequestButton(i, id); }
    catch (e) { console.error('[roomlock] request button', e); return i.editReply('⚠️ حصلت مشكلة وأنا بوصّل طلبك. جرب تاني بعد شوية أو استخدم الأمر /request-access.').catch(() => {}); }
  }
  await init();
  const { rows: [r] } = await db.q('SELECT * FROM room_lock_requests WHERE id=$1', [Number(id)]);
  if (!r) return i.reply({ content: 'الطلب مش موجود.', ephemeral: true });
  const guild = i.client.guilds.cache.get(r.guild_id);
  if (!guild || i.user.id !== guild.ownerId) return i.reply({ content: 'القرار لمالك السيرفر بس.', ephemeral: true });
  if (r.status !== 'pending') return i.update({ components: [] }).catch(() => {});
  const c = await cfg.get(guild.id, 'roomlock');
  const ch = guild.channels.cache.get(r.channel_id);
  const user = await i.client.users.fetch(r.user_id).catch(() => null);
  if (action === 'ok') {
    const mins = Math.min(1440, Math.max(5, Number(c.allow_minutes) || 60));
    await db.q("UPDATE room_lock_requests SET status='approved', decided_by=$2, decided_at=NOW() WHERE id=$1", [r.id, i.user.id]);
    await db.q(`INSERT INTO room_lock_allow(guild_id,channel_id,user_id,expires_at) VALUES($1,$2,$3,NOW()+make_interval(mins => $4))
      ON CONFLICT (guild_id,channel_id,user_id) DO UPDATE SET expires_at=EXCLUDED.expires_at`, [r.guild_id, r.channel_id, r.user_id, mins]);
    const m = await guild.members.fetch(r.user_id).catch(() => null);
    let problem = null;
    if (ch && !ch.isVoiceBased()) {
      if (!m) problem = 'العضو مش موجود في السيرفر.';
      else {
        try {
          await ch.permissionOverwrites.edit(m, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }, { reason: 'M̷e̷G̷z̷: موافقة المالك' });
          const p = ch.permissionsFor(m);
          if (!p?.has('ViewChannel')) problem = 'الصلاحية اتحطت لكن العضو لسه مش شايف الشانل (ممكن عنده رتبة بتمنع أو الشانل جوه كاتيجوري بصلاحيات تانية).';
        } catch (e) { problem = `البوت مقدرش يدّي الصلاحية: ${errTxt(e)}. اتأكد إن البوت عنده Manage Roles و Manage Channels وإن رتبته فوق رتبة العضو.`; }
      }
    }
    await i.update({ embeds: [embed(problem ? `⚠️ وافقت على دخول <@${r.user_id}> للشانل **${ch?.name}** لكن: ${problem}` : `✅ وافقت على دخول <@${r.user_id}> للروم **${ch?.name}** لمدة ${mins} دقيقة.`, problem ? '⚠️ الموافقة اتسجلت بس فيه مشكلة' : '🔓 تمت الموافقة')], components: [] });
    if (problem) return;
    if (m?.voice?.channelId && ch?.isVoiceBased()) await m.voice.setChannel(ch, 'M̷e̷G̷z̷: موافقة المالك').catch((e) => notifyOwner(guild, `وافقت على الدخول بس البوت مقدرش ينقل العضو للروم (${errTxt(e)}). محتاج صلاحية Move Members.`));
    user?.send({ embeds: [embed(`✅ مالك السيرفر وافق على دخولك للروم **${ch?.name}** في **${guild.name}**. تقدر تدخل دلوقتي (لمدة ${mins} دقيقة).`, '🔓 تمت الموافقة')] }).catch(() => {});
  } else {
    await db.q("UPDATE room_lock_requests SET status='rejected', decided_by=$2, decided_at=NOW() WHERE id=$1", [r.id, i.user.id]);
    await i.update({ embeds: [embed(`⛔ رفضت دخول <@${r.user_id}> للروم **${ch?.name}**.`, '🔒 تم الرفض')], components: [] });
    user?.send({ embeds: [embed(`⛔ مالك السيرفر رفض دخولك للروم **${ch?.name}** في **${guild.name}**.`, 'تم رفض الطلب')] }).catch(() => {});
  }
}


async function onRequestButton(i, chId) {
  if (!i.guild) return i.editReply('استخدمها من جوه السيرفر.');
  const c = await cfg.get(i.guild.id, 'roomlock');
  if (!(c.locked_text_channels || []).includes(chId)) return i.editReply('الشانل ده مش مقفول.');
  const m = i.member;
  if (m.id === i.guild.ownerId || (c.bypass_roles || []).some((r) => m.roles.cache.has(r))) return i.editReply('انت معفي، ادخل عادي.');
  const { rows } = await db.q('SELECT 1 FROM room_lock_allow WHERE guild_id=$1 AND channel_id=$2 AND user_id=$3 AND expires_at > NOW()', [i.guild.id, chId, m.id]);
  if (rows.length) return i.editReply('عندك سماح بالفعل.');
  const r = await createRequest(i.guild, chId, m, { ...c, notify_user: false });
  await i.editReply(r === 'fail' ? '⚠️ مقدرتش أوصّل الطلب لمالك السيرفر (الخاص عنده مقفول). كلمه مباشرة.' : r === 'dup' ? 'طلبك اتبعت قبل كده، استنى رد المالك.' : '🔒 طلب دخولك اتبعت لمالك السيرفر، هيوصلك رد في الخاص.');
}

// مزامنة الشانالات الكتابية: إخفاء المقفول، رجوع اللي اتشال، إزالة السماح المنتهي، ولوحة الطلب
async function sweepGuild(guild) {
  const c = await cfg.get(guild.id, 'roomlock');
  const locked = (c.locked_text_channels || []).filter((id) => id !== c.request_channel);
  const { rows: applied } = await db.q('SELECT channel_id FROM room_lock_applied WHERE guild_id=$1', [guild.id]);
  const me = guild.members.me;
  for (const ch of locked) {
    const chan = guild.channels.cache.get(ch);
    if (!chan || chan.isVoiceBased() || !chan.permissionOverwrites) continue;
    const ow = chan.permissionOverwrites.cache.get(guild.id);
    if (!ow || !ow.deny.has(P.ViewChannel)) {
      try {
        if (me && !me.permissions.has(P.Administrator)) await chan.permissionOverwrites.edit(me, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
        await chan.permissionOverwrites.edit(guild.id, { ViewChannel: false }, { reason: 'M̷e̷G̷z̷: قفل شانل' });
      } catch (e) { await notifyOwner(guild, `مقدرتش أقفل الشانل **${chan.name}**: ${errTxt(e)}. اتأكد إن البوت عنده Manage Roles و Manage Channels وإن رتبته عالية.`); continue; }
    }
    for (const r of c.bypass_roles || []) await chan.permissionOverwrites.edit(r, { ViewChannel: true }).catch(() => {});
    await db.q('INSERT INTO room_lock_applied(guild_id,channel_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [guild.id, ch]);
  }
  for (const { channel_id } of applied) if (!locked.includes(channel_id)) {
    const chan = guild.channels.cache.get(channel_id);
    if (chan?.permissionOverwrites) await chan.permissionOverwrites.edit(guild.id, { ViewChannel: null }, { reason: 'M̷e̷G̷z̷: فك القفل' }).catch(() => {});
    await db.q('DELETE FROM room_lock_applied WHERE guild_id=$1 AND channel_id=$2', [guild.id, channel_id]);
  }
  const { rows: exp } = await db.q('DELETE FROM room_lock_allow WHERE guild_id=$1 AND expires_at <= NOW() RETURNING channel_id, user_id', [guild.id]);
  for (const x of exp) {
    const chan = guild.channels.cache.get(x.channel_id);
    if (chan && !chan.isVoiceBased() && chan.permissionOverwrites) await chan.permissionOverwrites.delete(x.user_id, 'M̷e̷G̷z̷: انتهى السماح').catch(() => {});
  }
  // لوحة الطلب (اختيارية): الأمر /request-access بيشتغل في أي مكان حتى من غير لوحة
  if (!locked.length) return;
  const rc = c.request_channel && guild.channels.cache.get(c.request_channel);
  if (!rc || !rc.isTextBased()) { await notifyOwner(guild, 'فيه شانالات مقفولة بس مفيش «روم طلبات الدخول» متحدد في الداشبورد. العضو لازم يستخدم الأمر /request-access عشان يطلب دخول. حدد روم الطلبات علشان البوت ينشر لوحة فيها زراير الطلب.'); return; }
  const { rows: [pn] } = await db.q('SELECT * FROM room_lock_panel WHERE guild_id=$1', [guild.id]);
  const sig = c.request_channel + '|' + locked.join(',');
  if (pn && pn.sig === sig) return;
  const btns = locked.slice(0, 25).map((id) => new ButtonBuilder().setCustomId(`rlk:req:${id}`).setLabel(`طلب دخول: ${guild.channels.cache.get(id)?.name || id}`.slice(0, 80)).setEmoji('🔑').setStyle(ButtonStyle.Primary));
  const rows = []; for (let k = 0; k < btns.length; k += 5) rows.push(new ActionRowBuilder().addComponents(btns.slice(k, k + 5)));
  const payload = { embeds: [embed('فيه شانالات مقفولة. اضغط على الزرار اللي يناسبك وهيوصل طلبك لمالك السيرفر، ولما يوافق الشانل هيظهرلك.\nأو استخدم الأمر /request-access', '🔒 شانالات مقفولة')], components: rows };
  if (pn?.message_id) await rc.messages.delete(pn.message_id).catch(() => {});
  let msg = null;
  try { msg = await rc.send(payload); } catch (e) { await notifyOwner(guild, `مقدرتش أنشر لوحة طلبات الدخول في <#${rc.id}>: ${errTxt(e)}. البوت محتاج يشوف الروم ده ويبعت فيه رسائل ويضمّن الأزرار. لحد ما يتصلح استخدم الأمر /request-access.`); return; }
  await db.q('INSERT INTO room_lock_panel(guild_id,channel_id,message_id,sig) VALUES($1,$2,$3,$4) ON CONFLICT (guild_id) DO UPDATE SET channel_id=$2, message_id=$3, sig=$4', [guild.id, rc.id, msg.id, sig]);
}

async function onReady(client) {
  await init();
  const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('roomlock sweep', e.message)); };
  run();
  setInterval(run, 60000).unref();
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: onReady },
  { name: Events.VoiceStateUpdate, execute: onVoice },
  { name: Events.InteractionCreate, execute: onInteraction },
];

module.exports.lockedTextChannels = async (guild) => { const c = await cfg.get(guild.id, 'roomlock'); return (c.locked_text_channels || []).filter((id) => id !== c.request_channel); };
