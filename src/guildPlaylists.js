'use strict';
// بلاي ليستات السيرفر: تُدار من الداشبورد وتُشغَّل من الداشبورد أو /playlist server.
const db = require('./db');
const guardSvc = require('./musicGuard');

let ready = null;
function ensure() {
  ready ||= db.q(`CREATE TABLE IF NOT EXISTS guild_playlists (
    id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, name TEXT NOT NULL,
    items JSONB NOT NULL DEFAULT '[]', created_by TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())`)
    .then(() => db.q('CREATE UNIQUE INDEX IF NOT EXISTS guild_playlists_name_uq ON guild_playlists(guild_id, lower(name))'))
    .catch((e) => { ready = null; throw e; });
  return ready;
}
async function list(guildId) {
  await ensure();
  const { rows } = await db.q('SELECT id,name,items,updated_at FROM guild_playlists WHERE guild_id=$1 ORDER BY lower(name)', [guildId]);
  return rows;
}
async function getById(guildId, id) {
  await ensure();
  const { rows } = await db.q('SELECT * FROM guild_playlists WHERE guild_id=$1 AND id=$2', [guildId, Number(id)]);
  return rows[0] || null;
}
async function getByName(guildId, name) {
  await ensure();
  const { rows } = await db.q('SELECT * FROM guild_playlists WHERE guild_id=$1 AND lower(name)=lower($2)', [guildId, String(name || '').trim()]);
  return rows[0] || null;
}
const itemQuery = (it) => typeof it === 'string' ? it : String(it?.query || it?.url || it?.title || '').trim();

// حل العناصر مع الحظر وحدود الطابور/المدة. أول عنصر ينجح يشتغل فورًا،
// وباقي العناصر بتتحل في الخلفية وتتضاف للطابور — قبل كده كان لازم كل
// العناصر تتحل تسلسليًا قبل أول صوت، فبلاي ليست كبيرة أو بحث معلّق
// كان بيخلي الخدمة تقيلة ومفيش حاجة بتشتغل.
async function play({ player, vc, playlist, requestedBy, mc, queue, nodeOptions }) {
  const t0 = Date.now();
  const items = (Array.isArray(playlist.items) ? playlist.items : []).map(itemQuery).filter(Boolean).slice(0, 100);
  if (!items.length) throw new Error('البلاي ليست فاضية.');
  const stats = { droppedBlocked: 0, droppedLong: 0, droppedCap: 0, unresolved: 0 };
  const failures = [];
  const short = (x) => { const t = String(x || '').trim(); return t.length > 80 ? `${t.slice(0, 77)}…` : t; };
  // طابور وهمي بعدّاد لاحترام السعة أثناء تجميع عناصر متعددة
  const fakeQ = { tracks: { size: queue?.tracks?.size || 0 }, currentTrack: queue?.currentTrack || null };

  async function resolveItem(query) {
    if (guardSvc.freeSlots(mc, fakeQ) <= 0) { stats.droppedCap++; failures.push(`«${short(query)}»: الطابور مليان`); return []; }
    const { tracks, lim, error } = await guardSvc.prepareQuery(player, query, requestedBy, mc, fakeQ);
    stats.droppedBlocked += lim.droppedBlocked; stats.droppedLong += lim.droppedLong; stats.droppedCap += lim.droppedCap;
    if (!tracks.length) {
      if (lim.droppedBlocked) failures.push(`«${short(query)}»: محظور${lim.blocked?.reason?.term ? ` (${lim.blocked.reason.term})` : ''}`);
      else if (lim.droppedLong) failures.push(`«${short(query)}»: أطول من حد ${guardSvc.limits(mc).maxMinutes} دقيقة`);
      else if (lim.droppedCap) failures.push(`«${short(query)}»: فوق سعة الطابور`);
      else { stats.unresolved++; failures.push(`«${short(query)}»: ${error ? `البحث فشل (${short(error.message || error)})` : 'مالقيتش نتيجة'}`); }
      return [];
    }
    fakeQ.tracks.size += tracks.length;
    return tracks;
  }

  // المرحلة الأولى: لحد أول عنصر ينجح، وبعدها التشغيل فورًا
  let first = []; let idx = 0;
  while (idx < items.length && !first.length) { first = await resolveItem(items[idx]); idx++; }
  if (!first.length) throw new Error(`معرفتش أشغّل أي مقطع من البلاي ليست. الأسباب: ${failures.slice(0, 5).join('؛ ')}${failures.length > 5 ? `؛ و${failures.length - 5} عنصر تاني` : ''}`);
  const res = await guardSvc.withTimeout(player.play(vc, first[0], { requestedBy, nodeOptions }), guardSvc.PLAY_TIMEOUT_MS, 'بدء التشغيل');
  if (first.length > 1 && res.queue) res.queue.addTrack(first.slice(1));
  console.log(`[guild-playlist] بدء التشغيل بعد ${Date.now() - t0}ms (${first.length} مقطع، ${items.length - idx} عنصر في الخلفية)`);

  // الباقي في الخلفية بالترتيب، من غير ما يعطّل الرد ولا أول صوت
  const pending = items.length - idx;
  if (pending > 0 && res.queue) {
    (async () => {
      let added = 0;
      for (; idx < items.length; idx++) {
        try {
          const tracks = await resolveItem(items[idx]);
          if (tracks.length && res.queue && !res.queue.deleted) { res.queue.addTrack(tracks); added += tracks.length; }
        } catch (e) { console.error('[guild-playlist] عنصر خلفي فشل:', e.message); }
      }
      console.log(`[guild-playlist] الخلفية خلصت: اتضاف ${added} مقطع في ${Date.now() - t0}ms${failures.length ? `، فشل: ${failures.join('؛ ')}` : ''}`);
    })().catch((e) => console.error('[guild-playlist]', e.message));
  }
  return { queue: res.queue, count: first.length, pending, ...stats };
}
module.exports = { ensure, list, getById, getByName, play, itemQuery };
