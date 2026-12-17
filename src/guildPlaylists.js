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

// حل كل عنصر (رابط قائمة كاملة أو أغنية) مع الحظر وحدود الطابور/المدة، ثم التشغيل.
async function play({ player, vc, playlist, requestedBy, mc, queue, nodeOptions }) {
  const items = (Array.isArray(playlist.items) ? playlist.items : []).map(itemQuery).filter(Boolean).slice(0, 100);
  if (!items.length) throw new Error('البلاي ليست فاضية.');
  const allowed = []; let droppedBlocked = 0, droppedLong = 0, droppedCap = 0, unresolved = 0;
  const failures = [];
  const short = (x) => { const t = String(x || '').trim(); return t.length > 80 ? `${t.slice(0, 77)}…` : t; };
  // طابور وهمي بعدّاد لاحترام السعة أثناء تجميع عناصر متعددة
  const fakeQ = { tracks: { size: queue?.tracks?.size || 0 }, currentTrack: queue?.currentTrack || null };
  for (const query of items) {
    if (guardSvc.freeSlots(mc, fakeQ) <= 0) { droppedCap++; failures.push(`«${short(query)}»: الطابور مليان`); continue; }
    const { tracks, lim, error } = await guardSvc.prepareQuery(player, query, requestedBy, mc, fakeQ);
    droppedBlocked += lim.droppedBlocked; droppedLong += lim.droppedLong; droppedCap += lim.droppedCap;
    if (!tracks.length) {
      if (lim.droppedBlocked) failures.push(`«${short(query)}»: محظور${lim.blocked?.reason?.term ? ` (${lim.blocked.reason.term})` : ''}`);
      else if (lim.droppedLong) failures.push(`«${short(query)}»: أطول من حد ${guardSvc.limits(mc).maxMinutes} دقيقة`);
      else if (lim.droppedCap) failures.push(`«${short(query)}»: فوق سعة الطابور`);
      else { unresolved++; failures.push(`«${short(query)}»: ${error ? `البحث فشل (${short(error.message || error)})` : 'مالقيتش نتيجة'}`); }
      continue;
    }
    allowed.push(...tracks);
    fakeQ.tracks.size += tracks.length;
  }
  if (!allowed.length) throw new Error(`معرفتش أشغّل أي مقطع من البلاي ليست. الأسباب: ${failures.slice(0, 5).join('؛ ')}${failures.length > 5 ? `؛ و${failures.length - 5} عنصر تاني` : ''}`);
  const res = await player.play(vc, allowed[0], { requestedBy, nodeOptions });
  if (allowed.length > 1 && res.queue) res.queue.addTrack(allowed.slice(1));
  return { queue: res.queue, count: allowed.length, droppedBlocked, droppedLong, droppedCap, unresolved };
}
module.exports = { ensure, list, getById, getByName, play, itemQuery };
