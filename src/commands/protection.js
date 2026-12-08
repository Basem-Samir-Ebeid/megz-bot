const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const { ok, err, embed, EPH } = require('../utils');
const plus = require('../protectionPlus');

module.exports = [{
  category: '🛡️ الحماية',
  data: new B().setName('protection').setDescription('أوامر الحماية').setDefaultMemberPermissions(P.Administrator).setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('restore').setDescription('استرجاع رتب الإدارة اللي الحماية شالتها من عضو')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('bots').setDescription('تشغيل أو إيقاف حماية دخول البوتات')
      .addBooleanOption((o) => o.setName('enabled').setDescription('true = طرد أي بوت جديد').setRequired(true)))
    .addSubcommand((s) => s.setName('quarantine').setDescription('حجر عضو: شيل كل رتبته وحط رتبة الحجر (بتتحفظ الرتب للاسترجاع)')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('سبب الحجر')))
    .addSubcommand((s) => s.setName('release').setDescription('فك حجر عضو ورجّع رتبته المحفوظة بالظبط')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand((s) => s.setName('panic').setDescription('🚨 تفعيل وضع الذعر: قفل السيرفر كله فورًا')
      .addStringOption((o) => o.setName('reason').setDescription('سبب التفعيل'))
      .addUserOption((o) => o.setName('attacker').setDescription('المهاجم (هيتنضف اللي عمله في نافذة الحادثة)'))
      .addBooleanOption((o) => o.setName('restore_backup').setDescription('استرجاع أحدث نسخة احتياطية بعد القفل')))
    .addSubcommand((s) => s.setName('panic-off').setDescription('إيقاف وضع الذعر ورجوع صلاحيات الرومات لما قبل القفل'))
    .addSubcommand((s) => s.setName('lockdown').setDescription('قفل كل الرومات النصية والصوتية مرة واحدة')
      .addStringOption((o) => o.setName('reason').setDescription('سبب القفل')))
    .addSubcommand((s) => s.setName('unlock').setDescription('فك القفل الشامل ورجوع الصلاحيات زي ما كانت بالظبط'))
    .addSubcommand((s) => s.setName('offenses').setDescription('عدد مخالفات عضو (تصعيد العقوبات) أو تصفيرها')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
      .addBooleanOption((o) => o.setName('reset').setDescription('تصفير المخالفات'))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'bots') {
      const on = i.options.getBoolean('enabled');
      await cfg.set(i.guild.id, 'protection', { block_bots: on });
      return i.reply({ embeds: [ok(on ? 'حماية البوتات شغّالة.' : 'حماية البوتات اتقفلت.')], flags: EPH });
    }
    if (sub === 'restore') {
      const user = i.options.getUser('user');
      const { rows } = await db.q('SELECT * FROM protection_removed WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 1', [i.guild.id, user.id]);
      if (!rows[0]) return i.reply({ embeds: [err('مفيش رتب اتشالت من العضو ده.')], flags: EPH });
      const m = await i.guild.members.fetch(user.id).catch(() => null);
      if (!m) return i.reply({ embeds: [err('العضو مش في السيرفر.')], flags: EPH });
      await m.roles.add(rows[0].roles.filter((r) => i.guild.roles.cache.has(r))).catch(() => {});
      await db.q('DELETE FROM protection_removed WHERE id=$1', [rows[0].id]);
      return i.reply({ embeds: [ok(`تم استرجاع ${rows[0].roles.length} رتبة لـ ${user}`)], flags: EPH });
    }
    if (sub === 'quarantine') {
      const user = i.options.getUser('user');
      const m = await i.guild.members.fetch(user.id).catch(() => null);
      if (!m) return i.reply({ embeds: [err('العضو مش في السيرفر.')], flags: EPH });
      await i.deferReply({ flags: EPH });
      const r = await plus.quarantineMember(i.guild, m, { byId: i.user.id, reason: i.options.getString('reason') || 'حجر يدوي من الإدارة' });
      if (!r.ok) return i.editReply({ embeds: [err(r.why)] });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`quar:${user.id}`).setLabel('🔓 فك الحجر').setStyle(ButtonStyle.Success));
      return i.editReply({ embeds: [ok(`اتحجر ${user} — اتحفظت ${r.saved.length} رتبة وهيترجعوا بالظبط عند الفك.`)], components: [row] });
    }
    if (sub === 'release') {
      const user = i.options.getUser('user');
      const m = await i.guild.members.fetch(user.id).catch(() => null);
      const r = await plus.releaseQuarantine(i.guild, m, { byId: i.user.id });
      if (!r.ok) return i.reply({ embeds: [err(r.why)], flags: EPH });
      return i.reply({ embeds: [ok(`اتفك حجر ${user} واترجعت ${r.restored.length} رتبة.${r.missing.length ? ` (${r.missing.length} رتبة اتحذفت من السيرفر)` : ''}`)], flags: EPH });
    }
    if (sub === 'panic') {
      await i.deferReply({ flags: EPH });
      const attacker = i.options.getUser('attacker');
      const r = await plus.startPanic(i.guild, {
        byId: i.user.id, reason: i.options.getString('reason') || 'تفعيل يدوي من الإدارة',
        attackerId: attacker?.id || null, restoreBackup: i.options.getBoolean('restore_backup'),
      });
      if (!r.ok) return i.editReply({ embeds: [err(r.why)] });
      return i.editReply({ embeds: [ok(`🚨 وضع الذعر شغّال — اتقفل ${r.locked.length} روم. الفك من \`/protection panic-off\`.${r.backupNote || ''}`)] });
    }
    if (sub === 'panic-off') {
      const r = await plus.stopPanic(i.guild, { byId: i.user.id });
      if (!r.ok) return i.reply({ embeds: [err(r.why)], flags: EPH });
      return i.reply({ embeds: [ok(`✅ اتقفل وضع الذعر واترجعت صلاحيات ${r.restored} روم.`)], flags: EPH });
    }
    if (sub === 'lockdown') {
      await i.deferReply({ flags: EPH });
      const r = await plus.applyLockdown(i.guild, { label: 'manual', byId: i.user.id, reason: i.options.getString('reason') || 'قفل شامل يدوي' });
      if (!r.ok) return i.editReply({ embeds: [err(r.why)] });
      return i.editReply({ embeds: [ok(`🔒 اتقفل ${r.locked.length} روم${r.skipped.length ? ` واتخطى ${r.skipped.length}` : ''}. الفك من \`/protection unlock\`.`)] });
    }
    if (sub === 'unlock') {
      const st = await plus.panicState(i.guild.id).catch(() => null);
      if (st?.active) {
        const r = await plus.stopPanic(i.guild, { byId: i.user.id });
        if (!r.ok) return i.reply({ embeds: [err(r.why)], flags: EPH });
        return i.reply({ embeds: [ok(`✅ اتفك القفل (كان وضع ذعر) واترجعت صلاحيات ${r.restored} روم.`)], flags: EPH });
      }
      const r = await plus.restoreLockdown(i.guild);
      if (!r.ok) return i.reply({ embeds: [err(r.why)], flags: EPH });
      return i.reply({ embeds: [ok(`🔓 اتفك القفل واترجعت صلاحيات ${r.restored} روم زي ما كانت بالظبط.`)], flags: EPH });
    }
    if (sub === 'offenses') {
      const user = i.options.getUser('user');
      if (i.options.getBoolean('reset')) {
        await plus.resetOffenses(i.guild.id, user.id);
        return i.reply({ embeds: [ok(`اتصفرت مخالفات ${user}.`)], flags: EPH });
      }
      const n = await plus.offenseCount(i.guild.id, user.id);
      const p = await cfg.get(i.guild.id, 'protection');
      return i.reply({ embeds: [embed(`**العضو:** ${user}\n**المخالفات الحالية:** ${n} (خلال ${p.escalation_decay_hours || 24} ساعة)\n**مضروب التايم أوت الجاي:** ×${plus.multiplierFor(Math.max(1, n + 1), p.escalation_max_multiplier)}`, '⚖️ مخالفات العضو')], flags: EPH });
    }
  },
}];
