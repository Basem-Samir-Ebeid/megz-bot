// بوابة التحقق: زرار (أو سؤال حسابي) لازم العضو يعدّيه عشان ياخد رتبة العضو المتحقق.
// الخدمة مقفولة افتراضيًا (enabled=false) ومبتعملش حاجة لحد ما تتفعّل من الداشبورد.
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');

const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageMessages, P.MentionEveryone, P.ModerateMembers];

let ready = null;
function init() {
  if (!ready) {
    ready = db.q('CREATE TABLE IF NOT EXISTS verify_panel (guild_id TEXT PRIMARY KEY, channel_id TEXT, message_id TEXT, sig TEXT)')
      .catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 6 * 3600 * 1000);
  console.error('[verify]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ بوابة التحقق: مشكلة')] }); } catch { /* */ }
}

// يرجّع null لو البوت يقدر يدّي الرتبة دي بأمان، أو سبب المشكلة
function roleProblem(guild, role, { dangerCheck } = {}) {
  if (!role) return 'الرتبة مش موجودة (اتمسحت؟)';
  const me = guild.members.me;
  if (role.id === guild.id) return 'مينفعش تستخدم رتبة @everyone.';
  if (role.managed) return `الرتبة «${role.name}» تابعة لبوت/تكامل ومينفعش تتدّي.`;
  if (!me?.permissions.has(P.ManageRoles)) return 'البوت معندوش صلاحية Manage Roles.';
  if (role.position >= me.roles.highest.position) return `رتبة «${role.name}» أعلى من أو تساوي أعلى رتبة للبوت. ارفع رتبة البوت فوقها.`;
  if (dangerCheck && DANGEROUS.some((f) => role.permissions.has(f))) return `رتبة «${role.name}» فيها صلاحيات إدارية خطرة، فمنعت إعطاءها بالتحقق. استخدم رتبة عادية.`;
  return null;
}

async function active(guild) {
  const c = await cfg.get(guild.id, 'verify');
  if (!c.enabled) return null;
  if (!(await access.ok(guild.id, 'verify').catch(() => true))) return null;
  return c;
}

async function log(guild, c, text) {
  const ch = c.log_channel && guild.channels.cache.get(c.log_channel);
  if (ch?.isTextBased()) await ch.send({ embeds: [embed(text, '✅ التحقق')], allowedMentions: { parse: [] } }).catch(() => {});
}

async function sweepGuild(guild) {
  await init();
  const { rows: [pn] } = await db.q('SELECT * FROM verify_panel WHERE guild_id=$1', [guild.id]);
  const c = await active(guild);
  if (!c) { // تراجع: الخدمة اتقفلت، شيل اللوحة
    if (pn) {
      if (pn.message_id && pn.channel_id) { const ch = guild.channels.cache.get(pn.channel_id); await ch?.messages?.delete(pn.message_id).catch(() => {}); }
      await db.q('DELETE FROM verify_panel WHERE guild_id=$1', [guild.id]);
    }
    return;
  }
  const ch = c.channel && guild.channels.cache.get(c.channel);
  if (!ch || !ch.isTextBased()) { await notifyOwner(guild, 'التحقق مفعّل بس «روم لوحة التحقق» مش متحدد أو مش موجود.'); return; }
  const vr = guild.roles.cache.get(c.verified_role);
  const prob = roleProblem(guild, vr, { dangerCheck: true });
  if (prob) { await notifyOwner(guild, prob + ' اللوحة مش هتتنشر لحد ما تتصلح.'); return; }
  const me = guild.members.me;
  const cp = ch.permissionsFor(me);
  if (!cp?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) { await notifyOwner(guild, `البوت مش قادر يبعت في <#${ch.id}>. محتاج View Channel و Send Messages و Embed Links.`); return; }
  const title = (c.title || 'التحقق من العضوية').slice(0, 200);
  const text = (c.text || 'اضغط على الزرار تحت عشان تتحقق وتدخل السيرفر.').slice(0, 1500);
  const label = (c.button_label || 'تحقق').slice(0, 70);
  const sig = [ch.id, c.mode, c.verify_mode, title, text, label, vr.id].join('|');
  if (pn && pn.sig === sig) return;
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('vfy:go').setLabel(label).setEmoji('✅').setStyle(ButtonStyle.Success));
  if (pn?.message_id) { const old = guild.channels.cache.get(pn.channel_id); await old?.messages?.delete(pn.message_id).catch(() => {}); }
  let msg;
  try { msg = await ch.send({ embeds: [embed(text, title)], components: [row] }); }
  catch (e) { await notifyOwner(guild, `مقدرتش أنشر لوحة التحقق: ${String(e?.message || e)}`); return; }
  await db.q('INSERT INTO verify_panel(guild_id,channel_id,message_id,sig) VALUES($1,$2,$3,$4) ON CONFLICT (guild_id) DO UPDATE SET channel_id=$2, message_id=$3, sig=$4', [guild.id, ch.id, msg.id, sig]);
}

