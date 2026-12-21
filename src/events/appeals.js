// استئناف الحظر: لما عضو يتحظر البوت بيبعتله رسالة في الخاص فيها زرار "طلب استئناف".
// الزرار بيشتغل من الخاص من غير سيرفر مشترك. الطلب بيوصل لروم الإدارة وبيتقبل أو بيترفض بزرار.
// مقفول افتراضيًا (enabled=false). Ban appeals | works from DM with no shared server.
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits: P, AuditLogEvent } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');

const EPH = 64;
const RED = 0xed4245, GREEN = 0x23a559, AMBER = 0xf0b232, GREY = 0x80848e;
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS appeal_cases (guild_id TEXT, case_no INTEGER, user_id TEXT NOT NULL, reason TEXT, banned_by TEXT, banned_at TIMESTAMPTZ DEFAULT now(),
        dm_channel_id TEXT, dm_message_id TEXT, status TEXT DEFAULT 'banned', next_allowed TIMESTAMPTZ, PRIMARY KEY (guild_id, case_no))`);
      await db.q(`CREATE TABLE IF NOT EXISTS appeals (id SERIAL PRIMARY KEY, guild_id TEXT, case_no INTEGER, user_id TEXT, answers JSONB, staff_chan_id TEXT, staff_msg_id TEXT,
        status TEXT DEFAULT 'pending', decided_by TEXT, decision_note TEXT, created_at TIMESTAMPTZ DEFAULT now())`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const clip = (s, n) => String(s || '').slice(0, n);
const ts = (d, f = 'D') => `<t:${Math.floor(new Date(d).getTime() / 1000)}:${f}>`;
const yrs = (ms) => { const d = Math.floor(ms / 864e5); return d >= 365 ? `${(d / 365).toFixed(1)} سنة / yrs` : `${d} يوم / days`; };
async function conf(gid) {
  const c = await cfg.get(gid, 'appeals');
  if (!c.enabled || !c.channel) return null;
  if (!(await access.ok(gid, 'appeals').catch(() => true))) return null;
  return c;
}
const dayN = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
const btn = (id, label, style, dis = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(dis);
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const decisionRow = (aid, dis = false) => row(
  btn('aplD:acc:' + aid, 'قبول وفك الحظر | Accept', ButtonStyle.Success, dis),
  btn('aplD:rej:' + aid, 'رفض | Reject', ButtonStyle.Danger, dis),
  btn('aplD:rjr:' + aid, 'رفض مع سبب | Reject + reason', ButtonStyle.Secondary, dis));

// ---------- رسالة الحظر ----------
async function onBan(ban) {
  try {
    if (ban.user?.bot) return;
    const g = ban.guild; const c = await conf(g.id); if (!c) return;
    await init();
    let reason = ban.reason; let by = null;
    if (reason == null) { const f = await ban.fetch().catch(() => null); reason = f?.reason ?? null; }
    if (/tempban/i.test(reason || '')) return; // الحظر المؤقت بيتفك لوحده
    const m = /^(.+?#?\d*) \| (.*)$/s.exec(reason || ''); if (m) { by = m[1]; reason = m[2]; }
    if (!by) { const l = await g.fetchAuditLogs({ type: AuditLogEvent.MemberBanAdd, limit: 5 }).catch(() => null); const e = l?.entries.find((x) => x.target?.id === ban.user.id); if (e) by = e.executor?.username || null; }
    const r = await db.q('INSERT INTO appeal_cases (guild_id, case_no, user_id, reason, banned_by) SELECT $1, COALESCE(MAX(case_no),0)+1, $2, $3, $4 FROM appeal_cases WHERE guild_id=$1 RETURNING case_no, banned_at', [g.id, ban.user.id, clip(reason, 500) || null, by]);
    const cs = r.rows[0]; const wait = dayN(c.wait_days, 7);
    const avail = new Date(new Date(cs.banned_at).getTime() + wait * 864e5);
    const embed = {
      title: `تم حظرك من ${g.name} | You were banned from ${g.name}`,
      description: (clip(c.intro, 600) || 'لو شايف إن الحظر ده كان بالغلط تقدر تقدّم طلب استئناف من الزرار تحت. الطلب بيوصل للإدارة وهتعرف الرد هنا.') + '\nIf you think this was a mistake, press the button below to appeal. The staff will review it and you will get the answer here.',
      color: RED,
      fields: [
        { name: 'السبب | Reason', value: clip(reason, 300) || 'مفيش سبب / No reason given', inline: true },
        { name: 'رقم الحالة | Case', value: '#' + cs.case_no, inline: true },
        { name: 'تاريخ الحظر | Date', value: ts(cs.banned_at), inline: true },
        { name: 'الاستئناف متاح بعد | Appeal opens', value: wait > 0 ? `${ts(avail, 'D')} (${wait} يوم / days)` : 'دلوقتي / Now', inline: false },
      ],
      footer: { text: `${g.name} · الزرار شغال حتى لو البوت أوفلاين عندك / The button works even if the bot looks offline` },
    };
    const comps = [row(btn(`aplO:${g.id}:${cs.case_no}`, 'طلب استئناف | Appeal', ButtonStyle.Primary), ...(c.rules_url && /^https?:\/\//.test(c.rules_url) ? [new ButtonBuilder().setLabel('قواعد السيرفر | Rules').setStyle(ButtonStyle.Link).setURL(c.rules_url)] : []))];
    const msg = await ban.user.send({ embeds: [embed], components: comps }).catch(() => null);
    if (msg) await db.q('UPDATE appeal_cases SET dm_channel_id=$3, dm_message_id=$4 WHERE guild_id=$1 AND case_no=$2', [g.id, cs.case_no, msg.channelId, msg.id]);
    else {
      const ch = await g.channels.fetch(c.channel).catch(() => null);
      if (ch) await ch.send({ content: `⚠️ مقدرتش أبعت رسالة الحظر لـ <@${ban.user.id}> (الخاص مقفول). مفيش طريقة استئناف ليه. | Could not DM ${ban.user.username} (DMs closed). Case #${cs.case_no}`, allowedMentions: { parse: [] } }).catch(() => {});
    }
  } catch (e) { console.error('[appeals] ban', e.message); }
}

