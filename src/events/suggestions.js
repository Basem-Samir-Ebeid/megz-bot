// نظام الاقتراحات: /suggest بينزل اقتراح في روم مخصوص بأزرار تصويت، والإدارة بتوافق أو ترفض بزرار.
// مقفول افتراضيًا (enabled=false).
const { Events, SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P, EmbedBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, err, EPH } = require('../utils');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS suggestions (
        id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, user_id TEXT, content TEXT,
        status TEXT DEFAULT 'open', decided_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q('CREATE TABLE IF NOT EXISTS suggestion_votes (sid INT, user_id TEXT, vote SMALLINT, PRIMARY KEY (sid, user_id))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function active(guild) {
  const c = await cfg.get(guild.id, 'suggestions');
  if (!c.enabled) return null;
  if (!(await access.ok(guild.id, 'suggestions').catch(() => true))) return null;
  return c;
}
const isStaff = (member, c) => member.permissions.has(P.ManageGuild) || (c.staff_roles || []).some((r) => member.roles.cache.has(r));
const COLORS = { open: 0x7c5cff, approved: 0x2ecc71, denied: 0xff5c7a };
const TITLES = { open: '💡 اقتراح جديد', approved: '✅ اقتراح مقبول', denied: '❌ اقتراح مرفوض' };

async function counts(id) {
  const { rows } = await db.q('SELECT vote, COUNT(*)::int AS n FROM suggestion_votes WHERE sid=$1 GROUP BY vote', [id]);
  return { up: rows.find((r) => r.vote === 1)?.n || 0, down: rows.find((r) => r.vote === -1)?.n || 0 };
}
function render(s, c, { up, down }, by) {
  const e = new EmbedBuilder().setColor(COLORS[s.status]).setTitle(TITLES[s.status])
    .setDescription(String(s.content).slice(0, 3500))
    .addFields({ name: 'التصويت', value: `👍 ${up}  ·  👎 ${down}` });
  if (!c.anonymous) e.setFooter({ text: `من: ${s.author_name || s.user_id}` });
  if (s.status !== 'open' && by) e.addFields({ name: s.status === 'approved' ? 'اتقبل بواسطة' : 'اترفض بواسطة', value: `<@${by}>` });
  const vote = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`sgs:up:${s.id}`).setEmoji('👍').setStyle(ButtonStyle.Secondary).setDisabled(s.status !== 'open'),
    new ButtonBuilder().setCustomId(`sgs:down:${s.id}`).setEmoji('👎').setStyle(ButtonStyle.Secondary).setDisabled(s.status !== 'open'));
  const staff = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`sgs:ok:${s.id}`).setLabel('قبول').setStyle(ButtonStyle.Success).setDisabled(s.status !== 'open'),
    new ButtonBuilder().setCustomId(`sgs:no:${s.id}`).setLabel('رفض').setStyle(ButtonStyle.Danger).setDisabled(s.status !== 'open'));
  return { embeds: [e], components: [vote, staff], allowedMentions: { parse: [] } };
}

const last = new Map();
async function suggest(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('نظام الاقتراحات مش مفعّل في السيرفر ده.')], flags: EPH });
  const ch = c.channel && i.guild.channels.cache.get(c.channel);
  if (!ch || !ch.isTextBased()) return i.reply({ embeds: [err('روم الاقتراحات مش متحدد. بلّغ الإدارة.')], flags: EPH });
  if (!ch.permissionsFor(i.guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) return i.reply({ embeds: [err('البوت مش قادر يبعت في روم الاقتراحات. بلّغ الإدارة.')], flags: EPH });
  const k = i.guild.id + i.user.id;
  if ((last.get(k) || 0) > Date.now()) return i.reply({ embeds: [err('استنى دقيقة بين كل اقتراح والتاني.')], flags: EPH });
  last.set(k, Date.now() + 60000);
  await init();
  const text = i.options.getString('الاقتراح', true).trim().slice(0, 1500);
  const { rows: [s] } = await db.q('INSERT INTO suggestions(guild_id,channel_id,user_id,content) VALUES($1,$2,$3,$4) RETURNING *', [i.guild.id, ch.id, i.user.id, text]);
  s.author_name = i.member?.displayName || i.user.username;
  const msg = await ch.send(render(s, c, { up: 0, down: 0 })).catch(async (e) => { await db.q('DELETE FROM suggestions WHERE id=$1', [s.id]); throw e; });
  await db.q('UPDATE suggestions SET message_id=$2 WHERE id=$1', [s.id, msg.id]);
  return i.reply({ embeds: [embed(`اقتراحك اتنشر في <#${ch.id}> ✅`)], flags: EPH });
}

async function onInteraction(i) {
  if (!i.isButton() || !i.customId.startsWith('sgs:') || !i.guild) return;
  const [, action, idStr] = i.customId.split(':');
  const c = await active(i.guild);
  if (!c) return i.reply({ content: 'نظام الاقتراحات مش مفعّل دلوقتي.', ephemeral: true });
  await init();
  const { rows: [s] } = await db.q('SELECT * FROM suggestions WHERE id=$1 AND guild_id=$2', [Number(idStr), i.guild.id]);
  if (!s) return i.reply({ content: 'الاقتراح مش موجود.', ephemeral: true });
  if (s.status !== 'open') return i.reply({ content: 'الاقتراح ده اتقفل.', ephemeral: true });
  s.author_name = (await i.guild.members.fetch(s.user_id).catch(() => null))?.displayName;
  if (action === 'up' || action === 'down') {
    const v = action === 'up' ? 1 : -1;
    const { rows: [ex] } = await db.q('SELECT vote FROM suggestion_votes WHERE sid=$1 AND user_id=$2', [s.id, i.user.id]);
    if (ex?.vote === v) await db.q('DELETE FROM suggestion_votes WHERE sid=$1 AND user_id=$2', [s.id, i.user.id]);
    else await db.q('INSERT INTO suggestion_votes(sid,user_id,vote) VALUES($1,$2,$3) ON CONFLICT (sid,user_id) DO UPDATE SET vote=$3', [s.id, i.user.id, v]);
    return i.update(render(s, c, await counts(s.id)));
  }
  if (!isStaff(i.member, c)) return i.reply({ content: 'القرار للإدارة بس (صلاحية إدارة السيرفر Manage Server أو رتبة الطاقم).', ephemeral: true });
  const status = action === 'ok' ? 'approved' : 'denied';
  await db.q('UPDATE suggestions SET status=$2, decided_by=$3 WHERE id=$1', [s.id, status, i.user.id]);
  s.status = status;
  await i.update(render(s, c, await counts(s.id), i.user.id));
  if (c.dm_author) { const u = await i.client.users.fetch(s.user_id).catch(() => null); await u?.send({ embeds: [embed(`اقتراحك في **${i.guild.name}** ${status === 'approved' ? 'اتقبل ✅' : 'اترفض ❌'}\n> ${String(s.content).slice(0, 300)}`)] }).catch(() => {}); }
}

module.exports = [{ name: Events.InteractionCreate, execute: onInteraction }];
module.exports.cmds = [{
  category: '💡 الاقتراحات',
  data: new B().setName('suggest').setDescription('ابعت اقتراح للسيرفر').setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('الاقتراح').setDescription('اكتب اقتراحك').setRequired(true).setMaxLength(1500)),
  cooldown: 5,
  execute: suggest,
}];
