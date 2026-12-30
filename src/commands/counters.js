// /counters — إدارة عدّادات الإحصائيات (أسماء رومات بتتحدث تلقائيًا) من جوه ديسكورد.
// نفس التعريفات بتتظبط من الداشبورد كمان (خدمة stats ← counters). صلاحية: إدارة السيرفر.
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P, ChannelType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, err, EPH } = require('../utils');
const counters = require('../counters');

const MAX_COUNTERS = 25;
const typeChoices = counters.TYPES.map((t) => ({ name: counters.TYPE_LABELS[t], value: t }));

async function getList(gid) {
  const s = await cfg.get(gid, 'stats');
  return { s, list: Array.isArray(s.counters) ? [...s.counters] : [] };
}

async function execute(i) {
  if (!i.memberPermissions?.has(P.ManageGuild)) return i.reply({ embeds: [err('الأمر ده محتاج صلاحية إدارة السيرفر.')], flags: EPH });
  if (!(await access.ok(i.guild.id, 'stats').catch(() => false))) return i.reply({ embeds: [err('خدمة الإحصائيات مش متاحة في السيرفر ده.')], flags: EPH });
  const sub = i.options.getSubcommand();
  const gid = i.guild.id;

  if (sub === 'list') {
    const { s, list } = await getList(gid);
    const defs = counters.buildDefinitions(s);
    if (!defs.length) return i.reply({ embeds: [embed('مفيش عدّادات مظبطة لسه. ضيف أول عدّاد بـ `/counters add` أو من الداشبورد.', '📊 العدّادات')], flags: EPH });
    const lines = defs.map((d, n) => {
      const vars = counters.computeVars(i.guild, d, s.timezone);
      const now = vars ? counters.renderTemplate(d, vars, i.guild.channels.cache.get(d.channel_id)?.name) : '—';
      return `${n + 1}. <#${d.channel_id}> — ${counters.TYPE_LABELS[d.type]}${d.legacy ? ' (قديم)' : ''}\nالاسم الحالي المتوقع: \`${now}\``;
    });
    return i.reply({ embeds: [embed(lines.join('\n').slice(0, 4000), '📊 العدّادات')], flags: EPH });
  }

  if (sub === 'update') {
    await i.deferReply({ flags: EPH });
    const r = await counters.sweepGuild(i.guild, { force: true }).catch((e) => ({ error: e.message }));
    if (r.error) return i.editReply({ embeds: [err(`حصل خطأ: ${r.error}`)] });
    return i.editReply({ embeds: [embed(`اتحدّث ${r.renamed} عدّاد، واتتخطى ${r.skipped} (نفس الاسم أو لسه بدري)، واتعطّل ${r.disabled}.`, '📊 تحديث العدّادات')] });
  }

  if (sub === 'remove') {
    const ch = i.options.getChannel('الروم', true);
    const { list } = await getList(gid);
    const next = list.filter((c) => String(c?.channel_id) !== ch.id);
    const { s } = await getList(gid);
    const legacyHit = [s.members_channel, s.bots_channel, s.voice_channel].includes(ch.id);
    if (next.length === list.length && !legacyHit) return i.reply({ embeds: [err('الروم دي مش مربوطة بعدّاد من القائمة. (لو ده عدّاد قديم، شيله من الداشبورد.)')], flags: EPH });
    if (next.length !== list.length) await cfg.set(gid, 'stats', { counters: next });
    if (legacyHit) {
      const patch = {};
      if (s.members_channel === ch.id) patch.members_channel = null;
      if (s.bots_channel === ch.id) patch.bots_channel = null;
      if (s.voice_channel === ch.id) patch.voice_channel = null;
      await cfg.set(gid, 'stats', patch);
    }
    await counters.init().then(() => db.q('DELETE FROM counter_state WHERE guild_id=$1 AND channel_id=$2', [gid, ch.id])).catch(() => {});
    return i.reply({ embeds: [embed(`اتشال العدّاد من <#${ch.id}> ✅ (اسم الروم هيفضل زي ما هو لحد ما تغيره بنفسك)`)], flags: EPH });
  }

  // add
  const type = i.options.getString('النوع', true);
  const ch = i.options.getChannel('الروم', true);
  const template = i.options.getString('القالب') || null;
  const role = i.options.getRole('الرتبة');
  const goal = i.options.getInteger('الهدف');
  const of = i.options.getString('نوع-الهدف') || 'members';
  if (type === 'role' && !role) return i.reply({ embeds: [err('عدّاد الرتبة محتاج تختار رتبة.')], flags: EPH });
  if (type === 'goal' && !(goal > 0)) return i.reply({ embeds: [err('عدّاد الهدف محتاج رقم هدف أكبر من صفر.')], flags: EPH });
  const { list } = await getList(gid);
  const def = counters.normalizeDef({ type, channel_id: ch.id, template, role_id: role?.id || null, goal, of });
  if (!def) return i.reply({ embeds: [err('بيانات العدّاد مش كاملة.')], flags: EPH });
  const existing = list.findIndex((c) => String(c?.channel_id) === ch.id);
  if (existing >= 0) list[existing] = def;
  else {
    if (list.length >= MAX_COUNTERS) return i.reply({ embeds: [err(`وصلت لحد ${MAX_COUNTERS} عدّاد. شيل واحد الأول.`)], flags: EPH });
    list.push(def);
  }
  await cfg.set(gid, 'stats', { counters: list });
  await counters.init().then(() => db.q('DELETE FROM counter_state WHERE guild_id=$1 AND channel_id=$2', [gid, ch.id])).catch(() => {});
  const vars = counters.computeVars(i.guild, def, null);
  const preview = vars ? counters.renderTemplate(def, vars, ch.name) : '—';
  return i.reply({ embeds: [embed(`اتظبط عدّاد ${counters.TYPE_LABELS[type]} على <#${ch.id}> ✅\nالاسم هيبقى: \`${preview}\` (بيتحدث تلقائيًا، بحد أقصى إعادة تسمية كل ٥ دقايق للروم)`)], flags: EPH });
}

