const db = require('./db');

const cache = new Map(); // guild -> Map(code -> {uses, inviter})
const last = new Map();  // `${guild}:${member}` -> { inviterId, code }

async function snapshot(guild) {
  try {
    const inv = await guild.invites.fetch();
    cache.set(guild.id, new Map(inv.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviterId }])));
  } catch { /* مفيش صلاحية Manage Server */ }
}

function init(client) {
  client.on('inviteCreate', (i) => { const m = cache.get(i.guild.id) || new Map(); m.set(i.code, { uses: i.uses || 0, inviter: i.inviterId }); cache.set(i.guild.id, m); });
  client.on('inviteDelete', (i) => cache.get(i.guild.id)?.delete(i.code));
  client.on('guildCreate', snapshot);
  for (const g of client.guilds.cache.values()) snapshot(g);
}

// بيحدد الداعي لعضو دخل
async function track(member) {
  const before = cache.get(member.guild.id);
  let found = null;
  try {
    const inv = await member.guild.invites.fetch();
    for (const i of inv.values()) {
      const b = before?.get(i.code);
      if ((i.uses || 0) > (b?.uses || 0)) { found = { inviterId: i.inviterId, code: i.code }; break; }
    }
    cache.set(member.guild.id, new Map(inv.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviterId }])));
  } catch { return null; }
  if (found?.inviterId) {
    last.set(`${member.guild.id}:${member.id}`, found);
    await db.q(`INSERT INTO invite_stats(guild_id,inviter_id,joins) VALUES($1,$2,1) ON CONFLICT (guild_id,inviter_id) DO UPDATE SET joins=invite_stats.joins+1`, [member.guild.id, found.inviterId]).catch(() => {});
  }
  return found;
}

async function onLeave(member) {
  const f = last.get(`${member.guild.id}:${member.id}`);
  if (f?.inviterId) await db.q('UPDATE invite_stats SET leaves=leaves+1 WHERE guild_id=$1 AND inviter_id=$2', [member.guild.id, f.inviterId]).catch(() => {});
}

async function vars(member, found) {
  if (!found?.inviterId) return { inviter: 'غير معروف', inviterName: 'غير معروف', invitesCount: 0, inviteCode: '-' };
  const { rows } = await db.q('SELECT joins, leaves FROM invite_stats WHERE guild_id=$1 AND inviter_id=$2', [member.guild.id, found.inviterId]);
  const u = await member.client.users.fetch(found.inviterId).catch(() => null);
  return { inviter: `<@${found.inviterId}>`, inviterName: u?.username || '-', invitesCount: Math.max(0, (rows[0]?.joins || 0) - (rows[0]?.leaves || 0)), inviteCode: found.code };
}

module.exports = { init, track, onLeave, vars };