// رتبة «غير متحقق» اختيارية: بتتدّي لكل عضو جديد لحد ما يتحقق
async function onJoin(member) {
  if (member.user.bot) return;
  const c = await active(member.guild); if (!c || !c.unverified_role) return;
  const r = member.guild.roles.cache.get(c.unverified_role);
  const prob = roleProblem(member.guild, r, { dangerCheck: true });
  if (prob) { await notifyOwner(member.guild, 'رتبة «غير متحقق»: ' + prob); return; }
  await member.roles.add(r, 'MeGz: عضو جديد لسه متحققش').catch((e) => notifyOwner(member.guild, 'مقدرتش أدّي رتبة غير متحقق: ' + String(e?.message || e)));
}

const pending = new Map(); // guild:user -> { ans, exp }
const fails = new Map();   // guild:user -> { n, until }

async function grant(i, c) {
  const guild = i.guild; const member = i.member;
  const vr = guild.roles.cache.get(c.verified_role);
  const prob = roleProblem(guild, vr, { dangerCheck: true });
  if (prob) { await notifyOwner(guild, prob); return i.reply({ content: 'مقدرتش أكمل التحقق دلوقتي، بلّغ الإدارة.', ephemeral: true }); }
  try {
    await member.roles.add(vr, 'MeGz: عدّى التحقق');
    if (c.unverified_role && member.roles.cache.has(c.unverified_role)) await member.roles.remove(c.unverified_role, 'MeGz: اتحقق').catch(() => {});
  } catch (e) { await notifyOwner(guild, 'فشل إعطاء رتبة التحقق: ' + String(e?.message || e)); return i.reply({ content: 'حصلت مشكلة وأنا بدّيك الرتبة، بلّغ الإدارة.', ephemeral: true }); }
  await log(guild, c, `<@${member.id}> اتحقق وأخد <@&${vr.id}>.`);
  return i.reply({ content: (c.success_msg || 'تم التحقق ✅ أهلاً بيك!').slice(0, 500), ephemeral: true });
}

// وضع التحقق الفعّال: verify_mode (الجديد، من الداشبورد) له الأولوية، وبعده mode القديم
const effMode = (c) => c.verify_mode || c.mode;

