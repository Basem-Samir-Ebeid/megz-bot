// ============================================================
// الألعاب المجانية (Steam / Epic) — جلب وتحليل من مصادر مجانية موثّقة حيًّا
// ------------------------------------------------------------
// اتحقّق بالـ curl يوم 2026-12-07 (الأدلة الكاملة في INTEGRATION.md):
// 1) Epic الرسمي (JSON، من غير مفتاح):
//    https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions
//    → 200، واللعبة «المجانية دلوقتي» = discountPrice=0 + عرض ترويجي نشط
//    discountPercentage=0. (وقت الفحص: Strange Antiquities)
// 2) GamerPower API (مجاني، من غير مفتاح): https://www.gamerpower.com/api/giveaways?platform=steam|epic-games-store
//    → 200 للمنصتين (Steam: 29 نتيجة، Epic: 4). بنفلتر type=Game بس
//    (في DLC و Early Access كمان) و status=Active.
// 3) خلاصة RSS لتنبيهات Epic داخل خدمة RSS الموجودة (rssParse/rssfeed):
//    https://rsshub.woodland.cafe/epicgames/freegames → 200 RSS حقيقي
//    (نفس مرآة RSSHub الموثّقة في wave-1). مرآة hub.slarker.me مهلة
//    (HTTP 000) للمسار ده وقت الفحص، و rsshub.app محجوب بـ Cloudflare.
// ============================================================
'use strict';

const EPIC_API = 'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US';
const gamerPowerUrl = (platform) => `https://www.gamerpower.com/api/giveaways?platform=${encodeURIComponent(platform)}`;

// ---------- محلّلات نقية ----------
// من رد Epic الرسمي: [{title, url, endMs}] للألعاب المجانية *دلوقتي* بس
function parseEpicFree(json, nowMs = Date.now()) {
  const els = json?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(els)) return [];
  const out = [];
  for (const e of els) {
    const price = e?.price?.totalPrice;
    if (!price || Number(price.discountPrice) !== 0) continue;
    const offers = (e.promotions?.promotionalOffers || []).flatMap((g) => g.promotionalOffers || []);
    const active = offers.find((o) => Number(o.discountSetting?.discountPercentage) === 0
      && Date.parse(o.startDate) <= nowMs && Date.parse(o.endDate) >= nowMs);
    if (!active) continue;
    const slug = e.productSlug || (e.catalogNs?.mappings || [])[0]?.pageSlug || '';
    out.push({
      title: String(e.title || '').trim(),
      url: slug ? `https://store.epicgames.com/en-US/p/${slug}` : 'https://store.epicgames.com/en-US/free-games',
      endMs: Date.parse(active.endDate) || 0,
      source: 'epic',
    });
  }
  return out.filter((g) => g.title);
}

// من رد GamerPower: [{title, url, worth, endMs, source}] — ألعاب كاملة نشطة بس
function parseGamerPower(json, platform) {
  if (!Array.isArray(json)) return [];
  return json
    .filter((g) => g && g.type === 'Game' && String(g.status || 'Active') === 'Active')
    .map((g) => ({
      title: String(g.title || '').replace(/\s+(Steam|Epic Games|GOG) Giveaway$/i, '').trim(),
      url: String(g.open_giveaway_url || g.gamerpower_url || ''),
      worth: String(g.worth || ''),
      endMs: Date.parse(g.end_date || '') || 0,
      source: platform === 'epic-games-store' ? 'epic' : 'steam',
    }))
    .filter((g) => g.title && /^https?:\/\//.test(g.url));
}

// ---------- جلب ----------
async function fetchJson(url, timeoutMs = 15000) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (MeGzBot freegames)', Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// المصدر الأساسي لـ Epic = API الرسمي؛ لو فشل بنرجع لـ GamerPower
async function fetchFreeGames(which = 'all') {
  const out = { epic: [], steam: [], errors: [] };
  if (which === 'all' || which === 'epic') {
    try { out.epic = parseEpicFree(await fetchJson(EPIC_API)); }
    catch (e) {
      out.errors.push('epic-official: ' + e.message);
      try { out.epic = parseGamerPower(await fetchJson(gamerPowerUrl('epic-games-store')), 'epic-games-store'); }
      catch (e2) { out.errors.push('epic-gamerpower: ' + e2.message); }
    }
  }
  if (which === 'all' || which === 'steam') {
    try { out.steam = parseGamerPower(await fetchJson(gamerPowerUrl('steam')), 'steam'); }
    catch (e) { out.errors.push('steam-gamerpower: ' + e.message); }
  }
  return out;
}

// خلاصات جاهزة لخدمة RSS (بتتحط في إعدادات rss.feeds من الداشبورد)
const RSS_PRESETS = [
  { name: '🎁 ألعاب Epic المجانية', url: 'https://rsshub.woodland.cafe/epicgames/freegames', note: 'موثّقة حيًّا 2026-12-07 (200 + RSS حقيقي). بديل لو وقعت: غيّر الدومين لأي مرآة RSSHub شغالة عندك.' },
];

module.exports = { EPIC_API, gamerPowerUrl, parseEpicFree, parseGamerPower, fetchFreeGames, RSS_PRESETS };
