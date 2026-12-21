const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');
const msgs = require('./message');
const { embed, ok, err, EPH } = require('./utils');

// ===== البلاغات =====
const DEFAULT_Q = [
  { label: 'نوع المخالفة', placeholder: 'سبام، إساءة، تهديد...', min: 3, max: 100, required: true },
  { label: 'التفاصيل', placeholder: 'اشرح اللي حصل', min: 5, max: 1000, required: true },
];
const questionsOf = (qs) => ((qs || []).filter((q) => q.label).length ? qs.filter((q) => q.label) : DEFAULT_Q).slice(0, 5);
const cooldowns = new Map();

function reportModal(targetId, qs, messageId) {
  const modal = new ModalBuilder().setCustomId(`rp_submit:${targetId}:${messageId || 0}`).setTitle('بلاغ جديد');
  questionsOf(qs).forEach((q, n) => {
    const t = new TextInputBuilder().setCustomId(`q${n}`).setLabel(String(q.label).slice(0, 45))
      .setStyle(Number(q.max) > 120 ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(q.required !== false);
    if (q.placeholder) t.setPlaceholder(String(q.placeholder).slice(0, 100));
    t.setMinLength(Math.min(Math.max(Number(q.min) || 0, 0), 1000)).setMaxLength(Math.min(Math.max(Number(q.max) || 1000, 1), 1000));
    modal.addComponents(new ActionRowBuilder().addComponents(t));
  });
  return modal;
}

// فحوصات قبل فتح نموذج البلاغ (من الأمر أو من قائمة الرسالة/العضو)
async function reportGate(i, kind) {
  const rc = await cfg.get(i.guild.id, 'reports');
  const deny = (m) => i.reply({ embeds: [err(m)], flags: EPH }).then(() => null);
  if (!(await access.ok(i.guild.id, 'reports', i.user.id))) return deny('نظام البلاغات غير متاح حاليًا.');
  if (!rc.review_channel || !i.guild.channels.cache.get(rc.review_channel)) return deny('نظام البلاغات مش متضبط لسه.');
  if (kind === 'message' && rc.type_message === false) return deny('الإبلاغ عن الرسائل معطّل.');
  if (kind !== 'message' && rc.type_member === false) return deny('الإبلاغ عن الأعضاء معطّل.');
  if ((rc.blocked_roles || []).some((r) => i.member.roles.cache.has(r))) return deny('مش مسموحلك تبلّغ.');
  const wait = (cooldowns.get(`${i.guild.id}:${i.user.id}`) || 0) - Date.now();
  if (wait > 0) return deny(`استنى ${Math.ceil(wait / 60000)} دقيقة قبل بلاغ جديد.`);
  return rc;
}

const staff = (i) => i.member.permissions.has(P.ManageMessages) || i.member.permissions.has(P.ManageGuild);

async function finalize(i, id, status, response) {
  const { rows } = await db.q('SELECT * FROM reports WHERE id=$1 AND guild_id=$2', [id, i.guild.id]);
  const r = rows[0];
  if (!r || r.status !== 'pending') return i.reply({ embeds: [err('البلاغ ده اتعالج قبل كده.')], flags: EPH });
  await db.q('UPDATE reports SET status=$2 WHERE id=$1', [id, status]);
  const rc = await cfg.get(i.guild.id, 'reports');
  const accept = status === 'accepted';
  let note = '';
  if (accept && rc.accept_action !== 'none') {
    if (rc.accept_action === 'warn') {
      await db.q('INSERT INTO warnings(guild_id,user_id,mod_id,reason) VALUES($1,$2,$3,$4)', [i.guild.id, r.target_id, i.user.id, `بلاغ #${id}`]);
      note = '\n⚠️ تم تحذير العضو.';
    } else if (rc.accept_action === 'timeout') {
      const m = await i.guild.members.fetch(r.target_id).catch(() => null);
      if (m?.moderatable) { await m.timeout((Number(rc.timeout_minutes) || 60) * 60000, `بلاغ #${id}`).catch(() => {}); note = '\n⏳ تم عمل تايم أوت للعضو.'; }
    }
  }
  const reporter = await i.guild.members.fetch(r.reporter_id).catch(() => null);
  if (reporter && status !== 'ignored') {
    const role = accept ? rc.accept_role : rc.reject_role;
    if (role && access.guardRoleGrant(i.guild, typeof role === 'string' ? role : role.id, 'report-decision')) reporter.roles.add(role).catch(() => {});
    const vars = { ...msgs.memberVars(reporter), reportId: id, reportType: r.answers?.[0]?.a || '-', reportStatus: accept ? 'مقبول' : 'مرفوض', response: response || '-' };
    const dm = msgs.build(accept ? rc.accept_dm : rc.reject_dm, vars)
      || { content: accept ? `✅ تم قبول بلاغك #${id} في **${i.guild.name}**. شكرًا لمساهمتك.` : `❌ تم رفض بلاغك #${id} في **${i.guild.name}**.${response ? `\nالسبب: ${response}` : ''}` };
    reporter.send(dm).catch(() => {});
  }
  const sc = rc.status_channel && i.guild.channels.cache.get(rc.status_channel);
  if (sc && status !== 'ignored') {
    sc.send({ embeds: [embed(`**المُبلَّغ عنه:** <@${r.target_id}>\n**الحالة:** ${accept ? '✅ مقبول' : '❌ مرفوض'}${rc.hide_reporter ? '' : `\n**المُبلِّغ:** <@${r.reporter_id}>`}\n**بواسطة:** ${i.user}`, `📋 بلاغ #${id}`)] }).catch(() => {});
  }
  const label = status === 'accepted' ? '✅ تم قبول البلاغ' : status === 'rejected' ? '❌ تم رفض البلاغ' : '🙈 تم تجاهل البلاغ';
  const payload = { content: `${label} بواسطة ${i.user}${note}${response ? `\n**السبب:** ${response}` : ''}`, components: [] };
  return i.update ? i.update(payload) : i.reply(payload);
}

const rpBtn = (kind) => async (i) => {
  if (!staff(i)) return i.reply({ embeds: [err('للإدارة بس (صلاحية إدارة الرسائل Manage Messages أو إدارة السيرفر Manage Server).')], flags: EPH });
  const id = Number(i.customId.split(':')[1]);
  if (kind === 'ok') return finalize(i, id, 'accepted');
  if (kind === 'ig') return finalize(i, id, 'ignored');
  const rc = await cfg.get(i.guild.id, 'reports');
  if (rc.reject_reason === false) return finalize(i, id, 'rejected');
  return i.showModal(new ModalBuilder().setCustomId(`rp_rej:${id}`).setTitle('سبب الرفض').addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('why').setLabel('السبب').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500))));
};

