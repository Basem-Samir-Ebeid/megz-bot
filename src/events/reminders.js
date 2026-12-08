// تذكيرات (موسّعة — Wave 2): /remind add|list|cancel|edit|tz.
// جديد: تكرار (يومي/أسبوعي/كل N ساعة)، تواريخ مطلقة بتوقيت العضو، تذكير حد تاني/رتبة
// (بإعداد allow_remind_others)، وأزرار snooze (+10د/+1س/بكرة) على رسالة التذكير.
// توافق خلفي: نفس جدول reminders القديم — الأعمدة الجديدة بتتضاف بـ ALTER ... IF NOT EXISTS،
// والصفوف القديمة (recurrence فاضي) بتشتغل كتذكير مرة واحدة زي ما هي.
// مقفولة افتراضيًا (enabled=false).
const { Events, SlashCommandBuilder: B, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, ok, err, EPH, parseDuration } = require('../utils');
const { parseEventTime, DEFAULT_TZ } = require('../timeParse');
const plus = require('../remindersPlus');

const MAX_MS = 30 * 864e5, MIN_MS = 10 * 1000;
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS reminders (id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, user_id TEXT, text TEXT, due_at TIMESTAMPTZ, done BOOLEAN DEFAULT FALSE)');
      // أعمدة Wave 2 — آمنة على الجدول القديم
      await db.q('ALTER TABLE reminders ADD COLUMN IF NOT EXISTS recurrence TEXT');
      await db.q('ALTER TABLE reminders ADD COLUMN IF NOT EXISTS target_user_id TEXT');
      await db.q('ALTER TABLE reminders ADD COLUMN IF NOT EXISTS target_role_id TEXT');
      await db.q('ALTER TABLE reminders ADD COLUMN IF NOT EXISTS tz TEXT');
      await db.q('CREATE TABLE IF NOT EXISTS reminder_prefs (user_id TEXT PRIMARY KEY, tz TEXT)');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
async function active(gid) {
  const c = await cfg.get(gid, 'reminders');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'reminders').catch(() => true))) return null;
  return c;
}
async function userTz(uid, fallback) {
  const { rows } = await db.q('SELECT tz FROM reminder_prefs WHERE user_id=$1', [uid]).catch(() => ({ rows: [] }));
  return rows[0]?.tz || fallback || DEFAULT_TZ;
}
function snoozeRow(id) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`rmsnz:10m:${id}`).setLabel('+10 دقايق').setEmoji('⏰').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`rmsnz:1h:${id}`).setLabel('+ساعة').setEmoji('⏰').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`rmsnz:tomorrow:${id}`).setLabel('بكرة 9ص').setEmoji('🌅').setStyle(ButtonStyle.Secondary),
  );
}

