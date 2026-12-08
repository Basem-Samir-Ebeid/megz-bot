// محرك التصفية: جمع الرسائل المطابقة + مسحها (bulk للأحدث من 14 يوم،
// وفردي مُخنَّق للأقدم) + قواعد التطهير التلقائي المجدولة (auto-purge).
// الجداول بتتخلق lazily هنا (مش في db.js).
const db = require('./db');
const cfg = require('./config');
const { embed } = require('./utils');
const { log } = require('./log');
const { buildFilter, partitionByAge, categorize } = require('./purgeFilters');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v, dflt) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : dflt);

let readyP = null;
function ensureTables() {
  if (!readyP) {
    readyP = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS autopurge_rules (
        id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
        interval_hours INTEGER DEFAULT 24, max_age_hours INTEGER DEFAULT 168,
        keep_pinned BOOLEAN DEFAULT TRUE,
        last_run TIMESTAMPTZ, last_deleted INTEGER DEFAULT 0,
        created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (guild_id, channel_id)
      )`);
      await db.q('CREATE INDEX IF NOT EXISTS autopurge_rules_guild_idx ON autopurge_rules (guild_id)').catch(() => {});
    })().catch((e) => { readyP = null; throw e; });
  }
  return readyP;
}

// بيجيب رسائل الروم دفعة دفعة (الأحدث أولاً) لحد ما يجمع limit رسالة مطابقة
// أو يفحص scanCap رسالة أو الروم يخلص.
async function collect(channel, filter, limit, scanCap) {
  const matched = [];
  let scanned = 0, beforeId, exhausted = false;
  while (matched.length < limit && scanned < scanCap) {
    const want = Math.min(100, scanCap - scanned);
    const msgs = await channel.messages.fetch({ limit: want, ...(beforeId ? { before: beforeId } : {}) });
    if (!msgs || !msgs.size) { exhausted = true; break; }
    for (const m of msgs.values()) {
      scanned++;
      if (filter(m)) { matched.push(m); if (matched.length >= limit) break; }
    }
    beforeId = msgs.last()?.id;
    if (msgs.size < want) { exhausted = true; break; }
  }
  return { matched, scanned, exhausted };
}

async function deleteOne(m) {
  try { await m.delete(); return true; } catch { return false; }
}

// بيمسح الرسائل: bulk على دفعات 100 للأحدث من 14 يوم، والأقدم فردي بخنق
// لحد oldCap (الباقي بيترجع في skippedOld عشان يتبّلغ عنه، مش بيكراش).
async function remove(channel, messages, opts = {}) {
  const oldCap = num(opts.oldCap, 20);
  const throttleMs = num(opts.throttleMs, 350);
  const { bulk, old } = partitionByAge(messages);
  const deleted = [];
  let failed = 0, singleCount = 0;

  for (let s = 0; s < bulk.length; s += 100) {
    const chunk = bulk.slice(s, s + 100);
    if (chunk.length === 1) {
      // bulkDelete بيرفض رسالة واحدة
      if (await deleteOne(chunk[0])) { deleted.push(chunk[0]); singleCount++; } else failed++;
    } else {
      try {
        const res = await channel.bulkDelete(chunk, true);
        const gone = res && typeof res.size === 'number' ? [...res.values()] : chunk;
        deleted.push(...gone);
        failed += chunk.length - gone.length;
      } catch {
        // fallback: فردي مُخنَّق لنفس الدفعة
        for (const m of chunk) {
          if (await deleteOne(m)) { deleted.push(m); singleCount++; } else failed++;
          await sleep(Math.min(throttleMs, 250));
        }
      }
    }
    if (s + 100 < bulk.length) await sleep(500);
  }

  let skippedOld = 0;
  for (let k = 0; k < old.length; k++) {
    if (k >= oldCap) { skippedOld = old.length - k; break; }
    if (await deleteOne(old[k])) { deleted.push(old[k]); singleCount++; } else failed++;
    if (k < old.length - 1) await sleep(throttleMs);
  }

  return { deleted, total: deleted.length, singleCount, skippedOld, failed };
}

// ملخص حسب الفئة (الرسالة ممكن تتحسب في أكتر من فئة)
function summarize(deletedMsgs) {
  const byCategory = { links: 0, images: 0, embeds: 0, bots: 0 };
  for (const m of deletedMsgs) for (const c of categorize(m)) byCategory[c]++;
  return { total: deletedMsgs.length, byCategory };
}

const CAT_LABELS = { links: '🔗 روابط', images: '🖼️ صور/مرفقات', embeds: '🧩 إمبد', bots: '🤖 بوتات' };
function summaryLines(summary) {
  const parts = Object.entries(summary.byCategory)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${CAT_LABELS[k]}: ${n}`);
  return parts.length ? [`📊 حسب النوع — ${parts.join(' · ')}`] : [];
}