// ===== الرسائل المخصصة =====
async function findMsg(gid, id) {
  for (const svc of ['embeds', 'components']) {
    const c = await cfg.get(gid, svc);
    const m = (c.messages || []).find((x) => x.id === id);
    if (m) return m;
  }
  return null;
}
async function respond(i, item) {
  if (item.kind === 'role' && item.role) {
    try {
      if (i.member.roles.cache.has(item.role)) { await i.member.roles.remove(item.role); return i.reply({ embeds: [ok(`تم إزالة <@&${item.role}>`)], flags: EPH }); }
      if (!access.guardRoleGrant(i.guild, item.role, 'component-role')) return i.reply({ embeds: [err('الرتبة دي خطرة ومش هتتمنح.')], flags: EPH });
      await i.member.roles.add(item.role);
      return i.reply({ embeds: [ok(`تم إعطاؤك <@&${item.role}>`)], flags: EPH });
    } catch { return i.reply({ embeds: [err('معرفتش أعدّل الرتب — رتبتي لازم تكون أعلى.')], flags: EPH }); }
  }
  const text = msgs.fill(item.reply || 'تم ✅', msgs.memberVars(i.member)).slice(0, 2000);
  return i.reply({ content: text, flags: EPH, allowedMentions: { parse: [] } });
}

const buttons = {
  rp_ok: rpBtn('ok'), rp_no: rpBtn('no'), rp_ig: rpBtn('ig'),
  async cm(i) {
    const [, id, idx] = i.customId.split(':');
    const item = (await findMsg(i.guild.id, id))?.items?.[Number(idx)];
    if (!item) return i.reply({ embeds: [err('الرسالة دي اتغيّرت أو اتحذفت.')], flags: EPH });
    return respond(i, item);
  },
  async cmm(i) {
    const item = (await findMsg(i.guild.id, i.customId.split(':')[1]))?.items?.[Number(i.values?.[0])];
    if (!item) return i.reply({ embeds: [err('الرسالة دي اتغيّرت أو اتحذفت.')], flags: EPH });
    return respond(i, item);
  },
};

const modals = {
  async rp_rej(i) {
    if (!staff(i)) return i.reply({ embeds: [err('للإدارة بس (صلاحية إدارة الرسائل Manage Messages أو إدارة السيرفر Manage Server).')], flags: EPH });
    return finalize(i, Number(i.customId.split(':')[1]), 'rejected', i.fields.getTextInputValue('why'));
  },
  async rp_submit(i) {
    const rc = await reportGate(i, 'member');
    if (!rc) return;
    const [, targetId, messageId] = i.customId.split(':');
    const qs = questionsOf(rc.questions);
    const answers = qs.map((q, n) => ({ q: q.label, a: i.fields.getTextInputValue(`q${n}`) || '-' }));
    if (messageId && messageId !== '0') answers.push({ q: 'الرسالة المُبلَّغ عنها', a: `https://discord.com/channels/${i.guild.id}/${i.channelId}/${messageId}` });
    const { rows } = await db.q('INSERT INTO reports(guild_id,reporter_id,target_id,answers) VALUES($1,$2,$3,$4) RETURNING id', [i.guild.id, i.user.id, targetId, JSON.stringify(answers)]);
    const id = rows[0].id;
    const ch = i.guild.channels.cache.get(rc.review_channel);
    const e = embed(`**المُبلِّغ:** ${rc.hide_reporter ? 'مجهول' : i.user}\n**المُبلَّغ عنه:** <@${targetId}>`, `🚨 بلاغ #${id}`)
      .addFields(answers.map((x) => ({ name: String(x.q).slice(0, 256), value: String(x.a).slice(0, 1000) })));
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rp_ok:${id}`).setLabel('قبول').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`rp_no:${id}`).setLabel('رفض').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`rp_ig:${id}`).setLabel('تجاهل').setStyle(ButtonStyle.Secondary));
    const sent = await ch.send({ content: rc.mention_role ? `<@&${rc.mention_role}>` : undefined, embeds: [e], components: [row], allowedMentions: { parse: ['roles'] } }).catch(() => null);
    if (sent) await db.q('UPDATE reports SET message_id=$2 WHERE id=$1', [id, sent.id]);
    if (Number(rc.cooldown_minutes) > 0) cooldowns.set(`${i.guild.id}:${i.user.id}`, Date.now() + rc.cooldown_minutes * 60000);
    return i.reply({ embeds: [ok(`تم إرسال بلاغك (#${id}). شكرًا لك.`)], flags: EPH });
  },
};

module.exports = { buttons, modals, reportModal, reportGate };
