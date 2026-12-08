const { PermissionsBitField, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const access = require('../access');
const cfg = require('../config');

// ============================================================
// ريأكشن رولز — أوضاع اللوحات والمابنجز (لكل لوحة/مابنج وضع مستقل):
//  toggle   : الوضع الحالي — ضغطة/ريأكشن يدي الرتبة، والعكس يشيلها.
//  verify   : إضافة فقط (يقابل 'add_only' القديم) — المنح بس، الإزالة أبدًا.
//  reversed : معكوس — الريأكشن/الضغطة بتشيل الرتبة (الزرار = «مش مهتم»)،
//             وشيل الريأكشن بيرجّعها.
//  binding  : حصري — اختيار رتبة بيشيل باقي رتب اللوحة من العضو
//             (يقابل exclusive القديم ولوحات الألوان).
//  drop     : محدود — أول N عضو يطلبوا الرتبة بياخدوها وبعدها اللوحة
//             بتتقفل. الحجز (claim) دائم: شيل الريأكشن بيشيل الرتبة بس
//             مش بيحرّر المكان، والعضو المحجوز يقدر يرجّع رتبته.
// التوافق: اللوحات القديمة من غير mode بتشتغل toggle، و exclusive=true
// بتتحلّ binding، ومابنجز DB بوضع 'add_only' بتتحلّ verify — من غير أي تعديل.
// محتاج intent: GuildMessageReactions (في index.js).
// ============================================================

const MODES = ['toggle', 'verify', 'reversed', 'binding', 'drop'];
const DEFAULT_MAX_PANELS = 25; // كان 10 — بقى قابل للضبط من rr_max_panels
const MAX_BUTTON_MAPPINGS = 25; // حد ديسكورد: 5 صفوف × 5 زرار للرسالة
const MAX_REACTION_MAPPINGS = 20; // حد ديسكورد: 20 ريأكشن للرسالة

// حلّ وضع أي لوحة/مابنج (بيقبل الشكل القديم والجديد)
function panelMode(panel) {
  if (!panel) return 'toggle';
  if (MODES.includes(panel.mode)) return panel.mode;
  if (panel.mode === 'add_only') return 'verify';
  if (panel.exclusive) return 'binding';
  return 'toggle';
}

function panelCap(conf) {
  const n = Number(conf && conf.rr_max_panels);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 100) : DEFAULT_MAX_PANELS;
}
function mappingCap(panel) {
  return panel && panel.style === 'reaction' ? MAX_REACTION_MAPPINGS : MAX_BUTTON_MAPPINGS;
}

// ------------------------------------------------------------
// محرك الأوضاع النقي: بياخد الحالة الحالية ويرجع الانتقال المطلوب.
// input: { mode, event:'add'|'remove'|'click', roleId, hasRole,
//          panelRoles:[], memberRoles:Set|[], drop:{limit, claimed, alreadyClaimed} }
// output:{ add:[], remove:[], claim:bool, closed:bool, reason }
// reason: granted|removed|already|not_interested|bound|closed|noop
// ------------------------------------------------------------
function transition(input) {
  const mode = MODES.includes(input.mode) ? input.mode : 'toggle';
  const event = input.event;
  const roleId = input.roleId;
  const has = !!input.hasRole;
  const member = new Set(input.memberRoles || []);
  const out = { add: [], remove: [], claim: false, closed: false, reason: 'noop' };
  const gain = () => { out.add.push(roleId); out.reason = 'granted'; };
  const lose = () => { out.remove.push(roleId); out.reason = 'removed'; };

  if (mode === 'verify') {
    if (event === 'remove') return out; // أبدًا ما يشيل
    if (has) { out.reason = 'already'; return out; }
    gain(); return out;
  }

  if (mode === 'reversed') {
    if (event === 'remove') { // شيل الريأكشن = رجوع الاهتمام
      if (has) { out.reason = 'already'; return out; }
      gain(); return out;
    }
    // add / click = «مش مهتم»: يشيل الرتبة لو موجودة
    if (has) { lose(); return out; }
    out.reason = 'not_interested'; return out;
  }

  if (mode === 'binding') {
    if (event === 'remove') {
      if (has) lose();
      return out;
    }
    const others = (input.panelRoles || []).filter((r) => r !== roleId && member.has(r));
    if (!has) gain();
    if (others.length) { out.remove.push(...others); if (out.reason !== 'granted') out.reason = 'bound'; }
    if (!out.add.length && !out.remove.length) out.reason = 'already';
    return out;
  }

  if (mode === 'drop') {
    const d = input.drop || {};
    const limit = Number(d.limit) || 0;
    const claimed = Number(d.claimed) || 0;
    const mine = !!d.alreadyClaimed;
    out.closed = limit > 0 && claimed >= limit && !mine;
    if (event === 'remove' || (event === 'click' && has)) {
      // شيل الرتبة بس — الحجز/المكان ما بيتحرّرش
      if (has) lose();
      return out;
    }
    if (has) { out.reason = 'already'; return out; }
    if (mine) { gain(); return out; } // محجوز من قبل: يرجّع رتبته من غير مكان جديد
    if (limit > 0 && claimed >= limit) { out.closed = true; out.reason = 'closed'; return out; }
    gain(); out.claim = true;
    if (limit > 0 && claimed + 1 >= limit) out.closed = true; // ده آخر مكان
    return out;
  }

  // toggle (الافتراضي)
  if (event === 'add') { if (has) out.reason = 'already'; else gain(); return out; }
  if (event === 'remove') { if (has) lose(); return out; }
  // click
  if (has) lose(); else gain();
  return out;
}

