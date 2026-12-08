const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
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
  if (cmd.delete_trigger) { msg.delete().catch(() => {}); (redirect || msg.channel).send(payload).catch(() => {}); }
  else if (redirect) redirect.send(payload).catch(() => {});
  else msg.reply(payload).catch(() => {});
  return true;
}

module.exports = { handle, executeActions };
