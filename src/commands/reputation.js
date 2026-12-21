// أوامر السمعة: /rep give|profile|top|set|add|remove
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const reputation = require('../reputation');
const quests = require('../quests');
const { embed, ok, err, EPH, fmtMs } = require('../utils');

const cat = '⭐ السمعة';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);
const REASON = {
  self: 'مينفعش تدي سمعة لنفسك 😅',
  bot: 'مينفعش تدي سمعة لبوت.',
  no_target: 'لازم تختار عضو.',
  disabled: 'خدمة السمعة مقفولة في السيرفر ده.',
  cooldown: null, // بتتبني من waitMs
  daily_cap: 'وصلت للحد اليومي لتوزيع السمعة، جرّب بكرة.',
};

async function announceLog(i, conf, fromUser, toUser, points, reason) {
  if (!conf.log_channel) return;
  const { name, emoji } = reputation.label(conf);
  const ch = i.guild.channels.cache.get(conf.log_channel);
  if (ch) ch.send({ embeds: [embed(`${fromUser} ادّى **${points}** نقطة ${name} لـ ${toUser}${reason ? `\n💬 ${reason}` : ''}`, `${emoji} ${name} جديدة`)], allowedMentions: { parse: [] } }).catch(() => {});
}

async function doGive(i, fromUser, target, reason, source) {
  const conf = await reputation.getCfg(i.guild.id);
  const r = await reputation.giveRep(null, i.guild.id, fromUser.id, target.id, { reason, source, conf, toIsBot: !!target.bot });
  if (!r.ok) {
    const msg = r.reason === 'cooldown' ? `لسه بدري — تقدر تدي سمعة تاني بعد **${fmtMs(r.waitMs)}**.` : (REASON[r.reason] || 'معرفتش أدي السمعة.');
    return { ok: false, msg };
  }
  // تغذية مهمة rep_given (عدّاد) — فشلها مش بيبوّظ المنح
  quests.trackEvent(null, i.guild.id, fromUser.id, 'rep_given', 1).catch(() => {});
  await announceLog(i, conf, fromUser, target, r.points, reason);
  const { name, emoji } = reputation.label(conf);
  return { ok: true, msg: `ادّيت **${r.points}** نقطة ${name} لـ ${target} ${emoji} (إجمالي ${name}ه هنا: **${r.total}**)` };
}

const userOpt = (o) => o.setName('user').setDescription('العضو').setRequired(true);

module.exports = [
  {
    category: cat,
    data: guildOnly(new B().setName('rep').setDescription('نظام السمعة: ادّي واعرض نقاط سمعة الأعضاء')
      .addSubcommand((s) => s.setName('give').setDescription('ادّي نقطة سمعة لعضو')
        .addUserOption(userOpt)
        .addStringOption((o) => o.setName('reason').setDescription('سبب الشكر (اختياري)').setMaxLength(200)))
      .addSubcommand((s) => s.setName('profile').setDescription('ملف سمعة عضو')
        .addUserOption((o) => o.setName('user').setDescription('العضو')))
      .addSubcommand((s) => s.setName('top').setDescription('لوحة متصدري السمعة في السيرفر'))
      .addSubcommand((s) => s.setName('set').setDescription('ظبط سمعة عضو (إدارة)')
        .addUserOption(userOpt).addIntegerOption((o) => o.setName('amount').setDescription('النقاط').setMinValue(0).setRequired(true)))
      .addSubcommand((s) => s.setName('add').setDescription('زوّد سمعة عضو (إدارة)')
        .addUserOption(userOpt).addIntegerOption((o) => o.setName('amount').setDescription('النقاط').setMinValue(1).setRequired(true)))
      .addSubcommand((s) => s.setName('remove').setDescription('نقّص سمعة عضو (إدارة)')
        .addUserOption(userOpt).addIntegerOption((o) => o.setName('amount').setDescription('النقاط').setMinValue(1).setRequired(true)))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      const gid = i.guild.id;
      const conf = await reputation.getCfg(gid);
      const { name: repName, emoji: repEmoji } = reputation.label(conf);
      if (!(await access.ok(gid, 'reputation', i.user.id))) return i.reply({ embeds: [err('خدمة السمعة غير متاحة حاليًا.')], flags: EPH });
      if (sub === 'give') {
        const target = i.options.getUser('user');
        const r = await doGive(i, i.user, target, i.options.getString('reason') || '', 'command');
        return i.reply({ embeds: [r.ok ? ok(r.msg) : err(r.msg)], flags: r.ok ? undefined : EPH });
      }
      if (sub === 'profile') {
        const target = i.options.getUser('user') || i.user;
        const p = await reputation.profile(null, gid, target.id);
        const g = await reputation.globalTotal(null, target.id);
        return i.reply({
          embeds: [embed(
            `${repEmoji} نقاط ${repName} هنا: **${p.points}**${p.rank ? ` (الترتيب #${p.rank})` : ''}\n📥 استلم: **${p.received}** مرة · 📤 ادّى: **${p.given}** مرة\n🌍 الإجمالي العالمي: **${g.total}** نقطة من **${g.guilds}** سيرفر`,
            `${repEmoji} ${repName} ${target.username}`)],
        });
      }
      if (sub === 'top') {
        const rows = await reputation.top(null, gid, 10);
        if (!rows.length) return i.reply({ embeds: [embed(`لسه مفيش نقاط ${repName} في السيرفر — كون أول واحد يوزّع شكر! ${repEmoji}`)], flags: EPH });
        const medals = ['🥇', '🥈', '🥉'];
        const lines = rows.map((r, n) => `${medals[n] || `**${n + 1}.**`} <@${r.user_id}> — **${r.points}** نقطة`);
        return i.reply({ embeds: [embed(lines.join('\n'), `${repEmoji} متصدرو ${repName}`)], allowedMentions: { parse: [] } });
      }
      // إدارة
      if (!i.member.permissions.has(PermissionFlagsBits.ManageGuild)) return i.reply({ embeds: [err('الأمر ده للإدارة بس (صلاحية إدارة السيرفر Manage Server).')], flags: EPH });
      const target = i.options.getUser('user');
      if (target.bot) return i.reply({ embeds: [err('مينفعش تعدّل سمعة بوت.')], flags: EPH });
      const total = await reputation.adminAdjust(null, gid, target.id, { mode: sub, amount: i.options.getInteger('amount') });
      return i.reply({ embeds: [ok(`${repName} ${target} بقت **${total}** نقطة ${repEmoji}`)], flags: EPH });
    },
  },
];
module.exports._give = doGive; // لهوك الشكر في events/reputation.js