// الموافقة (rr_require_approval) بتتطبق على أحداث كسب الرتبة بس — زي ما
// كانت — والإزالة عمرها ما تحتاج موافقة.
function needsApproval(conf, trans) {
  return !!(conf && conf.rr_require_approval && conf.rr_approval_channel && trans && trans.add && trans.add.length);
}

// رابط رسالة ديسكورد → أجزاؤه (للربط على رسائل موجودة)
function parseMessageLink(link) {
  const m = String(link || '').match(/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})/);
  if (!m) return null;
  return { guildId: m[1], channelId: m[2], messageId: m[3] };
}

// ======================= طبقة قاعدة البيانات =======================
const cache = new Map(); // guild -> { t, rows }
async function rules(gid) {
  const c = cache.get(gid);
  if (c && Date.now() - c.t < 30000) return c.rows;
  const { rows } = await db.q('SELECT * FROM reaction_roles WHERE guild_id=$1', [gid]);
  cache.set(gid, { t: Date.now(), rows });
  return rows;
}

async function dropState(guildId, panelKey, userId) {
  const { rows } = await db.q('SELECT COUNT(*)::int AS n FROM rr_drop_claims WHERE guild_id=$1 AND panel_key=$2', [guildId, panelKey]);
  let mine = false;
  if (userId) {
    const r = await db.q('SELECT 1 FROM rr_drop_claims WHERE guild_id=$1 AND panel_key=$2 AND user_id=$3 LIMIT 1', [guildId, panelKey, userId]);
    mine = r.rows.length > 0;
  }
  return { claimed: rows[0] ? rows[0].n : 0, alreadyClaimed: mine };
}
async function recordClaim(guildId, panelKey, userId, roleId) {
  await db.q(`INSERT INTO rr_drop_claims(guild_id,panel_key,user_id,role_id) VALUES($1,$2,$3,$4)
    ON CONFLICT (guild_id,panel_key,user_id,role_id) DO NOTHING`, [guildId, panelKey, userId, roleId]);
}