async function command(i) {
  const c = await active(i.guild.id);
  if (!c) return i.reply({ embeds: [err('التذكيرات مش مفعّلة في السيرفر ده.')], flags: EPH });
  await init();
  const sub = i.options.getSubcommand();
  const maxPerUser = Math.max(1, Number(c.max_per_user) || 10);

  if (sub === 'tz') {
    const tz = i.options.getString('المنطقة', true).trim();
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { return i.reply({ embeds: [err('المنطقة الزمنية دي مش معروفة. مثال: Africa/Cairo أو Europe/London.')], flags: EPH }); }
    await db.q('INSERT INTO reminder_prefs(user_id,tz) VALUES($1,$2) ON CONFLICT (user_id) DO UPDATE SET tz=EXCLUDED.tz', [i.user.id, tz]);
    return i.reply({ embeds: [ok(`بقى توقيتك الافتراضي: ${tz}`)], flags: EPH });
  }

  if (sub === 'list') {
    const { rows } = await db.q('SELECT id, text, due_at, recurrence, target_user_id, target_role_id FROM reminders WHERE guild_id=$1 AND user_id=$2 AND done=FALSE ORDER BY due_at LIMIT 15', [i.guild.id, i.user.id]);
    if (!rows.length) return i.reply({ embeds: [embed('مفيش تذكيرات عندك.')], flags: EPH });
    const line = (r) => {
      const who = r.target_role_id ? ` · لـ <@&${r.target_role_id}>` : r.target_user_id && r.target_user_id !== i.user.id ? ` · لـ <@${r.target_user_id}>` : '';
      const rec = r.recurrence ? ` · 🔁 ${plus.recurrenceLabel(r.recurrence)}` : '';
      return `**#${r.id}** <t:${Math.floor(new Date(r.due_at).getTime() / 1000)}:R> · ${String(r.text).slice(0, 100)}${who}${rec}`;
    };
    return i.reply({ embeds: [embed(rows.map(line).join('\n'), '⏰ تذكيراتك')], flags: EPH });
  }

  if (sub === 'cancel') {
    const id = i.options.getInteger('الرقم', true);
    const { rows } = await db.q('UPDATE reminders SET done=TRUE WHERE id=$1 AND guild_id=$2 AND user_id=$3 AND done=FALSE RETURNING id', [id, i.guild.id, i.user.id]);
    return i.reply({ embeds: [rows.length ? ok('اتلغى التذكير') : err('مفيش تذكير بالرقم ده عندك.')], flags: EPH });
  }

  if (sub === 'edit') {
    const id = i.options.getInteger('الرقم', true);
    const { rows: [r] } = await db.q('SELECT * FROM reminders WHERE id=$1 AND guild_id=$2 AND user_id=$3 AND done=FALSE', [id, i.guild.id, i.user.id]);
    if (!r) return i.reply({ embeds: [err('مفيش تذكير بالرقم ده عندك.')], flags: EPH });
    const newText = i.options.getString('النص');
    const whenRaw = i.options.getString('الوقت');
    const recRaw = i.options.getString('التكرار');
    const patch = {};
    if (newText) patch.text = newText.slice(0, 500);
    if (whenRaw) {
      const tz = await userTz(i.user.id, c.default_tz);
      const rel = parseDuration(whenRaw);
      const t = rel ? Date.now() + rel : parseEventTime(whenRaw, Date.now(), tz);
      if (!t || t < Date.now() + MIN_MS || t > Date.now() + MAX_MS) return i.reply({ embeds: [err('الوقت غلط أو بره النطاق (لحد 30 يوم).')], flags: EPH });
      patch.due_at = new Date(t);
    }
    if (recRaw !== null && recRaw !== undefined) patch.recurrence = recRaw === 'none' ? null : plus.parseRecurrence(recRaw);
    if (recRaw && recRaw !== 'none' && !patch.recurrence && !('recurrence' in patch)) return i.reply({ embeds: [err('نوع التكرار غلط. اختار من القائمة.')], flags: EPH });
    if (!Object.keys(patch).length) return i.reply({ embeds: [err('مفيش حاجة تتعدّل — اكتب نص أو وقت أو تكرار جديد.')], flags: EPH });
    const sets = Object.keys(patch).map((k, n) => `${k}=$${n + 1}`).join(', ');
    await db.q(`UPDATE reminders SET ${sets} WHERE id=$${Object.keys(patch).length + 1}`, [...Object.values(patch), id]);
    return i.reply({ embeds: [ok(`اتعدّل التذكير #${id}`)], flags: EPH });
  }

  // add
  const targetUser = i.options.getUser('لعضو');
  const targetRole = i.options.getRole('لرتبة');
  if ((targetUser || targetRole) && !c.allow_remind_others && targetUser?.id !== i.user.id) {
    return i.reply({ embeds: [err('تذكير حد تاني مقفول في السيرفر ده (إعداد الإدارة).')], flags: EPH });
  }
  const tz = await userTz(i.user.id, c.default_tz);
  const whenRaw = i.options.getString('بعد') || i.options.getString('في');
  if (!whenRaw) return i.reply({ embeds: [err('اكتب «بعد» (30m / 2h) أو «في» (غدًا 8م / 2026-12-10 20:00).')], flags: EPH });
  const rel = parseDuration(whenRaw);
  const dueMs = rel ? Date.now() + rel : parseEventTime(whenRaw, Date.now(), tz);
  if (!dueMs || dueMs < Date.now() + MIN_MS || dueMs > Date.now() + MAX_MS) {
    return i.reply({ embeds: [err('الوقت غلط. اكتب زي: 30m أو 2h أو غدًا 8م أو 2026-12-10 20:00 (من 10 ثواني لحد 30 يوم).')], flags: EPH });
  }
  const recurrence = plus.parseRecurrence(i.options.getString('التكرار'));
  if (i.options.getString('التكرار') && !recurrence) return i.reply({ embeds: [err('نوع التكرار غلط. اختار من القائمة.')], flags: EPH });
  const { rows: [n] } = await db.q('SELECT COUNT(*)::int AS n FROM reminders WHERE guild_id=$1 AND user_id=$2 AND done=FALSE', [i.guild.id, i.user.id]);
  if (n.n >= maxPerUser) return i.reply({ embeds: [err(`وصلت للحد الأقصى (${maxPerUser} تذكيرات).`)], flags: EPH });
  const text = i.options.getString('التذكير', true).slice(0, 500);
  const { rows: [r] } = await db.q(
    `INSERT INTO reminders(guild_id,channel_id,user_id,text,due_at,recurrence,target_user_id,target_role_id,tz)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [i.guild.id, i.channelId, i.user.id, text, new Date(dueMs), recurrence, targetUser?.id || null, targetRole?.id || null, tz]);
  const recNote = recurrence ? ` (🔁 ${plus.recurrenceLabel(recurrence)})` : '';
  return i.reply({ embeds: [ok(`تمام، هفكّر${targetUser && targetUser.id !== i.user.id ? ` <@${targetUser.id}>` : targetRole ? ' الرتبة' : 'ك'} <t:${Math.floor(dueMs / 1000)}:R> (رقم #${r.id})${recNote}.`)], flags: EPH });
}

async function deliver(client, nowMs = Date.now()) {
  await init();
  const { rows } = await db.q('SELECT * FROM reminders WHERE done=FALSE AND due_at <= NOW() ORDER BY due_at LIMIT 25');
  for (const r of rows) {
    // المطالبة الذرّية: مرة واحدة بنقفلها، ومتكررة بنرحّلها للمرة الجاية (دي نفسها هي القفل)
    let claimed = false;
    if (r.recurrence) {
      const next = plus.nextFire(new Date(r.due_at).getTime(), r.recurrence, nowMs);
      if (next) {
        const { rows: got } = await db.q('UPDATE reminders SET due_at=$2 WHERE id=$1 AND due_at<=$3 RETURNING id',
          [r.id, new Date(next), new Date(nowMs)]);
        claimed = !!got.length;
      }
    }
    if (!claimed) {
      const { rows: got } = await db.q('UPDATE reminders SET done=TRUE WHERE id=$1 AND done=FALSE RETURNING id', [r.id]);
      if (!got.length) continue;
    }
    if (!(await active(r.guild_id).catch(() => null))) continue; // الخدمة اتقفلت: بنلغي/نرحّل من غير إرسال
    const targetId = r.target_user_id || r.user_id;
    const e = embed(`${String(r.text).slice(0, 1500)}${r.target_user_id && r.target_user_id !== r.user_id ? `\n\n— تذكير من <@${r.user_id}>` : ''}`, '⏰ تذكير');
    const payload = { embeds: [e], components: [snoozeRow(r.id)] };
    const u = await client.users.fetch(targetId).catch(() => null);
    const dm = u ? await u.send(payload).then(() => true).catch(() => false) : false;
    if (!dm) {
      const ch = client.channels.cache.get(r.channel_id);
      const mention = r.target_role_id ? `<@&${r.target_role_id}>` : `<@${targetId}>`;
      await ch?.send?.({ content: mention, embeds: [e], components: [snoozeRow(r.id)], allowedMentions: { users: [targetId], roles: r.target_role_id ? [r.target_role_id] : [] } }).catch(() => {});
    }
  }
}

// ===== أزرار snooze: rmsnz:<10m|1h|tomorrow>:<id> =====
async function snoozeButton(i) {
  await init();
  const [, kind, idRaw] = i.customId.split(':');
  const id = Number(idRaw);
  const { rows: [r] } = await db.q('SELECT * FROM reminders WHERE id=$1', [id]);
  if (!r) return i.reply({ embeds: [err('التذكير ده مش موجود.')], flags: EPH });
  const targetId = r.target_user_id || r.user_id;
  if (i.user.id !== targetId && i.user.id !== r.user_id) return i.reply({ embeds: [err('الـ snooze لصاحب التذكير بس.')], flags: EPH });
  const due = plus.snoozeDue(kind, Date.now(), r.tz || DEFAULT_TZ);
  if (!due) return i.reply({ embeds: [err('اختيار غلط.')], flags: EPH });
  // الـ snooze بيعمل صف جديد مرة واحدة (الأصلي ممكن يكون اتقفل/اترحّل كمتكرر)
  const { rows: [n] } = await db.q(
    `INSERT INTO reminders(guild_id,channel_id,user_id,text,due_at,target_user_id,target_role_id,tz)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [r.guild_id, r.channel_id, r.user_id, r.text, new Date(due), r.target_user_id, r.target_role_id, r.tz]);
  await i.update({ components: [] }).catch(() => {});
  return i.followUp({ embeds: [ok(`تمام، هفكّرك تاني <t:${Math.floor(due / 1000)}:R> (تذكير جديد #${n.id}).`)], flags: EPH });
}

module.exports = [{ name: Events.ClientReady, once: true, execute: (client) => { setInterval(() => deliver(client).catch((e) => console.error('reminders', e.message)), 20000).unref(); } }];
module.exports.deliver = deliver;
module.exports.init = init;
module.exports.buttons = { rmsnz: snoozeButton };
module.exports.cmds = [{
  category: '⏰ التذكيرات',
  data: new B().setName('remind').setDescription('ذكّرني بحاجة').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('add').setDescription('اعمل تذكير')
      .addStringOption((o) => o.setName('التذكير').setDescription('أفكرك بإيه').setRequired(true).setMaxLength(500))
      .addStringOption((o) => o.setName('بعد').setDescription('بعد قد إيه: 30m أو 2h أو 1d')
        )
      .addStringOption((o) => o.setName('في').setDescription('في وقت مطلق: غدًا 8م أو 2026-12-10 20:00'))
      .addStringOption((o) => o.setName('التكرار').setDescription('يتكرر؟').addChoices(
        { name: 'يوميًا', value: 'daily' }, { name: 'أسبوعيًا', value: 'weekly' },
        { name: 'كل ساعة', value: 'every:1h' }, { name: 'كل 6 ساعات', value: 'every:6h' }, { name: 'كل 12 ساعة', value: 'every:12h' }))
      .addUserOption((o) => o.setName('لعضو').setDescription('فكّر عضو تاني (لو الإدارة مفعّلاه)'))
      .addRoleOption((o) => o.setName('لرتبة').setDescription('فكّر رتبة (لو الإدارة مفعّلاه)')))
    .addSubcommand((s) => s.setName('list').setDescription('تذكيراتك'))
    .addSubcommand((s) => s.setName('cancel').setDescription('الغي تذكير').addIntegerOption((o) => o.setName('الرقم').setDescription('رقم التذكير').setRequired(true)))
    .addSubcommand((s) => s.setName('edit').setDescription('عدّل تذكير')
      .addIntegerOption((o) => o.setName('الرقم').setDescription('رقم التذكير').setRequired(true))
      .addStringOption((o) => o.setName('النص').setDescription('النص الجديد').setMaxLength(500))
      .addStringOption((o) => o.setName('الوقت').setDescription('وقت جديد: 2h أو غدًا 8م أو 2026-12-10 20:00'))
      .addStringOption((o) => o.setName('التكرار').setDescription('تكرار جديد').addChoices(
        { name: 'من غير تكرار', value: 'none' }, { name: 'يوميًا', value: 'daily' }, { name: 'أسبوعيًا', value: 'weekly' },
        { name: 'كل ساعة', value: 'every:1h' }, { name: 'كل 6 ساعات', value: 'every:6h' }, { name: 'كل 12 ساعة', value: 'every:12h' })))
    .addSubcommand((s) => s.setName('tz').setDescription('ظبط منطقتك الزمنية')
      .addStringOption((o) => o.setName('المنطقة').setDescription('زي Africa/Cairo').setRequired(true))),
  execute: command,
}];
