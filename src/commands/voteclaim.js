// /voteclaim — استلم مكافآت تصويتك المعلّقة · /votegrant — منح يدوي للإدارة
// (المنطق: src/voteRewards.js — الويبهوك نفسه مش جزء من البوت، شوف INTEGRATION.md)
const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P } = require('discord.js');
const cfg = require('../config');
const VR = require('../voteRewards');
const { embed, ok, err, EPH } = require('../utils');

async function conf(gid) {
  const c = await cfg.get(gid, 'fun').catch(() => ({}));
  return { ...VR.DEFAULTS, ...(c.vote || {}) };
}

module.exports = [
  {
    category: '💰 الاقتصاد',
    data: new B().setName('voteclaim').setDescription('استلم مكافآت تصويتك المعلّقة')
      .setContexts(InteractionContextType.Guild),
    async execute(i) {
      const c = await conf(i.guild.id);
      const before = await VR.pendingFor(i.user.id, i.guild.id, c);
      if (!before.total) {
        return i.reply({ embeds: [embed(`مفيش مكافآت معلّقة ليك دلوقتي.\nصوّت للبوت من /vote وبعدين ارجع استلم هنا 🗳️\n(المكافأة ${c.vote_coins} عملة لكل تصويت، وبتسقط لو ما استلمتهاش خلال ${c.vote_claim_ttl_days} يوم)`, '🗳️ مكافآت التصويت')], flags: EPH });
      }
      const r = await VR.claimAll(i.guild.id, i.user.id, c);
      return i.reply({ embeds: [ok(`استلمت **${r.total}** عملة من **${r.count}** مكافأة تصويت. شكرًا على دعمك! 🗳️💜`)], flags: EPH });
    },
  },
  {
    category: '🛠️ الإدارة',
    data: new B().setName('votegrant').setDescription('منح مكافأة تصويت يدويًا لعضو (إدارة)')
      .setContexts(InteractionContextType.Guild)
      .setDefaultMemberPermissions(P.ManageGuild)
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
      .addIntegerOption((o) => o.setName('amount').setDescription('العملات (فاضي = قيمة التصويت الافتراضية)').setMinValue(1).setMaxValue(100000))
      .addBooleanOption((o) => o.setName('weekend').setDescription('تطبيق مضاعف الويكند')),
    async execute(i) {
      const target = i.options.getUser('user');
      if (target.bot) return i.reply({ embeds: [err('مينفعش تمنح بوت.')], flags: EPH });
      const c = await conf(i.guild.id);
      const r = await VR.grantVoteReward(target.id, {
        source: 'manual', guildId: i.guild.id, conf: c,
        amount: i.options.getInteger('amount'),
        weekend: i.options.getBoolean('weekend') || false,
        ref: `manual:${i.guild.id}:${i.id}`,
      });
      if (!r.ok) return i.reply({ embeds: [err('المنح فشل: ' + r.reason)], flags: EPH });
      return i.reply({ embeds: [ok(`اتسجّلت مكافأة **${r.amount}** عملة لـ ${target} — هيستلمها بـ /voteclaim هنا.`)], flags: EPH });
    },
  },
];
