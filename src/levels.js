const db = require('./db');
const cfg = require('./config');
const sv = require('./services');
const access = require('./access');
const msgs = require('./message');

const needXp = (l) => 5 * l * l + 50 * l + 100;
const cooldown = new Map();
setInterval(() => { const n = Date.now(); for (const [k, v] of cooldown) if (v < n) cooldown.delete(k); }, 60000).unref();

async function applyRewards(member, lv, list, level, kind) {
  for (const r of list || []) {
    if (!r.role || Number(r.level) > level || member.roles.cache.has(r.role)) continue;
    if (!access.guardRoleGrant(member.guild, r.role, 'level-reward')) continue;
    const ok = await member.roles.add(r.role).then(() => true, () => false);
    if (ok && lv.reward_msg) {
      const ch = (lv.levelup_channel && member.guild.channels.cache.get(lv.levelup_channel)) || null;
      const role = member.guild.roles.cache.get(r.role);
      const payload = msgs.build(lv.reward_msg, { ...msgs.memberVars(member), roleName: role?.name || '', level, newLevel: level });
      if (ch && payload) ch.send(payload).catch(() => {});
    }
  }
}

async function levelUp(member, channel, lv, kind, oldLevel, newLevel) {
  if (!lv.announce && !lv.levelup_msg && !lv.voice_levelup_msg) { /* لا إعلان */ }
  const custom = kind === 'voice' ? lv.voice_levelup_msg : lv.levelup_msg;
  const target = (lv.levelup_channel && member.guild.channels.cache.get(lv.levelup_channel)) || (lv.announce_channel && member.guild.channels.cache.get(lv.announce_channel)) || channel;
  if (!target || (!lv.announce && !custom)) return;
  const vars = { ...msgs.memberVars(member), oldLevel, newLevel, level: newLevel };
  const payload = msgs.build(custom, vars) || { content: kind === 'voice' ? `🎙️ ${member} وصلت للفل الصوتي **${newLevel}**!` : `🎉 ${member} وصلت للفل **${newLevel}**!`, allowedMentions: { parse: ['users'] } };
  target.send(payload).catch(() => {});
}

async function onMessage(msg, cid) {
  const gid = msg.guild.id;
  if (!(await sv.isEnabled(gid, cid, 'levels')) || !(await access.ok(gid, 'levels'))) return;
  const lv = await cfg.get(gid, 'levels');
  if ((lv.ignore_channels || []).includes(cid) || (lv.ignore_roles || []).some((r) => msg.member.roles.cache.has(r))) return;
  const key = `${gid}:${msg.author.id}`;
  if ((cooldown.get(key) || 0) > Date.now()) return;
  cooldown.set(key, Date.now() + 60000);

  const lo = Math.min(lv.xp_min, lv.xp_max), hi = Math.max(lv.xp_min, lv.xp_max);
  let mult = 1;
  for (const m of lv.multipliers || []) if (m.role && msg.member.roles.cache.has(m.role)) mult = Math.max(mult, Number(m.mult) || 1);
  await db.getUser(gid, msg.author.id);
  const gain = Math.round((lo + Math.floor(Math.random() * (hi - lo + 1))) * mult);
  const { rows: [u] } = await db.q('UPDATE users SET xp = xp + $3 WHERE guild_id=$1 AND user_id=$2 RETURNING xp, level', [gid, msg.author.id, gain]);
  let { xp, level } = u;
  const old = level;
  while (xp >= needXp(level)) { xp -= needXp(level); level++; }
  if (level !== old) await db.q('UPDATE users SET xp=$3, level=$4 WHERE guild_id=$1 AND user_id=$2', [gid, msg.author.id, xp, level]);
  if (level > old) {
    await levelUp(msg.member, msg.channel, lv, 'text', old, level);
    await applyRewards(msg.member, lv, lv.rewards, level, 'text');
  }
}

// بتتنادى كل دقيقة
async function voiceTick(client) {
  const stats = require('./stats');
  for (const guild of client.guilds.cache.values()) {
    const states = [...guild.voiceStates.cache.values()].filter((v) => v.channelId && v.member && !v.member.user.bot && v.channelId !== guild.afkChannelId);
    stats.voice(guild.id, states.length);
    if (!states.length || !(await access.ok(guild.id, 'levels'))) continue;
    const lv = await cfg.get(guild.id, 'levels');
    const per = Number(lv.voice_xp) || 0;
    if (per <= 0) continue;
    for (const v of states) {
      if (v.selfDeaf || v.serverDeaf) continue;
      if ((lv.ignore_roles || []).some((r) => v.member.roles.cache.has(r))) continue;
      await db.getUser(guild.id, v.member.id);
      const { rows: [u] } = await db.q('UPDATE users SET vxp = COALESCE(vxp,0) + $3 WHERE guild_id=$1 AND user_id=$2 RETURNING vxp, vlevel', [guild.id, v.member.id, per]);
      let { vxp, vlevel } = u;
      vlevel = vlevel || 0; vxp = vxp || 0;
      const old = vlevel;
      while (vxp >= needXp(vlevel)) { vxp -= needXp(vlevel); vlevel++; }
      if (vlevel !== old) await db.q('UPDATE users SET vxp=$3, vlevel=$4 WHERE guild_id=$1 AND user_id=$2', [guild.id, v.member.id, vxp, vlevel]);
      if (vlevel > old) {
        await levelUp(v.member, null, lv, 'voice', old, vlevel);
        await applyRewards(v.member, lv, lv.voice_rewards, vlevel, 'voice');
      }
    }
  }
}

module.exports = { onMessage, voiceTick, needXp };
