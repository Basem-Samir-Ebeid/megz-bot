// تتبع الدعوات (مستقل عن welcome): مين جاب كام عضو، /invites و /invite-leaderboard، ومكافآت رتب على عدد الدعوات.
// مقفول افتراضيًا (enabled=false). محتاج صلاحية Manage Server عشان البوت يقرا الدعوات.
//
// Wave-2 (تعميق): تصنيف كل دخول regular/fake/left + بونص إداري منفصل:
// - التصنيف في src/inviteClassify.js (دوال نقية): حساب جديد، خروج سريع، أو زراعة إعادة دخول = fake.
// - جدول invite_join_events بيحتفظ بكل واقعة دخول (الدخول المتكرر لنفس العضو مش بيتمسح)،
//   وجدول invite_joins الأصلي بيتلخّص فيه آخر حالة لكل عضو (توافق مع الكود القديم).
// - أوامر جديدة: /inviter (مين دعا العضو ده)، /invitecontest start|end|status،
//   /invites-export (CSV للإدارة)، /invites-bonus (بونص يدوي من الإدارة).
// - الليدربورد والمسابقات بيعدّوا الحقيقي (regular ولسه موجود) بس — الـfake واللي خرجوا برّه.
// ملحوظة سياسات: مكافآت الرتب على الدعوات (rewards) موجودة من Wave-1/الأساس — متوسّعتش هنا،
// ومفيش أي أتمتة مكافآت جديدة اتضافت في الموجة دي (راجع INTEGRATION.md).
const { Events, SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, err, EPH } = require('../utils');
const ic = require('../inviteClassify');

