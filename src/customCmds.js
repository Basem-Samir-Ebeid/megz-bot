const { EmbedBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const cfg = require('./config');
const access = require('./access');
const msgs = require('./message');
const db = require('./db');
const tagscript = require('./tagscript');

const cooldowns = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of cooldowns) if (v < n) cooldowns.delete(k); }, 60000).unref();

/*
 * موديل صلاحيات الأكشنز (give_role / remove_role / send):
 * - الأكشنز مقفولة افتراضيًا لكل أمر: لازم `actions_enabled: true` في إعدادات الأمر من الداشبورد.
 * - ولازم اللي استخدم الأمر يكون عنده ManageGuild (أو يكون مالك السيرفر).
 * - الرتب: لازم تكون تحت أعلى رتبة للبوت، ومش @everyone، ومش رتبة مُدارة (integration)،
 *   وبتعدّي فحص الرتب الخطرة في access.guardRoleGrant (صلاحيات إدارية = ممنوعة).
 * - الأكشنز بتتطبق على اللي استخدم الأمر نفسه. أي فحص يفشل = الأكشن بيتلغي بصمت.
 */
async function executeActions(msg, cmd, result) {
  const wants = result.actions.length || result.redirectChannelId || result.extraSends.length;
  if (!wants) return { redirect: null };
  if (cmd.actions_enabled !== true) return { redirect: null };
  const invokerOk = msg.guild.ownerId === msg.author.id
    || msg.member.permissions.has(PermissionFlagsBits.ManageGuild);
  if (!invokerOk) return { redirect: null };

  let redirect = null;
  const botId = msg.guild.members.me?.id;
  const canSend = (channel) => {
    if (!channel || !channel.isTextBased()) return false;
    try { return channel.permissionsFor(botId)?.has(PermissionFlagsBits.SendMessages) !== false; } catch { return true; }
  };
  if (result.redirectChannelId) {
    const ch = msg.guild.channels.cache.get(result.redirectChannelId);
    if (canSend(ch)) redirect = ch;
  }
  for (const s of result.extraSends) {
    const ch = msg.guild.channels.cache.get(s.channelId);
    if (canSend(ch)) ch.send({ content: s.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
  }
  for (const a of result.actions) {
    if (a.kind !== 'give_role' && a.kind !== 'remove_role') continue;
    const role = msg.guild.roles.cache.get(a.roleId);
    if (!role || role.id === msg.guild.id || role.managed) continue;
    const me = msg.guild.members.me;
    if (me && role.position >= me.roles.highest.position) continue; // الرتبة مش تحت البوت
    if (a.kind === 'give_role') {
      if (!access.guardRoleGrant(msg.guild, a.roleId, 'customcmd-action')) continue;
      if (!msg.member.roles.cache.has(a.roleId)) msg.member.roles.add(a.roleId).catch(() => {});
    } else if (msg.member.roles.cache.has(a.roleId)) {
      msg.member.roles.remove(a.roleId).catch(() => {});
    }
  }
  return { redirect };
}


// ================= الأوامر الذكية + أوامر الدخل (YAGPDB/UnbelievaBoat-style, من غير قوالب Go) =================
// التخزين في نفس service_config.customcmds.commands[] — حقول إضافية اختيارية على كل أمر:
//   kind: 'reply' (افتراضي/قديم) | 'income'
//   conditions: [{type:'has_role'|'no_role'|'in_channel'|'args_contains'|'chance', value}] — كلها لازم تتحقق (AND)
//   else_response: الرد لو شرط فشل (فاضي = سكوت)
//   buttons: [{label, emoji, style, action:'reply'|'give_role'|'remove_role'|'toggle_role', value, ephemeral}]
//   income: {min, max, multipliers:[{role, multiplier}], success_msg, cooldown_msg}
// متغيرات إضافية في الردود: {amount} {balance} {multiplier} {wait}
const clampNum = (v, d, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
function normalizeIncome(cmd) {
  const inc = (cmd && typeof cmd.income === 'object' && cmd.income) || {};
  let min = Math.floor(clampNum(inc.min, 50, 1, 1000000));
  let max = Math.floor(clampNum(inc.max, 150, 1, 1000000));
  if (max < min) [min, max] = [max, min];
  const multipliers = (Array.isArray(inc.multipliers) ? inc.multipliers : []).slice(0, 20)
    .filter((m) => m && /^\d{17,20}$/.test(String(m.role || '')))
    .map((m) => ({ role: String(m.role), multiplier: clampNum(m.multiplier, 1, 0.1, 10) }));
  return {
    min, max, multipliers,
    success_msg: String(inc.success_msg || '💰 {user} كسبت **{amount}** عملة! رصيدك بقى **{balance}**').slice(0, 1800),
    cooldown_msg: String(inc.cooldown_msg || '⏳ استنى شوية يا {userName} — تقدر تستخدم الأمر تاني بعد **{wait}**.').slice(0, 1800),
  };
}
// أعلى مضاعف مطابق بس (مش متراكب) — سقف ×10
function pickMultiplier(roleIds, multipliers) {
  const have = new Set((roleIds || []).map(String));
  let best = 1;
  for (const m of multipliers || []) if (have.has(String(m.role))) best = Math.max(best, clampNum(m.multiplier, 1, 0.1, 10));
  return best;
}
function evalConditions(conditions, ctx) {
  const list = Array.isArray(conditions) ? conditions.slice(0, 10) : [];
  const roleIds = new Set((ctx.roleIds || []).map(String));
  for (const c of list) {
    if (!c || !c.type) continue;
    const v = String(c.value ?? '');
    if (c.type === 'has_role' && !roleIds.has(v)) return false;
    else if (c.type === 'no_role' && roleIds.has(v)) return false;
    else if (c.type === 'in_channel' && String(ctx.channelId) !== v) return false;
    else if (c.type === 'args_contains' && !String(ctx.argsText || '').toLowerCase().includes(v.toLowerCase())) return false;
    else if (c.type === 'chance' && (ctx.rand ?? Math.random()) * 100 >= clampNum(v, 50, 0, 100)) return false;
  }
  return true;
}
const BTN_STYLES = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger };
function sanitizeButtons(cmd) {
  return (Array.isArray(cmd?.buttons) ? cmd.buttons : []).slice(0, 5)
    .filter((b) => b && String(b.label || '').trim())
    .map((b) => ({
      label: String(b.label).trim().slice(0, 80),
      emoji: String(b.emoji || '').trim().slice(0, 32) || null,
      style: BTN_STYLES[String(b.style || 'primary').toLowerCase()] || ButtonStyle.Primary,
      action: ['reply', 'give_role', 'remove_role', 'toggle_role'].includes(b.action) ? b.action : 'reply',
      value: String(b.value || '').slice(0, 1800),
      ephemeral: b.ephemeral !== false,
    }));
}
function buttonRows(cmd, name) {
  const btns = sanitizeButtons(cmd);
  if (!btns.length) return [];
  const row = new ActionRowBuilder();
  btns.forEach((b, idx) => {
    const btn = new ButtonBuilder().setCustomId(`ccbtn:${name}:${idx}`).setLabel(b.label).setStyle(b.style);
    if (b.emoji) { try { btn.setEmoji(b.emoji); } catch { /* إيموجي غير صالح */ } }
    row.addComponents(btn);
  });
  return [row];
}
function formatWait(ms) {
  const s = Math.max(1, Math.ceil(ms / 1000));
  if (s < 60) return `${s} ثانية`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} دقيقة`;
  const h = Math.floor(m / 60), rm = m % 60;
  if (h < 24) return rm ? `${h} ساعة و${rm} دقيقة` : `${h} ساعة`;
  const d = Math.floor(h / 24), rh = h % 24;
  return rh ? `${d} يوم و${rh} ساعة` : `${d} يوم`;
}
const fillExtra = (text, extra) => String(text || '')
  .replace(/\{(amount|balance|multiplier|wait)\}/g, (_, k) => String(extra?.[k] ?? ''))
  .replace(/\[(amount|balance|multiplier|wait)\]/g, (_, k) => String(extra?.[k] ?? ''));

async function renderText(msg, name, template, args, argText, extra) {
  const raw = String(template || '');
  if (!raw.includes('{')) return { text: fillExtra(msgs.fill(raw, msgs.memberVars(msg.member)), extra), actionResult: null };
  const ctx = {
    user: { id: msg.author.id, name: msg.author.username, tag: msg.author.tag, mention: `<@${msg.author.id}>`, displayName: msg.member.displayName },
    server: { id: msg.guild.id, name: msg.guild.name, members: msg.guild.memberCount, channels: msg.guild.channels.cache.size, roles: msg.guild.roles.cache.size },
    channel: { id: msg.channel.id, name: msg.channel.name || '', mention: `<#${msg.channel.id}>` },
    args, argstext: argText, legacy: msgs.memberVars(msg.member),
    store: tagscript.createDbStore(db, { guildId: msg.guild.id, commandName: name, userId: msg.author.id }),
  };
  const rendered = await tagscript.render(raw, ctx);
  return { text: fillExtra(rendered.text, extra), actionResult: rendered };
}

