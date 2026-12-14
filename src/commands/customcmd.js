// /customcmd — معاينة واختبار قوالب الأوامر المخصصة (TagScript) من غير أي تنفيذ فعلي للأكشنز أو حفظ للمتغيرات.
const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType } = require('discord.js');
const cfg = require('../config');
const tagscript = require('../tagscript');
const msgs = require('../message');
const { embed, err, EPH } = require('../utils');

const category = '🧰 أدوات';

function dryCtx(i, args) {
  return {
    user: { id: i.user.id, name: i.user.username, tag: i.user.tag, mention: `<@${i.user.id}>`, displayName: i.member?.displayName || i.user.username },
    server: { id: i.guild.id, name: i.guild.name, members: i.guild.memberCount, channels: i.guild.channels.cache.size, roles: i.guild.roles.cache.size },
    channel: { id: i.channelId, name: i.channel?.name || '', mention: `<#${i.channelId}>` },
    args, argstext: args.join(' '),
    legacy: i.member ? msgs.memberVars(i.member) : {},
    store: tagscript.createMemoryStore(), // معاينة بس: العدّادات والمتغيرات مش بتتحفظ
  };
}

function summarize(r) {
  const bits = [];
  if (r.actions.length) bits.push(`أكشنز كانت هتتنفذ: ${r.actions.map((a) => `${a.kind}(${a.roleId})`).join('، ')}`);
  if (r.redirectChannelId) bits.push(`الرد كان هيتبعت في: <#${r.redirectChannelId}>`);
  if (r.extraSends.length) bits.push(`رسائل إضافية: ${r.extraSends.map((s) => `<#${s.channelId}>`).join('، ')}`);
  if (r.cooldownSeconds) bits.push(`كولداون القالب: ${r.cooldownSeconds} ثانية`);
  if (Object.keys(r.varWrites).length) bits.push(`متغيرات كانت هتتكتب: ${Object.entries(r.varWrites).map(([k, v]) => `${k}=${v}`).join('، ')}`);
  if (r.errors.length) bits.push(`⚠️ أخطاء: ${r.errors.join('؛ ')}`);
  if (r.truncated) bits.push('⚠️ الناتج اتقصّ عشان حدود الأمان');
  return bits.length ? `\n\n—\n${bits.join('\n')}` : '';
}

async function dryRun(i, template, argsStr) {
  const args = argsStr ? argsStr.trim().split(/\s+/).filter(Boolean) : [];
  const blockMode = tagscript.hasBlockSyntax(template);
  const ctx = dryCtx(i, args);
  if (blockMode) {
    const r = await tagscript.render(template.trim(), ctx);
    return `**الناتج:**\n${r.text || '_(فاضي)_'}${summarize(r)}`;
  }
  const lines = template.split('\n').map((x) => x.trim()).filter(Boolean);
  const outs = [];
  for (const line of lines.slice(0, 5)) {
    const r = await tagscript.render(line, ctx);
    outs.push(`• ${r.text}${r.errors.length ? ` ⚠️ ${r.errors.join('؛ ')}` : ''}`);
  }
  return `**نواتج السطور (حتى 5):**\n${outs.join('\n') || '_(فاضي)_'}`;
}

module.exports = [
  {
    category,
    data: new B().setName('customcmd').setDescription('اختبار ومعاينة قوالب الأوامر المخصصة')
      .setDefaultMemberPermissions(P.ManageGuild)
      .setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('preview').setDescription('معاينة قالب (تجربة جافة — مفيش أكشنز ولا حفظ)')
        .addStringOption((o) => o.setName('template').setDescription('نص القالب').setRequired(true))
        .addStringOption((o) => o.setName('args').setDescription('مدخلات تجريبية مفصولة بمسافات (اختياري)')))
      .addSubcommand((s) => s.setName('run').setDescription('تجربة جافة لأمر مخصص موجود بالاسم')
        .addStringOption((o) => o.setName('name').setDescription('اسم الأمر من غير البريفكس').setRequired(true))
        .addStringOption((o) => o.setName('args').setDescription('مدخلات تجريبية مفصولة بمسافات (اختياري)')))
      .addSubcommand((s) => s.setName('list').setDescription('قائمة الأوامر المخصصة في السيرفر'))
      .addSubcommand((s) => s.setName('help').setDescription('شرح صيغة القوالب (المتغيرات والبلوكات والأكشنز)')),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'help') {
        return i.reply({ embeds: [embed(tagscript.HELP_AR, 'قوالب الأوامر المخصصة')], flags: EPH });
      }
      const c = await cfg.get(i.guild.id, 'customcmds');
      const cmds = Array.isArray(c.commands) ? c.commands : [];
      if (sub === 'list') {
        if (!cmds.length) return i.reply({ embeds: [err('مفيش أوامر مخصصة في السيرفر ده لسه. ضيفها من الداشبورد.')], flags: EPH });
        const prefix = String(c.prefix || '!').trim() || '!';
        const list = cmds.map((x) => `\`${prefix}${String(x.name || '').trim()}\`${x.kind === 'income' ? ' 💰 دخل' : ''}${(x.buttons || []).length ? ' 🔘 أزرار' : ''}${(x.conditions || []).length ? ' 🔀 شروط' : ''}${x.actions_enabled ? ' ⚙️ أكشنز مفعّلة' : ''}`).join('\n');
        return i.reply({ embeds: [embed(list.slice(0, 4000), 'الأوامر المخصصة')], flags: EPH });
      }
      if (sub === 'preview') {
        const out = await dryRun(i, i.options.getString('template'), i.options.getString('args') || '');
        return i.reply({ embeds: [embed(out.slice(0, 4000), '👁️ معاينة قالب (تجربة جافة)')], flags: EPH });
      }
      // run
      const name = (i.options.getString('name') || '').trim().toLowerCase().replace(/^\W+/, '');
      const cmd = cmds.find((x) => String(x.name || '').trim().toLowerCase().replace(/^\W+/, '') === name);
      if (!cmd) return i.reply({ embeds: [err(`الأمر \`${name}\` مش موجود. شوف /customcmd list`)], flags: EPH });
      const out = await dryRun(i, String(cmd.response || ''), i.options.getString('args') || '');
      return i.reply({ embeds: [embed(out.slice(0, 4000), `👁️ تجربة جافة: ${name}`)], flags: EPH });
    },
  },
];
