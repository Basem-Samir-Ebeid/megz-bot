// مهام شخصية: /todo add|done|list|clear — لكل عضو في كل سيرفر (بتتشارك خدمة reminders:
// نفس التفعيل ونفس إعدادات الوصول، والداشبورد بيعرضها من نفس الجدول — شوف INTEGRATION.md).
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, ok, err, EPH } = require('../utils');

const MAX_OPEN = 50;
let ready = null;
function init() {
  if (!ready) {
    ready = db.q(`CREATE TABLE IF NOT EXISTS todos (
      id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, text TEXT,
      done BOOLEAN DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW())`)
      .catch((e) => { ready = null; throw e; });
  }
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
  if (!c) return i.reply({ embeds: [err('المهام مش مفعّلة هنا (بتتبع خدمة التذكيرات).')], flags: EPH });
  await init();
  const sub = i.options.getSubcommand();

  if (sub === 'add') {
    const { rows: [n] } = await db.q('SELECT COUNT(*)::int AS n FROM todos WHERE guild_id=$1 AND user_id=$2 AND done=FALSE', [i.guild.id, i.user.id]);
    if (n.n >= MAX_OPEN) return i.reply({ embeds: [err(`عندك ${MAX_OPEN} مهمة مفتوحة — خلّص أو امسح شوية الأول.`)], flags: EPH });
    const text = i.options.getString('المهمة', true).slice(0, 300);
    const { rows: [r] } = await db.q('INSERT INTO todos(guild_id,user_id,text) VALUES($1,$2,$3) RETURNING id', [i.guild.id, i.user.id, text]);
    return i.reply({ embeds: [ok(`اتضافت المهمة #${r.id}: ${text}`)], flags: EPH });
  }
  if (sub === 'list') {
    const { rows } = await db.q('SELECT id, text, done FROM todos WHERE guild_id=$1 AND user_id=$2 ORDER BY done, id LIMIT 50', [i.guild.id, i.user.id]);
    if (!rows.length) return i.reply({ embeds: [embed('مفيش مهام عندك. 🎉')], flags: EPH });
    const lines = rows.map((r) => `${r.done ? '✅' : '⬜'} **#${r.id}** ${String(r.text).slice(0, 150)}`);
    return i.reply({ embeds: [embed(lines.join('\n'), '📝 مهامك')], flags: EPH });
  }
  if (sub === 'done') {
    const id = i.options.getInteger('الرقم', true);
    const { rows: [r] } = await db.q('SELECT done FROM todos WHERE id=$1 AND guild_id=$2 AND user_id=$3', [id, i.guild.id, i.user.id]);
    if (!r) return i.reply({ embeds: [err('مفيش مهمة بالرقم ده عندك.')], flags: EPH });
    await db.q('UPDATE todos SET done=$1 WHERE id=$2', [!r.done, id]);
    return i.reply({ embeds: [ok(r.done ? `رجّعت المهمة #${id} مفتوحة.` : `خلّصت المهمة #${id} ✅`)], flags: EPH });
  }
  // clear: بيمسح المنجزة بس (المفتوحة بتفضل)
  const { rowCount } = await db.q('DELETE FROM todos WHERE guild_id=$1 AND user_id=$2 AND done=TRUE', [i.guild.id, i.user.id]);
  return i.reply({ embeds: [ok(`اتمسح ${rowCount} مهمة منجزة. المهام المفتوحة زي ما هي.`)], flags: EPH });
}

module.exports = {
  category: '⏰ التذكيرات',
  data: new B().setName('todo').setDescription('مهامك الشخصية').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('add').setDescription('زوّد مهمة').addStringOption((o) => o.setName('المهمة').setDescription('المهمة').setRequired(true).setMaxLength(300)))
    .addSubcommand((s) => s.setName('list').setDescription('مهامك'))
    .addSubcommand((s) => s.setName('done').setDescription('علّم مهمة كمخلّصة (أو ارجع فيها)').addIntegerOption((o) => o.setName('الرقم').setDescription('رقم المهمة').setRequired(true)))
    .addSubcommand((s) => s.setName('clear').setDescription('امسح المهام المنجزة')),
  execute: command,
};
module.exports.init = init;
