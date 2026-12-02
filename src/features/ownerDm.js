const { EmbedBuilder } = require('discord.js');

// رسالة مباشرة من إدارة المنصة لمالك سيرفر معيّن: الداشبورد بيحط أمر kind='dm_owner'
// (guild_id = السيرفر المستهدف، payload.body = نص الرسالة)، والبوت هنا بيبعتها لمالك
// السيرفر في الخاص بإمبد دهبي رسمي بهوية «إدارة MeGz الرسمية».
function init(client, register) {
  register('dm_owner', async (c, cmd) => {
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const body = String(cmd.payload?.body || '').trim().slice(0, 4000);
    if (!body) throw new Error('الرسالة فاضية');
    const owner = await guild.fetchOwner().catch(() => null);
    if (!owner) throw new Error('مقدرتش أوصل لمالك السيرفر');
    const author = { name: 'إدارة MeGz الرسمية' };
    const avatar = c.user?.displayAvatarURL();
    if (avatar) author.iconURL = avatar;
    const e = new EmbedBuilder()
      .setColor(0xd8b45a)
      .setAuthor(author)
      .setTitle('📩 رسالة من إدارة MeGz')
      .setDescription(body)
      .setFooter({ text: 'إدارة MeGz' })
      .setTimestamp();
    await owner.send({ embeds: [e] }).catch(() => { throw new Error('الخاص مقفول عند مالك السيرفر أو الإرسال فشل'); });
    return `اتبعثت لمالك سيرفر «${guild.name}»`;
  });
}

module.exports = { init };
