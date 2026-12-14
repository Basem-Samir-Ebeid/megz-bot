// اختبارات حماية SSRF (safeFetch) — من غير شبكة: كل الحالات المرفوضة
// بتترفض قبل أي اتصال. تشغيل: node --test test/ssrf.test.js
const test = require('node:test');
const assert = require('node:assert');
const { safeFetch, isPrivateIp, resolvePublic } = require('../src/safeFetch');
const SB = require('../src/soundboard');

test('isPrivateIp: IPv4 خاص/محلي/ميتاداتا مرفوض، والعام مقبول', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '0.0.0.0', '100.64.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '192.0.2.1', '198.51.100.1', '203.0.113.1']) {
    assert.strictEqual(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '192.169.0.1', '100.128.0.1']) {
    assert.strictEqual(isPrivateIp(ip), false, ip);
  }
});

test('isPrivateIp: IPv6 loopback/link-local/ULA/mapped مرفوض، والعام مقبول', () => {
  for (const ip of ['::1', '::', 'fe80::1', 'febf::1', 'fc00::1', 'fd12:3456::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', 'ff02::1',
    '2001:db8::1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::1', 'not-an-ip', '']) {
    assert.strictEqual(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808']) {
    assert.strictEqual(isPrivateIp(ip), false, ip);
  }
});

test('resolvePublic: أسماء محلية وIP خاص مرفوضة من غير DNS', async () => {
  for (const h of ['localhost', 'foo.localhost', 'printer.local', 'db.internal', '[::1]', '127.0.0.1']) {
    await assert.rejects(() => resolvePublic(h), /private address/, h);
  }
  assert.deepStrictEqual(await resolvePublic('8.8.8.8'), { address: '8.8.8.8', family: 4 });
});

test('safeFetch: روابط داخلية/ممنوعة بتترفض قبل الاتصال', async () => {
  for (const u of ['http://127.0.0.1:8080/admin', 'http://10.0.0.5/', 'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://localhost:3000/', 'https://user:pass@8.8.8.8/', 'ftp://8.8.8.8/file',
    'http://0x7f000001/', 'http://2130706433/', 'http://8.8.8.8:22/', 'https://8.8.8.8:5060/']) {
    await assert.rejects(() => safeFetch(u, { timeoutMs: 1000 }), undefined, u);
  }
});

test('soundboard resolveInput: رابط مقطع داخلي مرفوض', async () => {
  await assert.rejects(() => SB.resolveInput('http://192.168.1.10/clip.mp3'), /private address/);
  await assert.rejects(() => SB.resolveInput('http://169.254.169.254/clip.mp3'), /private address/);
});