// ---------- التفاعلات ----------
const finalState = { accepted: 'قبول | Accepted', rejected: 'رفض | Rejected', expired: 'انتهى بدون قرار | Expired' };

async function openForm(i, gid, caseNo) {
  await init();
  const cs = (await db.q('SELECT * FROM appeal_cases WHERE guild_id=$1 AND case_no=$2', [gid, caseNo])).rows[0];
  if (!cs || cs.user_id !== i.user.id) return i.reply({ content: 'مش لاقي الحالة دي. | Case not found.', flags: EPH });
  const c = await conf(gid);
  if (!c) return i.reply({ content: 'الاستئناف مقفول دلوقتي. | Appeals are closed right now.', flags: EPH });
  if (cs.status === 'pending') return i.reply({ content: 'طلبك قيد المراجعة بالفعل. | Your appeal is already under review.', flags: EPH });
  if (cs.status === 'accepted') return i.reply({ content: 'اتقبل استئنافك قبل كده. | Already accepted.', flags: EPH });
  const wait = dayN(c.wait_days, 7); const first = new Date(new Date(cs.banned_at).getTime() + wait * 864e5);
  const next = cs.next_allowed && new Date(cs.next_allowed) > first ? new Date(cs.next_allowed) : first;
  if (next > new Date()) return i.reply({ content: `تقدر تقدّم الاستئناف بعد ${ts(next, 'F')} (${ts(next, 'R')}).\nYou can appeal after ${ts(next, 'F')}.`, flags: EPH });
  const T = (id, label, style, req, ph) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(req).setMaxLength(style === TextInputStyle.Short ? 200 : 900).setPlaceholder(ph));
  const m = new ModalBuilder().setCustomId(`aplM:${gid}:${caseNo}`).setTitle(`استئناف الحظر #${caseNo}`).addComponents(
    T('why', 'ليه اتحظرت من وجهة نظرك؟ | What happened?', TextInputStyle.Paragraph, true, 'اكتب اللي حصل... / Tell us what happened...'),
    T('plan', 'ليه نفك الحظر؟ | Why unban you?', TextInputStyle.Paragraph, true, '...'),
    T('extra', 'أي حاجة تانية (اختياري) | Anything else', TextInputStyle.Short, false, 'https://...'));
  return i.showModal(m);
}

