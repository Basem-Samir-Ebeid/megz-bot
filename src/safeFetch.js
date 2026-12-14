// جلب آمن لروابط بيتحكم فيها أدمن السيرفر (ويبهوكات المطورين + مقاطع
// الساوندبورد): البوت شغال جوه شبكة شغل المالك، فأي رابط لازم يروح
// لعنوان عام بس — ممنوع الخاص/المحلي/الميتاداتا (SSRF).
// نفس نمط safeImage.js المعمّم: تحقق من كل IP بيتحلّل له الهوست، تثبيت
// الاتصال على الـ IP المتحقق منه (منع DNS rebinding بين التحقق والاتصال)،
// وإعادة التحقق الكامل مع كل redirect hop.
// ملحوظة مقصودة: http وhttps والبورتات غير القياسية مسموحة (ويبهوكات
// المطورين ومقاطع الصوت ممكن تكون على بورت مخصص) — الحماية هنا على
// العنوان نفسه: الاتصال مبيوصلش غير لـ IP عام متثبّت.
'use strict';
const dns = require('dns').promises;
const http = require('http');
const https = require('https');
const net = require('net');

function isPrivateIpv4(s) {
  const [a, b, c] = s.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 // this-host/private/loopback/multicast+reserved
    || (a === 169 && b === 254) // link-local (incl. cloud metadata 169.254.169.254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (c === 0 || c === 2)) // 192.0.0.0/24 + TEST-NET-1
    || (a === 192 && b === 88 && c === 99) // 6to4 relay anycast (deprecated)
    || (a === 198 && (b === 18 || b === 19)) // benchmarking
    || (a === 198 && b === 51 && c === 100) // TEST-NET-2
    || (a === 203 && b === 0 && c === 113) // TEST-NET-3
    || (a === 100 && b >= 64 && b <= 127); // CGNAT shared address space
}

// بيحوّل IPv6 لثماني مجموعات 16-bit (بيتعامل مع :: ومع ذيل IPv4 مضمّن)،
// أو null لو الشكل مش صالح.
function ipv6Groups(s) {
  let str = s;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(str);
  if (v4) {
    if (!net.isIPv4(v4[1])) return null;
    const p = v4[1].split('.').map(Number);
    str = str.slice(0, v4.index)
      + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = str.split('::');
  if (halves.length > 2) return null;
  const parse = (h) => (h === '' ? [] : h.split(':').map((g) => parseInt(g, 16)));
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  if (head.concat(tail).some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  if (head.length + tail.length > 7) return null;
  return head.concat(new Array(8 - head.length - tail.length).fill(0), tail);
}

function isPrivateIp(ip) {
  const s = String(ip || '').toLowerCase().replace(/^\[(.*)\]$/, '$1');
  if (net.isIPv4(s)) return isPrivateIpv4(s);
  if (net.isIPv6(s)) {
    const g = ipv6Groups(s);
    if (!g) return true;
    const embeddedV4 = () => isPrivateIpv4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
    if (g.every((x) => x === 0)) return true; // ::
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return embeddedV4(); // ::ffff:a.b.c.d
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
    if (g[0] === 0x2001 && g[1] === 0x0002) return true; // benchmarking
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard
    if (g[0] === 0x0064 && g[1] === 0xff9b) return g[2] === 1 ? true : embeddedV4(); // NAT64 (well-known + local-use)
    if (g[0] === 0x2002) return true; // 6to4 (بيضمّن IPv4 — نادر ومش محتاجينه)
    if (g[0] === 0x2001 && g[1] === 0x0000) return true; // Teredo (بيضمّن IPv4)
    return false;
  }
  return true; // مش IP صالح = ارفض
}

// بيتحقق إن الهوست بيتحلّل لعناوين عامة بس، وبيرجع عنوان واحد يتثبّت عليه الاتصال.
async function resolvePublic(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')
    || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) {
    throw new Error('private address');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('private address');
    return { address: host, family: net.isIPv6(host) ? 6 : 4 };
  }
  const all = await dns.lookup(host, { all: true });
  if (!all.length || all.some((r) => isPrivateIp(r.address))) throw new Error('private address');
  return all[0];
}

// بورتات fetch الممنوعة (cross-protocol): مينفعش رابط ويبهوك/مقطع يكلّم
// خدمات بروتوكولات تانية حتى لو العنوان عام.
const BLOCKED_PORTS = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53,
  69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554,
  556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 5060,
  5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080]);

