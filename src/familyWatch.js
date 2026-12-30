// 👨‍👩‍👧 مراقبة عيلة البوتات من البوت الأساسي:
// - كل ساعة: تقرير حالة العيلة كلها (أونلاين/أوفلاين + آخر نبضة) لصاحب السيرفر DM + ويب هوك الأخطاء.
// - تنبيه أسرع: بوت عيلة أوفلاين أكتر من 15 دقيقة => تنبيه مرة واحدة، ورجوعه أونلاين => إشعار مرة.
// - أخطاء بوتات العيلة (error_log بمصدر bot:<id>) بتتforward للمالك باسم البوت، deduped من غير سبام.
const db = require('./db');
const botRole = require('./botRole');
const { BOT_VERSION } = require('./version');

const FAMILY_IDS = botRole.IDS.filter((i) => i !== 'main');
const OFFLINE_MS = 15 * 60 * 1000;
const REPORT_MS = 60 * 60 * 1000; // تقرير كل ساعة (طلب المالك 2026-12-24)
const CHECK_MS = 5 * 60 * 1000;

const alerted = new Map(); // bot_id -> true لو اتبعت تنبيه أوفلاين ولسه ما رجعش
const forwarded = new Map(); // dedupe أخطاء: key -> ts
let lastErrorId = null;
let lastReport = 0;
let lastMismatchSig = '';
let lastDbConnAlertAt = 0;

function fmtAgo(ts, now = Date.now()) {
  if (!ts) return 'ما اشتغلش قبل كده';
  const m = Math.max(0, Math.round((now - new Date(ts).getTime()) / 60000));
  if (m < 1) return 'دلوقتي';
  if (m < 60) return `من ${m} دقيقة`;
  return `من ${Math.floor(m / 60)} ساعة و${m % 60} دقيقة`;
}
function statusLines(rows, now = Date.now()) {
  const byId = Object.fromEntries(rows.map((r) => [r.bot_id, r]));
  return FAMILY_IDS.map((id) => {
    const r = byId[id];
    const hb = r?.last_heartbeat;
    const online = !!hb && now - new Date(hb).getTime() < 180000;
    const name = botRole.displayName(id, r?.name);
    const version = r?.version || null;
    return { id, name, online, hb, version, line: `${online ? '🟢' : '🔴'} **${name}** — ${online ? 'أونلاين' : 'أوفلاين'} · v${version || '?'} (آخر نبضة: ${fmtAgo(hb, now)})` };
  });
}

// بوتات عيلة أونلاين شغالة بنسخة غير نسخة الأساسي (sync-family اتنسى غالبًا).
// الأوفلاين ما بيتحسبش: تنبيه الأوفلاين نفسه كفاية، ونسخته القديمة معلومة مضللة.
function versionMismatches(rows, now = Date.now(), expected = BOT_VERSION) {
  const byId = Object.fromEntries((rows || []).map((r) => [r.bot_id, r]));
  return FAMILY_IDS
    .map((id) => ({ id, name: botRole.displayName(id, byId[id]?.name), version: byId[id]?.version || null, hb: byId[id]?.last_heartbeat }))
    .filter((b) => b.hb && now - new Date(b.hb).getTime() < 180000 && b.version !== expected);
}

// حد اتصالات Supabase session pooler = 50؛ الأساسي ينبّه قبل ما نوصل له.
const DB_CONN_LIMIT = 50;
const DB_CONN_ALERT_AT = 40;
const DB_CONN_ALERT_REPEAT_MS = 6 * 3600 * 1000;
function shouldAlertDbConnections(count, lastAlertAt = 0, now = Date.now()) {
  return Number.isFinite(count) && count > DB_CONN_ALERT_AT && now - lastAlertAt >= DB_CONN_ALERT_REPEAT_MS;
}

async function notify(client, text, png = null) {
  const url = process.env.ERROR_WEBHOOK_URL;
  if (url && png) {
    const fd = new FormData();
    fd.append('payload_json', JSON.stringify({ username: 'M̷e̷G̷z̷ family', content: text.slice(0, 1900) }));
    fd.append('files[0]', new Blob([png], { type: 'image/png' }), 'megz-family-report.png');
    fetch(url, { method: 'POST', body: fd, signal: AbortSignal.timeout(15000) }).catch(() => {});
  } else if (url) fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'M̷e̷G̷z̷ family', content: text.slice(0, 1900) }), signal: AbortSignal.timeout(8000) }).catch(() => {});
  try {
    const gid = process.env.GUILD_ID;
    const guild = (gid && client.guilds.cache.get(gid)) || client.guilds.cache.first();
    if (!guild) return;
    const owner = await guild.fetchOwner().catch(() => null);
    if (owner) await owner.send(png ? { content: text.slice(0, 1900), files: [{ attachment: png, name: 'megz-family-report.png' }] } : text.slice(0, 1900)).catch(() => {});
  } catch { /* DM مقفول */ }
}

