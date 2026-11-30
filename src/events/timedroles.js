// الرتب الزمنية: رتبة تلقائية بعد مدة في السيرفر، رتب مؤقتة بتتشال لوحدها، واسترجاع رتب العضو لو رجع.
// بتتظبط من الداشبورد (خدمة «الرتب الزمنية»، مقفولة افتراضيًا). ملف مستقل: src/events/timedroles.js
const { Events } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');

const EVERY = 30 * 60 * 1000, DAY = 864e5, MAX_MEMBERS = 8000;
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS timed_role_grants (guild_id TEXT, user_id TEXT, role_id TEXT, granted_at TIMESTAMPTZ DEFAULT NOW(), removed BOOLEAN DEFAULT FALSE, PRIMARY KEY (guild_id, user_id, role_id))');
      await db.q('CREATE TABLE IF NOT EXISTS sticky_roles (guild_id TEXT, user_id TEXT, roles TEXT[] NOT NULL DEFAULT \'{}\', left_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id))');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
async function active(gid) {
  const c = await cfg.get(gid, 'timedroles');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'timedroles').catch(() => true))) return null;
  return c;
}
const canGive = (guild, role) => role && !role.managed && role.id !== guild.id && role.editable;

async function sweepGuild(guild) {
  const c = await active(guild.id); if (!c) return;
  await init();
  const rules = (c.rules || []).filter((r) => r && r.role).slice(0, 10);
  if (!rules.length) return;
  if (guild.memberCount > MAX_MEMBERS) return;
  const members = await guild.members.fetch().catch(() => null) || guild.members.cache;
  const now = Date.now();
  for (const r of rules) {
    const role = guild.roles.cache.get(r.role);
    if (!canGive(guild, role)) continue;
    const after = Math.max(0, Number(r.after_days) || 0) * DAY, rem = Math.max(0, Number(r.remove_days) || 0) * DAY;
    const { rows: gr } = await db.q('SELECT user_id, granted_at, removed FROM timed_role_grants WHERE guild_id=$1 AND role_id=$2', [guild.id, role.id]);
    const grants = new Map(gr.map((x) => [x.user_id, x]));
    // إعطاء الرتبة
    for (const m of members.values()) {
      if (r.skip_bots !== false && m.user.bot) continue;
      if (grants.has(m.id)) continue; // اتدّت قبل كده (حتى لو الإدارة شالتها، مش بنرجّعها)
      if (!m.joinedTimestamp || now - m.joinedTimestamp < after) continue;
      if (m.roles.cache.has(role.id)) { await db.q('INSERT INTO timed_role_grants(guild_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, m.id, role.id]); continue; }
      try {
        await m.roles.add(role, 'رتبة زمنية');
        await db.q('INSERT INTO timed_role_grants(guild_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, m.id, role.id]);
      } catch (e) { console.error('[timedroles] add', e.message); }
    }
    // شيل الرتبة بعد المدة
    if (rem) for (const g of gr) {
      if (g.removed || now - new Date(g.granted_at).getTime() < rem) continue;
      const m = members.get(g.user_id);
      try {
        if (m && m.roles.cache.has(role.id)) await m.roles.remove(role, 'انتهت الرتبة المؤقتة');
        await db.q('UPDATE timed_role_grants SET removed=TRUE WHERE guild_id=$1 AND user_id=$2 AND role_id=$3', [guild.id, g.user_id, role.id]);
      } catch (e) { console.error('[timedroles] remove', e.message); }
    }
  }
}

async function onLeave(m) {
  try {
    const c = await active(m.guild.id); if (!c || !c.restore_enabled || m.user?.bot) return;
    await init();
    const ex = new Set(c.restore_exclude || []);
    const roles = [...m.roles.cache.values()].filter((r) => r.id !== m.guild.id && !r.managed && !ex.has(r.id)).map((r) => r.id);
    if (!roles.length) return;
    await db.q('INSERT INTO sticky_roles(guild_id,user_id,roles,left_at) VALUES($1,$2,$3,NOW()) ON CONFLICT (guild_id,user_id) DO UPDATE SET roles=EXCLUDED.roles, left_at=NOW()', [m.guild.id, m.id, roles]);
  } catch (e) { console.error('[timedroles] leave', e.message); }
}

async function onJoin(m) {
  try {
    const c = await active(m.guild.id); if (!c || !c.restore_enabled || m.user?.bot) return;
    await init();
    const { rows: [s] } = await db.q('SELECT roles, left_at FROM sticky_roles WHERE guild_id=$1 AND user_id=$2', [m.guild.id, m.id]);
    if (!s) return;
    await db.q('DELETE FROM sticky_roles WHERE guild_id=$1 AND user_id=$2', [m.guild.id, m.id]);
    if (Date.now() - new Date(s.left_at).getTime() > Math.max(1, Number(c.restore_days) || 30) * DAY) return;
    const ex = new Set(c.restore_exclude || []);
    const give = s.roles.filter((id) => !ex.has(id)).map((id) => m.guild.roles.cache.get(id)).filter((r) => canGive(m.guild, r));
    if (give.length) await m.roles.add(give, 'استرجاع رتب العضو بعد الرجوع');
  } catch (e) { console.error('[timedroles] join', e.message); }
}

module.exports = [
  {
    name: Events.ClientReady, once: true,
    execute: (client) => {
      const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('[timedroles] sweep', e.message)); };
      setTimeout(run, 60000).unref(); setInterval(run, EVERY).unref();
    },
  },
  { name: Events.GuildMemberRemove, execute: onLeave },
  { name: Events.GuildMemberAdd, execute: onJoin },
];
module.exports._t = { sweepGuild, onLeave, onJoin, init };
