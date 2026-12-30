// بوابة التحقق: كابتشا صورة (Canvas) أو سؤال حسابي أو زرار، + مهلة تحقق بتصعّد لطرد/حظر.
// الخدمة مقفولة افتراضيًا (enabled=false) ومبتعملش حاجة لحد ما تتفعّل من الداشبورد.
// الأوضاع: captcha_mode = image | math | button | audio (الصوتي بيقع على الصورة لو مقاطع الصوت مش جاهزة).
// التوافق: verify_mode/mode القدام لسه شغالين (math بالأزرار أو بالمودال)، و verified_role لوحده لسه شغال جنب verified_roles.
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed } = require('../utils');
const cap = require('../verifyCaptcha');

const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageMessages, P.MentionEveryone, P.ModerateMembers];

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS verify_panel (guild_id TEXT PRIMARY KEY, channel_id TEXT, message_id TEXT, sig TEXT)');
      await db.q(`CREATE TABLE IF NOT EXISTS verify_deadline (
        guild_id TEXT, user_id TEXT, joined_at TIMESTAMPTZ DEFAULT NOW(), deadline_at TIMESTAMPTZ,
        reminded_mask INTEGER DEFAULT 0, PRIMARY KEY (guild_id, user_id))`);
      await db.q(`CREATE TABLE IF NOT EXISTS verify_events (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, event TEXT, mode TEXT,
        duration_ms BIGINT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q('CREATE INDEX IF NOT EXISTS verify_events_guild_idx ON verify_events (guild_id, created_at)').catch(() => {});
      await db.q('CREATE INDEX IF NOT EXISTS verify_deadline_due_idx ON verify_deadline (deadline_at)').catch(() => {});
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// تحليلات: started / completed / failed / expired — أي فشل في التسجيل مبيوقفش التحقق نفسه
async function recordEvent(gid, uid, event, mode, durationMs) {
  try {
    await init();
    await db.q('INSERT INTO verify_events(guild_id,user_id,event,mode,duration_ms) VALUES($1,$2,$3,$4,$5)',
      [gid, uid, event, mode || null, durationMs != null ? Math.round(durationMs) : null]);
  } catch (e) { console.error('[verify] analytics:', e.message); }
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

// كل رتب التحقق: verified_role القديم + verified_roles الجديد (من غير تكرار)
function resolvedRoleIds(c) {
  const ids = [c.verified_role, ...(Array.isArray(c.verified_roles) ? c.verified_roles : [])];
  return [...new Set(ids.filter((x) => typeof x === 'string' && x))];
}
const primaryRoleId = (c) => resolvedRoleIds(c)[0] || null;

// وضع الكابتشا الفعّال: captcha_mode الجديد له الأولوية، وبعده verify_mode/mode القدام
function captchaMode(c) {
  if (['image', 'math', 'button', 'audio'].includes(c.captcha_mode)) return c.captcha_mode;
  const m = c.verify_mode || c.mode;
  if (['image', 'math', 'button', 'audio'].includes(m)) return m;
  return 'button';
}
const effMode = (c) => c.verify_mode || c.mode; // توافق قديم (بيتستخدم في توقيع اللوحة)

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
  const vr = guild.roles.cache.get(primaryRoleId(c));
  const prob = roleProblem(guild, vr, { dangerCheck: true });
  if (prob) { await notifyOwner(guild, prob + ' اللوحة مش هتتنشر لحد ما تتصلح.'); return; }
  const me = guild.members.me;
  const cp = ch.permissionsFor(me);
  if (!cp?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) { await notifyOwner(guild, `البوت مش قادر يبعت في <#${ch.id}>. محتاج View Channel و Send Messages و Embed Links.`); return; }
  const title = (c.title || 'التحقق من العضوية').slice(0, 200);
  const text = (c.text || 'اضغط على الزرار تحت عشان تتحقق وتدخل السيرفر.').slice(0, 1500);
  const label = (c.button_label || 'تحقق').slice(0, 70);
  const sig = [ch.id, c.mode, c.verify_mode, c.captcha_mode, title, text, label, resolvedRoleIds(c).join(','), c.web_enabled ? 'web' : ''].join('|');
  if (pn && pn.sig === sig) return;
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('vfy:go').setLabel(label).setEmoji('✅').setStyle(ButtonStyle.Success));
  if (c.web_enabled) row.addComponents(new ButtonBuilder().setCustomId('vfy:web').setLabel('🌐 التحقق عبر الويب').setStyle(ButtonStyle.Secondary));
  if (pn?.message_id) { const old = guild.channels.cache.get(pn.channel_id); await old?.messages?.delete(pn.message_id).catch(() => {}); }
  let msg;
  try { msg = await ch.send({ embeds: [embed(text, title)], components: [row] }); }
  catch (e) { await notifyOwner(guild, `مقدرتش أنشر لوحة التحقق: ${String(e?.message || e)}`); return; }
  await db.q('INSERT INTO verify_panel(guild_id,channel_id,message_id,sig) VALUES($1,$2,$3,$4) ON CONFLICT (guild_id) DO UPDATE SET channel_id=$2, message_id=$3, sig=$4', [guild.id, ch.id, msg.id, sig]);
}

