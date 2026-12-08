// /soundboard — شغّل مقطع صوتي قصير في رومك الصوتي (المحرك: src/soundboard.js)
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const cfg = require('../config');
const SB = require('../soundboard');
const { embed, ok, err, EPH } = require('../utils');

module.exports = {
  category: '🎵 الموسيقى',
  data: new B().setName('soundboard').setDescription('لوحة الأصوات: مقاطع قصيرة في الروم الصوتي')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('list').setDescription('المقاطع المتاحة'))
    .addSubcommand((s) => s.setName('play').setDescription('شغّل مقطع').addStringOption((o) => o.setName('clip').setDescription('اسم المقطع').setRequired(true))),
  async execute(i) {
    const c = { ...SB.DEFAULTS, ...(await cfg.get(i.guild.id, 'soundboard').catch(() => ({}))) };
    const clips = SB.cleanClips(c.clips);
    if (i.options.getSubcommand() === 'list') {
      if (!clips.length) return i.reply({ embeds: [err('مفيش مقاطع متظبطة لسه — الإدارة بتضيفها من الداشبورد (خدمة لوحة الأصوات).')], flags: EPH });
      return i.reply({ embeds: [embed(clips.map((x) => `🔊 **${x.name}**`).join('\n'), '🔊 لوحة الأصوات')], flags: EPH });
    }
    const clip = SB.findClip(clips, i.options.getString('clip'));
    if (!clip) return i.reply({ embeds: [err('المقطع ده مش موجود. شوف /soundboard list')], flags: EPH });
    const vc = i.member.voice?.channel;
    if (!vc) return i.reply({ embeds: [err('لازم تكون في روم صوتي الأول.')], flags: EPH });
    const left = SB.cooldownLeft(i.guild.id, i.user.id, c.cooldown_seconds);
    if (left > 0) return i.reply({ embeds: [err(`استنى **${left}** ثانية قبل مقطع تاني.`)], flags: EPH });
    await i.deferReply({ flags: EPH });
    SB.stampCooldown(i.guild.id, i.user.id, c.cooldown_seconds);
    const r = await SB.playClip(i.guild, vc, clip, c).catch((e) => ({ ok: false, reason: e.message }));
    if (!r.ok) return i.editReply({ embeds: [err(r.reason === 'busy' ? 'البوت مشغول في روم صوتي تانية دلوقتي.' : `معرفتش أشغّل المقطع (${String(r.reason || 'خطأ').slice(0, 120)}).`)] });
    return i.editReply({ embeds: [ok(`شغّلت **${clip.name}** في ${vc.name} 🔊`)] });
  },
};
