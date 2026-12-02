const { PermissionsBitField } = require('discord.js');
const db = require('../db');

// استعادة الناقص: بتضيف الرتب والرومات (بالاسم) اللي مش موجودة. مبتحذفش ومبتعدّلش أي حاجة موجودة.
const CH_TYPES = new Set([0, 2, 4, 5, 13, 15]);
const LIMIT = 100;
const norm = (s) => String(s || '').trim().toLowerCase();

async function load(guildId, backupId, sourceGuildId) {
  // نسخة من سيرفر تاني (نقل إعدادات/بنية بين سيرفرات): من غير فلتر السيرفر
  if (sourceGuildId && String(sourceGuildId) !== String(guildId)) {
    const { rows } = await db.q('SELECT data FROM backups WHERE id=$1', [Number(backupId)]);
    if (!rows[0]) throw new Error('النسخة مش موجودة');
    return rows[0].data;
  }
  const { rows } = await db.q('SELECT data FROM backups WHERE id=$1 AND guild_id=$2', [Number(backupId), guildId]);
  if (!rows[0]) throw new Error('النسخة مش موجودة');
  return rows[0].data;
}

// إعادة ربط الـ IDs القديمة بالجديدة بعمق جوه أي JSON (قيم نصية/مصفوفات/كائنات متداخلة)
function remapIds(v, maps) {
  if (typeof v === 'string') { for (const m of maps) { if (m.has(v)) return m.get(v); } return v; }
  if (Array.isArray(v)) return v.map((x) => remapIds(x, maps));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = remapIds(x, maps); return o; }
  return v;
}

const GS_ID_COLS = ['welcome_channel', 'leave_channel', 'autorole', 'log_channel', 'ticket_category', 'ticket_role'];

async function applySettings(guild, settings, roleMap, chMap) {
  const maps = [roleMap, chMap];
  let n = 0;
  for (const row of settings.service_config || []) {
    await db.q(`INSERT INTO service_config(guild_id,service,config) VALUES($1,$2,$3)
                ON CONFLICT (guild_id,service) DO UPDATE SET config=EXCLUDED.config`,
    [guild.id, row.service, JSON.stringify(remapIds(row.config, maps))]);
    n++;
  }
  const gs = settings.guild_settings;
  if (gs) {
    const cols = Object.keys(gs).filter((k) => k !== 'guild_id');
    if (cols.length) {
      const vals = cols.map((k) => (GS_ID_COLS.includes(k) && gs[k] != null ? remapIds(String(gs[k]), maps) : gs[k]));
      await db.q(`INSERT INTO guild_settings(guild_id,${cols.join(',')}) VALUES($1,${cols.map((_, i) => `$${i + 2}`).join(',')})
                  ON CONFLICT (guild_id) DO UPDATE SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}`,
      [guild.id, ...vals]);
    }
  }
  for (const row of settings.service_state || []) {
    await db.q(`INSERT INTO service_state(guild_id,service,enabled,disabled_commands) VALUES($1,$2,$3,$4)
                ON CONFLICT (guild_id,service) DO UPDATE SET enabled=EXCLUDED.enabled, disabled_commands=EXCLUDED.disabled_commands`,
    [guild.id, row.service, row.enabled !== false, row.disabled_commands || []]);
  }
  return n;
}

async function plan(guild, data) {
  const curRoles = await guild.roles.fetch();
  const curCh = await guild.channels.fetch();
  const roleNames = new Set([...curRoles.values()].map((r) => norm(r.name)));
  const missingRoles = (data.roles || []).filter((r) => r.id !== guild.id && !r.managed && !roleNames.has(norm(r.name)));
  const chKey = (name, type) => `${type === 4 ? 4 : type}:${norm(name)}`;
  const chNames = new Set([...curCh.values()].filter(Boolean).map((c) => chKey(c.name, c.type)));
  const missingCh = (data.channels || []).filter((c) => CH_TYPES.has(c.type) && !chNames.has(chKey(c.name, c.type)));
  return { missingRoles, missingCh, curRoles, curCh };
}


