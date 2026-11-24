const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const tv = require('../tempvoice');
const { embed, err, EPH } = require('../utils');

const category = '🎙️ الرومات المؤقتة';
const user = (o) => o.setName('user').setDescription('العضو').setRequired(true);
const SUBS = [
  ['lock', 'قفل الروم الصوتي المؤقت بتاعك'], ['unlock', 'فتح الروم'], ['hide', 'إخفاء الروم'], ['reveal', 'إظهار الروم'],
  ['kick', 'طرد عضو من رومك', true], ['ban', 'حظر عضو من رومك', true], ['unban', 'فك حظر عضو', true],
  ['trust', 'السماح لعضو بدخول رومك', true], ['untrust', 'إلغاء السماح لعضو', true], ['transfer', 'نقل ملكية الروم', true],
  ['claim', 'استلام ملكية روم مالكه خرج'], ['delete', 'حذف رومك المؤقت'],
];
let b = new B().setName('tempchannel').setDescription('التحكم في الروم الصوتي المؤقت').setContexts(InteractionContextType.Guild);
for (const [n, d, u] of SUBS) b = b.addSubcommand((s) => (u ? s.setName(n).setDescription(d).addUserOption(user) : s.setName(n).setDescription(d)));
b = b.addSubcommand((s) => s.setName('rename').setDescription('تغيير اسم الروم').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(100)))
  .addSubcommand((s) => s.setName('limit').setDescription('حد الأعضاء').addIntegerOption((o) => o.setName('count').setDescription('0-99').setMinValue(0).setMaxValue(99).setRequired(true)));

module.exports = [{
  category, data: b,
  async execute(i) {
    const sub = i.options.getSubcommand();
    const vc = i.member.voice.channel;
    let row = vc && (await tv.rowOf(vc.id));
    if (!row) { const r = await db.q('SELECT * FROM temp_voice WHERE guild_id=$1 AND owner_id=$2 LIMIT 1', [i.guild.id, i.user.id]); row = r.rows[0]; }
    if (!row) return i.reply({ embeds: [err('مفيش روم مؤقت ليك. ادخل روم الإنشاء الأول.')], flags: EPH });
    const channel = i.guild.channels.cache.get(row.channel_id);
    if (!channel) return i.reply({ embeds: [err('الروم اتحذف.')], flags: EPH });
    if (row.owner_id !== i.user.id && sub !== 'claim') return i.reply({ embeds: [err('للمالك بس.')], flags: EPH });
    const target = i.options.getUser('user')?.id;
    const value = i.options.getString('name') ?? i.options.getInteger('count');
    const msg = await tv.apply(sub, channel, row, i.user.id, target, value).catch((e) => `❌ ${e.message}`);
    return i.reply({ embeds: [embed(msg)], flags: EPH });
  },
}];
