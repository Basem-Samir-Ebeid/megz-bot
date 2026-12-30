const { PermissionsBitField, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');

// ============================================================
// النسخ الاحتياطي والاستعادة (MeGz) — النسخة المعمّقة
// - أوضاع الاستعادة: merge (ملء الناقص فقط — السلوك القديم) و full
//   (إنشاء + تحديث الموجود + اختياريًا حذف الزائد بوضع تدميري مؤكَّد ومالك فقط)
// - مكوّنات قابلة للاختيار: roles, categories, channels, permissions,
//   bans, emojis, members, settings, guild
// - لقطة غنية v2: حظر + إيموجي + أعضاء (كنية ورتب) + خصائص السيرفر
// - سجل رسائل لكل روم (جدول منفصل)، قوالب قابلة للمشاركة بكود،
//   سجل تغييرات (journal) يتيح التراجع عن أي استعادة، واستنساخ عنصر واحد.
// كل العمليات متسلسلة وبينها تهدئة (pace) احترامًا لحدود ديسكورد،
// واستعادة واحدة فقط لكل سيرفر في نفس الوقت + طابور عام.
// ============================================================

const CH_TYPES = new Set([0, 2, 4, 5, 13, 15]);
const LIMIT = 100; // حد وضع الدمج القديم
const COMPONENTS = ['roles', 'categories', 'channels', 'permissions', 'bans', 'emojis', 'members', 'settings', 'guild'];
const LEGACY_COMPONENTS = ['roles', 'categories', 'channels', 'permissions'];
const norm = (s) => String(s || '').trim().toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function backupCfg(gid) {
  const d = { restore_pace_ms: 300, restore_max_ops: 300, member_cap: 2000, message_export_max: 1000 };
  try { return { ...d, ...(await cfg.get(gid, 'backup')) }; } catch { return d; }
}

// ---------- تحميل النسخة ----------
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

// تطبيق فوري بعد الاستعادة/التراجع: نفس قناة حفظ الداشبورد megz_config —
// كل بوتات العيلة بتسمعها في bridge وتبطّل كاش الإعدادات/حالة الخدمة/
// guild_settings/قواعد الرومات، بدل ما الإعدادات المستعادة تستنى انتهاء
// الكاش (حتى 5 دقايق، وكان بيبان كتأخير حتى دقيقة مع فحص الجسر).
// من غير service = إبطال كل خدمات السيرفر. الإبطال المحلي كمان عشان
// العملية دي نفسها ما تستناش رجوع الإشعار لو الـLISTEN واقع.
async function notifyConfigRestored(gid, q = db.q) {
  try { cfg.invalidate(String(gid)); } catch { /* ignore */ }
  try { access.invalidate(String(gid)); } catch { /* ignore */ }
  try { db.invalidateSettings(String(gid)); } catch { /* ignore */ }
  try { require('../services').invalidate(String(gid)); } catch { /* ignore */ }
  await q("SELECT pg_notify('megz_config', $1)", [JSON.stringify({ guild_id: String(gid) })]).catch(() => {});
}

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
  await notifyConfigRestored(guild.id);
  return n;
}

async function snapshotSettings(gid) {
  const [sc, gs, ss] = await Promise.all([
    db.q('SELECT service, config FROM service_config WHERE guild_id=$1', [gid]),
    db.q('SELECT * FROM guild_settings WHERE guild_id=$1', [gid]),
    db.q('SELECT service, enabled, disabled_commands FROM service_state WHERE guild_id=$1', [gid]),
  ]);
  return { service_config: sc.rows, guild_settings: gs.rows[0] || null, service_state: ss.rows };
}

// ---------- تحويل كائنات ديسكورد الحية لشكل اللقطة القياسي ----------
function roleToSnapshot(r) {
  return {
    id: r.id, name: r.name, color: r.color || 0, hoist: !!r.hoist, mentionable: !!r.mentionable,
    permissions: String(r.permissions?.bitfield ?? r.permissions ?? 0), managed: !!r.managed, position: r.position || 0,
  };
}
function channelToSnapshot(ch) {
  let overwrites = [];
  if (Array.isArray(ch.permission_overwrites)) {
    overwrites = ch.permission_overwrites.map((o) => ({ id: o.id, type: o.type, allow: String(o.allow ?? 0), deny: String(o.deny ?? 0) }));
  } else if (ch.permissionOverwrites?.cache) {
    overwrites = [...ch.permissionOverwrites.cache.values()].map((o) => ({ id: o.id, type: o.type, allow: String(o.allow?.bitfield ?? 0), deny: String(o.deny?.bitfield ?? 0) }));
  }
  return {
    id: ch.id, name: ch.name, type: ch.type, parent_id: ch.parent_id ?? ch.parentId ?? null,
    position: ch.position ?? ch.rawPosition ?? 0, topic: ch.topic || null, nsfw: !!ch.nsfw,
    rate_limit_per_user: ch.rate_limit_per_user ?? ch.rateLimitPerUser ?? 0,
    bitrate: ch.bitrate || 0, user_limit: ch.user_limit ?? ch.userLimit ?? 0,
    permission_overwrites: overwrites,
  };
}
const collValues = (c) => (c ? [...(typeof c.values === 'function' ? c.values() : c)] : []);

// لقطة غنية v2 من سيرفر حي (تُستخدم في backup_create وفي بناء الحالة الحالية قبل التخطيط)
async function buildSnapshot(guild, opts = {}) {
  const bc = await backupCfg(guild.id);
  const data = {
    v: 2,
    guild: {
      id: guild.id, name: guild.name, description: guild.description || null,
      icon: typeof guild.iconURL === 'function' ? guild.iconURL({ size: 256 }) : null,
      verification_level: guild.verificationLevel ?? null,
      default_message_notifications: guild.defaultMessageNotifications ?? null,
      explicit_content_filter: guild.explicitContentFilter ?? null,
      afk_timeout: guild.afkTimeout ?? null,
    },
    createdAt: new Date().toISOString(),
    roles: [], channels: [], emojis: [], bans: [], members: [], settings: null,
  };
  data.roles = collValues(guild.roles?.cache).map(roleToSnapshot).sort((a, b) => b.position - a.position);
  data.channels = collValues(guild.channels?.cache).filter((c) => c && CH_TYPES.has(c.type)).map(channelToSnapshot)
    .sort((a, b) => (a.type === 4 ? -1 : 0) - (b.type === 4 ? -1 : 0) || a.position - b.position);
  // include_emojis=false: اللقطة من غير إيموجي (الوضع الخفيف للحالة الحالية
  // بيحتفظ بيها دايمًا عشان تخطيط الحذف ما يبقاش غلط)
  data.emojis = (!opts.light && bc.include_emojis === false) ? []
    : collValues(guild.emojis?.cache).map((e) => ({ id: e.id, name: e.name, animated: !!e.animated, url: e.url || null }));
  try { data.settings = await snapshotSettings(guild.id); } catch (e) { console.error('[backup:settings]', e.message); data.settings = null; }
  if (opts.light) return data; // للحالة الحالية قبل التخطيط: من غير حظر/أعضاء (بيتجابوا عند الحاجة بس)
  if (bc.include_bans === false) data.bans = [];
  else try {
    const bans = await guild.bans.fetch();
    data.bans = collValues(bans).slice(0, 1000).map((b) => ({ user_id: b.user.id, username: b.user.username || b.user.tag || '', reason: b.reason || null }));
  } catch { data.bans = []; }
  if (bc.include_members === false) { data.members = []; return data; }
  try {
    const members = await guild.members.fetch();
    const cap = Math.max(1, Number(bc.member_cap) || 2000);
    data.members = collValues(members)
      .filter((m) => m && !m.user?.bot && (m.nickname || (m.roles?.cache?.size || 0) > 1))
      .slice(0, cap)
      .map((m) => ({ id: m.id, nick: m.nickname || null, roles: collValues(m.roles?.cache).map((r) => r.id).filter((id) => id !== guild.id) }));
  } catch { data.members = []; }
  return data;
}

