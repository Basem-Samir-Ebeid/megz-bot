// تنزيل صور آمن للخلفيات اللي العضو بيتحكم في رابطها:
// https بس، منع العناوين الخاصة/المحلية (SSRF) مع تثبيت الـ IP المتحقق منه،
// إعادة تحقق مع كل redirect، وسقف حجم ومهلة إلغاء حقيقية قبل ما الصورة توصل للرسم.
const dns = require('dns').promises;
const https = require('https');
const net = require('net');

function isPrivateIp(ip) {
  const s = String(ip || '').toLowerCase();
  if (net.isIPv4(s)) {
    const [a, b] = s.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19)) || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(s)) {
    if (s === '::1' || s === '::') return true;
    if (s.startsWith('::ffff:')) return isPrivateIp(s.slice(7));
    const head = s.split(':')[0];
    const first = parseInt(head || '0', 16);
    return (first & 0xffc0) === 0xfe80 // fe80::/10 link-local
      || (first & 0xfe00) === 0xfc00 // fc00::/7 unique-local
      || s.startsWith('2001:db8'); // documentation
  }
  return true; // مش IP صالح = ارفض
}

async function resolvePublic(hostname) {
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new Error('private address');
    return { address: hostname, family: net.isIPv6(hostname) ? 6 : 4 };
  }
  const all = await dns.lookup(hostname, { all: true });
  if (!all.length || all.some((r) => isPrivateIp(r.address))) throw new Error('private address');
  return all[0];
}

function fetchOnce(url, pinned, deadline, maxBytes) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'GET',
      servername: url.hostname,
      // تثبيت الاتصال على الـ IP اللي اتحقق منه (منع DNS rebinding بين التحقق والاتصال)
      lookup: (host, opts, cb) => (opts && opts.all
        ? cb(null, [{ address: pinned.address, family: pinned.family }])
        : cb(null, pinned.address, pinned.family)),
      headers: { 'User-Agent': 'MeGzBot/1.0', Accept: 'image/*' },
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        res.destroy();
        return resolve({ redirect: res.headers.location || null });
      }
      if (res.statusCode !== 200) { res.destroy(); return reject(new Error(`http ${res.statusCode}`)); }
      const ct = String(res.headers['content-type'] || '');
      if (ct && !ct.startsWith('image/') && ct !== 'application/octet-stream') {
        res.destroy(); return reject(new Error('not an image'));
      }
      const chunks = []; let size = 0;
      res.on('data', (ch) => {
        size += ch.length;
        if (size > maxBytes) { req.destroy(new Error('image too large')); return; }
        chunks.push(ch);
      });
      res.on('end', () => resolve({ buffer: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    const left = deadline - Date.now();
    if (left <= 0) { req.destroy(new Error('timeout')); return reject(new Error('timeout')); }
    req.setTimeout(left, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function fetchImageBuffer(rawUrl, { timeoutMs = 8000, maxBytes = 5 * 1024 * 1024 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let url = new URL(String(rawUrl || ''));
  for (let hop = 0; hop <= 3; hop++) {
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('https only');
    if (url.port && url.port !== '443') throw new Error('bad port');
    const pinned = await resolvePublic(url.hostname);
    const r = await fetchOnce(url, pinned, deadline, maxBytes);
    if (r.buffer) return r.buffer;
    if (!r.redirect) throw new Error('redirect without location');
    url = new URL(r.redirect, url); // الـ hop اللي بعده بيتحقق من جديد بالكامل
  }
  throw new Error('too many redirects');
}

module.exports = { fetchImageBuffer, isPrivateIp };
