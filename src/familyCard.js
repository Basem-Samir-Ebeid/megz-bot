// 👨‍👩‍👧 كارت تقرير عيلة MeGz — صورة موف غامقة (cardKit) فيها كل بوت بصورته وحالته.
// بيستخدم في: التقرير الدوري كل ساعة + /info family + تقرير شات AI.
const db = require('./db');
const botRole = require('./botRole');
const kit = require('./cardKit');
const { fmtAgo } = require('./familyWatch');
const { BOT_VERSION } = require('./version');

const ERROR_MAX_AGE_MS = 24 * 60 * 60 * 1000;
function isFreshError(createdAt, now = Date.now()) {
  const t = new Date(createdAt).getTime();
  return Number.isFinite(t) && now - t < ERROR_MAX_AGE_MS;
}
const ICONS = { main: '👑', pop: '🎤', rock: '🎸', jazz: '🎷', quran: '📖', voice: '🛡️' };

async function gather(client, now = Date.now()) {
  let rows = (await db.q('SELECT bot_id,name,guild_count,ping,last_heartbeat,avatar_url,version FROM bot_family_status').catch(() => null))?.rows;
  if (!rows) rows = (await db.q('SELECT bot_id,name,guild_count,ping,last_heartbeat,avatar_url FROM bot_family_status').catch(() => ({ rows: [] }))).rows;
  const errs = await db.q("SELECT DISTINCT ON (source) source,where_at,message,created_at FROM error_log WHERE source LIKE 'bot:%' ORDER BY source,id DESC").catch(() => ({ rows: [] }));
  const byId = Object.fromEntries(rows.map((r) => [r.bot_id, r]));
  const errBy = Object.fromEntries(errs.rows.map((r) => [String(r.source).slice(4), r]));
  return botRole.IDS.map((id) => {
    const r = byId[id];
    const isMain = id === 'main';
    const online = isMain ? true : (!!r?.last_heartbeat && now - new Date(r.last_heartbeat).getTime() < 180000);
    const e = errBy[id];
    return {
      id, name: botRole.displayName(id, r?.name), icon: ICONS[id], online,
      version: isMain ? BOT_VERSION : (r?.version || null),
      guilds: isMain ? (client?.guilds?.cache?.size ?? '—') : (r?.guild_count ?? '—'),
      ping: (() => { const v = isMain ? client?.ws?.ping : r?.ping; return Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : '—'; })(),
      hb: isMain ? 'دلوقتي' : fmtAgo(r?.last_heartbeat, now),
      avatarUrl: isMain ? client?.user?.displayAvatarURL?.({ extension: 'png', size: 256 }) : (r?.avatar_url || null),
      error: e && isFreshError(e.created_at, now) ? `${e.where_at || '?'} · ${fmtAgo(e.created_at, now)}: ${String(e.message || '').slice(0, 90)}` : null,
    };
  });
}

async function render(bots) {
  const W = 1100, H = 1010;
  const { c, ctx } = kit.shell(W, H, { kicker: 'MEGZ FAMILY', footer: 'تقرير عيلة البوتات — كل ساعة' });
  kit.titleRow(ctx, W, 'Family Report', 'تقرير العيلة');
  const onlineCount = bots.filter((b) => b.online).length;
  kit.text(ctx, `${onlineCount}/${bots.length} أونلاين`, W / 2, 178, { weight: 700, size: 28, color: onlineCount === bots.length ? '#4ade80' : '#f87171', align: 'center', maxW: 400 });
  const pw = 500, ph = 228, gap = 24, x0 = 52, y0 = 205;
  for (let idx = 0; idx < bots.length; idx++) {
    const b = bots[idx];
    const x = x0 + (idx % 2) * (pw + gap), y = y0 + Math.floor(idx / 2) * (ph + gap);
    kit.panel(ctx, x, y, pw, ph, { accent: b.online ? kit.GOLD : '#f87171' });
    await kit.avatar(ctx, b.avatarUrl, b.name, x + 92, y + 104, 62, { crown: b.id === 'main', ring: b.online ? kit.GOLD : '#f87171' });
    kit.text(ctx, `${b.icon} ${b.name}`, x + 178, y + 62, { weight: 700, size: 32, maxW: pw - 370 });
    kit.text(ctx, b.online ? '🟢 أونلاين' : '🔴 أوفلاين', x + pw - 24, y + 62, { weight: 700, size: 26, color: b.online ? '#4ade80' : '#f87171', align: 'right', maxW: 170 });
    kit.text(ctx, `ping ${b.ping}ms · ${b.guilds} سيرفر · v${b.version || '?'}`, x + 178, y + 108, { size: 26, color: kit.MUTED, maxW: pw - 200 });
    kit.text(ctx, `آخر نبضة: ${b.hb}`, x + 178, y + 146, { size: 25, color: kit.FAINT, maxW: pw - 200 });
    kit.text(ctx, b.error ? `⚠️ ${b.error}` : '✅ مفيش أخطاء مسجلة', x + 24, y + ph - 26,
      { size: 21, color: b.error ? '#fca5a5' : '#86efac', maxW: pw - 48 });
  }
  return c.toBuffer('image/png');
}

async function reportCard(client) {
  const bots = await gather(client);
  return { bots, png: await render(bots) };
}
function reportText(bots) {
  return `👨‍👩‍👧 **تقرير عيلة MeGz**\n${bots.map((b) =>
    `${b.online ? '🟢' : '🔴'} **${b.name}** — ${b.online ? 'أونلاين' : 'أوفلاين'} · v${b.version || '?'} · ${b.guilds} سيرفر · ping ${b.ping}ms · آخر نبضة: ${b.hb}${b.error ? `\n   ⚠️ آخر خطأ: ${b.error}` : ''}`).join('\n')}`.slice(0, 1900);
}

module.exports = { gather, render, reportCard, reportText, ICONS, ERROR_MAX_AGE_MS, isFreshError };
