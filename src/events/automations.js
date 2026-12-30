const { Events } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const msgs = require('../message');

const hasAny = (m, ids) => !ids?.length || ids.some((r) => m.roles.cache.has(r));
const list = (s) => String(s || '').split(/\s+/).filter(Boolean);

async function exec(rule, ctx) {
  const { member, guild, channel, message } = ctx;
  const vars = member ? msgs.memberVars(member) : {};
  for (const a of rule.actions || []) {
    try {
      switch (a.type) {
        case 'react': for (const e of list(a.emojis)) await message?.react(e).catch(() => {}); break;
        case 'send': {
          const target = (a.channel && guild.channels.cache.get(a.channel)) || channel;
          const text = msgs.fill(a.text, vars).slice(0, 2000);
          if (target && text) target.send({ content: text, allowedMentions: { parse: ['users'] } }).catch(() => {});
          break;
        }
        case 'dm': if (member && a.text) member.send(msgs.fill(a.text, vars).slice(0, 2000)).catch(() => {}); break;
        // حارس الرتب الخطرة (نفس نمط باقي البوت في access.guardRoleGrant): الأتمتة
        // ممنوعة تمنح رتبة فيها Administrator/ManageGuild/ManageRoles/ManageWebhooks/
        // MentionEveryone أو أعلى من رتبة البوت — حتى لو القاعدة اتحفظت من الداشبورد.
        // الإزالة (role_remove) مش محتاجة حارس: سحب رتبة خطرة آمن دايمًا.
        case 'role_add':
          if (a.role && member && access.guardRoleGrant(guild, a.role, 'automation role_add')) {
            await member.roles.add(a.role).catch(() => {});
          }
          break;
        case 'role_remove': if (a.role && member) await member.roles.remove(a.role).catch(() => {}); break;
        case 'delete': await message?.delete().catch(() => {}); break;
        case 'timeout': if (member) await member.timeout((Number(a.minutes) || 5) * 60000, 'M̷e̷G̷z̷: إجراء آلي').catch(() => {}); break;
        default: break;
      }
    } catch { /* ignore */ }
  }
}

async function fire(guild, trigger, ctx) {
  if (!(await access.ok(guild.id, 'autoactions'))) return;
  const c = await cfg.get(guild.id, 'autoactions');
  for (const r of c.rules || []) {
    if (r.enabled === false || r.trigger !== trigger) continue;
    if (ctx.channel && r.cond_channels?.length && !r.cond_channels.includes(ctx.channel.id) && !r.cond_channels.includes(ctx.channel.parentId)) continue;
    if (ctx.member && !hasAny(ctx.member, r.cond_roles)) continue;
    if (trigger === 'message') {
      const k = (r.keyword || '').toLowerCase().trim();
      if (k) {
        const t = (ctx.message.content || '').toLowerCase().trim();
        if (r.match === 'exact' ? t !== k : !t.includes(k)) continue;
      }
    }
    await exec(r, { ...ctx, guild });
  }
}

module.exports = [
  { name: Events.MessageCreate, async execute(m) { if (m.guild && !m.author.bot && m.member) await fire(m.guild, 'message', { member: m.member, channel: m.channel, message: m }); } },
  { name: Events.GuildMemberAdd, async execute(m) { if (!m.user.bot) await fire(m.guild, 'member_join', { member: m }); } },
  { name: Events.GuildMemberRemove, async execute(m) { if (!m.user.bot) await fire(m.guild, 'member_leave', { member: m }); } },
  {
    name: Events.VoiceStateUpdate,
    async execute(o, n) { if (!o.channelId && n.channelId && n.member && !n.member.user.bot) await fire(n.guild, 'voice_join', { member: n.member, channel: n.channel }); },
  },
  {
    name: Events.GuildMemberUpdate,
    async execute(o, n) { if (!o.partial && !o.premiumSince && n.premiumSince) await fire(n.guild, 'boost', { member: n }); },
  },
];