// ======================= الموافقات (rr_require_approval) =======================
async function requestApproval(client, { guild, userId, roleId, source, panelKey, mode }) {
  const conf = await cfg.get(guild.id, 'reactionroles');
  const ch = guild.channels.cache.get(String(conf.rr_approval_channel)) || await guild.channels.fetch(String(conf.rr_approval_channel)).catch(() => null);
  if (!ch || !ch.isTextBased()) return false;
  const { rows } = await db.q(
    'INSERT INTO rr_approvals(guild_id,user_id,role_id,source,panel_key,mode) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
    [guild.id, userId, roleId, source || 'reaction', panelKey || '', mode || 'toggle']);
  const id = rows[0].id;
  const e = new EmbedBuilder()
    .setTitle('🛂 طلب موافقة — ريأكشن رولز')
    .setDescription(`العضو <@${userId}> طلب الرتبة <@&${roleId}>${conf.rr_approver_role ? `\nبانتظار مراجعة <@&${conf.rr_approver_role}>` : ''}`)
    .setColor(0xf1c40f);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`rra:ok:${id}`).setLabel('قبول').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`rra:no:${id}`).setLabel('رفض').setStyle(ButtonStyle.Danger));
  await ch.send({ embeds: [e], components: [row] }).catch(() => null);
  return true;
}

async function handleApprovalButton(i) {
  const [, decision, idRaw] = i.customId.split(':');
  const id = Number(idRaw);
  const conf = await cfg.get(i.guild.id, 'reactionroles');
  const isApprover = i.member.permissions.has(PermissionsBitField.Flags.ManageRoles)
    || (conf.rr_approver_role && i.member.roles.cache.has(String(conf.rr_approver_role)));
  if (!isApprover) return i.reply({ content: '❌ المراجعة دي للإدارة أو رتبة المراجِع بس.', ephemeral: true });
  const { rows } = await db.q('SELECT * FROM rr_approvals WHERE id=$1 AND guild_id=$2', [id, i.guild.id]);
  const a = rows[0];
  if (!a || a.status !== 'pending') return i.reply({ content: 'الطلب ده اتراجع خلاص.', ephemeral: true });
  const accept = decision === 'ok';
  await db.q("UPDATE rr_approvals SET status=$2, decided_by=$3, decided_at=NOW() WHERE id=$1", [id, accept ? 'approved' : 'denied', i.user.id]);
  let note = '';
  if (accept) {
    const member = await i.guild.members.fetch(a.user_id).catch(() => null);
    const role = i.guild.roles.cache.get(a.role_id);
    if (member && role && access.guardRoleGrant(i.guild, role.id, 'reaction-role-approval')) {
      await member.roles.add(role, 'ريأكشن رولز — تمت الموافقة').catch(() => { note = '\n⚠️ معرفتش أدّي الرتبة (رتبتي لازم تكون أعلى).'; });
    } else note = '\n⚠️ تم تخطي المنح (العضو/الرتبة مش متاحين أو الرتبة خطرة).';
    member?.send(`✅ تمت الموافقة على طلبك لرتبة **${role ? role.name : a.role_id}** في **${i.guild.name}**`).catch(() => {});
  } else {
    const member = await i.guild.members.fetch(a.user_id).catch(() => null);
    member?.send(`❌ تم رفض طلبك لرتبة في **${i.guild.name}** (ريأكشن رولز).`).catch(() => {});
  }
  return i.update({ content: `${accept ? '✅ تم القبول' : '❌ تم الرفض'} بواسطة ${i.user} — <@${a.user_id}> ← <@&${a.role_id}>${note}`, embeds: [], components: [] });
}

// ======================= تطبيق الانتقال على عضو =======================
async function applyTransition({ guild, member, trans, conf, client, source, panelKey, mode }) {
  const me = guild.members.me;
  // كسب رتبة + الموافقة مفعّلة → طلب موافقة بدل المنح المباشر
  if (needsApproval(conf, trans)) {
    const sent = await requestApproval(client, { guild, userId: member.id, roleId: trans.add[0], source, panelKey, mode });
    if (sent) {
      // أي رتب إضافية (binding removals) بتتطبق عادي — الإزالة مش محتاجة موافقة
      for (const rid of trans.remove) await member.roles.remove(rid, 'ريأكشن رولز').catch(() => {});
      return { ...trans, reason: 'pending_approval', add: [] };
    }
    // مفيش روم موافقات صالح → بنكمّل منح مباشر عشان الخدمة ما تتعطّلش
    console.error('[reactionroles] rr_require_approval مفعّل لكن روم الموافقات مش متاح — تم المنح مباشرة');
  }
  for (const rid of trans.remove) {
    await member.roles.remove(rid, 'ريأكشن رولز').catch((e) => console.error('[reactionroles] remove:', e.message));
  }
  for (const rid of trans.add) {
    const role = guild.roles.cache.get(rid);
    if (!role || role.managed || !me.permissions.has(PermissionsBitField.Flags.ManageRoles) || role.position >= me.roles.highest.position) continue;
    if (!access.guardRoleGrant(guild, role.id, 'reaction-role')) continue;
    await member.roles.add(role, 'ريأكشن رولز').catch((e) => console.error('[reactionroles] add:', e.message));
  }
  return trans;
}

