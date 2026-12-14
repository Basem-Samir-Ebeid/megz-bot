const { EmbedBuilder, PermissionsBitField, ChannelType } = require('discord.js');
const db = require('../db');
const access = require('../access');
const dialect = require('../dialect');

// إعلانات المنصة من لوحة المالك: الداشبورد بيحط أمر kind='announcement' في bot_commands
// (guild_id فاضي = بثّ عام)، والبوت هنا بيبثّه لكل سيرفر هو فيه، وبيختار الروم في كل
// سيرفر بالترتيب ده: روم الأدمن المختارة من اللوحة (إعداد منصة بيخص سيرفر واحد محدد)،
// وإلا روم إعلانات بيكتشفها لوحده من اسمها (إعلانات/announcements/أخبار...)، وإلا —
// لو «الإنشاء التلقائي» مفعّل (وهو الافتراضي) — بينشئ روم «📣・إعلانات»، وإلا روم
// النظام، ولو مفيش روم مناسبة بيبعت لمالك السيرفر خاص. الإعلان بيتبعت بإمبد دهبي
// رسمي بهوية «إدارة MeGz الرسمية». في الآخر بيعلّم الإعلان «اتبعت» وعدد السيرفرات
// اللي وصلها.
async function ensureTable() {
  await db.q(`CREATE TABLE IF NOT EXISTS platform_announcements (
    id SERIAL PRIMARY KEY, title TEXT, body TEXT DEFAULT '', status TEXT DEFAULT 'pending',
    sent_count INTEGER DEFAULT 0, created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), sent_at TIMESTAMPTZ)`).catch(() => {});
  await db.q('ALTER TABLE platform_announcements ADD COLUMN IF NOT EXISTS send_at TIMESTAMPTZ').catch(() => {});
}

// توحيد اسم الروم للمقارنة: حروف صغيرة، من غير تشكيل ولا تطويل، توحيد (ة/ه،
// ى/ي، إ/أ/آ/ا)، وحذف أي رموز/إيموجي/مسافات — عشان «📣・إعلانات» و«announcements»
// و«الأخبار» يبقوا قابلين للمقارنة
function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // التشكيل
    .replace(/\u0640/g, '') // التطويل
    .replace(/ة/g, 'ه')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]/gu, '');
}
const STRONG = ['اعلانات', 'announcements', 'announcement'].map(normName);
const WEAK = ['announcements', 'اعلانات', 'updates', 'اخبار', 'news'].map(normName);
// رتبة الروم كروم إعلانات: 0 = اسمها يساوي/يبدأ بكلمة إعلانات، 1 = فيها كلمة دالة، -1 = مش روم إعلانات
function announceRank(ch) {
  const n = normName(ch.name);
  if (!n) return -1;
  if (STRONG.some((p) => n === p || n.startsWith(p))) return 0;
  if (WEAK.some((p) => n.includes(p))) return 1;
  return -1;
}

