// /imagine: توليد صور بالذكاء الاصطناعي (Gemini) من وصف نصي — عربي أو إنجليزي.
// المحرك في src/imagine.js (قابل لإعادة الاستخدام من خدمات تانية).
// مقفولة افتراضيًا (imagine.enabled=false) وتتفعّل من الداشبورد.
const { SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, EmbedBuilder } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const engine = require('../imagine');
const { err, EPH, COLOR, fmtMs } = require('../utils');

const ASPECT_LABELS = {
  '1:1': 'مربع 1:1', '16:9': 'عريض 16:9', '9:16': 'طولي 9:16', '4:3': 'كلاسيك 4:3',
  '3:4': 'بورتريه 3:4', '3:2': 'فوتو 3:2', '2:3': 'بورتريه 2:3', '21:9': 'سينمائي 21:9',
};

async function guildConfig(gid) {
  return { ...engine.DEFAULTS, ...(await cfg.get(gid, 'imagine')) };
}

function errText(res, c) {
  switch (res.err) {
    case 'nokey': return 'خدمة الصور مش جاهزة على السيرفر (مفيش مفتاح AI). كلّم صاحب السيرفر.';
    case 'blocked': return 'الوصف ده فيه كلمات مش مسموحة، جرّب وصف تاني 🙏';
    case 'safety': return 'الموديل رفض الوصف ده حسب قواعد السلامة، جرّب صياغة مختلفة 🙏';
    case 'rate': return 'الخدمة مشغولة دلوقتي (وصلنا لحد الاستخدام المجاني)، جرّب بعد شوية 🙏';
    case 'auth': return 'في مشكلة في مفتاح الـ AI على السيرفر. كلّم صاحب السيرفر.';
    case 'net': return 'مقدرتش أوصل لخدمة الصور دلوقتي، جرّب تاني بعد شوية 🙏';
    case 'daily': return `وصلت لحدك اليومي (${res.limit} صورة في اليوم) — هيرجع يتجدد بكرة 🙏`;
    case 'cooldown': return `استنى ${fmtMs(res.left)} قبل ما تولّد صورة تانية ⏳`;
    default: return 'حصلت مشكلة أثناء توليد الصورة، جرّب تاني 🙏';
  }
}

function buildPayload({ buffer, mimeType, prompt, aspect, user, sessionId, remaining }) {
  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
  const file = new AttachmentBuilder(buffer, { name: `megz-imagine.${ext}` });
  const e = new EmbedBuilder().setColor(COLOR).setTitle('🎨 صورة مولّدة بالذكاء الاصطناعي')
    .setDescription(`**الوصف:** ${String(prompt).slice(0, 900)}`)
    .setImage(`attachment://megz-imagine.${ext}`)
    .setFooter({ text: `طلبها ${user.username} · الأبعاد ${aspect}${remaining != null ? ` · فاضلك النهاردة ${remaining} صورة` : ''}` });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`img:regen:${sessionId}`).setLabel('إعادة توليد').setEmoji('🔄').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`img:var:${sessionId}`).setLabel('تنويعة تانية').setEmoji('🎲').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e], files: [file], components: sessionId ? [row] : [], allowedMentions: { parse: [] } };
}

// مسار التوليد الكامل: حدود → API → تسجيل استخدام وسجل → رد. بيستخدمه الأمر والأزرار.
// i لازم تكون deferred قبل النداء. بيرجع true لو اتولّدت صورة.
async function deliver(i, { prompt, aspect }) {
  const gid = i.guild.id, uid = i.user.id;
  const c = await guildConfig(gid);
  if (!c.enabled) { await i.editReply({ embeds: [err('خدمة توليد الصور مش مفعّلة في السيرفر ده — فعّلها من الداشبورد.')] }); return false; }
  if (!(await access.ok(gid, 'imagine', uid).catch(() => true))) { await i.editReply({ embeds: [err('خدمة توليد الصور مش متاحة حاليًا (متوقفة أو للمشتركين فقط).')] }); return false; }
  if (checkPromptSafe(prompt)) { await i.editReply({ embeds: [err(errText({ err: 'blocked' }, c))] }); return false; }
  const lim = await engine.checkLimits(c, gid, uid).catch(() => ({ ok: true }));
  if (lim.err) { await i.editReply({ embeds: [err(errText(lim, c))] }); return false; }
  engine.markCooldown(gid, uid);
  const res = await engine.generateImage({ prompt, aspect, model: c.model });
  if (res.err) {
    await engine.logGen(gid, uid, prompt, aspect, c.model, res.err).catch(() => {});
    await i.editReply({ embeds: [err(errText(res, c))] });
    return false;
  }
  await engine.bumpUsage(gid, uid).catch(() => {});
  const logId = await engine.logGen(gid, uid, prompt, aspect, res.model, 'ok').catch(() => null);
  if (logId) engine.saveSession(logId, { prompt, aspect, gid, uid });
  const used = await engine.dailyCount(gid, uid).catch(() => null);
  const limit = Math.max(1, Math.min(200, Number(c.daily_limit) || 5));
  const remaining = used == null ? null : Math.max(0, limit - used);
  await i.editReply(buildPayload({ ...res, prompt, aspect, user: i.user, sessionId: logId, remaining }));
  return true;
}
const checkPromptSafe = (p) => !!engine.checkPrompt(p);

const cmd = {
  category: '🎨 توليد الصور',
  cooldown: 5,
  data: new B().setName('imagine').setDescription('ولّد صورة بالذكاء الاصطناعي من وصف نصي')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName('الوصف').setDescription('اوصف الصورة اللي في خيالك (عربي أو إنجليزي)').setRequired(true).setMaxLength(1000))
    .addStringOption((o) => o.setName('الأبعاد').setDescription('أبعاد الصورة (الافتراضي من إعدادات السيرفر)')
      .addChoices(...Object.entries(ASPECT_LABELS).map(([value, name]) => ({ name, value })))),
  async execute(i) {
    const c = await guildConfig(i.guild.id);
    if (!c.enabled) return i.reply({ embeds: [err('خدمة توليد الصور مش مفعّلة في السيرفر ده — فعّلها من الداشبورد.')], flags: EPH });
    if (!(await access.ok(i.guild.id, 'imagine', i.user.id).catch(() => true)))
      return i.reply({ embeds: [err('خدمة توليد الصور مش متاحة حاليًا (متوقفة أو للمشتركين فقط).')], flags: EPH });
    if (c.channel && i.channelId !== c.channel)
      return i.reply({ embeds: [err(`أمر الصور بيشتغل في <#${c.channel}> بس.`)], flags: EPH });
    if ((c.allowed_roles || []).length && !c.allowed_roles.some((r) => i.member?.roles?.cache?.has(r)))
      return i.reply({ embeds: [err('توليد الصور متاح لرتب معينة بس في السيرفر ده.')], flags: EPH });
    const prompt = i.options.getString('الوصف', true).trim();
    const aspect = i.options.getString('الأبعاد') || (engine.ASPECTS.includes(c.default_aspect) ? c.default_aspect : '1:1');
    await i.deferReply(); // التوليد بياخد وقت — رد مؤجل علني
    return deliver(i, { prompt, aspect });
  },
};

module.exports = [cmd];
module.exports.deliver = deliver;
module.exports.guildConfig = guildConfig;
module.exports.buildPayload = buildPayload;
module.exports.errText = errText;