// ---------- مهلة التحقق (deadline) ----------
const deadlineOn = (c) => !!c.deadline_enabled && Number(c.deadline_minutes) > 0;
function isExempt(member, c) {
  if (!member || member.user?.bot) return true;
  if (member.id === member.guild?.ownerId) return true;
  const ids = resolvedRoleIds(c);
  if (ids.some((id) => member.roles.cache.has(id))) return true; // متحقق بالفعل
  const ex = Array.isArray(c.deadline_exempt_roles) ? c.deadline_exempt_roles : [];
  return ex.some((id) => member.roles.cache.has(id));
}

async function trackJoin(member, c) {
  if (!deadlineOn(c) || isExempt(member, c)) return;
  const mins = Number(c.deadline_minutes);
  await init();
  await db.q(`INSERT INTO verify_deadline(guild_id,user_id,joined_at,deadline_at) VALUES($1,$2,NOW(),$3)
              ON CONFLICT (guild_id,user_id) DO NOTHING`,
  [member.guild.id, member.id, new Date(Date.now() + mins * 60000)]).catch((e) => console.error('[verify] deadline track:', e.message));
}

async function deadlineDone(gid, uid) {
  await db.q('DELETE FROM verify_deadline WHERE guild_id=$1 AND user_id=$2', [gid, uid]).catch(() => {});
}

async function remind(member, c, leftMs) {
  const left = leftMs >= 3600000 ? `${Math.ceil(leftMs / 3600000)} ساعة` : `${Math.max(1, Math.ceil(leftMs / 60000))} دقيقة`;
  const text = `⏰ فاضل **${left}** على مهلة التحقق في سيرفر **${member.guild.name}**. لو مخلصتش التحقق قبل المهلة هيتطبق عليك: ${c.deadline_action === 'ban' ? 'الحظر' : 'الطرد'}. دوس زرار التحقق في روم التحقق وكمّل.`;
  try { await member.send({ embeds: [embed(text, '⏰ تذكير بالتحقق')] }); return true; }
  catch {
    const ch = c.channel && member.guild.channels.cache.get(c.channel);
    if (ch?.isTextBased()) return ch.send({ content: `<@${member.id}>`, embeds: [embed(text, '⏰ تذكير بالتحقق')] }).then(() => true).catch(() => false);
    return false;
  }
}