async function submitForm(i, gid, caseNo) {
  await init();
  const cs = (await db.q('SELECT * FROM appeal_cases WHERE guild_id=$1 AND case_no=$2', [gid, caseNo])).rows[0];
  const c = await conf(gid);
  if (!cs || cs.user_id !== i.user.id || !c) return i.reply({ content: 'مقدرتش أستلم الطلب. | Could not submit.', flags: EPH });
  if (cs.status === 'pending') return i.reply({ content: 'طلبك قيد المراجعة بالفعل. | Already pending.', flags: EPH });
  const g = i.client.guilds.cache.get(gid); const ch = g && await g.channels.fetch(c.channel).catch(() => null);
  if (!ch) return i.reply({ content: 'الإدارة مش مستقبلة طلبات دلوقتي. | Staff channel unavailable.', flags: EPH });
  const ans = { why: clip(i.fields.getTextInputValue('why'), 900), plan: clip(i.fields.getTextInputValue('plan'), 900), extra: clip(i.fields.getTextInputValue('extra'), 200) };
  const prev = (await db.q("SELECT COUNT(*)::int AS n FROM appeal_cases WHERE guild_id=$1 AND user_id=$2 AND case_no<>$3", [gid, i.user.id, caseNo])).rows[0].n;
  const ap = (await db.q('INSERT INTO appeals (guild_id, case_no, user_id, answers) VALUES ($1,$2,$3,$4) RETURNING id', [gid, caseNo, i.user.id, JSON.stringify(ans)])).rows[0];
  await db.q("UPDATE appeal_cases SET status='pending' WHERE guild_id=$1 AND case_no=$2", [gid, caseNo]);
  const embed = {
    title: `طلب استئناف #A-${ap.id}`, color: AMBER,
    fields: [
      { name: 'العضو', value: `<@${i.user.id}> (${i.user.username})\nID ${i.user.id}`, inline: true },
      { name: 'عمر الحساب', value: yrs(Date.now() - i.user.createdTimestamp), inline: true },
      { name: 'حظر سابق', value: prev ? String(prev) : 'لا يوجد', inline: true },
      { name: 'سبب الحظر (#' + caseNo + ')', value: clip(cs.reason, 300) || 'مفيش سبب' + (cs.banned_by ? ` · حظره: ${cs.banned_by}` : ''), inline: false },
      { name: 'ليه اتحظر برأيه', value: ans.why || '-', inline: false },
      { name: 'ليه نفك الحظر', value: ans.plan || '-', inline: false },
      ...(ans.extra ? [{ name: 'إضافي', value: ans.extra, inline: false }] : []),
    ],
    footer: { text: `مستني قرار الإدارة · بيتقفل تلقائي بعد ${dayN(c.expire_days, 7)} أيام` }, timestamp: new Date().toISOString(),
  };
  const sm = await ch.send({ content: c.staff_role ? `<@&${c.staff_role}>` : undefined, embeds: [embed], components: [decisionRow(ap.id)], allowedMentions: { roles: c.staff_role ? [c.staff_role] : [], users: [] } });
  await db.q('UPDATE appeals SET staff_chan_id=$2, staff_msg_id=$3 WHERE id=$1', [ap.id, ch.id, sm.id]);
  const done = { embeds: [{ title: `وصل استئنافك | Appeal received`, description: `رقم الطلب #A-${ap.id}. هنرد عليك هنا.\nRequest #A-${ap.id}. You will get the answer here.`, color: AMBER }] };
  if (i.isFromMessage?.()) await i.update({ components: [row(btn('aplX', 'قيد المراجعة | Under review', ButtonStyle.Secondary, true))] }).catch(() => {});
  return i.isFromMessage?.() ? i.followUp({ ...done, flags: EPH }).catch(() => {}) : i.reply({ ...done, flags: EPH });
}

