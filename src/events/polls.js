// التصويتات: /poll بأزرار (حتى 5 اختيارات) ووقت محدد، النتيجة بتتحدث لايف وبتتقفل لوحدها.
// مقفولة افتراضيًا (enabled=false).
const { Events, SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P, EmbedBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, err, EPH } = require('../utils');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS polls (
        id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, user_id TEXT, question TEXT,
        options JSONB, ends_at TIMESTAMPTZ, ended BOOLEAN DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q('CREATE TABLE IF NOT EXISTS poll_votes (poll_id INT, user_id TEXT, choice SMALLINT, PRIMARY KEY (poll_id, user_id))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function active(guild) {
  const c = await cfg.get(guild.id, 'polls');
  if (!c.enabled) return null;
  if (!(await access.ok(guild.id, 'polls').catch(() => true))) return null;
  return c;
}
const canCreate = (member, c) => member.permissions.has(P.ManageMessages) || (c.creator_roles || []).some((r) => member.roles.cache.has(r));

async function tally(id, n) {
  const { rows } = await db.q('SELECT choice, COUNT(*)::int AS n FROM poll_votes WHERE poll_id=$1 GROUP BY choice', [id]);
  return Array.from({ length: n }, (_, k) => rows.find((r) => r.choice === k)?.n || 0);
}
function render(p, counts, ended) {
  const opts = p.options; const total = counts.reduce((a, b) => a + b, 0);
  const lines = opts.map((o, k) => {
    const pct = total ? Math.round((counts[k] / total) * 100) : 0;
    return `**${k + 1}. ${o}**\n${'█'.repeat(Math.round(pct / 10))}${'░'.repeat(10 - Math.round(pct / 10))} ${pct}% (${counts[k]})`;
  });
  const e = new EmbedBuilder().setColor(ended ? 0x8d8daa : 0x7c5cff).setTitle(`📊 ${String(p.question).slice(0, 240)}`)
    .setDescription(lines.join('\n\n').slice(0, 4000))
    .setFooter({ text: ended ? `انتهى · ${total} صوت` : `${total} صوت · ينتهي` }).setTimestamp(new Date(p.ends_at));
  const rows = [];
  const btns = opts.map((o, k) => new ButtonBuilder().setCustomId(`pol:${p.id}:${k}`).setLabel(`${k + 1}. ${o}`.slice(0, 80)).setStyle(ButtonStyle.Primary).setDisabled(!!ended));
  rows.push(new ActionRowBuilder().addComponents(btns));
  return { embeds: [e], components: rows, allowedMentions: { parse: [] } };
}

async function create(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('التصويتات مش مفعّلة في السيرفر ده.')], flags: EPH });
  if (!canCreate(i.member, c)) return i.reply({ embeds: [err('إنشاء تصويت لأصحاب صلاحية Manage Messages أو الرتب المسموحة.')], flags: EPH });
  const ch = i.channel;
  if (!ch?.permissionsFor(i.guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) return i.reply({ embeds: [err('البوت مش قادر يبعت في الروم ده.')], flags: EPH });
  const options = [1, 2, 3, 4, 5].map((n) => i.options.getString('اختيار' + n)).filter(Boolean).map((s) => s.trim().slice(0, 70)).filter(Boolean);
  if (options.length < 2) return i.reply({ embeds: [err('لازم اختيارين على الأقل.')], flags: EPH });
  const mins = Math.min(10080, Math.max(1, i.options.getInteger('المدة') || Number(c.default_minutes) || 60));
  await init();
  const endsAt = new Date(Date.now() + mins * 60000);
  const { rows: [p] } = await db.q('INSERT INTO polls(guild_id,channel_id,user_id,question,options,ends_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [i.guild.id, ch.id, i.user.id, i.options.getString('السؤال', true).slice(0, 240), JSON.stringify(options), endsAt]);
  p.options = options;
  const msg = await ch.send(render(p, options.map(() => 0), false)).catch(async (e) => { await db.q('DELETE FROM polls WHERE id=$1', [p.id]); throw e; });
  await db.q('UPDATE polls SET message_id=$2 WHERE id=$1', [p.id, msg.id]);
  return i.reply({ embeds: [embed(`التصويت اتنشر ✅ وهيخلص بعد ${mins} دقيقة.`)], flags: EPH });
}

async function onInteraction(i) {
  if (!i.isButton() || !i.customId.startsWith('pol:') || !i.guild) return;
  const [, idStr, chStr] = i.customId.split(':');
  const c = await active(i.guild);
  if (!c) return i.reply({ content: 'التصويتات مش مفعّلة دلوقتي.', ephemeral: true });
  await init();
  const { rows: [p] } = await db.q('SELECT * FROM polls WHERE id=$1 AND guild_id=$2', [Number(idStr), i.guild.id]);
  if (!p) return i.reply({ content: 'التصويت مش موجود.', ephemeral: true });
  if (p.ended || new Date(p.ends_at) <= new Date()) return i.reply({ content: 'التصويت خلص.', ephemeral: true });
  const k = Number(chStr);
  if (!(k >= 0 && k < p.options.length)) return;
  const { rows: [ex] } = await db.q('SELECT choice FROM poll_votes WHERE poll_id=$1 AND user_id=$2', [p.id, i.user.id]);
  if (ex && ex.choice === k) await db.q('DELETE FROM poll_votes WHERE poll_id=$1 AND user_id=$2', [p.id, i.user.id]);
  else await db.q('INSERT INTO poll_votes(poll_id,user_id,choice) VALUES($1,$2,$3) ON CONFLICT (poll_id,user_id) DO UPDATE SET choice=$3', [p.id, i.user.id, k]);
  return i.update(render(p, await tally(p.id, p.options.length), false));
}

async function closeDue(client) {
  await init();
  const { rows } = await db.q('SELECT * FROM polls WHERE ended=FALSE AND ends_at <= NOW() LIMIT 20');
  for (const p of rows) {
    await db.q('UPDATE polls SET ended=TRUE WHERE id=$1', [p.id]);
    const ch = client.channels.cache.get(p.channel_id);
    const msg = ch && p.message_id ? await ch.messages.fetch(p.message_id).catch(() => null) : null;
    if (msg) await msg.edit(render(p, await tally(p.id, p.options.length), true)).catch(() => {});
  }
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: (client) => { setInterval(() => closeDue(client).catch((e) => console.error('polls close', e.message)), 60000).unref(); } },
  { name: Events.InteractionCreate, execute: onInteraction },
];
module.exports.cmds = [{
  category: '📊 التصويتات',
  data: new B().setName('poll').setDescription('اعمل تصويت بأزرار').setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('السؤال').setDescription('سؤال التصويت').setRequired(true).setMaxLength(240))
    .addStringOption((o) => o.setName('اختيار1').setDescription('الاختيار الأول').setRequired(true).setMaxLength(70))
    .addStringOption((o) => o.setName('اختيار2').setDescription('الاختيار التاني').setRequired(true).setMaxLength(70))
    .addStringOption((o) => o.setName('اختيار3').setDescription('اختيار تالت').setMaxLength(70))
    .addStringOption((o) => o.setName('اختيار4').setDescription('اختيار رابع').setMaxLength(70))
    .addStringOption((o) => o.setName('اختيار5').setDescription('اختيار خامس').setMaxLength(70))
    .addIntegerOption((o) => o.setName('المدة').setDescription('مدة التصويت بالدقايق (الافتراضي من الداشبورد)').setMinValue(1).setMaxValue(10080)),
  cooldown: 5,
  execute: create,
}];