// الحالة الحالية بالشكل القياسي (للتخطيط)
// الأعضاء بييجوا من غير فلترة هنا: عضو ملوش كنية/رتب حاليًا ممكن يكون محتاج استعادة
async function currentState(guild, need = {}) {
  const snap = await buildSnapshot(guild, { light: true });
  const cur = {
    guildId: guild.id,
    roles: snap.roles, channels: snap.channels, emojis: snap.emojis,
    bans: [], members: [],
  };
  if (need.bans) { try { const b = await guild.bans.fetch(); cur.bans = collValues(b).map((x) => x.user.id); } catch { /* تجاهل */ } }
  if (need.members) {
    try {
      const ms = await guild.members.fetch();
      cur.members = collValues(ms).filter((m) => m && !m.user?.bot).map((m) => ({ id: m.id, nick: m.nickname || null, roles: collValues(m.roles?.cache).map((r) => r.id) }));
    } catch { /* تجاهل */ }
  }
  return cur;
}

// ---------- إعدادات جاهزة للاستعادة (presets) + حدود الخطط ----------
// safe: ملء الناقص بنية بس (مجاني) | structure: بنية كاملة | members: أعضاء وحظر وإيموجي
// settings: إعدادات البوت بس | full: كل حاجة (Prime+)
const PRESETS = {
  safe: { mode: 'merge', components: ['roles', 'categories', 'channels', 'permissions'] },
  structure: { mode: 'full', components: ['roles', 'categories', 'channels', 'permissions'] },
  members: { mode: 'full', components: ['roles', 'bans', 'emojis', 'members'] },
  settings: { mode: 'merge', components: ['settings'] },
  full: { mode: 'full', components: [...COMPONENTS] },
};
function presetOf(payload) {
  const name = String(payload?.preset || '').toLowerCase();
  return PRESETS[name] ? { name, ...PRESETS[name] } : null;
}
// حدود كل خطة: المجاني محدود، Go أوسع، Prime+ الاستعادة العميقة (كاملة/حذف زائد/قوالب/رسائل)
function tierLimits(tier) {
  if (tier >= 2) return { keep: 10, minIntervalHours: 1, deep: true };
  if (tier >= 1) return { keep: 5, minIntervalHours: 12, deep: false };
  return { keep: 3, minIntervalHours: 24, deep: false };
}
// تأكيد بكتابة اسم السيرفر: إلزامي للحذف الزائد، واختياري (إعداد) للاستعادة الكاملة
function typedConfirmOk(guildName, payload, bc) {
  const need = !!payload?.delete_extra || (bc?.require_typed_confirm && payload?.mode === 'full');
  if (!need) return true;
  return String(payload?.confirm_name || '').trim() === String(guildName || '').trim();
}

// إعدادات الداشبورد backup.restore_preset/include_* كانت وهمية (تدقيق
// 2026-12-29): الـpreset المضبوط بيبقى الافتراضي لو الأمر ما حددش preset/
// mode/components، وinclude_bans/members/emojis=false بتشيل المكوّن من
// الاستعادة والمعاينة (واختيار صريح في payload بيسبق الإعداد دايمًا).
function effectivePayload(payload, bc) {
  const p = { ...(payload || {}) };
  if (!p.preset && !p.mode && !(Array.isArray(p.components) && p.components.length) && bc?.restore_preset) {
    p.preset = bc.restore_preset;
  }
  return p;
}
function applyIncludeConfig(components, bc, payload) {
  // اختيار مكوّنات صريح في أمر الاستعادة بيسبق إعداد include_* الدائم
  if (Array.isArray(payload?.components) && payload.components.length) return components;
  const drop = new Set();
  if (bc?.include_bans === false) drop.add('bans');
  if (bc?.include_members === false) drop.add('members');
  if (bc?.include_emojis === false) drop.add('emojis');
  return components.filter((c) => !drop.has(c));
}

// ---------- اختيار المكوّنات ----------
function selectComponents(payload) {
  const preset = presetOf(payload);
  if (preset && !(Array.isArray(payload?.components) && payload.components.length)) return [...preset.components];
  if (Array.isArray(payload?.components) && payload.components.length) {
    return COMPONENTS.filter((c) => payload.components.includes(c));
  }
  const comps = [...LEGACY_COMPONENTS];
  if (payload?.apply_settings) comps.push('settings');
  return comps;
}