async function canDecide(i, c) {
  return i.member?.permissions?.has(P.BanMembers) || (c.staff_role && i.member?.roles?.cache?.has(c.staff_role));
}
async function inviteFor(g, c) {
  try {
    const chId = c.invite_channel || g.rulesChannelId || g.systemChannelId; const ch = chId && await g.channels.fetch(chId).catch(() => null);
    if (!ch || !ch.createInvite) return null;
    return (await ch.createInvite({ maxAge: 7 * 86400, maxUses: 1, unique: true, reason: 'ban appeal accepted' })).url;
  } catch { return null; }
}
async function decide(i, aid, kind, note) {
  await init();
  const ap = (await db.q('SELECT * FROM appeals WHERE id=$1', [aid])).rows[0];
  const c = ap && await cfg.get(ap.guild_id, 'appeals');
  if (!ap || !c) return i.reply({ content: 'الطلب مش موجود.', flags: EPH });
  if (!(await canDecide(i, c))) return i.reply({ content: 'للإدارة بس (صلاحية حظر الأعضاء Ban Members أو رتبة الطاقم).', flags: EPH });
  if (ap.status !== 'pending') return i.reply({ content: 'اتقرر في الطلب ده قبل كده.', flags: EPH });
  const g = i.guild; const user = await i.client.users.fetch(ap.user_id).catch(() => null);
  let dm; let state;
  if (kind === 'acc') {
    const ok = await g.members.unban(ap.user_id, `appeal A-${aid} accepted by ${i.user.tag}`).then(() => true).catch((e) => (/Unknown Ban/i.test(e.message) ? true : false));
    if (!ok) return i.reply({ content: 'مقدرتش أفك الحظر (صلاحية البوت؟).', flags: EPH });
    state = 'accepted';
    const url = await inviteFor(g, c);
    dm = { embeds: [{ title: 'تم قبول استئنافك | Appeal accepted', description: `فُك الحظر عنك في ${g.name}. أهلاً بيك تاني.\nYou have been unbanned from ${g.name}. Welcome back.${url ? `\n${url}` : ''}`, color: GREEN, footer: { text: `#A-${aid}` } }] };
  } else {
    state = 'rejected';
    const wait = dayN(c.reject_wait_days, 30);
    await db.q('UPDATE appeal_cases SET next_allowed=now() + ($3 || \' days\')::interval WHERE guild_id=$1 AND case_no=$2', [ap.guild_id, ap.case_no, String(wait)]);
    dm = { embeds: [{ title: 'تم رفض استئنافك | Appeal declined', description: (note ? `رد الإدارة: ${clip(note, 800)}\n` : '') + `تقدر تقدّم تاني بعد ${wait} يوم.\nYou can appeal again in ${wait} days.`, color: RED, footer: { text: `#A-${aid}` } }] };
  }
  await db.q('UPDATE appeals SET status=$2, decided_by=$3, decision_note=$4 WHERE id=$1', [aid, state, i.user.id, note || null]);
  if (kind === 'acc') await db.q("UPDATE appeal_cases SET status='accepted' WHERE guild_id=$1 AND case_no=$2", [ap.guild_id, ap.case_no]);
  else await db.q("UPDATE appeal_cases SET status='rejected' WHERE guild_id=$1 AND case_no=$2", [ap.guild_id, ap.case_no]);
  let sent = false;
  if (user) sent = !!(await user.send({ ...dm, ...(kind === 'rej' ? { components: [] } : {}) }).catch(() => null));
  const old = i.message?.embeds?.[0]?.toJSON?.() || {};
  const emb = { ...old, color: kind === 'acc' ? GREEN : RED, footer: { text: `${finalState[state]} · ${i.user.username}${note ? ` · ${clip(note, 100)}` : ''}${sent ? '' : ' · (الخاص مقفول، العضو مااتبلغش)'}` } };
  const payload = { embeds: [emb], components: [decisionRow(aid, true)] };
  return i.isModalSubmit() ? (i.isFromMessage?.() ? i.update(payload) : i.reply({ content: "done", flags: EPH })) : i.update(payload);
}