function init(client, register) {
  register('backup_preview', async (c, cmd) => {
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const data = await load(guild.id, cmd.payload?.backup_id, cmd.payload?.source_guild_id);
    const { missingRoles, missingCh } = await plan(guild, data);
    const settingsInfo = data.settings ? `\nالنسخة فيها إعدادات بوت (${(data.settings.service_config || []).length} خدمة) هتتطبق مع الاستعادة.` : '';
    if (!missingRoles.length && !missingCh.length) return `مفيش حاجة ناقصة: كل الرتب والرومات اللي في النسخة موجودة.${settingsInfo}`;
    const list = (a) => a.slice(0, 25).map((x) => x.name).join('، ') + (a.length > 25 ? ` …و${a.length - 25} كمان` : '');
    return `ناقص ${missingRoles.length} رتبة و${missingCh.length} روم.\nرتب: ${list(missingRoles) || '—'}\nرومات: ${list(missingCh) || '—'}${settingsInfo}`;
  });

  register('backup_restore', async (c, cmd) => {
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const me = guild.members.me;
    if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles) || !me.permissions.has(PermissionsBitField.Flags.ManageChannels)) throw new Error('البوت محتاج صلاحيتي Manage Roles وManage Channels');
    const data = await load(guild.id, cmd.payload?.backup_id, cmd.payload?.source_guild_id);
    const { missingRoles, missingCh, curRoles, curCh } = await plan(guild, data);
    if (missingRoles.length + missingCh.length > LIMIT) throw new Error(`الناقص كتير (${missingRoles.length + missingCh.length}) والحد ${LIMIT} في المرة. اعمل استعادة يدوية.`);
    const errors = [];
    let rc = 0, cc = 0;
    const roleMap = new Map(); // old id -> new/existing id
    for (const r of data.roles || []) {
      const ex = [...curRoles.values()].find((x) => norm(x.name) === norm(r.name));
      if (ex) roleMap.set(r.id, ex.id);
    }
    roleMap.set(guild.id, guild.id);
    for (const r of missingRoles) {
      try {
        const created = await guild.roles.create({ name: r.name, color: r.color || 0, hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: BigInt(r.permissions || 0) & me.permissions.bitfield, reason: 'استعادة من نسخة احتياطية (MeGz)' });
        roleMap.set(r.id, created.id); rc++;
      } catch (e) { errors.push(`رتبة ${r.name}: ${e.message}`.slice(0, 80)); }
    }
    const chMap = new Map();
    for (const ch of data.channels || []) {
      const ex = [...curCh.values()].find((x) => x && x.type === ch.type && norm(x.name) === norm(ch.name));
      if (ex) chMap.set(ch.id, ex.id);
    }
    const order = [...missingCh].sort((a, b) => (a.type === 4 ? -1 : 0) - (b.type === 4 ? -1 : 0) || (a.position || 0) - (b.position || 0));
    for (const ch of order) {
      try {
        const overwrites = (ch.permission_overwrites || []).filter((o) => o.type === 0 && roleMap.has(o.id)).map((o) => ({
          id: roleMap.get(o.id), allow: BigInt(o.allow || 0) & me.permissions.bitfield, deny: BigInt(o.deny || 0) & me.permissions.bitfield,
        }));
        const opts = { name: ch.name, type: ch.type, permissionOverwrites: overwrites, reason: 'استعادة من نسخة احتياطية (MeGz)' };
        if (ch.type !== 4) {
          if (ch.parent_id && chMap.has(ch.parent_id)) opts.parent = chMap.get(ch.parent_id);
          if (ch.topic) opts.topic = String(ch.topic).slice(0, 1024);
          if (ch.nsfw) opts.nsfw = true;
          if (ch.rate_limit_per_user) opts.rateLimitPerUser = ch.rate_limit_per_user;
          if (ch.type === 2) { if (ch.bitrate) opts.bitrate = Math.min(ch.bitrate, guild.maximumBitrate); if (ch.user_limit) opts.userLimit = ch.user_limit; }
        }
        const created = await guild.channels.create(opts);
        chMap.set(ch.id, created.id); cc++;
      } catch (e) { errors.push(`روم ${ch.name}: ${e.message}`.slice(0, 80)); }
    }
    let out = `اتضاف ${rc} رتبة و${cc} روم.${errors.length ? `\nأخطاء (${errors.length}): ${errors.slice(0, 5).join(' | ')}` : ''}`;
    // تطبيق الإعدادات اختياري (apply_settings): أي فشل فيه بيتلحق في النتيجة ومبيوقفش الاستعادة
    if (cmd.payload?.apply_settings && data.settings) {
      try { const n = await applySettings(guild, data.settings, roleMap, chMap); out += `\nتم تطبيق إعدادات ${n} خدمة.`; }
      catch (e) { out += `\nتطبيق الإعدادات فشل: ${String(e.message).slice(0, 150)}`; }
    }
    if (errors.length && !rc && !cc) throw new Error(out);
    return out;
  });
}

module.exports = { init };