// ---------- التخطيط (دالة نقية قابلة للاختبار) ----------
// data: لقطة النسخة، cur: الحالة الحالية بالشكل القياسي، opts: {mode, components, deleteExtra}
function buildPlan(data, cur, opts = {}) {
  const mode = opts.mode === 'full' ? 'full' : 'merge';
  const comps = new Set(opts.components || LEGACY_COMPONENTS);
  const del = mode === 'full' && !!opts.deleteExtra;
  const plan = {
    mode, components: [...comps], deleteExtra: del,
    createRoles: [], updateRoles: [], deleteRoles: [],
    createCategories: [], updateCategories: [], deleteCategories: [],
    createChannels: [], updateChannels: [], deleteChannels: [],
    banAdd: [], banRemove: [], emojiCreate: [], emojiDelete: [],
    memberApply: [], guildUpdate: null, settings: comps.has('settings') && !!data.settings,
  };
  const srcGuildId = data.guild?.id || null;

  // --- الرتب ---
  const dRoles = (data.roles || []).filter((r) => r.id !== srcGuildId && !r.managed);
  const curRoleByName = new Map(cur.roles.map((r) => [norm(r.name), r]));
  const matchedRoleIds = new Set();
  if (comps.has('roles')) {
    for (const r of dRoles) {
      const ex = curRoleByName.get(norm(r.name));
      if (!ex) { plan.createRoles.push(r); continue; }
      matchedRoleIds.add(ex.id);
      if (mode === 'full') {
        const changes = {};
        if ((ex.color || 0) !== (r.color || 0)) changes.color = r.color || 0;
        if (!!ex.hoist !== !!r.hoist) changes.hoist = !!r.hoist;
        if (!!ex.mentionable !== !!r.mentionable) changes.mentionable = !!r.mentionable;
        if (String(ex.permissions ?? 0) !== String(r.permissions ?? 0)) changes.permissions = String(r.permissions ?? 0);
        if (Object.keys(changes).length) plan.updateRoles.push({ currentId: ex.id, name: r.name, changes });
      }
    }
    if (del) {
      const wanted = new Set(dRoles.map((r) => norm(r.name)));
      for (const r of cur.roles) {
        if (r.id === cur.guildId || r.managed) continue;
        if (!wanted.has(norm(r.name))) plan.deleteRoles.push({ id: r.id, name: r.name, snapshot: r });
      }
    }
  }

  // --- القنوات والتصنيفات ---
  const chKey = (name, type) => `${type}:${norm(name)}`;
  const curChByKey = new Map(cur.channels.filter((c) => CH_TYPES.has(c.type)).map((c) => [chKey(c.name, c.type), c]));
  const dataChById = new Map((data.channels || []).map((c) => [c.id, c]));
  const planChannel = (snap, isCat) => {
    const createArr = isCat ? plan.createCategories : plan.createChannels;
    const updateArr = isCat ? plan.updateCategories : plan.updateChannels;
    const ex = curChByKey.get(chKey(snap.name, snap.type));
    if (!ex) { createArr.push(snap); return; }
    if (mode === 'full') {
      const changes = {};
      if (!isCat) {
        if ((ex.topic || null) !== (snap.topic || null)) changes.topic = snap.topic || null;
        if (!!ex.nsfw !== !!snap.nsfw) changes.nsfw = !!snap.nsfw;
        if ((ex.rate_limit_per_user || 0) !== (snap.rate_limit_per_user || 0)) changes.rate_limit_per_user = snap.rate_limit_per_user || 0;
        if (snap.type === 2) {
          if ((ex.bitrate || 0) !== (snap.bitrate || 0)) changes.bitrate = snap.bitrate || 0;
          if ((ex.user_limit || 0) !== (snap.user_limit || 0)) changes.user_limit = snap.user_limit || 0;
        }
        const exParentName = ex.parent_id ? norm((cur.channels.find((c) => c.id === ex.parent_id) || {}).name) : null;
        const snapParentName = snap.parent_id ? norm((dataChById.get(snap.parent_id) || {}).name) : null;
        if (exParentName !== snapParentName) changes.parent_snapshot_id = snap.parent_id || null;
      }
      const syncOverwrites = comps.has('permissions');
      if (Object.keys(changes).length || syncOverwrites) updateArr.push({ currentId: ex.id, name: snap.name, snapshot: snap, changes, syncOverwrites });
    }
  };
  const dChannels = (data.channels || []).filter((c) => CH_TYPES.has(c.type));
  if (comps.has('categories')) for (const c of dChannels.filter((c) => c.type === 4)) planChannel(c, true);
  if (comps.has('channels')) for (const c of dChannels.filter((c) => c.type !== 4)) planChannel(c, false);
  if (del && (comps.has('channels') || comps.has('categories'))) {
    const wanted = new Set(dChannels.map((c) => chKey(c.name, c.type)));
    for (const c of cur.channels) {
      if (!CH_TYPES.has(c.type) || wanted.has(chKey(c.name, c.type))) continue;
      (c.type === 4 ? plan.deleteCategories : plan.deleteChannels).push({ id: c.id, name: c.name, snapshot: c });
    }
  }

  // --- الحظر ---
  if (comps.has('bans')) {
    const curBans = new Set((cur.bans || []).map(String));
    for (const b of data.bans || []) if (!curBans.has(String(b.user_id))) plan.banAdd.push(b);
    if (del) {
      const wanted = new Set((data.bans || []).map((b) => String(b.user_id)));
      for (const uid of curBans) if (!wanted.has(uid)) plan.banRemove.push({ user_id: uid });
    }
  }

  // --- الإيموجي ---
  if (comps.has('emojis')) {
    const curNames = new Set(cur.emojis.map((e) => norm(e.name)));
    for (const e of data.emojis || []) if (!curNames.has(norm(e.name))) plan.emojiCreate.push(e);
    if (del) {
      const wanted = new Set((data.emojis || []).map((e) => norm(e.name)));
      for (const e of cur.emojis) if (!wanted.has(norm(e.name))) plan.emojiDelete.push({ id: e.id, name: e.name });
    }
  }

  // --- الأعضاء (كنية + رتب) للأعضاء الموجودين فعليًا ---
  if (comps.has('members')) {
    const curMemberById = new Map(cur.members.map((m) => [String(m.id), m]));
    const dataRoleById = new Map((data.roles || []).map((r) => [r.id, r]));
    for (const m of data.members || []) {
      const cm = curMemberById.get(String(m.id));
      if (!cm) continue;
      const addRoleIds = [];
      for (const rid of m.roles || []) {
        const dr = dataRoleById.get(rid);
        if (!dr) continue;
        const cr = curRoleByName.get(norm(dr.name));
        if (cr && !cm.roles.includes(cr.id)) addRoleIds.push(cr.id);
      }
      const removeRoleIds = [];
      if (del) {
        const wantNames = new Set((m.roles || []).map((rid) => norm((dataRoleById.get(rid) || {}).name)));
        for (const crid of cm.roles) {
          const cr = cur.roles.find((r) => r.id === crid);
          if (cr && dataRoleById.size && [...dataRoleById.values()].some((dr) => norm(dr.name) === norm(cr.name)) && !wantNames.has(norm(cr.name))) removeRoleIds.push(crid);
        }
      }
      const nick = (m.nick || null) !== (cm.nick || null) ? (m.nick || null) : undefined;
      if (addRoleIds.length || removeRoleIds.length || nick !== undefined) {
        plan.memberApply.push({ userId: m.id, nick, addRoleIds, removeRoleIds, before: { nick: cm.nick || null, roles: [...cm.roles] } });
      }
    }
  }

  // --- خصائص السيرفر ---
  if (comps.has('guild') && mode === 'full' && data.guild && cur.guildProps) {
    const g = data.guild, c = cur.guildProps, u = {};
    if (g.name && c.name !== g.name) u.name = g.name;
    if ((g.description || null) !== (c.description || null)) u.description = g.description || null;
    if (g.verification_level != null && c.verification_level !== g.verification_level) u.verification_level = g.verification_level;
    if (g.default_message_notifications != null && c.default_message_notifications !== g.default_message_notifications) u.default_message_notifications = g.default_message_notifications;
    if (g.explicit_content_filter != null && c.explicit_content_filter !== g.explicit_content_filter) u.explicit_content_filter = g.explicit_content_filter;
    if (g.afk_timeout != null && c.afk_timeout !== g.afk_timeout) u.afk_timeout = g.afk_timeout;
    if (Object.keys(u).length) plan.guildUpdate = u;
  }
  return plan;
}

function planSize(plan) {
  return ['createRoles', 'updateRoles', 'deleteRoles', 'createCategories', 'updateCategories', 'deleteCategories',
    'createChannels', 'updateChannels', 'deleteChannels', 'banAdd', 'banRemove', 'emojiCreate', 'emojiDelete', 'memberApply']
    .reduce((n, k) => n + plan[k].length, 0) + (plan.guildUpdate ? 1 : 0) + (plan.settings ? 1 : 0);
}

// ---------- خطة التراجع (دالة نقية): تعكس سجل التغييرات بترتيب عكسي ----------
function buildRevertPlan(changes) {
  const ops = [];
  for (const ch of [...(changes || [])].reverse()) {
    switch (ch.kind) {
      case 'role_create': ops.push({ op: 'role_delete', id: ch.id, name: ch.name }); break;
      case 'role_update': ops.push({ op: 'role_restore', id: ch.id, name: ch.name, before: ch.before }); break;
      case 'role_delete': ops.push({ op: 'role_recreate', data: ch.data }); break;
      case 'channel_create': ops.push({ op: 'channel_delete', id: ch.id, name: ch.name }); break;
      case 'channel_update': ops.push({ op: 'channel_restore', id: ch.id, name: ch.name, before: ch.before }); break;
      case 'channel_delete': ops.push({ op: 'channel_recreate', data: ch.data }); break;
      case 'ban_add': ops.push({ op: 'unban', userId: ch.userId }); break;
      case 'ban_remove': ops.push({ op: 'reban', userId: ch.userId, reason: ch.reason || null }); break;
      case 'emoji_create': ops.push({ op: 'emoji_delete', id: ch.id, name: ch.name }); break;
      case 'member_update': ops.push({ op: 'member_restore', userId: ch.userId, before: ch.before }); break;
      case 'settings': ops.push({ op: 'settings_restore', before: ch.before }); break;
      case 'guild_update': ops.push({ op: 'guild_restore', before: ch.before }); break;
      default: break;
    }
  }
  return ops;
}

// ---------- نسخة قالب: بنية فقط (من غير أعضاء/حظر/إعدادات/رسائل) ----------
function toTemplateData(data) {
  return {
    v: 2, template: true,
    guild: { name: data.guild?.name || 'قالب', description: data.guild?.description || null },
    roles: (data.roles || []).map((r) => ({ ...r })),
    channels: (data.channels || []).map((c) => ({ ...c })),
    emojis: (data.emojis || []).map((e) => ({ id: e.id, name: e.name, animated: !!e.animated, url: e.url || null })),
    createdAt: new Date().toISOString(),
  };
}

// ---------- سجل الرسائل → HTML ----------
function messagesToHtml(log) {
  const rows = (log.messages || []).map((m) => `<div class="m"><span class="a">${esc(m.author?.tag || m.author?.id || '؟')}</span> <span class="t">${esc(new Date(m.createdAt).toLocaleString('ar-EG'))}</span><div class="c">${esc(m.content || '')}${(m.attachments || []).map((a) => `<br><a href="${esc(a)}">${esc(a)}</a>`).join('')}</div></div>`).join('\n');
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>سجل رسائل #${esc(log.channel_name || '')}</title><style>body{font-family:sans-serif;background:#1e1f22;color:#e3e5e8;padding:16px}.m{margin:10px 0;border-bottom:1px solid #333;padding-bottom:8px}.a{font-weight:bold;color:#7c5cff}.t{color:#949ba4;font-size:12px}.c{white-space:pre-wrap;word-break:break-word}</style></head><body><h2>سجل رسائل #${esc(log.channel_name || '')} — ${log.count || 0} رسالة</h2>${rows}</body></html>`;
}

