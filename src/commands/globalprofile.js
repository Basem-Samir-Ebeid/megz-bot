// /globalprofile — كارت عام قراءة فقط: ليفل ورصيد السيرفر الحالي + إجمالي السمعة العالمي.
// مفيش دمج اقتصادات: الرصيد المعروض بتاع السيرفر الحالي بس (توضيح صريح في الكارت نفسه).
const { SlashCommandBuilder: B, InteractionContextType, AttachmentBuilder } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const gp = require('../globalprofile');
const reputation = require('../reputation');
const levels = require('../levels');
const { embed, err, EPH } = require('../utils');
const profileCard = require('../profileCard');
const db = require('../db');

const cat = '⭐ السمعة';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);

module.exports = [
  {
    category: cat,
    data: guildOnly(new B().setName('globalprofile').setDescription('الكارت العام: ليفلك ورصيدك هنا + سمعتك العالمية')
      .addUserOption((o) => o.setName('user').setDescription('العضو'))
      .addStringOption((o) => o.setName('bg').setDescription('خلفية كارتك (رابط صورة — ليك إنت بس)').setMaxLength(500))
      .addStringOption((o) => o.setName('color').setDescription('لون كارتك #RRGGBB (ليك إنت بس)').setMaxLength(7))
      .addStringOption((o) => o.setName('bio').setDescription('نبذة قصيرة على كارتك (ليك إنت بس)').setMaxLength(80))
      .addBooleanOption((o) => o.setName('reset').setDescription('تصفير تخصيص كارتك'))),
    async execute(i) {
      const gid = i.guild.id;
      const repCfg = await reputation.getCfg(gid);
      if (repCfg.global_card_enabled === false) return i.reply({ embeds: [err('الكارت العام مقفول في السيرفر ده.')], flags: EPH });
      if (!(await access.ok(gid, 'reputation', i.user.id))) return i.reply({ embeds: [err('خدمة السمعة غير متاحة حاليًا.')], flags: EPH });
      const target = i.options.getUser('user') || i.user;
      const a = await gp.aggregate(null, gid, target.id);
      const lv = await cfg.get(gid, 'levels');
      const need = levels.needFor(lv, a.level);
      const lines = [
        `⭐ **مستوى السيرفر ده:** ${a.level} (XP: ${a.xp}/${need})${a.voiceLevel ? ` · 🎙️ صوتي: ${a.voiceLevel}` : ''}`,
        `💰 **رصيد السيرفر ده:** ${a.balance.toLocaleString()} عملة`,
        `⭐ **سمعة السيرفر ده:** ${a.repHere.points} نقطة${a.repHere.rank ? ` (#${a.repHere.rank})` : ''}`,
        `🌍 **السمعة العالمية:** ${a.repGlobal.total} نقطة من ${a.repGlobal.guilds} سيرفر`,
        `🗺️ **سلسلة المهام اليومية:** ${a.questStreak} يوم`,
        a.partnerId ? `💍 **الشريك هنا:** <@${a.partnerId}>` : null,
        '',
        'ℹ️ الرصيد والمستوى خاصين بالسيرفر ده بس — السمعة العالمية رقم إجمالي للعرض ومفيش تحويل بين السيرفرات.',
      ].filter((x) => x !== null);
      // تخصيص الكارت (لصاحبه بس) + رسم كارت صورة؛ أي فشل كانفس بيرجع للإمبد
      let prefs = {};
      try {
        const bg = i.options.getString('bg'), color = i.options.getString('color'), bio = i.options.getString('bio');
        const reset = i.options.getBoolean('reset');
        if ((bg || color || bio || reset) && target.id === i.user.id) {
          if (bg && !/^https?:\/\//.test(bg)) return i.reply({ embeds: [err('رابط الخلفية لازم يبدأ بـ http.')], flags: EPH });
          if (color && !/^#[0-9a-f]{6}$/i.test(color)) return i.reply({ embeds: [err('اللون لازم يكون بصيغة #RRGGBB.')], flags: EPH });
          prefs = await profileCard.setPrefs(gid, i.user.id, { bg: bg ?? undefined, color: color ?? undefined, bio: bio ?? undefined, reset: !!reset });
        } else prefs = await profileCard.getPrefs(gid, target.id);
        const badgeRows = await db.q('SELECT badge FROM badges WHERE guild_id=$1 AND user_id=$2 ORDER BY awarded_at', [gid, target.id]).catch(() => ({ rows: [] }));
        const icons = { first_daily: '🌅', level5: '⭐', level10: '🌟', level25: '💫', rich: '💰', recruiter: '📣', gamer: '🎮', veteran: '🎖️' };
        const partnerUser = a.partnerId ? await i.client.users.fetch(a.partnerId).catch(() => null) : null;
        const png = await profileCard.renderProfileCard({
          username: target.username, avatarUrl: target.displayAvatarURL({ extension: 'png', size: 256 }),
          level: a.level, balance: a.balance, rep: a.repHere.points, repGlobal: a.repGlobal.total,
          streak: a.questStreak, partnerName: partnerUser?.username,
          badges: badgeRows.rows.map((r) => icons[r.badge]).filter(Boolean), prefs,
        });
        const file = new AttachmentBuilder(png, { name: 'profile.png' });
        const e = embed(lines.join('\n'), `🌍 الكارت العام — ${target.username}`).setImage('attachment://profile.png');
        return i.reply({ embeds: [e], files: [file], allowedMentions: { parse: [] } });
      } catch (e2) {
        console.error('[globalprofile card]', e2.message);
        return i.reply({ embeds: [embed(lines.join('\n'), `🌍 الكارت العام — ${target.username}`)], allowedMentions: { parse: [] } });
      }
    },
  },
];
