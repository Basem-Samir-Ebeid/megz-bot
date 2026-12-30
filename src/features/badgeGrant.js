// منح شارة يدويًا من الداشبورد: الداشبورد بيكتب الشارة في جدول badges
// وبيبعت أمر badge_announce هنا عشان الإعلان يطلع من البوت نفسه،
// بنفس توجلز خدمة achievements (إعلان/احتفال عضوية/روم/كارت).
const { EmbedBuilder, AttachmentBuilder } = require('discord.js');
const cfg = require('../config');
const dialect = require('../dialect');
const { byKey, MEMBERSHIP_KEYS } = require('../badgeSystem');
const { COLOR } = require('../utils');

// قرار الإعلان النقي (قابل للاختبار): بيرجع {celebrate, channelId} أو null
// لو الإعلان مقفول أو مفيش روم. شارات العضوية بتتبع توجل الاحتفالات،
// وباقي الشارات بتتبع توجل الإعلان العادي — زي المسح التلقائي بالظبط.
function announcePlan(c, badgeKey) {
  if (!c || !byKey[badgeKey]) return null;
  const celebrate = MEMBERSHIP_KEYS.has(badgeKey);
  if (celebrate) {
    if (c.membership_enabled === false) return null;
    const channelId = c.membership_channel || c.announce_channel;
    return channelId ? { celebrate, channelId: String(channelId) } : null;
  }
  if (c.announce_enabled === false) return null;
  return c.announce_channel ? { celebrate, channelId: String(c.announce_channel) } : null;
}

function init(client, register) {
  register('badge_announce', async (c2, cmd) => {
    const p = cmd.payload || {};
    const uid = String(p.user_id || '');
    const badge = byKey[p.badge];
    if (!uid || !badge) return 'بيانات شارة ناقصة — اتسجلت من غير إعلان';
    const guild = client.guilds.cache.get(cmd.guild_id);
    if (!guild) return 'البوت مش في السيرفر — اتسجلت من غير إعلان';
    const conf = await cfg.get(guild.id, 'achievements').catch(() => null);
    const plan = announcePlan(conf, p.badge);
    if (!plan) return 'الشارة اتمنحت، والإعلان مقفول أو مفيش روم إعلان';
    const ch = guild.channels.cache.get(plan.channelId)
      || await guild.channels.fetch(plan.channelId).catch(() => null);
    if (!ch || !ch.isTextBased()) return 'الشارة اتمنحت، وروم الإعلان مش موجود';
    const line = `<@${uid}> ${badge.icon} **${badge.name}** (+${badge.points} نقطة)`;
    const d = await dialect.forGuild(guild.id).catch(() => 'masri');
    const e = new EmbedBuilder().setColor(COLOR)
      .setTitle(dialect.t(d, 'achievementTitle'))
      .setDescription(plan.celebrate ? `🎉 ${line} — محطة عضوية جديدة، مبروك!` : line)
      .setTimestamp();
    const embeds = [e];
    const files = [];
    if (conf.card_enabled !== false) {
      try {
        const member = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
        const user = member ? member.user : await guild.client.users.fetch(uid).catch(() => null);
        if (user) {
          const { achievementCard } = require('../achievementCard');
          const buf = await achievementCard({
            username: member ? member.displayName : user.username,
            avatarUrl: user.displayAvatarURL({ extension: 'png', size: 256 }),
            title: plan.celebrate ? 'محطة عضوية جديدة' : dialect.t(d, 'achievementCardTitle'),
            enTitle: plan.celebrate ? 'Membership milestone' : 'Achievement unlocked',
            subtitle: `${badge.icon} ${badge.name}`,
            guildName: guild.name,
          });
          files.push(new AttachmentBuilder(buf, { name: 'achievement.png' }));
          embeds.push(new EmbedBuilder().setColor(COLOR).setImage('attachment://achievement.png'));
        }
      } catch (err) { console.error('[badge-grant:card]', err.message); }
    }
    await ch.send({ embeds, files });
    return `اتعلن عن الشارة في #${ch.name}`;
  });
}

module.exports = { init, announcePlan };