// ---------- طابور التنفيذ + قفل لكل سيرفر ----------
let queue = Promise.resolve();
function enqueue(fn) { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; }
const activeGuilds = new Set();

// ---------- تنفيذ خطة الاستعادة (مع التدوين في سجل التغييرات) ----------
async function executePlan(guild, data, plan, { actor = null, backupId = null } = {}) {
  const bc = await backupCfg(guild.id);
  const paceMs = Math.max(0, Number(bc.restore_pace_ms) || 0);
  const me = guild.members.me;
  const mask = (bits) => BigInt(bits || 0) & me.permissions.bitfield;
  const errors = [];
  const journal = [];
  const counts = { roles: 0, rolesUpd: 0, ch: 0, chUpd: 0, bans: 0, emojis: 0, members: 0, deleted: 0 };
  const step = async (fn) => { try { await fn(); } catch (e) { errors.push(String(e.message || e).slice(0, 80)); } if (paceMs) await sleep(paceMs); };

  // خرائط الربط: رتب/رومات موجودة بالاسم + اللي هتتخلق
  const curRoles = await guild.roles.fetch();
  const curCh = await guild.channels.fetch();
  const roleMap = new Map([[guild.id, guild.id]]);
  for (const r of data.roles || []) {
    const ex = [...curRoles.values()].find((x) => norm(x.name) === norm(r.name));
    if (ex) roleMap.set(r.id, ex.id);
  }
  const chMap = new Map();
  for (const ch of data.channels || []) {
    const ex = [...curCh.values()].find((x) => x && x.type === ch.type && norm(x.name) === norm(ch.name));
    if (ex) chMap.set(ch.id, ex.id);
  }
  const buildOverwrites = (snap, { forCreate = false } = {}) => {
    const out = [];
    for (const o of snap.permission_overwrites || []) {
      if (o.type === 0 && roleMap.has(o.id)) out.push({ id: roleMap.get(o.id), allow: mask(o.allow), deny: mask(o.deny) });
      else if (o.type === 1 && guild.members.cache.has(o.id)) out.push({ id: o.id, allow: mask(o.allow), deny: mask(o.deny) });
    }
    return out;
  };
  const createChannel = async (snap) => {
    const opts = { name: snap.name, type: snap.type, reason: 'استعادة من نسخة احتياطية (M̷e̷G̷z̷)' };
    if (plan.components.includes('permissions')) opts.permissionOverwrites = buildOverwrites(snap, { forCreate: true });
    if (snap.type !== 4) {
      if (snap.parent_id && chMap.has(snap.parent_id)) opts.parent = chMap.get(snap.parent_id);
      if (snap.topic) opts.topic = String(snap.topic).slice(0, 1024);
      if (snap.nsfw) opts.nsfw = true;
      if (snap.rate_limit_per_user) opts.rateLimitPerUser = snap.rate_limit_per_user;
      if (snap.type === 2) { if (snap.bitrate) opts.bitrate = Math.min(snap.bitrate, guild.maximumBitrate || snap.bitrate); if (snap.user_limit) opts.userLimit = snap.user_limit; }
    }
    const created = await guild.channels.create(opts);
    chMap.set(snap.id, created.id);
    journal.push({ kind: 'channel_create', id: created.id, name: snap.name });
    counts.ch++;
  };

  // 1) إنشاء الرتب (الأعلى أولًا) ثم تحديثها
  for (const r of [...plan.createRoles].sort((a, b) => (b.position || 0) - (a.position || 0))) {
    await step(async () => {
      const created = await guild.roles.create({ name: r.name, color: r.color || 0, hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: mask(r.permissions), reason: 'استعادة من نسخة احتياطية (M̷e̷G̷z̷)' });
      roleMap.set(r.id, created.id); counts.roles++;
      journal.push({ kind: 'role_create', id: created.id, name: r.name });
    });
  }
  for (const u of plan.updateRoles) {
    await step(async () => {
      const role = await guild.roles.fetch(u.currentId).catch(() => null);
      if (!role) return;
      const before = roleToSnapshot(role);
      const edit = { reason: 'استعادة كاملة من نسخة احتياطية (M̷e̷G̷z̷)' };
      if ('color' in u.changes) edit.color = u.changes.color;
      if ('hoist' in u.changes) edit.hoist = u.changes.hoist;
      if ('mentionable' in u.changes) edit.mentionable = u.changes.mentionable;
      if ('permissions' in u.changes) edit.permissions = mask(u.changes.permissions);
      await role.edit(edit);
      journal.push({ kind: 'role_update', id: role.id, name: role.name, before });
      counts.rolesUpd++;
    });
  }
  // 2) التصنيفات ثم الرومات: إنشاء
  for (const c of plan.createCategories) await step(() => createChannel(c));
  for (const c of [...plan.createChannels].sort((a, b) => (a.position || 0) - (b.position || 0))) await step(() => createChannel(c));
  // 3) تحديث التصنيفات والرومات الموجودة (+ مزامنة الصلاحيات بعد إعادة الربط)
  const updateChannel = async (u) => {
    const ch = await guild.channels.fetch(u.currentId).catch(() => null);
    if (!ch) return;
    const before = channelToSnapshot(ch);
    const edit = {};
    if ('topic' in u.changes) edit.topic = u.changes.topic;
    if ('nsfw' in u.changes) edit.nsfw = u.changes.nsfw;
    if ('rate_limit_per_user' in u.changes) edit.rateLimitPerUser = u.changes.rate_limit_per_user;
    if ('bitrate' in u.changes && ch.type === 2) edit.bitrate = Math.min(u.changes.bitrate || 0, guild.maximumBitrate || u.changes.bitrate || 0);
    if ('user_limit' in u.changes && ch.type === 2) edit.userLimit = u.changes.user_limit;
    if ('parent_snapshot_id' in u.changes) edit.parent = u.changes.parent_snapshot_id ? (chMap.get(u.changes.parent_snapshot_id) || null) : null;
    let overwrites = null;
    if (u.syncOverwrites) {
      overwrites = buildOverwrites(u.snapshot);
      const cur = channelToSnapshot(ch).permission_overwrites.map((o) => `${o.id}:${o.allow}:${o.deny}`).sort().join('|');
      const want = overwrites.map((o) => `${o.id}:${o.allow}:${o.deny}`).sort().join('|');
      if (cur === want) overwrites = null;
    }
    if (!Object.keys(edit).length && !overwrites) return;
    if (Object.keys(edit).length) await ch.edit({ ...edit, reason: 'استعادة كاملة من نسخة احتياطية (M̷e̷G̷z̷)' });
    if (overwrites) await ch.permissionOverwrites.set(overwrites, 'استعادة كاملة من نسخة احتياطية (M̷e̷G̷z̷)');
    journal.push({ kind: 'channel_update', id: ch.id, name: ch.name, before });
    counts.chUpd++;
  };
  for (const u of plan.updateCategories) await step(() => updateChannel(u));
  for (const u of plan.updateChannels) await step(() => updateChannel(u));
  // 4) الأعضاء: كنية + رتب
  for (const m of plan.memberApply) {
    await step(async () => {
      const member = await guild.members.fetch(m.userId).catch(() => null);
      if (!member || !member.manageable) return;
      if (m.addRoleIds.length) await member.roles.add(m.addRoleIds.filter((id) => guild.roles.cache.has(id)), 'استعادة من نسخة احتياطية (M̷e̷G̷z̷)');
      if (m.removeRoleIds.length) await member.roles.remove(m.removeRoleIds.filter((id) => guild.roles.cache.has(id)), 'استعادة كاملة (حذف الزائد) — M̷e̷G̷z̷');
      if (m.nick !== undefined) await member.setNickname(m.nick, 'استعادة من نسخة احتياطية (M̷e̷G̷z̷)');
      journal.push({ kind: 'member_update', userId: m.userId, before: m.before });
      counts.members++;
    });
  }
  // 5) الحظر
  for (const b of plan.banAdd) {
    await step(async () => {
      await guild.members.ban(b.user_id, { reason: (b.reason || 'استعادة من نسخة احتياطية (M̷e̷G̷z̷)').slice(0, 512) });
      journal.push({ kind: 'ban_add', userId: b.user_id });
      counts.bans++;
    });
  }
  // 6) الإيموجي (من رابط الصورة في اللقطة)
  for (const e of plan.emojiCreate) {
    await step(async () => {
      if (!e.url) throw new Error(`إيموجي ${e.name}: مفيش رابط صورة في النسخة`);
      const res = await fetch(e.url);
      if (!res.ok) throw new Error(`إيموجي ${e.name}: فشل تحميل الصورة`);
      const buf = Buffer.from(await res.arrayBuffer());
      const created = await guild.emojis.create({ attachment: buf, name: e.name, reason: 'استعادة من نسخة احتياطية (M̷e̷G̷z̷)' });
      journal.push({ kind: 'emoji_create', id: created.id, name: e.name });
      counts.emojis++;
    });
  }
  // 7) خصائص السيرفر
  if (plan.guildUpdate) {
    await step(async () => {
      const before = (await buildSnapshot(guild, { light: true })).guild;
      const u = plan.guildUpdate, edit = {};
      if (u.name) edit.name = u.name;
      if ('description' in u) edit.description = u.description;
      if (u.verification_level != null) edit.verificationLevel = u.verification_level;
      if (u.default_message_notifications != null) edit.defaultMessageNotifications = u.default_message_notifications;
      if (u.explicit_content_filter != null) edit.explicitContentFilter = u.explicit_content_filter;
      if (u.afk_timeout != null) edit.afkTimeout = u.afk_timeout;
      await guild.edit(edit, 'استعادة كاملة من نسخة احتياطية (M̷e̷G̷z̷)');
      journal.push({ kind: 'guild_update', before });
    });
  }
  // 8) الإعدادات (مع حفظ الحالة قبلها للتراجع)
  let settingsN = 0;
  if (plan.settings) {
    try {
      const before = await snapshotSettings(guild.id).catch(() => null);
      settingsN = await applySettings(guild, data.settings, roleMap, chMap);
      if (before) journal.push({ kind: 'settings', before });
    } catch (e) { errors.push(`الإعدادات: ${String(e.message).slice(0, 120)}`); }
  }
  // 9) الحذف الزائد (آخر خطوة دايمًا)
  for (const b of plan.banRemove) await step(async () => { await guild.members.unban(b.user_id, 'استعادة كاملة (حذف الزائد) — M̷e̷G̷z̷'); journal.push({ kind: 'ban_remove', userId: b.user_id }); counts.deleted++; });
  for (const e of plan.emojiDelete) await step(async () => { const em = guild.emojis.cache.get(e.id); if (em) { await em.delete('استعادة كاملة (حذف الزائد) — M̷e̷G̷z̷'); journal.push({ kind: 'emoji_delete', id: e.id, name: e.name }); counts.deleted++; } });
  for (const c of plan.deleteChannels) await step(async () => { const ch = await guild.channels.fetch(c.id).catch(() => null); if (ch) { await ch.delete('استعادة كاملة (حذف الزائد) — M̷e̷G̷z̷'); journal.push({ kind: 'channel_delete', id: c.id, name: c.name, data: c.snapshot }); counts.deleted++; } });
  for (const c of plan.deleteCategories) await step(async () => { const ch = await guild.channels.fetch(c.id).catch(() => null); if (ch) { await ch.delete('استعادة كاملة (حذف الزائد) — M̷e̷G̷z̷'); journal.push({ kind: 'channel_delete', id: c.id, name: c.name, data: c.snapshot }); counts.deleted++; } });
  for (const r of plan.deleteRoles) await step(async () => { const role = await guild.roles.fetch(r.id).catch(() => null); if (role && role.editable) { await role.delete('استعادة كاملة (حذف الزائد) — M̷e̷G̷z̷'); journal.push({ kind: 'role_delete', id: r.id, name: r.name, data: r.snapshot }); counts.deleted++; } });

  // حفظ سجل التغييرات (للتراجع)
  let journalId = null;
  if (journal.length) {
    const { rows } = await db.q('INSERT INTO backup_journal(guild_id,backup_id,actor,mode,changes) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [guild.id, backupId, actor, plan.mode, JSON.stringify(journal)]).catch(() => ({ rows: [] }));
    journalId = rows[0]?.id || null;
  }
  return { counts, errors, journalId, settingsN };
}

function summarize(res, plan) {
  const c = res.counts;
  let out = `خلصت الاستعادة (${plan.mode === 'full' ? 'كاملة' : 'ملء الناقص'}): اتعمل ${c.roles} رتبة واتحدّث ${c.rolesUpd}، واتعمل ${c.ch} روم واتحدّث ${c.chUpd}، واتحظر ${c.bans}، واتضاف ${c.emojis} إيموجي، واتظبط ${c.members} عضو`;
  if (c.deleted) out += `، واتحذف ${c.deleted} عنصر زائد`;
  if (res.settingsN) out += `، واتطبقت إعدادات ${res.settingsN} خدمة`;
  out += '.';
  if (res.journalId) out += `\nرقم العملية في سجل التغييرات: #${res.journalId} (تقدر تتراجع عنها بأمر التراجع عن الاستعادة).`;
  if (res.errors.length) out += `\nأخطاء (${res.errors.length}): ${res.errors.slice(0, 5).join(' | ')}`;
  return out;
}

// ---------- تنفيذ التراجع ----------
async function executeRevert(guild, changes) {
  const bc = await backupCfg(guild.id);
  const paceMs = Math.max(0, Number(bc.restore_pace_ms) || 0);
  const ops = buildRevertPlan(changes);
  const errors = [];
  let done = 0;
  const step = async (fn) => { try { await fn(); done++; } catch (e) { errors.push(String(e.message || e).slice(0, 80)); } if (paceMs) await sleep(paceMs); };
  const chMap = new Map();
  for (const op of ops) {
    if (op.op === 'role_delete') await step(async () => { const r = await guild.roles.fetch(op.id).catch(() => null); if (r && r.editable) await r.delete('تراجع عن استعادة (M̷e̷G̷z̷)'); });
    else if (op.op === 'role_restore') await step(async () => { const r = await guild.roles.fetch(op.id).catch(() => null); if (r) await r.edit({ color: op.before.color || 0, hoist: !!op.before.hoist, mentionable: !!op.before.mentionable, permissions: BigInt(op.before.permissions || 0) & guild.members.me.permissions.bitfield, reason: 'تراجع عن استعادة (M̷e̷G̷z̷)' }); });
    else if (op.op === 'role_recreate') await step(async () => { const c = await guild.roles.create({ name: op.data.name, color: op.data.color || 0, hoist: !!op.data.hoist, mentionable: !!op.data.mentionable, permissions: BigInt(op.data.permissions || 0) & guild.members.me.permissions.bitfield, reason: 'تراجع عن استعادة (M̷e̷G̷z̷)' }); });
    else if (op.op === 'channel_delete') await step(async () => { const ch = await guild.channels.fetch(op.id).catch(() => null); if (ch) await ch.delete('تراجع عن استعادة (M̷e̷G̷z̷)'); });
    else if (op.op === 'channel_recreate') await step(async () => {
      const s = op.data;
      const overwrites = (s.permission_overwrites || []).filter((o) => o.type === 0 && guild.roles.cache.has(o.id)).map((o) => ({ id: o.id, allow: BigInt(o.allow || 0), deny: BigInt(o.deny || 0) }));
      const opts = { name: s.name, type: s.type, permissionOverwrites: overwrites, reason: 'تراجع عن استعادة (M̷e̷G̷z̷)' };
      if (s.type !== 4) {
        if (s.parent_id && chMap.has(s.parent_id)) opts.parent = chMap.get(s.parent_id);
        if (s.topic) opts.topic = String(s.topic).slice(0, 1024);
        if (s.nsfw) opts.nsfw = true;
        if (s.rate_limit_per_user) opts.rateLimitPerUser = s.rate_limit_per_user;
      }
      const created = await guild.channels.create(opts);
      chMap.set(s.id, created.id);
    });
    else if (op.op === 'channel_restore') await step(async () => {
      const ch = await guild.channels.fetch(op.id).catch(() => null);
      if (!ch) return;
      const b = op.before;
      const edit = { reason: 'تراجع عن استعادة (M̷e̷G̷z̷)' };
      if (ch.type !== 4) { edit.topic = b.topic || null; edit.nsfw = !!b.nsfw; edit.rateLimitPerUser = b.rate_limit_per_user || 0; if (ch.type === 2) { edit.bitrate = b.bitrate || 0; edit.userLimit = b.user_limit || 0; } }
      await ch.edit(edit);
      const overwrites = (b.permission_overwrites || []).filter((o) => (o.type === 0 && guild.roles.cache.has(o.id)) || (o.type === 1 && guild.members.cache.has(o.id)))
        .map((o) => ({ id: o.id, allow: BigInt(o.allow || 0), deny: BigInt(o.deny || 0) }));
      await ch.permissionOverwrites.set(overwrites, 'تراجع عن استعادة (M̷e̷G̷z̷)');
    });
    else if (op.op === 'unban') await step(async () => { await guild.members.unban(op.userId, 'تراجع عن استعادة (M̷e̷G̷z̷)'); });
    else if (op.op === 'reban') await step(async () => { await guild.members.ban(op.userId, { reason: (op.reason || 'تراجع عن استعادة (M̷e̷G̷z̷)').slice(0, 512) }); });
    else if (op.op === 'emoji_delete') await step(async () => { const e = guild.emojis.cache.get(op.id); if (e) await e.delete('تراجع عن استعادة (M̷e̷G̷z̷)'); });
    else if (op.op === 'member_restore') await step(async () => {
      const m = await guild.members.fetch(op.userId).catch(() => null);
      if (!m || !m.manageable) return;
      await m.setNickname(op.before.nick || null, 'تراجع عن استعادة (M̷e̷G̷z̷)').catch(() => {});
      const want = new Set(op.before.roles || []);
      const add = [...want].filter((id) => id !== guild.id && guild.roles.cache.has(id) && !m.roles.cache.has(id));
      const remove = [...m.roles.cache.keys()].filter((id) => id !== guild.id && !want.has(id));
      if (add.length) await m.roles.add(add, 'تراجع عن استعادة (M̷e̷G̷z̷)');
      if (remove.length) await m.roles.remove(remove, 'تراجع عن استعادة (M̷e̷G̷z̷)');
    });
    else if (op.op === 'settings_restore') await step(async () => {
      const emptyMaps = [new Map(), new Map()];
      await applySettings(guild, op.before, emptyMaps[0], emptyMaps[1]);
    });
    else if (op.op === 'guild_restore') await step(async () => {
      const b = op.before, edit = {};
      if (b.name) edit.name = b.name;
      if ('description' in b) edit.description = b.description;
      if (b.verification_level != null) edit.verificationLevel = b.verification_level;
      if (b.default_message_notifications != null) edit.defaultMessageNotifications = b.default_message_notifications;
      if (b.explicit_content_filter != null) edit.explicitContentFilter = b.explicit_content_filter;
      if (b.afk_timeout != null) edit.afkTimeout = b.afk_timeout;
      if (Object.keys(edit).length) await guild.edit(edit, 'تراجع عن استعادة (M̷e̷G̷z̷)');
    });
  }
  return { done, total: ops.length, errors };
}

// فحص الوضع التدميري: تأكيد صريح + مالك السيرفر فقط
function guardDestructive(guild, cmd, payload) {
  if (!payload?.delete_extra) return;
  if (payload.confirm_delete !== true) throw new Error('الوضع التدميري (حذف الزائد) محتاج تأكيد صريح: confirm_delete');
  if (String(cmd.created_by || '') !== String(guild.ownerId)) throw new Error('حذف العناصر الزائدة متاح لمالك السيرفر بس');
}

async function runRestore(guild, data, cmd, { backupId = null } = {}) {
  if (activeGuilds.has(guild.id)) throw new Error('في استعادة شغالة دلوقتي على السيرفر ده، استنى تخلص');
  const payload = cmd.payload || {};
  const me = guild.members.me;
  if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles) || !me.permissions.has(PermissionsBitField.Flags.ManageChannels)) throw new Error('البوت محتاج صلاحيتي Manage Roles وManage Channels');
  guardDestructive(guild, cmd, payload);
  const bc0 = await backupCfg(guild.id);
  if (!typedConfirmOk(guild.name, payload, bc0)) throw new Error(`للتأكيد اكتب اسم السيرفر بالظبط في confirm_name: «${guild.name}»`);
  const effPayload = effectivePayload(payload, bc0);
  const preset = presetOf(effPayload);
  const mode = effPayload.mode ? (effPayload.mode === 'full' ? 'full' : 'merge') : (preset?.mode || 'merge');
  const components = applyIncludeConfig(selectComponents(effPayload), bc0, payload);
  // الاستعادة العميقة (كاملة/حذف زائد/مكوّنات أعمق من البنية) Prime فأعلى
  const deep = mode === 'full' || !!payload.delete_extra || components.some((c) => !LEGACY_COMPONENTS.includes(c));
  if (deep) {
    const tier = await access.planTier(guild.id, 'backup').catch(() => 0);
    if (!tierLimits(tier).deep) throw new Error('الاستعادة الكاملة/العميقة متاحة من خطة Prime. المجاني وGo: استعادة «ملء الناقص» للبنية (preset: safe).');
  }
  const need = { bans: components.includes('bans'), members: components.includes('members') };
  const cur = await currentState(guild, need);
  cur.guildProps = (await buildSnapshot(guild, { light: true })).guild;
  const plan = buildPlan(data, cur, { mode, components, deleteExtra: !!payload.delete_extra });
  plan.components = components;
  const bc = await backupCfg(guild.id);
  const total = planSize(plan);
  const cap = mode === 'merge' ? LIMIT : Math.max(LIMIT, Number(bc.restore_max_ops) || 300);
  if (total > cap) throw new Error(`عمليات الاستعادة كتير (${total}) والحد ${cap} في المرة. قلّل المكوّنات أو اعملها على مرتين.`);
  if (!total) return 'مفيش أي تغيير مطلوب: السيرفر مطابق للنسخة في المكوّنات المختارة.';
  activeGuilds.add(guild.id);
  try {
    // نسخة أمان من الحالة الحالية قبل أي استعادة — لو فشلت بنوقف (ما نستعيدش من غير شبكة أمان)
    let safetyId = null;
    if (bc.safety_copy !== false) {
      const snap = await buildSnapshot(guild);
      const { rows } = await db.q('INSERT INTO backups(guild_id,kind,data) VALUES($1,$2,$3) RETURNING id', [guild.id, 'pre-restore', JSON.stringify(snap)]);
      safetyId = rows[0]?.id || null;
      await db.q(`DELETE FROM backups WHERE guild_id=$1 AND kind='pre-restore' AND id NOT IN (SELECT id FROM backups WHERE guild_id=$1 AND kind='pre-restore' ORDER BY id DESC LIMIT 3)`, [guild.id]).catch(() => {});
    }
    const res = await enqueue(() => executePlan(guild, data, plan, { actor: cmd.created_by || null, backupId }));
    return summarize(res, plan) + (safetyId ? `\n🛟 نسخة أمان من قبل الاستعادة: #${safetyId} (تقدر ترجع لها لو حصل أي حاجة).` : '');
  } finally { activeGuilds.delete(guild.id); }
}