// قفل لوحة drop: شيل المكونات/الريأكشن بأفضل جهد لما العدد يكتمل
async function closeDropPanel(guild, panel, client) {
  try {
    if (panel && panel.channel_id && panel.message_id) {
      const ch = guild.channels.cache.get(String(panel.channel_id)) || await guild.channels.fetch(String(panel.channel_id)).catch(() => null);
      const msg = ch && await ch.messages.fetch(String(panel.message_id)).catch(() => null);
      if (msg && msg.author && msg.author.id === client.user.id) {
        await msg.edit({ content: `${msg.content || ''}\n🔒 **اكتمل العدد — اللوحة دي اتقفلت.**`.slice(0, 2000), components: [] }).catch(() => {});
      }
    }
  } catch { /* أفضل جهد */ }
}

// ======================= أحداث الريأكشن (رسائل موجودة أو لوحات) =======================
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
    const conf = await cfg.get(msg.guildId, 'reactionroles');
    const me = guild.members.me;
    for (const r of rs) {
      const role = guild.roles.cache.get(r.role_id);
      if (!role || role.managed || !me.permissions.has(PermissionsBitField.Flags.ManageRoles) || role.position >= me.roles.highest.position) continue;
      const mode = panelMode(r);
      const panelKey = `row:${r.id}`;
      let drop;
      if (mode === 'drop') {
        const st = await dropState(msg.guildId, panelKey, user.id);
        drop = { limit: r.drop_limit, claimed: st.claimed, alreadyClaimed: st.alreadyClaimed };
      }
      const trans = transition({
        mode, event: adding ? 'add' : 'remove', roleId: r.role_id,
        hasRole: member.roles.cache.has(r.role_id),
        panelRoles: rs.map((x) => x.role_id), memberRoles: [...member.roles.cache.keys()], drop,
      });
      const done = await applyTransition({ guild, member, trans, conf, client: reaction.client, source: 'reaction', panelKey, mode });
      if (trans.claim && done.reason !== 'pending_approval') {
        await recordClaim(msg.guildId, panelKey, user.id, r.role_id);
        if (trans.closed) await closeDropPanel(guild, { channel_id: r.channel_id, message_id: r.message_id }, reaction.client);
      }
    }
  } catch (e) { console.error('[reactionroles]', e.message); }
}

// ======================= ضغطات زرار اللوحات (config panels) =======================
// بيتنادى من buttons.js بعد التوصيلة الموثقة في snippets/reactionroles.md
const RR_MSGS = {
  granted: (rid) => `✅ تم إعطاؤك <@&${rid}>`,
  removed: (rid) => `✅ تم إزالة <@&${rid}>`,
  already: (rid) => `ℹ️ الرتبة <@&${rid}> عندك أصلًا.`,
  not_interested: () => 'ℹ️ تمام، معلّمة كـ«مش مهتم» — الرتبة مش عندك.',
  closed: () => '🔒 اللوحة دي اكتمل عددها واتقفلت.',
  pending_approval: () => '🛂 طلبك اتبعت للمراجعة — الرتبة هتتفعّل بعد موافقة الإدارة.',
  bound: (rid) => `✅ تم إعطاؤك <@&${rid}> وشيل باقي رتب اللوحة.`,
  noop: () => 'ℹ️ مفيش تغيير.',
};

async function findConfigPanel(gid, id) {
  for (const svc of ['reactionroles', 'colors']) {
    const c = await cfg.get(gid, svc);
    const p = (c.panels || []).find((x) => x.id === id);
    if (p) return { panel: p, svc };
  }
  return { panel: null, svc: 'reactionroles' };
}

