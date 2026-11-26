// تذكيرات: /remind add (بعد كام وإيه) | list | cancel. التذكير بيوصل في الخاص، ولو الخاص مقفول في نفس الروم.
// مقفولة افتراضيًا (enabled=false).
const { Events, SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, err, EPH, parseDuration } = require('../utils');

const MAX_PER_USER = 10, MAX_MS = 30 * 864e5, MIN_MS = 10 * 1000;
let ready = null;
function init() {
  if (!ready) ready = db.q('CREATE TABLE IF NOT EXISTS reminders (id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, user_id TEXT, text TEXT, due_at TIMESTAMPTZ, done BOOLEAN DEFAULT FALSE)').catch((e) => { ready = null; throw e; });
  return ready;
}
async function active(gid) {
  const c = await cfg.get(gid, 'reminders');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'reminders').catch(() => true))) return null;
  return c;
}

async function command(i) {
  const c = await active(i.guild.id);
  if (!c) return i.reply({ embeds: [err('التذكيرات مش مفعّلة في السيرفر ده.')], flags: EPH });
  await init();
  const sub = i.options.getSubcommand();
  if (sub === 'list') {
    const { rows } = await db.q('SELECT id, text, due_at FROM reminders WHERE guild_id=$1 AND user_id=$2 AND done=FALSE ORDER BY due_at LIMIT 10', [i.guild.id, i.user.id]);
    if (!rows.length) return i.reply({ embeds: [embed('مفيش تذكيرات عندك.')], flags: EPH });
    return i.reply({ embeds: [embed(rows.map((r) => `**#${r.id}** <t:${Math.floor(new Date(r.due_at).getTime() / 1000)}:R> · ${String(r.text).slice(0, 100)}`).join('\n'), '⏰ تذكيراتك')], flags: EPH });
  }
  if (sub === 'cancel') {
    const id = i.options.getInteger('الرقم', true);
    const { rows } = await db.q('UPDATE reminders SET done=TRUE WHERE id=$1 AND guild_id=$2 AND user_id=$3 AND done=FALSE RETURNING id', [id, i.guild.id, i.user.id]);
    return i.reply({ embeds: [rows.length ? embed('اتلغى التذكير ✅') : err('مفيش تذكير بالرقم ده عندك.')], flags: EPH });
  }
  const ms = parseDuration(i.options.getString('بعد', true));
  if (!ms || ms < MIN_MS || ms > MAX_MS) return i.reply({ embeds: [err('المدة غلط. اكتب زي: 30m أو 2h أو 1d (من 10 ثواني لحد 30 يوم).')], flags: EPH });
  const { rows: [n] } = await db.q('SELECT COUNT(*)::int AS n FROM reminders WHERE guild_id=$1 AND user_id=$2 AND done=FALSE', [i.guild.id, i.user.id]);
  if (n.n >= MAX_PER_USER) return i.reply({ embeds: [err(`وصلت للحد الأقصى (${MAX_PER_USER} تذكيرات).`)], flags: EPH });
  const text = i.options.getString('التذكير', true).slice(0, 500);
  const due = new Date(Date.now() + ms);
  const { rows: [r] } = await db.q('INSERT INTO reminders(guild_id,channel_id,user_id,text,due_at) VALUES($1,$2,$3,$4,$5) RETURNING id', [i.guild.id, i.channelId, i.user.id, text, due]);
  return i.reply({ embeds: [embed(`تمام، هفكرك <t:${Math.floor(due.getTime() / 1000)}:R> (رقم #${r.id}).`)], flags: EPH });
}

async function deliver(client) {
  await init();
  const { rows } = await db.q('SELECT * FROM reminders WHERE done=FALSE AND due_at <= NOW() ORDER BY due_at LIMIT 25');
  for (const r of rows) {
    const { rows: got } = await db.q('UPDATE reminders SET done=TRUE WHERE id=$1 AND done=FALSE RETURNING id', [r.id]);
    if (!got.length) continue;
    if (!(await active(r.guild_id).catch(() => null))) continue; // الخدمة اتقفلت: بنلغي من غير إرسال
    const e = embed(String(r.text).slice(0, 1500), '⏰ تذكير');
    const u = await client.users.fetch(r.user_id).catch(() => null);
    const dm = u ? await u.send({ embeds: [e] }).then(() => true).catch(() => false) : false;
    if (!dm) { const ch = client.channels.cache.get(r.channel_id); await ch?.send?.({ content: `<@${r.user_id}>`, embeds: [e], allowedMentions: { users: [r.user_id] } }).catch(() => {}); }
  }
}

module.exports = [{ name: Events.ClientReady, once: true, execute: (client) => { setInterval(() => deliver(client).catch((e) => console.error('reminders', e.message)), 20000).unref(); } }];
module.exports.deliver = deliver;
module.exports.cmds = [{
  category: '⏰ التذكيرات',
  data: new B().setName('remind').setDescription('ذكّرني بحاجة').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('add').setDescription('اعمل تذكير')
      .addStringOption((o) => o.setName('بعد').setDescription('بعد قد إيه: 30m أو 2h أو 1d').setRequired(true))
      .addStringOption((o) => o.setName('التذكير').setDescription('أفكرك بإيه').setRequired(true).setMaxLength(500)))
    .addSubcommand((s) => s.setName('list').setDescription('تذكيراتك'))
    .addSubcommand((s) => s.setName('cancel').setDescription('الغي تذكير').addIntegerOption((o) => o.setName('الرقم').setDescription('رقم التذكير').setRequired(true))),
  execute: command,
}];