function requestOnce(url, pinned, { method, headers, body, deadline, timeoutMs }) {
  return new Promise((resolve, reject) => {
    if (deadline - Date.now() <= 0) return reject(new Error('timeout'));
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method,
      // SNI/شهادة باسم الهوست الأصلي (مش الـ IP) — ومتتبعتش لو الهوست IP أصلًا
      servername: net.isIP(url.hostname.replace(/^\[(.*)\]$/, '$1')) ? undefined : url.hostname,
      // تثبيت الاتصال على الـ IP اللي اتحقق منه (منع DNS rebinding)
      lookup: (host, opts, cb) => (opts && opts.all
        ? cb(null, [{ address: pinned.address, family: pinned.family }])
        : cb(null, pinned.address, pinned.family)),
      headers,
    }, (res) => {
      req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout'))); // مهلة خمول أثناء قراءة الرد
      resolve(res);
    });
    req.on('error', reject); // قبل أي destroy عشان الخطأ ميوصلش uncaught
    req.setTimeout(Math.max(1, deadline - Date.now()), () => req.destroy(new Error('timeout')));
    if (body != null) req.write(body);
    req.end();
  });
}

// بيرجع { status, ok, headers, stream, url } — المستدعي مسؤول يقرأ
// الـ stream أو يدمّره. الـ redirects بتتتبع لحد maxRedirects وكل hop
// بيتحقق من جديد بالكامل (بروتوكول + حل DNS + تثبيت IP).
async function safeFetch(rawUrl, { method = 'GET', headers = {}, body = null, timeoutMs = 10000, maxRedirects = 3 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let url = new URL(String(rawUrl || ''));
  let m = String(method || 'GET').toUpperCase();
  let payload = body;
  const hdrs = { ...headers };
  for (const k of Object.keys(hdrs)) {
    if (['host', 'content-length'].includes(k.toLowerCase())) delete hdrs[k];
  }
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('http(s) only');
    if (url.username || url.password) throw new Error('credentials in URL not allowed');
    if (url.port && BLOCKED_PORTS.has(Number(url.port))) throw new Error('blocked port');
    // حل الـ DNS نفسه جوه مهلة الطلب (مش براها)
    const leftMs = deadline - Date.now();
    if (leftMs <= 0) throw new Error('timeout');
    const pinned = await Promise.race([
      resolvePublic(url.hostname),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), leftMs).unref()),
    ]);
    const sendHeaders = { ...hdrs };
    if (payload != null) sendHeaders['Content-Length'] = Buffer.byteLength(payload);
    const res = await requestOnce(url, pinned, { method: m, headers: sendHeaders, body: payload, deadline, timeoutMs });
    if (![301, 302, 303, 307, 308].includes(res.statusCode)) {
      return { status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, headers: res.headers, stream: res, url: url.href };
    }
    const location = res.headers.location;
    res.destroy();
    if (!location) throw new Error('redirect without location');
    if (hop === maxRedirects) throw new Error('too many redirects');
    const next = new URL(location, url);
    // نفس سلوك fetch: 303 (و301/302 مع POST) بيحوّلوا الطلب لـ GET من غير body
    if (res.statusCode === 303 || ((res.statusCode === 301 || res.statusCode === 302) && m === 'POST')) {
      m = 'GET'; payload = null;
      for (const k of Object.keys(hdrs)) {
        if (['content-type', 'content-length'].includes(k.toLowerCase())) delete hdrs[k];
      }
    }
    if (next.origin !== url.origin) {
      for (const k of Object.keys(hdrs)) {
        if (['authorization', 'cookie'].includes(k.toLowerCase())) delete hdrs[k];
      }
    }
    url = next; // الـ hop اللي بعده بيتحقق من جديد بالكامل
  }
  throw new Error('too many redirects');
}

// بيستهلك جسم الرد لحد سقف بايتات وبعدين يدمّره (للويبهوكات: الحالة بس اللي تهم).
function discardBody(stream, maxBytes = 64 * 1024, timeoutMs = 2000) {
  return new Promise((resolve) => {
    if (!stream) return resolve();
    // سقف زمني مطلق: رد بيقطّر بايت كل كام ثانية مينفعش يعلّق المستدعي
    const timer = setTimeout(() => { stream.destroy(); resolve(); }, timeoutMs);
    timer.unref();
    stream.on('close', () => clearTimeout(timer));
    let size = 0;
    stream.on('data', (ch) => { size += ch.length; if (size > maxBytes) stream.destroy(); });
    stream.on('end', resolve);
    stream.on('error', resolve);
    stream.on('close', resolve);
  });
}

module.exports = { safeFetch, discardBody, isPrivateIp, resolvePublic };