async function handlePanelClick(i) {
  const { EmbedBuilder: EB } = require('discord.js');
  const reply = (text) => i.reply({ embeds: [new EB().setDescription(text).setColor(0x8b43f9)], ephemeral: true });
  const [, panelId, roleId] = i.customId.split(':');
  const { panel, svc } = await findConfigPanel(i.guild.id, panelId);
  const roles = panel && (panel.roles || (panel.mappings || []).map((m) => m.role_id || m.roleId));
  if (!panel || !roles || !roles.includes(roleId) || !(await access.ok(i.guild.id, svc, i.user.id))) {
    return reply('❌ اللوحة دي اتغيّرت أو اتحذفت.');
  }
  const conf = svc === 'reactionroles' ? await cfg.get(i.guild.id, 'reactionroles') : {};
  const mode = svc === 'colors' ? 'binding' : panelMode(panel);
  const panelKey = `panel:${panel.id}`;
  let drop;
  if (mode === 'drop') {
    const st = await dropState(i.guild.id, panelKey, i.user.id);
    drop = { limit: panel.drop_limit ?? panel.limit, claimed: st.claimed, alreadyClaimed: st.alreadyClaimed };
  }
  const trans = transition({
    mode, event: 'click', roleId, hasRole: i.member.roles.cache.has(roleId),
    panelRoles: roles, memberRoles: [...i.member.roles.cache.keys()], drop,
  });
  try {
    const done = await applyTransition({ guild: i.guild, member: i.member, trans, conf, client: i.client, source: 'panel', panelKey, mode });
    if (trans.claim && done.reason !== 'pending_approval') {
      await recordClaim(i.guild.id, panelKey, i.user.id, roleId);
      if (trans.closed) await closeDropPanel(i.guild, panel, i.client);
    }
    const fn = RR_MSGS[done.reason] || RR_MSGS.noop;
    return reply(fn(roleId));
  } catch {
    return reply('❌ معرفتش أعدّل الرتب — رتبتي لازم تكون أعلى من الرتبة دي.');
  }
}