const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageMessages, P.MentionEveryone, P.ModerateMembers];
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS invite_joins (guild_id TEXT, user_id TEXT, inviter_id TEXT, code TEXT, left_at TIMESTAMPTZ, joined_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id))');
      await db.q('CREATE TABLE IF NOT EXISTS invite_rewards_given (guild_id TEXT, user_id TEXT, role_id TEXT, PRIMARY KEY (guild_id, user_id, role_id))');
      // --- Wave-2 ---
      await db.q('ALTER TABLE invite_joins ADD COLUMN IF NOT EXISTS class TEXT').catch(() => {});
      await db.q('ALTER TABLE invite_joins ADD COLUMN IF NOT EXISTS class_reasons TEXT').catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS invite_join_events (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, inviter_id TEXT, code TEXT,
        account_age_days NUMERIC, class TEXT, class_reasons TEXT,
        joined_at TIMESTAMPTZ DEFAULT NOW(), left_at TIMESTAMPTZ)`);
      await db.q('CREATE INDEX IF NOT EXISTS invite_join_events_inviter_idx ON invite_join_events (guild_id, inviter_id, joined_at)').catch(() => {});
      await db.q('CREATE INDEX IF NOT EXISTS invite_join_events_user_idx ON invite_join_events (guild_id, user_id, joined_at)').catch(() => {});
      await db.q(`CREATE TABLE IF NOT EXISTS invite_bonus (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, amount INTEGER NOT NULL,
        reason TEXT, given_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS invite_contests (
        id BIGSERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, starts_at TIMESTAMPTZ DEFAULT NOW(),
        ends_at TIMESTAMPTZ, status TEXT DEFAULT 'active', created_by TEXT,
        winner_id TEXT, winner_count INTEGER, created_at TIMESTAMPTZ DEFAULT NOW())`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const warned = new Map();
async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 6 * 3600 * 1000);
  console.error('[invitetracker]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ تتبع الدعوات: مشكلة')] }); } catch { /* */ }
}
function roleProblem(guild, role) {
  if (!role) return 'رتبة مكافأة مش موجودة.';
  const me = guild.members.me;
  if (role.id === guild.id || role.managed) return `الرتبة «${role.name}» مينفعش تتدّي.`;
  if (!me?.permissions.has(P.ManageRoles)) return 'البوت معندوش صلاحية Manage Roles.';
  if (role.position >= me.roles.highest.position) return `رتبة «${role.name}» أعلى من رتبة البوت.`;
  if (DANGEROUS.some((f) => role.permissions.has(f))) return `رتبة «${role.name}» فيها صلاحيات إدارية، فمنعت إعطاءها كمكافأة.`;
  return null;
}
async function active(guild) {
  const c = await cfg.get(guild.id, 'invitetracker');
  if (!c.enabled) return null;
  if (!(await access.ok(guild.id, 'invitetracker').catch(() => true))) return null;
  return c;
}

const cache = new Map(); // guild -> Map(code -> uses)
async function snapshot(guild) {
  try { const inv = await guild.invites.fetch(); cache.set(guild.id, new Map(inv.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviterId }]))); return true; }
  catch { return false; }
}

// عدد دخولات نفس العضو في نافذة إعادة الدخول (شاملة الدخول الحالي اللي لسه هيتسجل)
async function joinsInWindow(gid, uid, days) {
  const { rows: [r] } = await db.q(
    `SELECT COUNT(*)::int AS n FROM invite_join_events WHERE guild_id=$1 AND user_id=$2 AND joined_at >= NOW() - ($3 || ' days')::interval`,
    [gid, uid, String(days)]);
  return (r?.n || 0) + 1;
}

async function onJoin(member) {
  const guild = member.guild;
  const c = await active(guild); if (!c || member.user.bot) return;
  await init();
  const before = cache.get(guild.id);
  let found = null;
  try {
    const inv = await guild.invites.fetch();
    for (const i of inv.values()) { if ((i.uses || 0) > (before?.get(i.code)?.uses || 0)) { found = { inviter: i.inviterId, code: i.code }; break; } }
    cache.set(guild.id, new Map(inv.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviterId }])));
  } catch { await notifyOwner(guild, 'تتبع الدعوات مفعّل بس البوت مش قادر يقرا الدعوات. محتاج صلاحية Manage Server.'); }
  // --- Wave-2: تصنيف الدخول ---
  const cc = ic.normCfg(c);
  const accountAgeDays = Math.max(0, (Date.now() - member.user.createdTimestamp) / 864e5);
  const inWindow = await joinsInWindow(guild.id, member.id, cc.fake_rejoin_days).catch(() => 1);
  const { cls, reasons } = ic.classifyJoin({ accountAgeDays, leftAfterHours: null, joinsInWindow: inWindow }, c);
  await db.q(`INSERT INTO invite_join_events(guild_id,user_id,inviter_id,code,account_age_days,class,class_reasons)
              VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [guild.id, member.id, found?.inviter || null, found?.code || null, accountAgeDays, cls, reasons.join(',') || null]).catch((e) => console.error('[invitetracker] join event:', e.message));
  await db.q(`INSERT INTO invite_joins(guild_id,user_id,inviter_id,code,class,class_reasons) VALUES($1,$2,$3,$4,$5,$6)
              ON CONFLICT (guild_id,user_id) DO UPDATE SET inviter_id=$3, code=$4, class=$5, class_reasons=$6, left_at=NULL, joined_at=NOW()`,
    [guild.id, member.id, found?.inviter || null, found?.code || null, cls, reasons.join(',') || null]);
  const lc = c.log_channel && guild.channels.cache.get(c.log_channel);
  if (lc?.isTextBased()) await lc.send({ embeds: [embed(`<@${member.id}> دخل ${found?.inviter ? `بدعوة من <@${found.inviter}> (\`${found.code}\`)` : 'بدعوة غير معروفة'}${cls === 'fake' ? `\n⚠️ اتصنّف **وهمي (fake)**: ${reasons.join('، ')}` : ''}`, '📨 دخول بدعوة')], allowedMentions: { parse: [] } }).catch(() => {});
}
async function onLeave(member) {
  const c = await active(member.guild); if (!c) return;
  await init();
  await db.q('UPDATE invite_joins SET left_at=NOW() WHERE guild_id=$1 AND user_id=$2', [member.guild.id, member.id]).catch(() => {});
  // --- Wave-2: قفل آخر واقعة دخول مفتوحة وإعادة تصنيفها (خروج سريع = fake) ---
  try {
    const { rows: [ev] } = await db.q(
      'SELECT * FROM invite_join_events WHERE guild_id=$1 AND user_id=$2 AND left_at IS NULL ORDER BY id DESC LIMIT 1',
      [member.guild.id, member.id]);
    if (ev) {
      const leftAfterHours = (Date.now() - new Date(ev.joined_at).getTime()) / 3600e3;
      const { rows: [cnt] } = await db.q(
        `SELECT COUNT(*)::int AS n FROM invite_join_events WHERE guild_id=$1 AND user_id=$2 AND joined_at >= $3::timestamptz - ($4 || ' days')::interval AND joined_at <= $3::timestamptz`,
        [member.guild.id, member.id, new Date(ev.joined_at).toISOString(), String(ic.normCfg(c).fake_rejoin_days)]);
      const { cls, reasons } = ic.classifyJoin(
        { accountAgeDays: ev.account_age_days != null ? Number(ev.account_age_days) : null, leftAfterHours, joinsInWindow: cnt?.n || 1 }, c);
      await db.q('UPDATE invite_join_events SET left_at=NOW(), class=$3, class_reasons=$4 WHERE id=$1 AND guild_id=$2',
        [ev.id, member.guild.id, cls, reasons.join(',') || null]);
      await db.q('UPDATE invite_joins SET class=$3, class_reasons=$4 WHERE guild_id=$1 AND user_id=$2',
        [member.guild.id, member.id, cls, reasons.join(',') || null]);
    }
  } catch (e) { console.error('[invitetracker] leave classify:', e.message); }
}

async function bonusFor(gid, uid) {
  const { rows: [r] } = await db.q('SELECT COALESCE(SUM(amount),0)::int AS b FROM invite_bonus WHERE guild_id=$1 AND user_id=$2', [gid, uid]);
  return r?.b || 0;
}

// تفصيلة دعوات داعي: regular/left/fake من وقائع الدخول المصنّفة + البونص الإداري
async function breakdownFor(gid, uid) {
  const { rows } = await db.q('SELECT class AS cls FROM invite_join_events WHERE guild_id=$1 AND inviter_id=$2', [gid, uid]);
  return ic.breakdown(rows, await bonusFor(gid, uid));
}

async function statsFor(gid, uid) {
  const { rows: [r] } = await db.q('SELECT COUNT(*)::int AS total, COUNT(left_at)::int AS left FROM invite_joins WHERE guild_id=$1 AND inviter_id=$2', [gid, uid]);
  return { total: r?.total || 0, left: r?.left || 0, active: (r?.total || 0) - (r?.left || 0) };
}

async function rewards(guild, c) {
  const list = (c.rewards || []).filter((r) => Number(r.invites) > 0 && r.role);
  if (!list.length) return;
  for (const rw of list) {
    const role = guild.roles.cache.get(rw.role);
    const prob = roleProblem(guild, role);
    if (prob) { await notifyOwner(guild, 'مكافآت الدعوات: ' + prob); continue; }
    const { rows } = await db.q(`SELECT inviter_id FROM invite_joins WHERE guild_id=$1 AND inviter_id IS NOT NULL AND left_at IS NULL GROUP BY inviter_id HAVING COUNT(*) >= $2
      AND NOT EXISTS (SELECT 1 FROM invite_rewards_given g WHERE g.guild_id=$1 AND g.user_id=invite_joins.inviter_id AND g.role_id=$3) LIMIT 25`, [guild.id, Number(rw.invites), role.id]);
    for (const r of rows) {
      const m = await guild.members.fetch(r.inviter_id).catch(() => null);
      await db.q('INSERT INTO invite_rewards_given(guild_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, r.inviter_id, role.id]);
      if (m) await m.roles.add(role, `M̷e̷G̷z̷: ${rw.invites} دعوة`).catch(() => {});
    }
  }
}

async function sweepGuild(guild) {
  const c = await active(guild); if (!c) return;
  await init();
  if (!cache.has(guild.id)) await snapshot(guild);
  await rewards(guild, c);
}

// ---------- الأوامر ----------
async function inviteInfo(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('تتبع الدعوات مش مفعّل في السيرفر ده.')], flags: EPH });
  await init();
  const u = i.options.getUser('العضو') || i.user;
  const b = await breakdownFor(i.guild.id, u.id);
  const text = [
    `**دعوات <@${u.id}>**`,
    `✅ حقيقية (ولسه في السيرفر): **${b.regular}**`,
    `🚪 خرجوا: **${b.left}**`,
    `🎭 وهمية (fake): **${b.fake}**`,
    `🎁 بونص من الإدارة: **${b.bonus}**`,
    `📊 الإجمالي المسجل: **${b.total}**`,
  ].join('\n');
  return i.reply({ embeds: [embed(text, '📨 الدعوات')], flags: EPH, allowedMentions: { parse: [] } });
}

async function board(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('تتبع الدعوات مش مفعّل في السيرفر ده.')], flags: EPH });
  await init();
  // الحقيقي بس: regular ولسه موجود (left_at فاضي في آخر تصنيف للواقعة)
  const { rows } = await db.q(
    `SELECT inviter_id, COUNT(*)::int AS real FROM invite_join_events
     WHERE guild_id=$1 AND inviter_id IS NOT NULL AND class='regular' AND left_at IS NULL
     GROUP BY inviter_id ORDER BY real DESC LIMIT 10`, [i.guild.id]);
  if (!rows.length) return i.reply({ embeds: [embed('لسه مفيش دعوات حقيقية متسجلة.', '🏆 أكتر المدعوين')], flags: EPH });
  return i.reply({ embeds: [embed(rows.map((r, n) => `**${n + 1}.** <@${r.inviter_id}> · ${r.real} دعوة حقيقية`).join('\n'), '🏆 أكتر الناس جابت أعضاء (حقيقي بس)')], allowedMentions: { parse: [] } });
}

// /inviter — مين دعا العضو ده؟
async function inviterOf(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('تتبع الدعوات مش مفعّل في السيرفر ده.')], flags: EPH });
  await init();
  const u = i.options.getUser('العضو', true);
  const { rows: [r] } = await db.q(
    'SELECT inviter_id, code, class, joined_at FROM invite_join_events WHERE guild_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 1',
    [i.guild.id, u.id]);
  if (!r) return i.reply({ embeds: [embed(`معنديش سجل دخول لـ <@${u.id}> (ممكن يكون دخل قبل تفعيل التتبع).`, '📨 مين دعاه؟')], flags: EPH, allowedMentions: { parse: [] } });
  const when = new Date(r.joined_at).toLocaleString('ar-EG');
  const text = r.inviter_id
    ? `<@${u.id}> دخل بدعوة من <@${r.inviter_id}>${r.code ? ` (كود \`${r.code}\`)` : ''} بتاريخ ${when}.\nالتصنيف: **${r.class || 'regular'}**`
    : `<@${u.id}> دخل بتاريخ ${when} بس الداعي مش معروف (دعوة فانيتي/قديمة أو البوت مكانش قادر يقرا الدعوات وقتها).`;
  return i.reply({ embeds: [embed(text, '📨 مين دعاه؟')], flags: EPH, allowedMentions: { parse: [] } });
}

// /invitecontest start|end|status
async function contest(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('تتبع الدعوات مش مفعّل في السيرفر ده.')], flags: EPH });
  if (!i.memberPermissions?.has(P.ManageGuild)) return i.reply({ embeds: [err('الأمر ده للإدارة بس (Manage Server).')], flags: EPH });
  await init();
  const sub = i.options.getSubcommand();
  const { rows: [open] } = await db.q(
    "SELECT * FROM invite_contests WHERE guild_id=$1 AND status='active' ORDER BY id DESC LIMIT 1", [i.guild.id]);
  if (sub === 'status') {
    if (!open) return i.reply({ embeds: [embed('مفيش مسابقة دعوات شغالة دلوقتي.', '🏁 مسابقات الدعوات')], flags: EPH });
    const since = new Date(open.starts_at).toLocaleString('ar-EG');
    return i.reply({ embeds: [embed(`في مسابقة شغالة من **${since}** في <#${open.channel_id}>. العد بيتحسب من الدعوات الحقيقية بس.`, '🏁 مسابقات الدعوات')], flags: EPH });
  }
  if (sub === 'start') {
    if (open) return i.reply({ embeds: [err('في مسابقة شغالة بالفعل. انهيها الأول بـ `/invitecontest end`.')], flags: EPH });
    const ch = i.options.getChannel('الروم') || i.channel;
    const { rows: [row] } = await db.q(
      'INSERT INTO invite_contests(guild_id,channel_id,created_by) VALUES($1,$2,$3) RETURNING *',
      [i.guild.id, ch.id, i.user.id]);
    await ch.send({ embeds: [embed('🏁 **بدأت مسابقة الدعوات!**\nادعوا أعضاء حقيقيين للسيرفر — الدعوات الوهمية والحسابات الجديدة واللي بيخرجوا بسرعة مش بتتحسب. الفائز هيتعلن هنا لما الإدارة تنهي المسابقة.', '🏁 مسابقة دعوات')], allowedMentions: { parse: [] } }).catch(() => {});
    return i.reply({ embeds: [embed(`بدأت المسابقة (رقم ${row.id}) والإعلان نزل في <#${ch.id}>.`, '🏁 مسابقة دعوات')], flags: EPH });
  }
  // end
  if (!open) return i.reply({ embeds: [err('مفيش مسابقة شغالة عشان تنهيها.')], flags: EPH });
  const { rows: evs } = await db.q(
    'SELECT inviter_id, class, joined_at, left_at FROM invite_join_events WHERE guild_id=$1 AND joined_at >= $2',
    [i.guild.id, open.starts_at]);
  const ranked = ic.countContest(
    evs.map((e) => ({ inviterId: e.inviter_id, cls: e.class, joinedAt: new Date(e.joined_at).getTime(), leftAt: e.left_at ? new Date(e.left_at).getTime() : null })),
    new Date(open.starts_at).getTime(), Date.now());
  const winner = ranked[0] || null;
  await db.q('UPDATE invite_contests SET status=$2, ends_at=NOW(), winner_id=$3, winner_count=$4 WHERE id=$1',
    [open.id, 'ended', winner?.inviterId || null, winner?.count || 0]);
  const lines = ranked.slice(0, 10).map((r, n) => `**${n + 1}.** <@${r.inviterId}> · ${r.count}`);
  const text = winner
    ? `🏁 **انتهت مسابقة الدعوات!**\n🥇 الفائز: <@${winner.inviterId}> بـ **${winner.count}** دعوة حقيقية. مبروك! 🎉\n\n${lines.join('\n')}`
    : '🏁 **انتهت مسابقة الدعوات** — مفيش دعوات حقيقية اتسجلت في فترة المسابقة.';
  const ch = i.guild.channels.cache.get(open.channel_id);
  if (ch?.isTextBased()) await ch.send({ embeds: [embed(text, '🏁 نتيجة مسابقة الدعوات')], allowedMentions: { parse: [] } }).catch(() => {});
  return i.reply({ embeds: [embed(winner ? `اتنهت المسابقة والفائز <@${winner.inviterId}> (${winner.count} دعوة حقيقية). الإعلان نزل في <#${open.channel_id}>.` : 'اتنهت المسابقة من غير فائز (مفيش دعوات حقيقية).', '🏁 مسابقة دعوات')], flags: EPH, allowedMentions: { parse: [] } });
}

// /invites-export — CSV بتفصيلة كل داعي (للإدارة)
async function exportCsv(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('تتبع الدعوات مش مفعّل في السيرفر ده.')], flags: EPH });
  if (!i.memberPermissions?.has(P.ManageGuild)) return i.reply({ embeds: [err('الأمر ده للإدارة بس (Manage Server).')], flags: EPH });
  await init();
  const { rows } = await db.q(
    `SELECT inviter_id,
       COUNT(*) FILTER (WHERE class='regular' AND left_at IS NULL)::int AS regular,
       COUNT(*) FILTER (WHERE class='left')::int AS left_count,
       COUNT(*) FILTER (WHERE class='fake')::int AS fake,
       COUNT(*)::int AS total
     FROM invite_join_events WHERE guild_id=$1 AND inviter_id IS NOT NULL
     GROUP BY inviter_id ORDER BY regular DESC LIMIT 1000`, [i.guild.id]);
  const bonusRows = await db.q('SELECT user_id, COALESCE(SUM(amount),0)::int AS b FROM invite_bonus WHERE guild_id=$1 GROUP BY user_id', [i.guild.id]);
  const bonusMap = new Map(bonusRows.rows.map((r) => [r.user_id, r.b]));
  const csv = ic.toCsv(
    ['inviter_id', 'regular', 'left', 'fake', 'bonus', 'total'],
    rows.map((r) => [r.inviter_id, r.regular, r.left_count, r.fake, bonusMap.get(r.inviter_id) || 0, r.total]));
  const file = new AttachmentBuilder(Buffer.from(csv, 'utf8'), { name: `invites-${i.guild.id}.csv` });
  return i.reply({ content: `📄 تصدير دعوات السيرفر (${rows.length} داعي).`, files: [file], flags: EPH });
}