module.exports = [{
  category: '🛡️ الإدارة',
  data: new B().setName('counters').setDescription('عدّادات الإحصائيات: أسماء رومات بتتحدث تلقائيًا بالأرقام')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('add').setDescription('ضيف عدّاد أو عدّل عدّاد روم')
      .addStringOption((o) => o.setName('النوع').setDescription('نوع العدّاد').setRequired(true).addChoices(...typeChoices))
      .addChannelOption((o) => o.setName('الروم').setDescription('الروم اللي اسمها هيبقى العدّاد').setRequired(true)
        .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildText, ChannelType.GuildCategory, ChannelType.GuildAnnouncement))
      .addStringOption((o) => o.setName('القالب').setDescription('نص الاسم: استخدم {count} و{goal} و{remaining} و{percent} و{date} و{time}').setMaxLength(100))
      .addRoleOption((o) => o.setName('الرتبة').setDescription('مطلوبة لعدّاد الرتبة بس'))
      .addIntegerOption((o) => o.setName('الهدف').setDescription('مطلوب لعدّاد الهدف بس').setMinValue(1))
      .addStringOption((o) => o.setName('نوع-الهدف').setDescription('عدّاد الهدف بيعدّ إيه؟ (الافتراضي: كل الأعضاء)').addChoices(...typeChoices.filter((c) => c.value !== 'goal' && c.value !== 'date'))))
    .addSubcommand((s) => s.setName('list').setDescription('اعرض كل العدّادات وقيمها الحالية'))
    .addSubcommand((s) => s.setName('remove').setDescription('شيل عدّاد روم')
      .addChannelOption((o) => o.setName('الروم').setDescription('الروم').setRequired(true)))
    .addSubcommand((s) => s.setName('update').setDescription('حدّث كل العدّادات دلوقتي فورًا')),
  execute,
}];
