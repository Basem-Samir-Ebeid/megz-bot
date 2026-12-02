const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');

// إعلانات المنصة من لوحة المالك: الداشبورد بيحط أمر kind='announcement' في bot_commands
// (guild_id فاضي = بثّ عام)، والبوت هنا بيبثّه لكل سيرفر هو فيه:
// روم الأدمن المختارة من اللوحة (إعداد منصة بيخص سيرفر واحد محدد)، وإلا روم إعلانات
// المستويات لو متظبطة في السيرفر، وإلا روم النظام، ولو مفيش روم مناسبة بيبعت لمالك
// السيرفر خاص. الإعلان بيتبعت بإمبد دهبي رسمي بهوية «إدارة MeGz الرسمية».
// في الآخر بيعلّم الإعلان «اتبعت» وعدد السيرفرات اللي وصلها.
async function ensureTable() {
  await db.q(`CREATE TABLE IF NOT EXISTS platform_announcements (
    id SERIAL PRIMARY KEY, title TEXT, body TEXT DEFAULT '', status TEXT DEFAULT 'pending',
    sent_count INTEGER DEFAULT 0, created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), sent_at TIMESTAMPTZ)`).catch(() => {});
}

async function targetChannel(guild, prefId) {
  const me = guild.members.me;
  const canSend = (ch) => !!ch && ch.isTextBased() && !!ch.permissionsFor(me)?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]);
  // روم الأدمن المختارة من لوحة التحكم للسيرفر ده بالذات — أول اختيار
  if (prefId) {
    const ch = await guild.channels.fetch(String(prefId)).catch(() => null);
    if (canSend(ch)) return ch;
  }
  // روم إعلانات المستويات: أقرب مفهوم «روم إعلانات/تحديثات» في إعدادات السيرفر
  try {
    const lv = await cfg.get(guild.id, 'levels');
    const id = lv?.announce_channel || lv?.levelup_channel;
    if (id) {
      const ch = await guild.channels.fetch(String(id)).catch(() => null);
      if (canSend(ch)) return ch;
    }
  } catch { /* نكمّل لروم النظام */ }
  if (canSend(guild.systemChannel)) return guild.systemChannel;
  return null;
}

async function broadcast(client, cmd) {
  const p = cmd.payload || {};
  const title = String(p.title || '').trim().slice(0, 256);
  const body = String(p.body || '').trim().slice(0, 4000);
  if (!title) throw new Error('الإعلان من غير عنوان');
  // إمبد رسمي بهوية الإدارة (أوبسيديان ودهبي زي لوحة الأدمن): لون دهبي، سطر مؤلف
  // باسم الإدارة وصورة البوت، عنوان بتاج 👑، وفوتر وتوقيت
  const avatar = client.user?.displayAvatarURL() || '';
  const author = { name: 'إدارة MeGz الرسمية' };
  if (avatar) author.iconURL = avatar;
  const e = new EmbedBuilder()
    .setColor(0xd8b45a)
    .setAuthor(author)
    .setTitle(`👑 ${title}`)
    .setFooter({ text: 'إعلانات إدارة MeGz' })
    .setTimestamp();
  if (body) e.setDescription(body);
  // تفضيل روم الأدمن من إعدادات المنصة (بيتقرأ من كاش access.platform)
  let pref = null;
  try {
    const plat = await access.platform();
    if (plat?.announce_guild_id && plat?.announce_channel_id) pref = { gid: String(plat.announce_guild_id), cid: String(plat.announce_channel_id) };
  } catch { /* من غير تفضيل: الترتيب الافتراضي */ }
  let sent = 0, failed = 0;
  for (const guild of client.guilds.cache.values()) {
    try {
      const ch = await targetChannel(guild, pref && guild.id === pref.gid ? pref.cid : null);
      if (ch) { await ch.send({ embeds: [e], allowedMentions: { parse: [] } }); sent++; continue; }
      const owner = await guild.fetchOwner().catch(() => null);
      if (owner) { await owner.send({ embeds: [e], allowedMentions: { parse: [] } }); sent++; continue; }
      failed++;
    } catch { failed++; }
  }
  if (p.announcement_id) {
    await db.q("UPDATE platform_announcements SET status='sent', sent_count=$2, sent_at=NOW() WHERE id=$1",
      [Number(p.announcement_id), sent]).catch(() => {});
  }
  if (!sent && failed) throw new Error('مقدرتش أوصل الإعلان لأي سيرفر');
  return `اتبعت لـ ${sent} سيرفر${failed ? ` (فشل ${failed})` : ''}`;
}

function init(client, register) {
  ensureTable();
  register('announcement', broadcast);
}

module.exports = { init };