// /invites-bonus — بونص يدوي من الإدارة (مش أتمتة مكافآت)
async function bonusCmd(i) {
  const c = await active(i.guild);
  if (!c) return i.reply({ embeds: [err('تتبع الدعوات مش مفعّل في السيرفر ده.')], flags: EPH });
  if (!i.memberPermissions?.has(P.ManageGuild)) return i.reply({ embeds: [err('الأمر ده للإدارة بس (Manage Server).')], flags: EPH });
  await init();
  const u = i.options.getUser('العضو', true);
  const amount = i.options.getInteger('العدد', true);
  const reason = i.options.getString('السبب') || null;
  await db.q('INSERT INTO invite_bonus(guild_id,user_id,amount,reason,given_by) VALUES($1,$2,$3,$4,$5)',
    [i.guild.id, u.id, amount, reason, i.user.id]);
  const b = await breakdownFor(i.guild.id, u.id);
  return i.reply({ embeds: [embed(`اتسجل بونص **${amount > 0 ? '+' : ''}${amount}** لـ <@${u.id}>${reason ? ` (السبب: ${reason})` : ''}.\nإجمالي بونصه دلوقتي: **${b.bonus}** · دعواته الحقيقية: **${b.regular}**`, '🎁 بونص دعوات')], flags: EPH, allowedMentions: { parse: [] } });
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: (client) => {
    const run = async () => { for (const g of client.guilds.cache.values()) await sweepGuild(g).catch((e) => console.error('invitetracker sweep', e.message)); };
    setTimeout(run, 25000).unref(); setInterval(run, 2 * 60000).unref();
  } },
  { name: Events.InviteCreate, execute: (i) => { if (!i.guild) return; const m = cache.get(i.guild.id); m?.set(i.code, { uses: i.uses || 0, inviter: i.inviterId }); } },
  { name: Events.InviteDelete, execute: (i) => { if (i.guild) cache.get(i.guild.id)?.delete(i.code); } },
  { name: Events.GuildMemberAdd, execute: onJoin },
  { name: Events.GuildMemberRemove, execute: onLeave },
];
module.exports.sweepGuild = sweepGuild;
module.exports._test = { init, breakdownFor, statsFor, bonusFor, joinsInWindow };
module.exports.cmds = [
  { category: '📨 الدعوات', data: new B().setName('invites').setDescription('شوف تفصيلة الدعوات بتاعتك أو بتاعة عضو (حقيقي/خرج/وهمي/بونص)').setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('العضو').setDescription('العضو (الافتراضي إنت)')), execute: inviteInfo },
  { category: '📨 الدعوات', data: new B().setName('invite-leaderboard').setDescription('أكتر ناس جابت أعضاء حقيقيين للسيرفر').setContexts(InteractionContextType.Guild), execute: board },
  { category: '📨 الدعوات', data: new B().setName('inviter').setDescription('مين دعا العضو ده للسيرفر؟').setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('العضو').setDescription('العضو اللي عايز تعرف مين دعاه').setRequired(true)), execute: inviterOf },
  { category: '📨 الدعوات', data: new B().setName('invitecontest').setDescription('مسابقات الدعوات (للإدارة): بدء/إنهاء/حالة — العد بالحقيقي بس').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('start').setDescription('ابدأ مسابقة دعوات جديدة')
      .addChannelOption((o) => o.setName('الروم').setDescription('روم الإعلانات (الافتراضي: الروم الحالي)')))
    .addSubcommand((s) => s.setName('end').setDescription('انهي المسابقة الشغالة وأعلن الفائز'))
    .addSubcommand((s) => s.setName('status').setDescription('حالة المسابقة الشغالة')), execute: contest },
  { category: '📨 الدعوات', data: new B().setName('invites-export').setDescription('تصدير دعوات السيرفر CSV (للإدارة)').setContexts(InteractionContextType.Guild), execute: exportCsv },
  { category: '📨 الدعوات', data: new B().setName('invites-bonus').setDescription('ادّي/اخصم بونص دعوات يدوي لعضو (للإدارة)').setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('العضو').setDescription('العضو').setRequired(true))
    .addIntegerOption((o) => o.setName('العدد').setDescription('عدد نقاط البونص (سالب للخصم)').setRequired(true).setMinValue(-10000).setMaxValue(10000))
    .addStringOption((o) => o.setName('السبب').setDescription('سبب البونص (اختياري)').setMaxLength(200)), execute: bonusCmd },
];