async function targetChannel(guild, prefId, autoCreate) {
  const me = guild.members.me;
  const canSend = (ch) => !!ch && ch.isTextBased() && !!ch.permissionsFor(me)?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks]);
  // ١) روم الأدمن المختارة من لوحة التحكم للسيرفر ده بالذات — أول اختيار
  if (prefId) {
    const ch = await guild.channels.fetch(String(prefId)).catch(() => null);
    if (canSend(ch)) return ch;
  }
  // ٢) اكتشاف تلقائي: روم اسمها يدل إنها للإعلانات — الأقوى تطابقاً الأول،
  // وبالتساوي الأقدم في ترتيب الرومات، ولازم البوت يقدر يبعت فيها
  const matches = [...guild.channels.cache.values()]
    .filter((ch) => (ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement) && canSend(ch))
    .map((ch) => ({ ch, rank: announceRank(ch) }))
    .filter((m) => m.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.ch.position - b.ch.position);
  if (matches.length) return matches[0].ch;
  // ٣) إنشاء تلقائي: روم «📣・إعلانات» جديدة (هتتلاقى بالاسم في المرات الجاية)،
  // ولو الإنشاء فشل أو الروم الجديدة مش قابلة للإرسال نكمّل لروم النظام
  if (autoCreate && me?.permissions?.has(PermissionsBitField.Flags.ManageChannels)) {
    const ch = await guild.channels.create({ name: '📣・إعلانات', type: ChannelType.GuildText }).catch(() => null);
    if (canSend(ch)) return ch;
  }
  // ٤) روم النظام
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
  // عنوان/نص الإعلان نفسه من الإدارة ومش بيترجم — اللهجة بتتطبق على إطار
  // الإمبد (اسم الإدارة + الفوتر) حسب لهجة كل سيرفر، فالإمبد بيتبني لكل سيرفر
  const buildEmbed = (d) => {
    const author = { name: dialect.t(d, 'announcementAuthor') };
    if (avatar) author.iconURL = avatar;
    const e = new EmbedBuilder()
      .setColor(0xd8b45a)
      .setAuthor(author)
      .setTitle(`👑 ${title}`)
      .setFooter({ text: dialect.t(d, 'announcementFooter') })
      .setTimestamp();
    if (body) e.setDescription(body);
    return e;
  };
  // تفضيل روم الأدمن + الإنشاء التلقائي من إعدادات المنصة (بيتقرأ من كاش access.platform)
  let pref = null;
  let autoCreate = true; // مفعّل افتراضياً — بيقف بس لو اتخزّن صراحةً false
  try {
    const plat = await access.platform();
    if (plat?.announce_guild_id && plat?.announce_channel_id) pref = { gid: String(plat.announce_guild_id), cid: String(plat.announce_channel_id) };
    if (plat?.announce_autocreate === false || plat?.announce_autocreate === 'false') autoCreate = false;
  } catch { /* من غير تفضيل: الترتيب الافتراضي */ }
  let sent = 0, failed = 0;
  for (const guild of client.guilds.cache.values()) {
    try {
      const e = buildEmbed(await dialect.forGuild(guild.id).catch(() => 'masri'));
      const ch = await targetChannel(guild, pref && guild.id === pref.gid ? pref.cid : null, autoCreate);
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

// الإعلانات المجدولة: كل دقيقة بنبص على اللي ميعادها جه (status='scheduled' و send_at وصل)،
// بنحجزها ذرّيًا (sending) عشان متتبعتش مرتين، وبعدين نبثّها — البثّ نفسه بيعلّمها 'sent'.
let schedBusy = false;
async function scheduledTick(client) {
  if (schedBusy) return;
  schedBusy = true;
  try {
    const { rows } = await db.q("SELECT id, title, body FROM platform_announcements WHERE status='scheduled' AND send_at IS NOT NULL AND send_at <= NOW() ORDER BY send_at LIMIT 3");
    for (const a of rows) {
      const claim = await db.q("UPDATE platform_announcements SET status='sending' WHERE id=$1 AND status='scheduled' RETURNING id", [a.id]);
      if (!claim.rowCount) continue;
      try {
        await broadcast(client, { payload: { announcement_id: a.id, title: a.title, body: a.body } });
      } catch (e) {
        await db.q("UPDATE platform_announcements SET status='scheduled' WHERE id=$1", [a.id]).catch(() => {});
        console.error('[announcements:scheduled]', a.id, e.message);
      }
    }
  } catch (e) { console.error('[announcements:scheduled]', e.message); }
  finally { schedBusy = false; }
}

function init(client, register) {
  ensureTable();
  register('announcement', broadcast);
  setTimeout(() => scheduledTick(client).catch(() => {}), 30000).unref();
  setInterval(() => scheduledTick(client).catch(() => {}), 60000).unref();
}

module.exports = { init };