function init(client, register) {
  db.q(`CREATE TABLE IF NOT EXISTS reaction_roles (
    id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, emoji TEXT, emoji_raw TEXT, role_id TEXT,
    mode TEXT DEFAULT 'toggle', created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`).catch((e) => console.error('[reactionroles] schema:', e.message));
  db.q('ALTER TABLE reaction_roles ADD COLUMN IF NOT EXISTS drop_limit INT').catch(() => {});
  db.q(`CREATE TABLE IF NOT EXISTS rr_drop_claims (
    guild_id TEXT, panel_key TEXT, user_id TEXT, role_id TEXT, claimed_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (guild_id, panel_key, user_id, role_id))`).catch((e) => console.error('[reactionroles] claims schema:', e.message));
  db.q(`CREATE TABLE IF NOT EXISTS rr_approvals (
    id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, role_id TEXT, source TEXT, panel_key TEXT, mode TEXT,
    status TEXT DEFAULT 'pending', decided_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), decided_at TIMESTAMPTZ)`).catch((e) => console.error('[reactionroles] approvals schema:', e.message));

  const { GatewayIntentBits } = require('discord.js');
  const has = client.options.intents.has(GatewayIntentBits.GuildMessageReactions);
  if (!has) console.error('[reactionroles] ⚠️ intent GuildMessageReactions مش مفعّل: استبدل index.js بالنسخة الجديدة عشان الريأكشن رولز تشتغل.');
  client.on('messageReactionAdd', (r, u) => handle(r, u, true));
  client.on('messageReactionRemove', (r, u) => handle(r, u, false));
  client.on('interactionCreate', (i) => {
    if (i.isButton && i.isButton() && typeof i.customId === 'string' && i.customId.startsWith('rra:')) {
      handleApprovalButton(i).catch((e) => console.error('[reactionroles] approval:', e.message));
    }
  });

  // الداشبورد بيطلب من البوت يربط مابنج على رسالة (موجودة أو لوحة) ويحط الريأكشن
  // payload: { channel_id, message_id } أو { message_link } + emoji_raw + role_id
  //          + mode اختياري (toggle|verify|reversed|binding|drop) + drop_limit لـ drop
  register('reactionrole_bind', async (c, cmd) => {
    const p = cmd.payload || {};
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const link = parseMessageLink(p.message_link);
    const channelId = String((link && link.channelId) || p.channel_id || '');
    const messageId = String((link && link.messageId) || p.message_id || '');
    if (link && link.guildId !== guild.id) throw new Error('رابط الرسالة ده من سيرفر تاني');
    const ch = await guild.channels.fetch(channelId).catch(() => null);
    if (!ch || !ch.isTextBased()) throw new Error('الروم مش موجود');
    const msg = await ch.messages.fetch(messageId).catch(() => null);
    if (!msg) throw new Error('الرسالة مش موجودة في الروم ده');
    const role = guild.roles.cache.get(String(p.role_id));
    if (!role) throw new Error('الرتبة مش موجودة');
    if (role.managed || role.position >= guild.members.me.roles.highest.position) throw new Error('الرتبة أعلى من رتبة البوت أو رتبة بوت: ارفع رتبة البوت فوقها');
    const mode = MODES.includes(p.mode) ? p.mode : (p.mode === 'add_only' ? 'verify' : 'toggle');
    // حد ديسكورد: 20 ريأكشن على الرسالة الواحدة
    const existing = (await rules(guild.id)).filter((r) => r.message_id === msg.id);
    const isDup = existing.some((r) => r.emoji === String(p.emoji) && r.role_id === String(p.role_id));
    if (!isDup && new Set(existing.map((r) => r.emoji)).size >= MAX_REACTION_MAPPINGS) {
      throw new Error(`الرسالة دي وصلت لحد ديسكورد (${MAX_REACTION_MAPPINGS} ريأكشن) — مش هينفع تزود مابنج تاني عليها`);
    }
    await msg.react(String(p.emoji_raw)).catch(() => { throw new Error('معرفتش أحط الإيموجي ده (لازم يكون إيموجي عادي أو من سيرفر البوت فيه)'); });
    // حفظ/تحديث المابنج عشان الهاندلر يلاقيه (upsert يدوي — مفيش قيد فريد على الجدول)
    const emojiKey = p.emoji ? String(p.emoji) : (String(p.emoji_raw).match(/\d{17,20}/) ? String(p.emoji_raw).match(/\d{17,20}/)[0] : String(p.emoji_raw));
    const found = existing.find((r) => r.emoji === emojiKey && r.role_id === String(p.role_id));
    if (found) {
      await db.q('UPDATE reaction_roles SET mode=$2, drop_limit=$3 WHERE id=$1', [found.id, mode, mode === 'drop' ? (Number(p.drop_limit) || null) : null]);
    } else {
      await db.q('INSERT INTO reaction_roles(guild_id,channel_id,message_id,emoji,emoji_raw,role_id,mode,drop_limit,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [guild.id, ch.id, msg.id, emojiKey, String(p.emoji_raw), String(p.role_id), mode, mode === 'drop' ? (Number(p.drop_limit) || null) : null, String(cmd.by || '')]);
    }
    cache.delete(guild.id);
    return 'اتربطت وأضفت الريأكشن على الرسالة';
  });

  // فك مابنج من رسالة موجودة (بيشيل ريأكشن البوت لو هو اللي حاطه)
  register('reactionrole_unbind', async (c, cmd) => {
    const p = cmd.payload || {};
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    await db.q('DELETE FROM reaction_roles WHERE guild_id=$1 AND message_id=$2 AND emoji=$3 AND role_id=$4',
      [guild.id, String(p.message_id), String(p.emoji), String(p.role_id)]);
    cache.delete(guild.id);
    return 'اتشال الربط';
  });
}

module.exports = {
  init, handle, handlePanelClick, handleApprovalButton,
  MODES, panelMode, transition, needsApproval, parseMessageLink,
  panelCap, mappingCap, DEFAULT_MAX_PANELS, MAX_BUTTON_MAPPINGS, MAX_REACTION_MAPPINGS,
};