// ---------- قواعد التطهير التلقائي ----------

async function listRules(gid) {
  await ensureTables();
  const { rows } = await db.q('SELECT * FROM autopurge_rules WHERE guild_id=$1 ORDER BY id', [gid]);
  return rows;
}

async function addRule(gid, channelId, { intervalHours, maxAgeHours, keepPinned, createdBy }) {
  await ensureTables();
  const { rows } = await db.q(
    `INSERT INTO autopurge_rules(guild_id,channel_id,interval_hours,max_age_hours,keep_pinned,created_by)
     VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT (guild_id,channel_id) DO UPDATE SET interval_hours=EXCLUDED.interval_hours,
       max_age_hours=EXCLUDED.max_age_hours, keep_pinned=EXCLUDED.keep_pinned
     RETURNING *`,
    [gid, channelId, intervalHours, maxAgeHours, keepPinned, createdBy]);
  return rows[0];
}

async function removeRule(gid, id) {
  await ensureTables();
  const r = await db.q('DELETE FROM autopurge_rules WHERE guild_id=$1 AND id=$2', [gid, id]);
  return r.rowCount > 0;
}

// بينفّذ قاعدة واحدة: بيمسح الرسائل الأقدم من max_age_hours لحد سقف الأمان،
// بيحدّث last_run وبيسجّل في لوج الإشراف. manual=true للتشغيل اليدوي.
async function runRule(guild, rule, { manual = false, actorId = null } = {}) {
  const channel = guild.channels.cache.get(rule.channel_id)
    || await guild.channels.fetch(rule.channel_id).catch(() => null);
  if (!channel || typeof channel.messages?.fetch !== 'function') {
    await db.q('UPDATE autopurge_rules SET last_run=NOW() WHERE id=$1', [rule.id]).catch(() => {});
    return { ok: false, reason: 'no-channel', deleted: 0 };
  }
  const mc = await cfg.get(guild.id, 'moderation');
  const cap = num(mc.autopurge_max_per_run, 200); // سقف أمان لكل تشغيلة
  const filter = buildFilter({
    before: Date.now() - num(rule.max_age_hours, 168) * 36e5,
    keepPinned: rule.keep_pinned !== false,
  });
  const scanCap = Math.min(2000, Math.max(500, cap * 5));
  const { matched, scanned } = await collect(channel, filter, cap, scanCap);
  const res = matched.length
    ? await remove(channel, matched, { oldCap: cap })
    : { deleted: [], total: 0, singleCount: 0, skippedOld: 0, failed: 0 };
  await db.q('UPDATE autopurge_rules SET last_run=NOW(), last_deleted=$2 WHERE id=$1', [rule.id, res.total]).catch(() => {});
  const summary = summarize(res.deleted);
  log(guild, embed(
    `**الروم:** <#${rule.channel_id}>\n**اتمسح:** ${res.total} رسالة (أقدم من ${num(rule.max_age_hours, 168)} ساعة)\n`
    + `**اتفحص:** ${scanned} رسالة${manual && actorId ? `\n**بواسطة:** <@${actorId}> (تشغيل يدوي)` : ''}`
    + (res.skippedOld ? `\n⚠️ اتخطّى ${res.skippedOld} رسالة قديمة فوق حد المسح الفردي` : '')
    + (res.failed ? `\n⚠️ فشل حذف ${res.failed} رسالة` : '')
    + (summaryLines(summary).length ? `\n${summaryLines(summary).join('\n')}` : ''),
    `🧹 تطهير تلقائي · قاعدة #${rule.id}`), 'moderation',
    { actor: actorId, summary: `autopurge rule #${rule.id}: deleted ${res.total}` });
  return { ok: true, deleted: res.total, scanned, skippedOld: res.skippedOld, failed: res.failed };
}

// الكنسة الدورية (التوصيل في jobs.js — شوف snippets/moderation.md)
async function sweep(client) {
  await ensureTables();
  const { rows } = await db.q('SELECT * FROM autopurge_rules');
  for (const rule of rows) {
    try {
      const guild = client.guilds.cache.get(rule.guild_id);
      if (!guild) continue;
      const mc = await cfg.get(rule.guild_id, 'moderation');
      if (mc.autopurge_enabled === false) continue;
      const intervalMs = num(rule.interval_hours, 24) * 36e5;
      const last = rule.last_run ? new Date(rule.last_run).getTime() : 0;
      if (Date.now() - last < intervalMs) continue;
      await runRule(guild, rule);
    } catch (e) { console.error('[autopurge]', rule.id, e.message); }
  }
}

module.exports = { ensureTables, collect, remove, summarize, summaryLines, listRules, addRule, removeRule, runRule, sweep };