const actionTried = new Map(); // منع إعادة محاولة الطرد/الحظر كل دقيقة لو فشلت
async function sweepDeadlines(guild) {
  await init();
  const c = await active(guild);
  if (!c || !deadlineOn(c)) return;
  const { rows } = await db.q('SELECT * FROM verify_deadline WHERE guild_id=$1', [guild.id]);
  const reminders = [Number(c.reminder_minutes_before) || 0, Number(c.final_reminder_minutes_before) || 0]
    .map((m, i) => ({ mins: m, bit: 1 << i })).filter((r) => r.mins > 0).sort((a, b) => b.mins - a.mins);
  for (const row of rows) {
    const member = await guild.members.fetch(row.user_id).catch(() => null);
    if (!member) { await deadlineDone(guild.id, row.user_id); continue; }
    if (isExempt(member, c)) { await deadlineDone(guild.id, row.user_id); continue; }
    const leftMs = new Date(row.deadline_at).getTime() - Date.now();
    if (leftMs > 0) {
      let mask = Number(row.reminded_mask) || 0;
      for (const r of reminders) {
        if (leftMs <= r.mins * 60000 && !(mask & r.bit)) {
          if (await remind(member, c, leftMs)) mask |= r.bit;
        }
      }
      if (mask !== (Number(row.reminded_mask) || 0)) {
        await db.q('UPDATE verify_deadline SET reminded_mask=$3 WHERE guild_id=$1 AND user_id=$2', [guild.id, row.user_id, mask]).catch(() => {});
      }
      continue;
    }
    // المهلة خلصت
    const key = guild.id + ':' + row.user_id;
    if ((actionTried.get(key) || 0) > Date.now()) continue;
    actionTried.set(key, Date.now() + 10 * 60000);
    const me = guild.members.me;
    const action = c.deadline_action === 'ban' ? 'ban' : 'kick';
    try {
      if (action === 'ban') {
        if (!me?.permissions.has(P.BanMembers)) throw new Error('البوت معندوش صلاحية Ban Members.');
        await member.ban({ reason: 'M̷e̷G̷z̷: انتهت مهلة التحقق' });
      } else {
        if (!me?.permissions.has(P.KickMembers)) throw new Error('البوت معندوش صلاحية Kick Members.');
        if (!member.kickable) throw new Error('العضو مش قابل للطرد (رتبته أعلى من البوت؟).');
        await member.kick('M̷e̷G̷z̷: انتهت مهلة التحقق');
      }
    } catch (e) {
      await notifyOwner(guild, `مهلة التحقق انتهت لـ <@${row.user_id}> ومقدرتش أنفّذ ${action === 'ban' ? 'الحظر' : 'الطرد'}: ${String(e?.message || e)}`);
      continue; // الصف يفضل موجود والمحاولة هتتكرر بعد 10 دقايق
    }
    await recordEvent(guild.id, row.user_id, 'expired', captchaMode(c));
    await log(guild, c, `⏰ <@${row.user_id}> انتهت مهلة تحققه واتنفّذ عليه: ${action === 'ban' ? 'حظر' : 'طرد'}.`);
    await deadlineDone(guild.id, row.user_id);
  }
}

// رتبة «غير متحقق»: بتتدّي لكل عضو جديد في «وضع البوابة» بس (gate_mode) لحد ما يتحقق + بدء تتبّع المهلة.
// أمان: مالك السيرفر وأي عضو معاه Administrator بره البوابة، واللي معاه رتبة تحقق بالفعل مبيتلمسش.
async function onJoin(member) {
  if (member.user.bot) return;
  const c = await active(member.guild); if (!c) return;
  await trackJoin(member, c);
  if (!c.gate_mode || !c.unverified_role) return;
  if (member.id === member.guild.ownerId || member.permissions.has(P.Administrator)) return;
  if (resolvedRoleIds(c).some((id) => member.roles.cache.has(id))) return;
  const r = member.guild.roles.cache.get(c.unverified_role);
  const prob = roleProblem(member.guild, r, { dangerCheck: true });
  if (prob) { await notifyOwner(member.guild, 'رتبة «غير متحقق»: ' + prob); return; }
  await member.roles.add(r, 'M̷e̷G̷z̷: عضو جديد لسه متحققش').catch((e) => notifyOwner(member.guild, 'مقدرتش أدّي رتبة غير متحقق: ' + String(e?.message || e)));
}

const pending = new Map(); // guild:user -> { ans, exp, mode, startedAt }
const fails = new Map();   // guild:user -> { n, until }

// إعطاء كل رتب التحقق + إنهاء المهلة + تسجيل الاكتمال. بيرجع {ok} أو {error}
async function grantCore(member, c, startedAt) {
  const guild = member.guild;
  const ids = resolvedRoleIds(c);
  if (!ids.length) { await notifyOwner(guild, 'مفيش رتبة تحقق مضبوطة (verified_role / verified_roles).'); return { error: 'config' }; }
  const primary = guild.roles.cache.get(ids[0]);
  const prob = roleProblem(guild, primary, { dangerCheck: true });
  if (prob) { await notifyOwner(guild, prob); return { error: 'role' }; }
  try {
    await member.roles.add(primary, 'M̷e̷G̷z̷: عدّى التحقق');
    for (const id of ids.slice(1)) { // رتب إضافية: أي مشكلة فيها بتتخطّى مع تنبيه للمالك، مش بتوقف التحقق
      const r = guild.roles.cache.get(id);
      const p2 = roleProblem(guild, r, { dangerCheck: true });
      if (p2) { await notifyOwner(guild, `رتبة تحقق إضافية اتخطّت: ${p2}`); continue; }
      await member.roles.add(r, 'M̷e̷G̷z̷: عدّى التحقق').catch((e) => notifyOwner(guild, 'فشل إعطاء رتبة تحقق إضافية: ' + String(e?.message || e)));
    }
    if (c.unverified_role && member.roles.cache.has(c.unverified_role)) await member.roles.remove(c.unverified_role, 'M̷e̷G̷z̷: اتحقق').catch(() => {});
  } catch (e) { await notifyOwner(guild, 'فشل إعطاء رتبة التحقق: ' + String(e?.message || e)); return { error: 'add' }; }
  await deadlineDone(guild.id, member.id);
  await recordEvent(guild.id, member.id, 'completed', captchaMode(c), startedAt ? Date.now() - startedAt : null);
  await log(guild, c, `<@${member.id}> اتحقق وأخد ${ids.map((id) => `<@&${id}>`).join('، ')}.`);
  return { ok: true };
}