async function check(client) {
  // version ممكن ما تكونش موجودة لسه لو الأساسي أول من يشتغل بعد التحديث:
  // بنجرّب بيها ونرجع من غيرها بدل ما المراقبة كلها تقف.
  let rows = (await db.q('SELECT bot_id,name,last_heartbeat,version FROM bot_family_status').catch(() => null))?.rows;
  if (!rows) rows = (await db.q('SELECT bot_id,name,last_heartbeat FROM bot_family_status').catch(() => ({ rows: [] }))).rows;
  const st = statusLines(rows);
  for (const b of st) {
    const offFor = b.hb ? Date.now() - new Date(b.hb).getTime() : Infinity;
    if (!b.online && offFor > OFFLINE_MS && !alerted.get(b.id)) {
      alerted.set(b.id, true);
      await notify(client, `🔴 **${b.name}** أوفلاين بقاله أكتر من 15 دقيقة (آخر نبضة: ${fmtAgo(b.hb)}). شوف الجهاز وشغّل restart-family.bat لو محتاج.`);
    } else if (b.online && alerted.get(b.id)) {
      alerted.set(b.id, false);
      await notify(client, `🟢 **${b.name}** رجع أونلاين ✅`);
    }
  }
  if (Date.now() - lastReport >= REPORT_MS) {
    lastReport = Date.now();
    try {
      const { reportCard, reportText } = require('./familyCard');
      const { bots, png } = await reportCard(client);
      await notify(client, reportText(bots), png);
    } catch { await notify(client, `👨‍👩‍👧 **تقرير عيلة MeGz** (كل ساعة)\n${st.map((b) => b.line).join('\n')}`); }
  }
  // عدم تطابق نسخ العيلة: تنبيه مرة واحدة لكل توقيعة (مين + نسخته)،
  // وبيتصفّر لما الكل يبقى على نفس النسخة عشان أي انحراف جديد يتنبّه.
  const mism = versionMismatches(rows);
  const sig = mism.map((b) => `${b.id}=${b.version || '?'}`).join(',');
  if (mism.length && sig !== lastMismatchSig) {
    lastMismatchSig = sig;
    await notify(client, `⚠️ **نسخ عيلة MeGz مش متطابقة** — الأساسي v${BOT_VERSION}، و:\n${mism.map((b) => `• **${b.name}** شغال بـ v${b.version || '؟ (نسخة قبل نظام الإصدارات)'}`).join('\n')}\nشغّل sync-family وبعدين restart للعيلة كلها عشان الكل يبقى v${BOT_VERSION}.`);
  } else if (!mism.length) lastMismatchSig = '';
  await checkDbConnections(client);
  await forwardErrors(client);
}

async function checkDbConnections(client, deps = {}) {
  const q = deps.q || db.q;
  const now = deps.now || Date.now();
  // pg_stat_activity بيعد كل اللي على القاعدة: الداشبورد (transaction pooler)
  // وخدمات Supabase الداخلية كمان، فالرقم الكلي ممكن يعدي 50 والبوتات سليمة
  // (59/50 والستة أونلاين). حد الـ session pooler يخص اتصالات البوتات،
  // فبنعد megz-* بس (application_name في db.js/bridge.js).
  const { rows } = await q("SELECT count(*) FILTER (WHERE application_name LIKE 'megz-%')::int AS n, count(*)::int AS total FROM pg_stat_activity WHERE datname = current_database()").catch(() => ({ rows: [] }));
  const n = Number(rows[0]?.n);
  if (!shouldAlertDbConnections(n, lastDbConnAlertAt, now)) return false;
  lastDbConnAlertAt = now;
  await (deps.notify || notify)(client, `⚠️ **اتصالات قاعدة البيانات قربت من الحد**: ${n}/${DB_CONN_LIMIT} اتصال مفتوح على Supabase دلوقتي. لو فضلت تزيد، البوتات ممكن تقع بـ EMAXCONNSESSION. راجع إن مفيش نسخ بوت زيادة شغالة، وإن sync/restart ما سابش عمليات قديمة. (تنبيه مكرر كل 6 ساعات كحد أقصى لو استمرت)`);
  return true;
}

async function forwardErrors(client) {
  try {
    if (lastErrorId === null) {
      const { rows } = await db.q('SELECT COALESCE(MAX(id),0) AS m FROM error_log').catch(() => ({ rows: [{ m: 0 }] }));
      lastErrorId = Number(rows[0]?.m || 0);
      return; // أول مرة: من غير سبام بأخطاء قديمة
    }
    const { rows } = await db.q(
      "SELECT id,source,where_at,message FROM error_log WHERE id>$1 AND source LIKE 'bot:%' AND source<>'bot:main' ORDER BY id LIMIT 20",
      [lastErrorId]).catch(() => ({ rows: [] }));
    for (const r of rows) {
      lastErrorId = Math.max(lastErrorId, Number(r.id));
      const botId = String(r.source).slice(4);
      const key = `${botId}:${r.where_at}:${String(r.message || '').slice(0, 120)}`;
      if ((forwarded.get(key) || 0) > Date.now() - 30 * 60000) continue; // نفس الخطأ مرة كل نص ساعة
      forwarded.set(key, Date.now());
      if (forwarded.size > 100) forwarded.delete(forwarded.keys().next().value);
      await notify(client, `🚨 خطأ من **${botRole.NAMES[botId] || botId}** (${r.where_at || '?'})\n\`\`\`\n${String(r.message || '').slice(0, 900).replace(/```/g, "'''")}\n\`\`\``);
    }
  } catch { /* */ }
}

function startFamilyWatch(client) {
  if (botRole.me.id !== 'main') return;
  const run = () => check(client).catch((e) => console.error('[family-watch]', e.message));
  setTimeout(run, 60000).unref?.();
  setInterval(run, CHECK_MS).unref?.();
}

module.exports = { startFamilyWatch, statusLines, fmtAgo, FAMILY_IDS, OFFLINE_MS, REPORT_MS, versionMismatches, shouldAlertDbConnections, DB_CONN_LIMIT, DB_CONN_ALERT_AT, _checkDbConnections: checkDbConnections };
