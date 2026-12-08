'use strict';
// كلمات الأغاني من مصادر مجانية اتأكدت بالتجربة (2026-12-07):
// 1) lyrics.ovh  — GET https://api.lyrics.ovh/v1/{artist}/{title} → { lyrics }
// 2) LRCLIB      — GET https://lrclib.net/api/get?artist_name=&track_name= → { plainLyrics }
// بنجرّب الأول وبعدين الاحتياطي. مفيش أي مفاتيح API.

async function fetchJson(url, timeoutMs = 10000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'MeGzBot/1.0 (lyrics lookup)' } });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch { return null; } finally { clearTimeout(timer); }
}

async function fromLyricsOvh(artist, title) {
  const data = await fetchJson(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`);
  const lyrics = String(data?.lyrics || '').trim();
  return lyrics ? { lyrics, source: 'lyrics.ovh' } : null;
}

async function fromLrclib(artist, title) {
  const data = await fetchJson(`https://lrclib.net/api/get?artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(title)}`);
  const lyrics = String(data?.plainLyrics || '').trim();
  return lyrics ? { lyrics, source: 'LRCLIB' } : null;
}

// بيرجع { lyrics, source } أو null لو ملقاش في المصدرين.
async function getLyrics(artist, title) {
  if (!artist || !title) return null;
  return (await fromLyricsOvh(artist, title)) || (await fromLrclib(artist, title));
}

module.exports = { getLyrics, fromLyricsOvh, fromLrclib };