// ---- دخل: كولداون ثابت في DB (بيعدّي ريستارت البوت) + منح ذرّي في معاملة واحدة ----
let incomeReady = null;
function ensureIncome() {
  if (!incomeReady) incomeReady = db.q(`CREATE TABLE IF NOT EXISTS customcmd_income_state (
    guild_id TEXT NOT NULL, user_id TEXT NOT NULL, command_name TEXT NOT NULL,
    last_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (guild_id, user_id, command_name))`)
    .catch((e) => { incomeReady = null; throw e; });
  return incomeReady;
}
async function handleIncome(msg, cmd, name, args, argText) {
  const inc = normalizeIncome(cmd);
  const cdSec = Math.floor(clampNum(cmd.cooldown, 3600, 0, 2592000)); // حتى 30 يوم
  const mult = pickMultiplier([...msg.member.roles.cache.keys()], inc.multipliers);
  const base = inc.min + Math.floor(Math.random() * (inc.max - inc.min + 1));
  const amount = Math.max(1, Math.floor(base * mult));
  await ensureIncome();
  const result = await db.withTransaction(async (client) => {
    const cq = (t, p) => client.query(t, p);
    await cq('INSERT INTO customcmd_income_state(guild_id,user_id,command_name,last_at) VALUES($1,$2,$3,to_timestamp(0)) ON CONFLICT DO NOTHING',
      [msg.guild.id, msg.author.id, name]);
    const { rows } = await cq('SELECT last_at FROM customcmd_income_state WHERE guild_id=$1 AND user_id=$2 AND command_name=$3 FOR UPDATE',
      [msg.guild.id, msg.author.id, name]);
    const last = rows[0] ? new Date(rows[0].last_at).getTime() : 0;
    const waitMs = last + cdSec * 1000 - Date.now();
    if (cdSec > 0 && waitMs > 0) return { ok: false, waitMs };
    await cq('UPDATE customcmd_income_state SET last_at=NOW() WHERE guild_id=$1 AND user_id=$2 AND command_name=$3',
      [msg.guild.id, msg.author.id, name]);
    await cq('INSERT INTO users(guild_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [msg.guild.id, msg.author.id]);
    const upd = await cq('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2 RETURNING balance',
      [msg.guild.id, msg.author.id, amount]);
    await cq('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)',
      [msg.guild.id, msg.author.id, amount, `custom_income:${name}`, null]);
    return { ok: true, balance: Number(upd.rows[0]?.balance) || 0 };
  });
  const extra = { amount: amount.toLocaleString('en-US'), balance: (result.balance || 0).toLocaleString('en-US'), multiplier: mult, wait: formatWait(result.waitMs || 0) };
  const template = result.ok ? inc.success_msg : inc.cooldown_msg;
  const { text } = await renderText(msg, name, template, args, argText, extra);
  const payload = { allowedMentions: { parse: [], repliedUser: false } };
  if (cmd.as_embed) payload.embeds = [new EmbedBuilder().setColor(msgs.colorOf(cmd.embed_color)).setDescription(text.slice(0, 4000))];
  else payload.content = text.slice(0, 2000);
  if (result.ok) { const rows = buttonRows(cmd, name); if (rows.length) payload.components = rows; }
  if (cmd.delete_trigger) { msg.delete().catch(() => {}); msg.channel.send(payload).catch(() => {}); }
  else msg.reply(payload).catch(() => {});
  return true;
}

// ---- أزرار الأوامر الذكية: ccbtn:<name>:<idx> ----
const btnCooldowns = new Map();
async function handleButton(i) {
  const id = String(i.customId || '');
  if (!id.startsWith('ccbtn:') || !i.guild || !i.member) return false;
  const [, name, idxRaw] = id.split(':');
  const c = await cfg.get(i.guild.id, 'customcmds').catch(() => null);
  const cmd = (Array.isArray(c?.commands) ? c.commands : [])
    .find((x) => String(x.name || '').trim().toLowerCase().replace(/^\W+/, '') === name);
  const btn = cmd && sanitizeButtons(cmd)[Number(idxRaw)];
  if (!btn) { await i.reply({ content: 'الزرار ده مبقاش موجود.', flags: 64 }).catch(() => {}); return true; }
  const key = `${i.guild.id}:${i.user.id}:${name}:${idxRaw}`;
  if ((btnCooldowns.get(key) || 0) > Date.now()) { await i.reply({ content: '⏳ استنى ثواني وجرّب تاني.', flags: 64 }).catch(() => {}); return true; }
  btnCooldowns.set(key, Date.now() + 3000);
  if (btn.action === 'reply') {
    const fakeMsg = { author: i.user, member: i.member, guild: i.guild, channel: i.channel };
    const { text } = await renderText(fakeMsg, name, btn.value || 'تمام ✅', [], '', {});
    await i.reply({ content: (text || 'تمام ✅').slice(0, 2000), flags: btn.ephemeral ? 64 : undefined, allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }
  // give/remove/toggle role — نفس حواجز أكشنز القوالب: تحت البوت، مش @everyone، مش مُدارة، مش خطرة
  const roleId = btn.value.trim();
  const role = i.guild.roles.cache.get(roleId);
  const me = i.guild.members.me;
  if (!role || role.id === i.guild.id || role.managed || (me && role.position >= me.roles.highest.position)
      || !access.guardRoleGrant(i.guild, roleId, 'customcmd-button')) {
    await i.reply({ content: 'مقدرتش أغيّر الرتبة دي (صلاحيات/ترتيب الرتب).', flags: 64 }).catch(() => {});
    return true;
  }
  const has = i.member.roles.cache.has(roleId);
  const want = btn.action === 'give_role' ? true : btn.action === 'remove_role' ? false : !has;
  try {
    if (want && !has) await i.member.roles.add(roleId, `custom command button ${name}`);
    if (!want && has) await i.member.roles.remove(roleId, `custom command button ${name}`);
    await i.reply({ content: want ? `✅ خدت رتبة **${role.name}**` : `✅ اتشالت منك رتبة **${role.name}**`, flags: 64 }).catch(() => {});
  } catch { await i.reply({ content: 'مقدرتش أغيّر الرتبة — جرّب تاني أو كلّم الإدارة.', flags: 64 }).catch(() => {}); }
  return true;
}

// يرجّع true لو الرسالة كانت أمر مخصص واتنفّذ
async function handle(msg) {
  const c = await cfg.get(msg.guild.id, 'customcmds');
  const cmds = c.commands;
  if (!Array.isArray(cmds) || !cmds.length || !msg.content) return false;
  const prefix = String(c.prefix || '!').trim() || '!';
  if (!msg.content.startsWith(prefix)) return false;
  const afterPrefix = msg.content.slice(prefix.length).trim();
  const nameToken = afterPrefix.split(/\s+/)[0] || '';
  const name = nameToken.toLowerCase();
  if (!name) return false;
  const cmd = cmds.find((x) => String(x.name || '').trim().toLowerCase().replace(/^\W+/, '') === name);
  if (!cmd) return false;
  if (!(await access.ok(msg.guild.id, 'customcmds', msg.author.id))) return false;
  if (cmd.roles_mode === 'only' && (cmd.roles || []).length && !(cmd.roles || []).some((r) => msg.member.roles.cache.has(r))) return false;
  const argText0 = afterPrefix.slice(nameToken.length).trim();
  const args0 = argText0 ? argText0.split(/\s+/) : [];
  // شروط ذكية: لو فشلت → else_response (أو سكوت لو فاضي)
  if (Array.isArray(cmd.conditions) && cmd.conditions.length
      && !evalConditions(cmd.conditions, { roleIds: [...msg.member.roles.cache.keys()], channelId: msg.channel.id, argsText: argText0 })) {
    const elseText = String(cmd.else_response || '').trim();
    if (!elseText) return true;
    const { text } = await renderText(msg, name, elseText, args0, argText0, {});
    if (text.trim()) msg.reply({ content: text.slice(0, 2000), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }
  if (cmd.kind === 'income') {
    try { return await handleIncome(msg, cmd, name, args0, argText0); }
    catch (e) { console.error('[customcmds:income]', e.message); return true; }
  }
  const rawResponse = String(cmd.response || '');
  if (!rawResponse.trim()) return false;

  // الكولداون الأساسي (من إعدادات الأمر) بيتمنع قبل أي تنفيذ — فمفيش عدّادات بتزيد وقت الكولداون
  const key = `${msg.guild.id}:${msg.author.id}:${name}`;
  if ((cooldowns.get(key) || 0) > Date.now()) return true;
  cooldowns.set(key, Date.now() + Math.max(0, Number(cmd.cooldown) || 0) * 1000);

  const argText = afterPrefix.slice(nameToken.length).trim();
  const args = argText ? argText.split(/\s+/) : [];

  // بلوكات (if/choose/actions...) = الرد كله قالب واحد. من غير بلوكات: سطر عشوائي زي قبل كده بالظبط.
  const blockMode = tagscript.hasBlockSyntax(rawResponse);
  const lines = rawResponse.split('\n').map((x) => x.trim()).filter(Boolean);
  const picked = blockMode ? rawResponse.trim() : lines[Math.floor(Math.random() * lines.length)];
  if (!picked) return false;

  let text = picked;
  let actionResult = { actions: [], redirectChannelId: null, extraSends: [], cooldownSeconds: 0 };
  if (picked.includes('{')) {
    // مسار محرك القوالب (بيشمل المتغيرات القديمة {userName} وغيرها عن طريق legacy)
    const ctx = {
      user: {
        id: msg.author.id, name: msg.author.username, tag: msg.author.tag,
        mention: `<@${msg.author.id}>`, displayName: msg.member.displayName,
      },
      server: {
        id: msg.guild.id, name: msg.guild.name, members: msg.guild.memberCount,
        channels: msg.guild.channels.cache.size, roles: msg.guild.roles.cache.size,
      },
      channel: { id: msg.channel.id, name: msg.channel.name || '', mention: `<#${msg.channel.id}>` },
      args, argstext: argText,
      legacy: msgs.memberVars(msg.member),
      store: tagscript.createDbStore(db, { guildId: msg.guild.id, commandName: name, userId: msg.author.id }),
    };
    const rendered = await tagscript.render(picked, ctx);
    text = rendered.text;
    actionResult = rendered;
    if (rendered.errors.length) console.warn('[customcmds:tagscript]', name, rendered.errors.join('; '));
    // كولداون القالب {cooldown:N} بيتمدّ فوق الأساسي لو أكبر
    if (rendered.cooldownSeconds > 0) {
      const until = Date.now() + rendered.cooldownSeconds * 1000;
      if (until > (cooldowns.get(key) || 0)) cooldowns.set(key, until);
    }
  } else {
    // المسار القديم حرفيًا: نص ثابت + متغيرات [name]/{name} البسيطة
    text = msgs.fill(picked, msgs.memberVars(msg.member));
  }
  if (!text.trim() && !actionResult.actions.length && !actionResult.redirectChannelId) return true;

  const { redirect } = await executeActions(msg, cmd, actionResult).catch((e) => { console.error('[customcmds:actions]', e.message); return { redirect: null }; });

  const payload = { allowedMentions: { parse: [], repliedUser: false } };
  if (cmd.as_embed) {
    const e = new EmbedBuilder().setColor(msgs.colorOf(cmd.embed_color)).setDescription(text.slice(0, 4000));
    if (cmd.embed_title) e.setTitle(msgs.fill(cmd.embed_title, msgs.memberVars(msg.member)).slice(0, 256));
    payload.embeds = [e];
  } else payload.content = text.slice(0, 2000);
  if (!payload.content && !payload.embeds) return true;
  const rows = buttonRows(cmd, name); if (rows.length) payload.components = rows;
  if (cmd.delete_trigger) { msg.delete().catch(() => {}); (redirect || msg.channel).send(payload).catch(() => {}); }
  else if (redirect) redirect.send(payload).catch(() => {});
  else msg.reply(payload).catch(() => {});
  return true;
}

module.exports = { handle, executeActions, handleButton };
module.exports._test = { normalizeIncome, pickMultiplier, evalConditions, sanitizeButtons, formatWait, fillExtra };
