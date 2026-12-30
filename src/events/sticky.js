// رسائل ثابتة: /sticky set|remove في الروم، والبوت يعيد نشر الرسالة تحت آخر شات.
// مقفولة افتراضيًا (enabled=false). للإدارة بس (Manage Messages).
const { Events, SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, err, EPH } = require('../utils');

const DELAY = 6000;
let ready = null;
function init() {
  if (!ready) ready = db.q('CREATE TABLE IF NOT EXISTS sticky_messages (guild_id TEXT, channel_id TEXT, content TEXT, last_id TEXT, PRIMARY KEY (guild_id, channel_id))').catch((e) => { ready = null; throw e; });
  return ready;
}
async function active(gid) {
  const c = await cfg.get(gid, 'sticky');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'sticky').catch(() => true))) return null;
  return c;
}
const timers = new Map();
const known = new Map(); // channel -> {t, row}

async function repost(ch) {
  const c = await active(ch.guild.id); if (!c) return;
  const { rows: [row] } = await db.q('SELECT * FROM sticky_messages WHERE guild_id=$1 AND channel_id=$2', [ch.guild.id, ch.id]);
  if (!row) return;
  if (!ch.permissionsFor(ch.guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) return;
  if (row.last_id) await ch.messages.delete(row.last_id).catch(() => {});
  const m = await ch.send({ embeds: [embed(row.content, '📌 رسالة ثابتة')], allowedMentions: { parse: [] } }).catch(() => null);
  if (m) await db.q('UPDATE sticky_messages SET last_id=$3 WHERE guild_id=$1 AND channel_id=$2', [ch.guild.id, ch.id, m.id]);
}

async function onMessage(m) {
  if (!m.guild || m.author?.id === m.client.user.id) return;
  const k = m.channelId; const c = known.get(k);
  let row = c && Date.now() - c.t < 20000 ? c.row : undefined;
  if (row === undefined) {
    try {
      if (!(await active(m.guild.id))) return;
      await init();
      const r = await db.q('SELECT 1 FROM sticky_messages WHERE guild_id=$1 AND channel_id=$2', [m.guild.id, k]);
      row = r.rows[0] || null; known.set(k, { t: Date.now(), row });
    } catch (e) {
      // ضغط/قطعة قاعدة عابرة: تخطي الرسالة دي بهدوء وكاش قصير، من غير ما
      // الخطأ يطلع لروم الأخطاء مع كل رسالة شات.
      if (db.isTransientDbError(e)) { known.set(k, { t: Date.now(), row: null }); return; }
      throw e;
    }
  }
  if (!row) return;
  clearTimeout(timers.get(k));
  timers.set(k, setTimeout(() => { timers.delete(k); repost(m.channel).catch((e) => console.error('sticky', e.message)); }, DELAY));
}

async function command(i) {
  const c = await active(i.guild.id);
  if (!c) return i.reply({ embeds: [err('الرسائل الثابتة مش مفعّلة في السيرفر ده.')], flags: EPH });
  if (!i.member.permissions.has(P.ManageMessages)) return i.reply({ embeds: [err('الأمر ده لأصحاب صلاحية Manage Messages.')], flags: EPH });
  await init();
  known.delete(i.channelId);
  if (i.options.getSubcommand() === 'remove') {
    const { rows: [row] } = await db.q('SELECT * FROM sticky_messages WHERE guild_id=$1 AND channel_id=$2', [i.guild.id, i.channelId]);
    if (row?.last_id) await i.channel.messages.delete(row.last_id).catch(() => {});
    await db.q('DELETE FROM sticky_messages WHERE guild_id=$1 AND channel_id=$2', [i.guild.id, i.channelId]);
    return i.reply({ embeds: [embed('اتشالت الرسالة الثابتة من الروم ده ✅')], flags: EPH });
  }
  const { rows: [n] } = await db.q('SELECT COUNT(*)::int AS n FROM sticky_messages WHERE guild_id=$1', [i.guild.id]);
  const { rows: [ex] } = await db.q('SELECT 1 FROM sticky_messages WHERE guild_id=$1 AND channel_id=$2', [i.guild.id, i.channelId]);
  if (!ex && n.n >= (Number(c.max_channels) || 10)) return i.reply({ embeds: [err('وصلت للحد الأقصى من الرومات الثابتة.')], flags: EPH });
  const text = i.options.getString('النص', true).slice(0, 1800);
  await db.q('INSERT INTO sticky_messages(guild_id,channel_id,content) VALUES($1,$2,$3) ON CONFLICT (guild_id,channel_id) DO UPDATE SET content=$3', [i.guild.id, i.channelId, text]);
  await i.reply({ embeds: [embed('اتثبتت الرسالة ✅ وهتظهر تحت آخر شات.')], flags: EPH });
  repost(i.channel).catch(() => {});
}

module.exports = [{ name: Events.MessageCreate, execute: onMessage }];
module.exports.cmds = [{
  category: '📌 الرسائل الثابتة',
  data: new B().setName('sticky').setDescription('رسالة ثابتة تحت آخر شات في الروم').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('set').setDescription('ثبّت رسالة في الروم ده').addStringOption((o) => o.setName('النص').setDescription('نص الرسالة').setRequired(true).setMaxLength(1800)))
    .addSubcommand((s) => s.setName('remove').setDescription('شيل الرسالة الثابتة من الروم ده')),
  execute: command,
}];