function init(client, register) {
  db.q(`CREATE TABLE IF NOT EXISTS backup_journal (
    id SERIAL PRIMARY KEY, guild_id TEXT, backup_id INTEGER, actor TEXT, mode TEXT,
    changes JSONB DEFAULT '[]', created_at TIMESTAMPTZ DEFAULT NOW(), reverted_at TIMESTAMPTZ)`).catch((e) => console.error('[backup] journal schema:', e.message));
  db.q(`CREATE TABLE IF NOT EXISTS backup_templates (
    code TEXT PRIMARY KEY, guild_id TEXT, backup_id INTEGER, name TEXT, data JSONB,
    created_by TEXT, uses INTEGER DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW())`).catch((e) => console.error('[backup] templates schema:', e.message));
  db.q(`CREATE TABLE IF NOT EXISTS backup_message_logs (
    id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, channel_name TEXT, count INTEGER DEFAULT 0,
    data JSONB, created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`).catch((e) => console.error('[backup] msglogs schema:', e.message));

  const getGuild = (c, cmd) => {
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    return guild;
  };

  // إنشاء نسخة غنية v2 (بنية + حظر + إيموجي + أعضاء + إعدادات)
  register('backup_create', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    const data = await buildSnapshot(guild);
    const { rows } = await db.q('INSERT INTO backups(guild_id,kind,data) VALUES($1,$2,$3) RETURNING id', [guild.id, 'manual', JSON.stringify(data)]);
    const bc = await backupCfg(guild.id);
    const tier = await access.planTier(guild.id, 'backup').catch(() => 0);
    const keep = Math.min(tierLimits(tier).keep, Math.max(1, Number(bc.keep) || 5));
    await db.q(`DELETE FROM backups WHERE guild_id=$1 AND kind='manual' AND id NOT IN (SELECT id FROM backups WHERE guild_id=$1 AND kind='manual' ORDER BY id DESC LIMIT $2)`, [guild.id, keep]).catch(() => {});
    return `اتعملت نسخة احتياطية غنية #${rows[0].id}: ${data.roles.length} رتبة، ${data.channels.length} روم، ${data.bans.length} محظور، ${data.emojis.length} إيموجي، ${data.members.length} عضو (كنية ورتب).`;
  });

  register('backup_preview', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    const payload = cmd.payload || {};
    const data = await load(guild.id, payload.backup_id, payload.source_guild_id);
    const bc = await backupCfg(guild.id);
    const effPayload = effectivePayload(payload, bc);
    const mode = effPayload.mode ? (effPayload.mode === 'full' ? 'full' : 'merge') : (presetOf(effPayload)?.mode || 'merge');
    const components = applyIncludeConfig(selectComponents(effPayload), bc, payload);
    const cur = await currentState(guild, { bans: components.includes('bans'), members: components.includes('members') });
    cur.guildProps = (await buildSnapshot(guild, { light: true })).guild;
    const plan = buildPlan(data, cur, { mode, components, deleteExtra: !!payload.delete_extra });
    const parts = [];
    const add = (label, n) => { if (n) parts.push(`${label}: ${n}`); };
    add('رتب هتتخلق', plan.createRoles.length); add('رتب هتتحدّث', plan.updateRoles.length); add('رتب هتتحذف', plan.deleteRoles.length);
    add('تصنيفات هتتخلق', plan.createCategories.length); add('تصنيفات هتتحدّث', plan.updateCategories.length); add('تصنيفات هتتحذف', plan.deleteCategories.length);
    add('رومات هتتخلق', plan.createChannels.length); add('رومات هتتحدّث', plan.updateChannels.length); add('رومات هتتحذف', plan.deleteChannels.length);
    add('حظر هيتضاف', plan.banAdd.length); add('حظر هيتشال', plan.banRemove.length);
    add('إيموجي هيتضاف', plan.emojiCreate.length); add('إيموجي هيتحذف', plan.emojiDelete.length);
    add('أعضاء هيتظبطوا', plan.memberApply.length);
    if (plan.guildUpdate) parts.push('خصائص السيرفر هتتحدّث');
    if (plan.settings) parts.push(`إعدادات البوت هتتطبق (${(data.settings.service_config || []).length} خدمة)`);
    if (!parts.length) return 'مفيش أي تغيير: السيرفر مطابق للنسخة في المكوّنات المختارة.';
    return `معاينة الاستعادة (${mode === 'full' ? 'كاملة' : 'ملء الناقص'}):\n${parts.join('\n')}`;
  });

  register('backup_restore', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    const data = await load(guild.id, cmd.payload?.backup_id, cmd.payload?.source_guild_id);
    return runRestore(guild, data, cmd, { backupId: Number(cmd.payload?.backup_id) || null });
  });

  // التراجع عن استعادة سابقة من سجل التغييرات
  register('backup_undo', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    const { rows } = await db.q('SELECT * FROM backup_journal WHERE id=$1 AND guild_id=$2', [Number(cmd.payload?.journal_id), guild.id]);
    if (!rows[0]) throw new Error('عملية الاستعادة دي مش موجودة في السجل');
    if (rows[0].reverted_at) throw new Error('العملية دي اتراجع عنها قبل كده');
    if (activeGuilds.has(guild.id)) throw new Error('في استعادة شغالة دلوقتي على السيرفر ده');
    activeGuilds.add(guild.id);
    try {
      const res = await enqueue(() => executeRevert(guild, rows[0].changes || []));
      await db.q('UPDATE backup_journal SET reverted_at=NOW() WHERE id=$1', [rows[0].id]);
      return `تم التراجع عن الاستعادة #${rows[0].id}: اتنفّذ ${res.done}/${res.total} خطوة عكسية.${res.errors.length ? `\nأخطاء (${res.errors.length}): ${res.errors.slice(0, 5).join(' | ')}` : ''}`;
    } finally { activeGuilds.delete(guild.id); }
  });

  // تصدير سجل رسائل روم واحدة (حتى 1000) — بيتحفظ منفصل عن النسخة البنيوية
  register('backup_export_messages', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    if (!tierLimits(await access.planTier(guild.id, 'backup').catch(() => 0)).deep) throw new Error('الميزة دي من الاستعادة العميقة ومتاحة من خطة Prime.');
    const payload = cmd.payload || {};
    const ch = await guild.channels.fetch(String(payload.channel_id)).catch(() => null);
    if (!ch || !ch.isTextBased()) throw new Error('الروم مش موجود أو مش نصي');
    const bc = await backupCfg(guild.id);
    const limit = Math.min(Math.max(1, Number(payload.limit) || 1000), Number(bc.message_export_max) || 1000);
    const msgs = [];
    let before;
    while (msgs.length < limit) {
      const batch = await ch.messages.fetch({ limit: Math.min(100, limit - msgs.length), ...(before ? { before } : {}) });
      if (!batch.size) break;
      for (const m of batch.values()) {
        msgs.push({
          id: m.id, author: { id: m.author.id, tag: m.author.tag, bot: !!m.author.bot },
          content: m.content || '', attachments: [...m.attachments.values()].map((a) => a.url),
          replyTo: m.reference?.messageId || null, createdAt: m.createdAt.toISOString(),
        });
      }
      before = batch.last()?.id;
      if (batch.size < 100) break;
    }
    msgs.reverse();
    const log = { guild_id: guild.id, channel_id: ch.id, channel_name: ch.name, count: msgs.length, exportedAt: new Date().toISOString(), messages: msgs };
    const { rows } = await db.q('INSERT INTO backup_message_logs(guild_id,channel_id,channel_name,count,data,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
      [guild.id, ch.id, ch.name, msgs.length, JSON.stringify(log), cmd.created_by || null]);
    let out = `اتصدّر ${msgs.length} رسالة من #${ch.name} (سجل #${rows[0].id}).`;
    if (payload.deliver_channel_id) {
      const target = await guild.channels.fetch(String(payload.deliver_channel_id)).catch(() => null);
      if (target?.isTextBased()) {
        await target.send({
          content: `📜 سجل رسائل #${ch.name} — ${msgs.length} رسالة (تصدير M̷e̷G̷z̷).`,
          files: [
            new AttachmentBuilder(Buffer.from(JSON.stringify(log, null, 2)), { name: `messages-${ch.name}.json` }),
            new AttachmentBuilder(Buffer.from(messagesToHtml(log)), { name: `messages-${ch.name}.html` }),
          ],
        }).catch(() => { out += '\n(إرسال الملف للروم المطلوبة فشل — السجل محفوظ في قاعدة البيانات)'; });
      }
    }
    return out;
  });

  // استعادة سجل رسائل: إشعار + إرفاق الملف (من غير انتحال شخصية الأعضاء)
  register('backup_restore_messages', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    const payload = cmd.payload || {};
    const { rows } = await db.q('SELECT * FROM backup_message_logs WHERE id=$1 AND guild_id=$2', [Number(payload.log_id), guild.id]);
    if (!rows[0]) throw new Error('سجل الرسائل مش موجود');
    const target = await guild.channels.fetch(String(payload.channel_id || rows[0].channel_id)).catch(() => null);
    if (!target?.isTextBased()) throw new Error('روم الهدف مش موجود');
    const log = rows[0].data;
    await target.send({
      content: `📜 ده سجل رسائل #${rows[0].channel_name} المُصدَّر بتاريخ ${new Date(rows[0].created_at).toLocaleString('ar-EG')} (${rows[0].count} رسالة). الرسائل الأصلية مبتتعادش نشرها بأسماء أصحابها — السجل مرفق كملف للمراجعة والأرشفة.`,
      files: [
        new AttachmentBuilder(Buffer.from(JSON.stringify(log, null, 2)), { name: `messages-${rows[0].channel_name}.json` }),
        new AttachmentBuilder(Buffer.from(messagesToHtml(log)), { name: `messages-${rows[0].channel_name}.html` }),
      ],
    });
    return `اتبعت سجل الرسائل #${rows[0].id} في #${target.name}.`;
  });

  // نشر نسخة كقالب بكود مشاركة (بنية فقط)
  register('backup_template_publish', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    if (!tierLimits(await access.planTier(guild.id, 'backup').catch(() => 0)).deep) throw new Error('الميزة دي من الاستعادة العميقة ومتاحة من خطة Prime.');
    const data = await load(guild.id, cmd.payload?.backup_id, cmd.payload?.source_guild_id);
    const tpl = toTemplateData(data);
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let code = null;
    for (let i = 0; i < 5 && !code; i++) {
      const cand = 'MGZ-' + Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
      const r = await db.q('INSERT INTO backup_templates(code,guild_id,backup_id,name,data,created_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (code) DO NOTHING RETURNING code',
        [cand, guild.id, Number(cmd.payload?.backup_id) || null, String(cmd.payload?.name || tpl.guild.name || 'قالب').slice(0, 80), JSON.stringify(tpl), cmd.created_by || null]).catch(() => ({ rows: [] }));
      if (r.rows[0]) code = cand;
    }
    if (!code) throw new Error('فشل إنشاء كود القالب، جرّب تاني');
    return `اتنشر القالب بنجاح. كود المشاركة: ${code}\nأي سيرفر البوت فيه يقدر يستورد البنية دي (رتب ورومات وإيموجي بس — من غير أعضاء ولا حظر ولا إعدادات) من صفحة النسخ الاحتياطي في الداشبورد.`;
  });

  // استيراد قالب بكوده إلى السيرفر الحالي
  register('backup_template_import', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    if (!tierLimits(await access.planTier(guild.id, 'backup').catch(() => 0)).deep) throw new Error('الميزة دي من الاستعادة العميقة ومتاحة من خطة Prime.');
    const code = String(cmd.payload?.code || '').trim().toUpperCase();
    const { rows } = await db.q('SELECT * FROM backup_templates WHERE code=$1', [code]);
    if (!rows[0]) throw new Error('كود القالب مش موجود');
    await db.q('UPDATE backup_templates SET uses=uses+1 WHERE code=$1', [code]).catch(() => {});
    return runRestore(guild, rows[0].data, cmd, { backupId: null });
  });

  // استنساخ روم واحدة (داخل السيرفر أو من سيرفر تاني البوت فيه)
  register('backup_clone_channel', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    const payload = cmd.payload || {};
    const srcGuild = payload.source_guild_id ? c.guilds.cache.get(String(payload.source_guild_id)) : guild;
    if (!srcGuild) throw new Error('البوت مش في سيرفر المصدر');
    const src = await srcGuild.channels.fetch(String(payload.channel_id)).catch(() => null);
    if (!src || !CH_TYPES.has(src.type)) throw new Error('الروم المصدر مش موجود');
    const snap = channelToSnapshot(src);
    const roleMap = new Map([[guild.id, guild.id]]);
    const srcRoles = await srcGuild.roles.fetch();
    const dstRoles = await guild.roles.fetch();
    for (const r of srcRoles.values()) {
      const ex = [...dstRoles.values()].find((x) => norm(x.name) === norm(r.name));
      if (ex) roleMap.set(r.id, ex.id);
    }
    const me = guild.members.me;
    const overwrites = (snap.permission_overwrites || []).filter((o) => o.type === 0 && roleMap.has(o.id))
      .map((o) => ({ id: roleMap.get(o.id), allow: BigInt(o.allow || 0) & me.permissions.bitfield, deny: BigInt(o.deny || 0) & me.permissions.bitfield }));
    const opts = { name: String(payload.name || snap.name).slice(0, 100), type: snap.type, permissionOverwrites: overwrites, reason: 'استنساخ روم (M̷e̷G̷z̷)' };
    if (snap.type !== 4) {
      const parentId = payload.target_category_id || null;
      if (parentId) opts.parent = String(parentId);
      if (snap.topic) opts.topic = String(snap.topic).slice(0, 1024);
      if (snap.nsfw) opts.nsfw = true;
      if (snap.rate_limit_per_user) opts.rateLimitPerUser = snap.rate_limit_per_user;
      if (snap.type === 2) { if (snap.bitrate) opts.bitrate = Math.min(snap.bitrate, guild.maximumBitrate || snap.bitrate); if (snap.user_limit) opts.userLimit = snap.user_limit; }
    }
    const created = await guild.channels.create(opts);
    const { rows } = await db.q('INSERT INTO backup_journal(guild_id,backup_id,actor,mode,changes) VALUES($1,NULL,$2,$3,$4) RETURNING id',
      [guild.id, cmd.created_by || null, 'clone', JSON.stringify([{ kind: 'channel_create', id: created.id, name: created.name }])]).catch(() => ({ rows: [] }));
    return `اتستنسخ الروم #${created.name} بنجاح.${rows[0] ? ` (عملية #${rows[0].id} في سجل التغييرات — التراجع بيحذف النسخة)` : ''}`;
  });

  // استنساخ رتبة واحدة بصلاحياتها
  register('backup_clone_role', async (c, cmd) => {
    const guild = getGuild(c, cmd);
    const payload = cmd.payload || {};
    const srcGuild = payload.source_guild_id ? c.guilds.cache.get(String(payload.source_guild_id)) : guild;
    if (!srcGuild) throw new Error('البوت مش في سيرفر المصدر');
    const src = await srcGuild.roles.fetch(String(payload.role_id)).catch(() => null);
    if (!src || src.managed || src.id === srcGuild.id) throw new Error('الرتبة المصدر مش موجودة أو مبتتستنسخش');
    const me = guild.members.me;
    const created = await guild.roles.create({
      name: String(payload.name || src.name).slice(0, 100), color: src.color || 0, hoist: !!src.hoist, mentionable: !!src.mentionable,
      permissions: src.permissions.bitfield & me.permissions.bitfield, reason: 'استنساخ رتبة (M̷e̷G̷z̷)',
    });
    const { rows } = await db.q('INSERT INTO backup_journal(guild_id,backup_id,actor,mode,changes) VALUES($1,NULL,$2,$3,$4) RETURNING id',
      [guild.id, cmd.created_by || null, 'clone', JSON.stringify([{ kind: 'role_create', id: created.id, name: created.name }])]).catch(() => ({ rows: [] }));
    return `اتستنسخت الرتبة «${created.name}» بنجاح.${rows[0] ? ` (عملية #${rows[0].id} في سجل التغييرات)` : ''}`;
  });
}

module.exports = {
  init,
  // مُصدَّرة للاختبارات والأدوات الخارجية
  buildPlan, buildRevertPlan, buildSnapshot, toTemplateData, selectComponents, effectivePayload, applyIncludeConfig, messagesToHtml, channelToSnapshot, roleToSnapshot, planSize, PRESETS, presetOf, tierLimits, typedConfirmOk, runRestore, applySettings, notifyConfigRestored,
};