async function onInteraction(i) {
  try {
    const id = i.customId || ''; if (!id.startsWith('apl')) return;
    const p = id.split(':');
    if (i.isButton() && p[0] === 'aplO') return await openForm(i, p[1], Number(p[2]));
    if (i.isModalSubmit() && p[0] === 'aplM') return await submitForm(i, p[1], Number(p[2]));
    if (i.isButton() && p[0] === 'aplD') {
      if (p[1] === 'rjr') {
        const m = new ModalBuilder().setCustomId('aplR:' + p[2]).setTitle('سبب الرفض | Reason').addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('note').setLabel('رد الإدارة للعضو').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(800)));
        return await i.showModal(m);
      }
      return await decide(i, Number(p[2]), p[1], null);
    }
    if (i.isModalSubmit() && p[0] === 'aplR') return await decide(i, Number(p[1]), 'rej', i.fields.getTextInputValue('note'));
  } catch (e) {
    console.error('[appeals] interaction', e.message);
    if (!i.replied && !i.deferred) i.reply({ content: 'حصل خطأ. | Something went wrong.', flags: EPH }).catch(() => {});
  }
}

// قفل تلقائي للطلبات اللي محدش قرر فيها
async function sweep(client) {
  try {
    await init();
    const { rows } = await db.q("SELECT a.*, c.banned_at FROM appeals a JOIN appeal_cases c ON c.guild_id=a.guild_id AND c.case_no=a.case_no WHERE a.status='pending' AND a.created_at < now() - interval '3 days' LIMIT 50");
    for (const a of rows) {
      const c = await cfg.get(a.guild_id, 'appeals');
      if (Date.now() - new Date(a.created_at).getTime() < dayN(c.expire_days, 7) * 864e5) continue;
      await db.q("UPDATE appeals SET status='expired' WHERE id=$1 AND status='pending'", [a.id]);
      await db.q("UPDATE appeal_cases SET status='banned', next_allowed=now() WHERE guild_id=$1 AND case_no=$2", [a.guild_id, a.case_no]);
      const ch = await client.channels.fetch(a.staff_chan_id).catch(() => null);
      const msg = ch && await ch.messages.fetch(a.staff_msg_id).catch(() => null);
      if (msg) await msg.edit({ components: [decisionRow(a.id, true)], embeds: [{ ...(msg.embeds[0]?.toJSON() || {}), color: GREY, footer: { text: 'انتهى بدون قرار | Expired' } }] }).catch(() => {});
      const u = await client.users.fetch(a.user_id).catch(() => null);
      if (u) await u.send({ embeds: [{ title: 'انتهى طلبك بدون قرار | Appeal expired', description: 'تقدر تقدّم طلب جديد من نفس الرسالة. / You can submit a new appeal from the same message.', color: GREY, footer: { text: '#A-' + a.id } }] }).catch(() => {});
    }
  } catch (e) { console.error('[appeals] sweep', e.message); }
}