async function grant(i, c, startedAt) {
  const r = await grantCore(i.member, c, startedAt);
  if (!r.ok) return i.reply({ content: r.error === 'config' ? 'التحقق مش مضبوط صح، بلّغ الإدارة.' : 'مقدرتش أكمل التحقق دلوقتي، بلّغ الإدارة.', ephemeral: true });
  return i.reply({ content: (c.success_msg || 'تم التحقق ✅ أهلاً بيك!').slice(0, 500), ephemeral: true });
}

function noteFail(key, gid, uid, c) {
  const f = fails.get(key);
  const n = (f?.n || 0) + 1;
  fails.set(key, { n, until: n >= 3 ? Date.now() + 5 * 60000 : 0 });
  recordEvent(gid, uid, 'failed', captchaMode(c));
  return n;
}

// بداية كابتشا الصورة (والصوت كإضافة لو المقاطع جاهزة)
async function startImageCaptcha(i, c, mode) {
  const key = i.guild.id + ':' + i.user.id;
  const ttl = Math.min(600, Math.max(30, Number(c.captcha_ttl_seconds) || 120));
  const code = cap.generateCode(c.captcha_length || 5);
  pending.set(key, { ans: code, exp: Date.now() + ttl * 1000, mode, startedAt: Date.now() });
  await recordEvent(i.guild.id, i.user.id, 'started', mode);
  const files = [new AttachmentBuilder(cap.captchaImage(code), { name: 'captcha.png' })];
  let text = `🖼️ اكتب الحروف والأرقام اللي شايفها في الصورة (عندك ${ttl} ثانية)، وبعدين دوس «إدخال الكود».`;
  // verify.audio_captcha_enabled: إرفاق نسخة صوتية جنب الصورة (إتاحة) حتى
  // لو الوضع صورة؛ ووضع audio نفسه بيطلبها دايمًا. من غير مقاطع WAV جاهزة
  // في assets/verify-audio الصورة هي البديل (موثّق في verifyCaptcha.js).
  if (mode === 'audio' || c.audio_captcha_enabled) {
    const wav = cap.buildAudioCaptcha(code);
    if (wav) { files.push(new AttachmentBuilder(wav, { name: 'captcha-audio.wav' })); text = `🔊 اسمع المقطع الصوتي واكتب الكود اللي هتسمعه (أو بص على الصورة)، وبعدين دوس «إدخال الكود». عندك ${ttl} ثانية.`; }
    else if (mode === 'audio') text += '\n(الكابتشا الصوتية مش جاهزة في السيرفر ده حاليًا، فاستخدم الصورة.)';
  }
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('vfy:code').setLabel('✍️ إدخال الكود').setStyle(ButtonStyle.Primary));
  return i.reply({ content: text, files, components: [row], ephemeral: true });
}

