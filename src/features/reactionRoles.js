const { PermissionsBitField } = require('discord.js');
const db = require('../db');
const access = require('../access');

// ريأكشن رولز بالإيموجي: العضو يضغط ريأكشن على رسالة فياخد رتبة، ويشيله فتتشال (حسب الوضع).
// محتاج intent: GuildMessageReactions (في index.js).
const cache = new Map(); // guild -> { t, rows }
async function rules(gid) {
  const c = cache.get(gid);
  if (c && Date.now() - c.t < 30000) return c.rows;
  const { rows } = await db.q('SELECT * FROM reaction_roles WHERE guild_id=$1', [gid]);
  cache.set(gid, { t: Date.now(), rows });
  return rows;
}

async function handle(reaction, user, adding) {
  try {
    if (user.bot) return;
    if (reaction.partial) await reaction.fetch().catch(() => null);
    const msg = reaction.message;
    if (!msg.guildId) return;
    const key = reaction.emoji.id || reaction.emoji.name;
    const rs = (await rules(msg.guildId)).filter((r) => r.message_id === msg.id && r.emoji === key);
    if (!rs.length) return;
    if (!(await access.ok(msg.guildId, 'reactionroles', user.id))) return;
    const guild = msg.guild || reaction.client.guilds.cache.get(msg.guildId);
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) return;
    const me = guild.members.me;
    for (const r of rs) {
      const role = guild.roles.cache.get(r.role_id);
      if (!role || role.managed || !me.permissions.has(PermissionsBitField.Flags.ManageRoles) || role.position >= me.roles.highest.position) continue;
      if (!access.guardRoleGrant(guild, role.id, 'reaction-role')) continue;
      if (adding) {
        await member.roles.add(role, 'ريأكشن رولز').catch((e) => console.error('[reactionroles] add:', e.message));
      } else if (r.mode !== 'add_only') {
        await member.roles.remove(role, 'ريأكشن رولز').catch((e) => console.error('[reactionroles] remove:', e.message));
      }
    }
  } catch (e) { console.error('[reactionroles]', e.message); }
}

function init(client, register) {
  db.q(`CREATE TABLE IF NOT EXISTS reaction_roles (
    id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, emoji TEXT, emoji_raw TEXT, role_id TEXT,
    mode TEXT DEFAULT 'toggle', created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`).catch((e) => console.error('[reactionroles] schema:', e.message));
  const { GatewayIntentBits } = require('discord.js');
  const has = client.options.intents.has(GatewayIntentBits.GuildMessageReactions);
  if (!has) console.error('[reactionroles] ⚠️ intent GuildMessageReactions مش مفعّل: استبدل index.js بالنسخة الجديدة عشان الريأكشن رولز تشتغل.');
  client.on('messageReactionAdd', (r, u) => handle(r, u, true));
  client.on('messageReactionRemove', (r, u) => handle(r, u, false));

  // الداشبورد بيطلب من البوت يحط الريأكشن على الرسالة (ويتأكد إنها موجودة)
  register('reactionrole_bind', async (c, cmd) => {
    const p = cmd.payload || {};
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const ch = await guild.channels.fetch(String(p.channel_id)).catch(() => null);
    if (!ch || !ch.isTextBased()) throw new Error('الروم مش موجود');
    const msg = await ch.messages.fetch(String(p.message_id)).catch(() => null);
    if (!msg) throw new Error('الرسالة مش موجودة في الروم ده');
    const role = guild.roles.cache.get(String(p.role_id));
    if (!role) throw new Error('الرتبة مش موجودة');
    if (role.managed || role.position >= guild.members.me.roles.highest.position) throw new Error('الرتبة أعلى من رتبة البوت أو رتبة بوت: ارفع رتبة البوت فوقها');
    await msg.react(String(p.emoji_raw)).catch(() => { throw new Error('معرفتش أحط الإيموجي ده (لازم يكون إيموجي عادي أو من سيرفر البوت فيه)'); });
    cache.delete(guild.id);
    return 'اتربطت وأضفت الريأكشن على الرسالة';
  });
}

module.exports = { init };
