const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType } = require('discord.js');
const db = require('../db');
const { ok, err, embed, EPH, parseDuration, fmtMs } = require('../utils');
const { log } = require('../log');
const cfg = require('../config');

const category = '🛡️ الإدارة';
const base = (name, desc, perm) =>
  new B().setName(name).setDescription(desc).setDefaultMemberPermissions(perm).setContexts(InteractionContextType.Guild);
const userOpt = (o) => o.setName('user').setDescription('العضو').setRequired(true);
const reasonOpt = (o) => o.setName('reason').setDescription('السبب');
const deny = (i, m) => i.reply({ embeds: [err(m)], flags: EPH });

function canAct(i, m) {
  if (m.id === i.guild.ownerId) return false;
  if (i.user.id === i.guild.ownerId) return true;
  return i.member.roles.highest.position > m.roles.highest.position;
}
async function target(i) {
  const user = i.options.getUser('user');
  if (user.id === i.user.id) return { error: 'مينفعش تعمل كده على نفسك.' };
  if (user.id === i.client.user.id) return { error: 'مينفعش تعمل كده عليا 😅' };
  const member = await i.guild.members.fetch(user.id).catch(() => null);
  if (member && !canAct(i, member)) return { error: 'رتبة العضو دي أعلى منك أو تساويك.' };
  return { user, member };
}
// بيسجّل case برقم لكل عقوبة ويبعت اللوج
async function modLog(i, action, user, reason) {
  const no = await db.createCase(i.guild.id, user.id, i.user.id, action, reason)
    .catch((e) => { console.error('[case]', e.message); return null; });
  log(i.guild, embed(`**العضو:** ${user.tag} (${user.id})\n**بواسطة:** ${i.user}\n**السبب:** ${reason}`, `${action}${no ? ` · Case #${no}` : ''}`), 'moderation');
  return no;
}

module.exports = [
  {
    category,
    data: base('ban', 'حظر عضو', P.BanMembers).addUserOption(userOpt).addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      const reason = i.options.getString('reason') || 'بدون سبب';
      if (t.member && !t.member.bannable) return deny(i, 'مقدرش أحظر العضو ده (رتبته أعلى مني).');
      await i.guild.members.ban(t.user, { reason: `${i.user.tag} | ${reason}` });
      await i.reply({ embeds: [ok(`تم حظر **${t.user.tag}**\nالسبب: ${reason}`)] });
      modLog(i, '🔨 حظر', t.user, reason);
    },
  },
  {
    category,
    data: base('tempban', 'حظر مؤقت (بيتفك لوحده)', P.BanMembers)
      .addUserOption(userOpt)
      .addStringOption((o) => o.setName('duration').setDescription('المدة: 1h أو 3d (من دقيقة لـ 365 يوم)').setRequired(true))
      .addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      const ms = parseDuration(i.options.getString('duration'));
      if (!ms || ms < 6e4 || ms > 365 * 864e5) return deny(i, 'المدة غلط. أمثلة: 12h ، 3d (من دقيقة لسنة).');
      if (t.member && !t.member.bannable) return deny(i, 'مقدرش أحظر العضو ده (رتبته أعلى مني).');
      const reason = i.options.getString('reason') || 'بدون سبب';
      await i.guild.members.ban(t.user, { reason: `${i.user.tag} | tempban ${fmtMs(ms)} | ${reason}` });
      await db.q(`INSERT INTO tempbans(guild_id,user_id,expires_at) VALUES($1,$2,NOW() + ($3 || ' milliseconds')::interval)
        ON CONFLICT (guild_id,user_id) DO UPDATE SET expires_at=EXCLUDED.expires_at`, [i.guild.id, t.user.id, String(ms)]);
      await i.reply({ embeds: [ok(`تم حظر **${t.user.tag}** لمدة ${fmtMs(ms)}\nالسبب: ${reason}`)] });
      modLog(i, '⏱️ حظر مؤقت', t.user, `${reason} (${fmtMs(ms)})`);
    },
  },
  {
    category,
    data: base('cases', 'سجل عقوبات عضو (بأرقام الـ cases)', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      const { rows } = await db.q('SELECT * FROM mod_cases WHERE guild_id=$1 AND user_id=$2 ORDER BY case_no DESC LIMIT 15', [i.guild.id, user.id]);
      if (!rows.length) return i.reply({ embeds: [embed(`${user.tag} ملوش عقوبات مسجلة ✨`)], flags: EPH });
      const lines = rows.map((c) => `**#${c.case_no}** ${c.action} — ${c.reason || '-'} (<@${c.mod_id}>, <t:${Math.floor(new Date(c.created_at) / 1000)}:R>)`);
      return i.reply({ embeds: [embed(lines.join('\n'), `📁 سجل ${user.tag}`)], flags: EPH });
    },
  },
  {
    category,
    data: base('unban', 'فك حظر عضو', P.BanMembers)
      .addStringOption((o) => o.setName('id').setDescription('ID العضو').setRequired(true)),
    async execute(i) {
      const id = i.options.getString('id').trim();
      const u = await i.guild.members.unban(id, `by ${i.user.tag}`).catch(() => null);
      if (!u) return deny(i, 'العضو ده مش محظور أو الـ ID غلط.');
      await i.reply({ embeds: [ok(`تم فك الحظر عن **${u.tag}**`)] });
      await db.q('DELETE FROM tempbans WHERE guild_id=$1 AND user_id=$2', [i.guild.id, id]).catch(() => {});
      modLog(i, '🔓 فك حظر', u, '-');
    },
  },
  {
    category,
    data: base('kick', 'طرد عضو', P.KickMembers).addUserOption(userOpt).addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      if (!t.member || !t.member.kickable) return deny(i, 'مقدرش أطرد العضو ده.');
      const reason = i.options.getString('reason') || 'بدون سبب';
      await t.member.kick(`${i.user.tag} | ${reason}`);
      await i.reply({ embeds: [ok(`تم طرد **${t.user.tag}**\nالسبب: ${reason}`)] });
      modLog(i, '👢 طرد', t.user, reason);
    },
  },
  {
    category,
    data: base('timeout', 'كتم عضو لفترة (تايم أوت)', P.ModerateMembers)
      .addUserOption(userOpt)
      .addStringOption((o) => o.setName('duration').setDescription('المدة: 10m أو 2h أو 1d').setRequired(true))
      .addStringOption(reasonOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      const ms = parseDuration(i.options.getString('duration'));
      if (!ms || ms > 28 * 864e5) return deny(i, 'المدة غلط. أمثلة: 10m ، 2h ، 1d (الحد الأقصى 28 يوم).');
      if (!t.member || !t.member.moderatable) return deny(i, 'مقدرش أعمل تايم أوت للعضو ده.');
      const reason = i.options.getString('reason') || 'بدون سبب';
      await t.member.timeout(ms, `${i.user.tag} | ${reason}`);
      await i.reply({ embeds: [ok(`تم كتم **${t.user.tag}** لمدة ${fmtMs(ms)}\nالسبب: ${reason}`)] });
      modLog(i, '⏳ تايم أوت', t.user, `${reason} (${fmtMs(ms)})`);
    },
  },
  {
    category,
    data: base('untimeout', 'إلغاء التايم أوت عن عضو', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      if (!t.member || !t.member.moderatable) return deny(i, 'مقدرش أعدّل على العضو ده.');
      await t.member.timeout(null);
      await i.reply({ embeds: [ok(`تم إلغاء التايم أوت عن **${t.user.tag}**`)] });
    },
  },
  {
    category,
    data: base('warn', 'تحذير عضو (الإجراء التلقائي من الداشبورد)', P.ModerateMembers)
      .addUserOption(userOpt)
      .addStringOption((o) => o.setName('reason').setDescription('السبب').setRequired(true)),
    async execute(i) {
      const t = await target(i);
      if (t.error) return deny(i, t.error);
      const reason = i.options.getString('reason');
      await db.q('INSERT INTO warnings(guild_id,user_id,mod_id,reason) VALUES($1,$2,$3,$4)',
        [i.guild.id, t.user.id, i.user.id, reason]);
      const { rows } = await db.q('SELECT COUNT(*)::int AS c FROM warnings WHERE guild_id=$1 AND user_id=$2',
        [i.guild.id, t.user.id]);
      let extra = '';
      const mc = await cfg.get(i.guild.id, 'moderation');
      if (mc.warn_action !== 'none' && rows[0].c >= mc.warn_threshold && t.member) {
        const why = `وصل لـ ${mc.warn_threshold} تحذيرات`;
        if (mc.warn_action === 'timeout' && t.member.moderatable) {
          await t.member.timeout(mc.timeout_minutes * 60000, why).catch(() => {});
          extra = `\n⏳ تايم أوت ${mc.timeout_minutes} دقيقة (${why}).`;
        } else if (mc.warn_action === 'kick' && t.member.kickable) {
          await t.member.kick(why).catch(() => {});
          extra = `\n👢 تم الطرد (${why}).`;
        } else if (mc.warn_action === 'ban' && t.member.bannable) {
          await t.member.ban({ reason: why }).catch(() => {});
          extra = `\n🔨 تم الحظر (${why}).`;
        }
      }
      t.user.send(`⚠️ اتحذرت في **${i.guild.name}**\nالسبب: ${reason}`).catch(() => {});
      await i.reply({ embeds: [ok(`تم تحذير **${t.user.tag}** (التحذير رقم ${rows[0].c})\nالسبب: ${reason}${extra}`)] });
      modLog(i, '⚠️ تحذير', t.user, reason);
    },
  },
  {
    category,
    data: base('warnings', 'عرض تحذيرات عضو', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      const { rows } = await db.q(
        'SELECT * FROM warnings WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 10', [i.guild.id, user.id]);
      if (!rows.length) return i.reply({ embeds: [embed(`${user.tag} نضيف، مفيش تحذيرات ✨`)], flags: EPH });
      const lines = rows.map((w) => `**#${w.id}** — ${w.reason} (بواسطة <@${w.mod_id}>، <t:${Math.floor(new Date(w.created_at) / 1000)}:R>)`);
      return i.reply({ embeds: [embed(lines.join('\n'), `⚠️ تحذيرات ${user.tag}`)], flags: EPH });
    },
  },
  {
    category,
    data: base('clearwarns', 'مسح كل تحذيرات عضو', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      const r = await db.q('DELETE FROM warnings WHERE guild_id=$1 AND user_id=$2', [i.guild.id, user.id]);
      return i.reply({ embeds: [ok(`تم مسح ${r.rowCount} تحذير عن **${user.tag}**`)] });
    },
  },
  {
    category,
    data: base('clear', 'مسح رسائل من الروم', P.ManageMessages)
      .addIntegerOption((o) => o.setName('amount').setDescription('العدد (1-100)').setMinValue(1).setMaxValue(100).setRequired(true)),
    async execute(i) {
      const n = await i.channel.bulkDelete(i.options.getInteger('amount'), true).catch(() => null);
      if (!n) return deny(i, 'معرفتش أمسح الرسائل (لازم تكون أحدث من 14 يوم وأنا معايا صلاحية).');
      return i.reply({ embeds: [ok(`تم مسح ${n.size} رسالة`)], flags: EPH });
    },
  },
  {
    category,
    data: base('lock', 'قفل الروم الحالي', P.ManageChannels),
    async execute(i) {
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false });
      return i.reply({ embeds: [embed('🔒 تم قفل الروم.')] });
    },
  },
  {
    category,
    data: base('unlock', 'فتح الروم الحالي', P.ManageChannels),
    async execute(i) {
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null });
      return i.reply({ embeds: [embed('🔓 تم فتح الروم.')] });
    },
  },
  {
    category,
    data: base('slowmode', 'ضبط السلو مود للروم', P.ManageChannels)
      .addIntegerOption((o) => o.setName('seconds').setDescription('بالثواني (0 للإلغاء)').setMinValue(0).setMaxValue(21600).setRequired(true)),
    async execute(i) {
      const s = i.options.getInteger('seconds');
      await i.channel.setRateLimitPerUser(s);
      return i.reply({ embeds: [ok(s ? `السلو مود بقى ${s} ثانية` : 'تم إلغاء السلو مود')] });
    },
  },
];