// قرار من الداشبورد (مراجعة الاستئنافات في صفحة «الأوامر الذكية»): نفس منطق أزرار الروم
// بس من غير interaction — المنفّذ بيتحقق منه هنا (Ban Members أو رتبة الإدارة) قبل أي تنفيذ.
async function decideExternal(client, { guildId, appealId, kind, note, actorId }) {
  await init();
  const ap = (await db.q('SELECT * FROM appeals WHERE id=$1 AND guild_id=$2', [appealId, guildId])).rows[0];
  if (!ap) throw new Error('الطلب مش موجود');
  if (ap.status !== 'pending') throw new Error('اتقرر في الطلب ده قبل كده');
  const c = await cfg.get(guildId, 'appeals');
  const g = client.guilds.cache.get(guildId);
  if (!g) throw new Error('البوت مش في السيرفر ده');
  const actor = await g.members.fetch(actorId).catch(() => null);
  const can = actor && (g.ownerId === actorId || actor.permissions.has(P.BanMembers)
    || (c.staff_role && actor.roles.cache.has(c.staff_role)));
  if (!can) throw new Error('المنفّذ معندوش صلاحية قرار الاستئناف (Ban Members أو رتبة الإدارة)');
  const user = await client.users.fetch(ap.user_id).catch(() => null);
  let state, dm;
  if (kind === 'acc') {
    const ok = await g.members.unban(ap.user_id, `appeal A-${appealId} accepted from dashboard by ${actor.user.tag}`)
      .then(() => true).catch((e) => (/Unknown Ban/i.test(e.message) ? true : false));
    if (!ok) throw new Error('مقدرتش أفك الحظر (صلاحية البوت؟)');
    state = 'accepted';
    const url = await inviteFor(g, c);
    dm = { embeds: [{ title: 'تم قبول استئنافك | Appeal accepted', description: `فُك الحظر عنك في ${g.name}. أهلاً بيك تاني.\nYou have been unbanned from ${g.name}. Welcome back.${url ? `\n${url}` : ''}`, color: GREEN, footer: { text: `#A-${appealId}` } }] };
  } else if (kind === 'rej') {
    state = 'rejected';
    const wait = dayN(c.reject_wait_days, 30);
    await db.q("UPDATE appeal_cases SET next_allowed=now() + ($3 || ' days')::interval WHERE guild_id=$1 AND case_no=$2", [guildId, ap.case_no, String(wait)]);
    dm = { embeds: [{ title: 'تم رفض استئنافك | Appeal declined', description: (note ? `رد الإدارة: ${clip(note, 800)}\n` : '') + `تقدر تقدّم تاني بعد ${wait} يوم.\nYou can appeal again in ${wait} days.`, color: RED, footer: { text: `#A-${appealId}` } }] };
  } else throw new Error('قرار غير معروف');
  await db.q('UPDATE appeals SET status=$2, decided_by=$3, decision_note=$4 WHERE id=$1', [appealId, state, actorId, note || null]);
  await db.q('UPDATE appeal_cases SET status=$3 WHERE guild_id=$1 AND case_no=$2', [guildId, ap.case_no, state]);
  let sent = false;
  if (user) sent = !!(await user.send(dm).catch(() => null));
  // حدّث رسالة روم الإدارة لو موجودة (أزرار مقفولة + حالة نهائية)
  if (ap.staff_chan_id && ap.staff_msg_id) {
    const ch = await g.channels.fetch(ap.staff_chan_id).catch(() => null);
    const msg = ch && await ch.messages.fetch(ap.staff_msg_id).catch(() => null);
    if (msg) await msg.edit({ components: [decisionRow(appealId, true)],
      embeds: [{ ...(msg.embeds[0]?.toJSON() || {}), color: kind === 'acc' ? GREEN : RED,
        footer: { text: `${finalState[state]} · ${actor.user.username} (من الداشبورد)${sent ? '' : ' · (الخاص مقفول)'}` } }] }).catch(() => {});
  }
  return `${state === 'accepted' ? 'اتقبل وفُك الحظر' : 'اترفض'} — طلب #A-${appealId}${sent ? ' والعضو اتبلّغ في الخاص' : ' (الخاص مقفول عند العضو)'}`;
}

module.exports = [
  { name: Events.GuildBanAdd, execute: onBan },
  { name: Events.InteractionCreate, execute: onInteraction },
  { name: Events.ClientReady, once: true, execute: (client) => { setInterval(() => sweep(client), 30 * 60000).unref(); setTimeout(() => sweep(client), 60000).unref(); } },
];
module.exports._t = { init, sweep };
module.exports.decideExternal = decideExternal;