async function onInteraction(i) {
  const isBtn = i.isButton() && i.customId === 'vfy:go';
  const isAns = i.isButton() && i.customId.startsWith('vfy:ans:');
  const isCodeBtn = i.isButton() && i.customId === 'vfy:code';
  const isModal = i.isModalSubmit && i.isModalSubmit() && (i.customId === 'vfy:m' || i.customId === 'vfy:cap');
  if (!isBtn && !isAns && !isModal && !isCodeBtn) return;
  if (!i.guild || !i.member) return;
  const c = await active(i.guild);
  if (!c) return i.reply({ content: 'التحقق مش مفعّل دلوقتي.', ephemeral: true }).catch(() => {});
  const key = i.guild.id + ':' + i.user.id;
  const f = fails.get(key);
  if (f && f.until > Date.now()) return i.reply({ content: `حاول تاني بعد ${Math.ceil((f.until - Date.now()) / 60000)} دقيقة.`, ephemeral: true });
  if (primaryRoleId(c) && i.member.roles.cache.has(primaryRoleId(c))) return i.reply({ content: 'إنت متحقق بالفعل ✅', ephemeral: true });
  const minDays = Number(c.min_account_days) || 0;
  if (minDays > 0 && (Date.now() - i.user.createdTimestamp) / 864e5 < minDays) {
    await log(i.guild, c, `<@${i.user.id}> اتمنع من التحقق: الحساب أصغر من ${minDays} يوم.`);
    return i.reply({ content: `حسابك جديد، لازم يكون عمره ${minDays} يوم على الأقل.`, ephemeral: true });
  }
  await init();
  if (isCodeBtn) {
    const p = pending.get(key);
    if (!p || p.exp <= Date.now() || !['image', 'audio'].includes(p.mode)) {
      pending.delete(key);
      return i.reply({ content: 'انتهت مهلة الكابتشا. دوس زرار التحقق وابدأ من جديد.', ephemeral: true });
    }
    const modal = new ModalBuilder().setCustomId('vfy:cap').setTitle('إدخال كود التحقق')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('code').setLabel('الكود اللي في الصورة/الصوت').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(8)));
    return i.showModal(modal);
  }
  if (isModal && i.customId === 'vfy:cap') {
    const p = pending.get(key); pending.delete(key);
    const given = cap.normalizeAnswer(i.fields.getTextInputValue('code'));
    if (p && p.exp > Date.now() && given === p.ans) { fails.delete(key); return grant(i, c, p.startedAt); }
    const n = noteFail(key, i.guild.id, i.user.id, c);
    return i.reply({ content: n >= 3 ? 'إجابة غلط 3 مرات. استنى 5 دقايق.' : 'الكود غلط ❌ دوس زرار التحقق وحاول تاني.', ephemeral: true });
  }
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
      const r = await grantCore(i.member, c, p.startedAt);
      if (!r.ok) return i.followUp({ content: 'مقدرتش أكمل التحقق دلوقتي، بلّغ الإدارة.', ephemeral: true }).catch(() => {});
      return i.followUp({ content: (c.success_msg || 'تم التحقق ✅ أهلاً بيك!').slice(0, 500), ephemeral: true }).catch(() => {});
    }
    const n = noteFail(key, i.guild.id, i.user.id, c);
    return i.update({ content: n >= 3 ? 'إجابة غلط 3 مرات. استنى 5 دقايق.' : 'إجابة غلط ❌ دوس زرار التحقق وحاول تاني.', components: [] }).catch(() => {});
  }
  if (isBtn) {
    const mode = captchaMode(c);
    if (mode === 'button') { await recordEvent(i.guild.id, i.user.id, 'started', mode); return grant(i, c, Date.now()); }
    if (mode === 'image' || mode === 'audio') return startImageCaptcha(i, c, mode);
    // math
    if (c.verify_mode === 'math' || c.captcha_mode === 'math') {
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
      pending.set(key, { ans: String(ans), exp: Date.now() + 60000, mode: 'math', startedAt: Date.now() });
      await recordEvent(i.guild.id, i.user.id, 'started', 'math');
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
    pending.set(key, { ans: String(a + b), exp: Date.now() + 5 * 60000, mode: 'math', startedAt: Date.now() });
    await recordEvent(i.guild.id, i.user.id, 'started', 'math');
    const modal = new ModalBuilder().setCustomId('vfy:m').setTitle('تحقق سريع')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ans').setLabel(`ناتج ${a} + ${b} ؟`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(3)));
    return i.showModal(modal);
  }
  const p = pending.get(key); pending.delete(key);
  const given = String(i.fields.getTextInputValue('ans') || '').trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  if (p && p.exp > Date.now() && given === p.ans) { fails.delete(key); return grant(i, c, p.startedAt); }
  const n = noteFail(key, i.guild.id, i.user.id, c);
  return i.reply({ content: n >= 3 ? 'إجابة غلط 3 مرات. استنى 5 دقايق.' : 'إجابة غلط، دوس الزرار وجرب تاني.', ephemeral: true });
}

async function onReady(client) {
  await init();
  const run = async () => {
    for (const g of client.guilds.cache.values()) {
      await sweepGuild(g).catch((e) => console.error('verify sweep', e.message));
      await sweepDeadlines(g).catch((e) => console.error('verify deadline sweep', e.message));
    }
  };
  run();
  setInterval(run, 60000).unref();
}

const events = [
  { name: Events.ClientReady, once: true, execute: onReady },
  { name: Events.GuildMemberAdd, execute: onJoin },
  { name: Events.InteractionCreate, execute: onInteraction },
];
events._test = { captchaMode, resolvedRoleIds, primaryRoleId, deadlineOn, isExempt, sweepDeadlines, trackJoin, recordEvent, init, pending, fails };
module.exports = events;