async function onInteraction(i) {
  const isBtn = i.isButton() && i.customId === 'vfy:go';
  const isAns = i.isButton() && i.customId.startsWith('vfy:ans:');
  const isModal = i.isModalSubmit && i.isModalSubmit() && i.customId === 'vfy:m';
  if (!isBtn && !isAns && !isModal) return;
  if (!i.guild || !i.member) return;
  const c = await active(i.guild);
  if (!c) return i.reply({ content: 'التحقق مش مفعّل دلوقتي.', ephemeral: true }).catch(() => {});
  const key = i.guild.id + ':' + i.user.id;
  const f = fails.get(key);
  if (f && f.until > Date.now()) return i.reply({ content: `حاول تاني بعد ${Math.ceil((f.until - Date.now()) / 60000)} دقيقة.`, ephemeral: true });
  if (i.member.roles.cache.has(c.verified_role)) return i.reply({ content: 'إنت متحقق بالفعل ✅', ephemeral: true });
  const minDays = Number(c.min_account_days) || 0;
  if (minDays > 0 && (Date.now() - i.user.createdTimestamp) / 864e5 < minDays) {
    await log(i.guild, c, `<@${i.user.id}> اتمنع من التحقق: الحساب أصغر من ${minDays} يوم.`);
    return i.reply({ content: `حسابك جديد، لازم يكون عمره ${minDays} يوم على الأقل.`, ephemeral: true });
  }
  await init();
  if (isAns) {
    // إجابة سؤال حسابي بأزرار (verify_mode='math'): صح → الرتبة، غلط → محاولة تانية، مهلة 60 ثانية
    const p = pending.get(key);
    if (!p || p.exp <= Date.now()) {
      pending.delete(key);
      return i.reply({ content: 'انتهت مهلة السؤال (60 ثانية). دوس زرار التحقق وابدأ من جديد.', ephemeral: true });
    }
    const given = i.customId.slice('vfy:ans:'.length);
    pending.delete(key);
    if (given === p.ans) {
      fails.delete(key);
      await i.update({ content: '✅ إجابة صح!', components: [] }).catch(() => {});
      // grant بيستخدم i.reply — بعد update لازم followUp بنفس النتيجة
      const guild = i.guild; const member = i.member;
      const vr = guild.roles.cache.get(c.verified_role);
      const prob = roleProblem(guild, vr, { dangerCheck: true });
      if (prob) { await notifyOwner(guild, prob); return i.followUp({ content: 'مقدرتش أكمل التحقق دلوقتي، بلّغ الإدارة.', ephemeral: true }).catch(() => {}); }
      try {
        await member.roles.add(vr, 'MeGz: عدّى التحقق');
        if (c.unverified_role && member.roles.cache.has(c.unverified_role)) await member.roles.remove(c.unverified_role, 'MeGz: اتحقق').catch(() => {});
      } catch (e) { await notifyOwner(guild, 'فشل إعطاء رتبة التحقق: ' + String(e?.message || e)); return i.followUp({ content: 'حصلت مشكلة وأنا بدّيك الرتبة، بلّغ الإدارة.', ephemeral: true }).catch(() => {}); }
      await log(guild, c, `<@${member.id}> اتحقق وأخد <@&${vr.id}>.`);
      return i.followUp({ content: (c.success_msg || 'تم التحقق ✅ أهلاً بيك!').slice(0, 500), ephemeral: true }).catch(() => {});
    }
    const n = (f?.n || 0) + 1;
    fails.set(key, { n, until: n >= 3 ? Date.now() + 5 * 60000 : 0 });
    return i.update({ content: n >= 3 ? 'إجابة غلط 3 مرات. استنى 5 دقايق.' : 'إجابة غلط ❌ دوس زرار التحقق وحاول تاني.', components: [] }).catch(() => {});
  }
  if (isBtn) {
    if (effMode(c) !== 'math') return grant(i, c);
    if (c.verify_mode === 'math') {
      // سؤال حسابي بـ4 اختيارات أزرار ومهلة 60 ثانية
      const ops = ['+', '-', '×'];
      const op = ops[Math.floor(Math.random() * ops.length)];
      let a = 2 + Math.floor(Math.random() * 9), b = 2 + Math.floor(Math.random() * 9);
      if (op === '-' && b > a) [a, b] = [b, a];
      if (op === '×') { a = 2 + Math.floor(Math.random() * 5); b = 2 + Math.floor(Math.random() * 5); }
      const ans = op === '+' ? a + b : op === '-' ? a - b : a * b;
      const choices = new Set([ans]);
      while (choices.size < 4) choices.add(ans + [-3, -2, -1, 1, 2, 3, 5][Math.floor(Math.random() * 7)]);
      const shuffled = [...choices].sort(() => Math.random() - 0.5);
      pending.set(key, { ans: String(ans), exp: Date.now() + 60000 });
      const row = new ActionRowBuilder().addComponents(
        shuffled.map((v) => new ButtonBuilder().setCustomId(`vfy:ans:${v}`).setLabel(String(v)).setStyle(ButtonStyle.Primary)));
      const msg = await i.reply({
        content: `🧮 سؤال تحقق سريع: كام ناتج **${a} ${op} ${b}**؟ عندك 60 ثانية.`,
        components: [row], ephemeral: true, fetchReply: true,
      }).catch(() => null);
      if (msg) {
        setTimeout(() => {
          const p = pending.get(key);
          if (p && p.exp <= Date.now()) {
            pending.delete(key);
            i.editReply({ content: '⏰ انتهت مهلة السؤال (60 ثانية). دوس زرار التحقق وابدأ من جديد.', components: [] }).catch(() => {});
          }
        }, 61000).unref();
      }
      return;
    }
    const a = 2 + Math.floor(Math.random() * 9), b = 2 + Math.floor(Math.random() * 9);
    pending.set(key, { ans: String(a + b), exp: Date.now() + 5 * 60000 });
    const modal = new ModalBuilder().setCustomId('vfy:m').setTitle('تحقق سريع')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ans').setLabel(`ناتج ${a} + ${b} ؟`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(3)));
    return i.showModal(modal);
  }
  const p = pending.get(key); pending.delete(key);
  const given = String(i.fields.getTextInputValue('ans') || '').trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  if (p && p.exp > Date.now() && given === p.ans) { fails.delete(key); return grant(i, c); }
  const n = (f?.n || 0) + 1;
  fails.set(key, { n, until: n >= 3 ? Date.now() + 5 * 60000 : 0 });
  return i.reply({ content: n >= 3 ? 'إجابة غلط 3 مرات. استنى 5 دقايق.' : 'إجابة غلط، دوس الزرار وجرب تاني.', ephemeral: true });
}

async function onReady(client) {
  await init();
  const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('verify sweep', e.message)); };
  run();
  setInterval(run, 60000).unref();
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: onReady },
  { name: Events.GuildMemberAdd, execute: onJoin },
  { name: Events.InteractionCreate, execute: onInteraction },
];
