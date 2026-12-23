// اختبارات تحقق صور الميمز قبل النشر (من غير شبكة — fetch وهمي).
// تشغيل: node --test test/memes.test.js
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/events/memes');

const res = (status, headers = {}) => ({
  status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  body: { cancel: async () => {} },
});

test('imageVerdict: صورة حية تعدي والميتة/الـplaceholder تترفض', () => {
  assert.strictEqual(M.imageVerdict({ status: 200, contentType: 'image/jpeg', contentLength: '50000' }), true);
  assert.strictEqual(M.imageVerdict({ status: 404, contentType: 'image/jpeg', contentLength: '50000' }), false);
  assert.strictEqual(M.imageVerdict({ status: 403, contentType: 'text/html' }), false);
  assert.strictEqual(M.imageVerdict({ status: 200, contentType: 'text/html', contentLength: '50000' }), false);
  assert.strictEqual(M.imageVerdict({ status: 200, contentType: 'image/png', contentLength: '500' }), false); // placeholder
  assert.strictEqual(M.imageVerdict({ status: 200, contentType: 'image/webp' }), true); // من غير حجم معروف
  assert.strictEqual(M.imageVerdict({}), false);
});

test('imageAlive: HEAD ناجح/فاشل ورفض HEAD بيقع على GET جزئي', async () => {
  const alive = async () => res(200, { 'content-type': 'image/jpeg', 'content-length': '80000' });
  assert.strictEqual(await M.imageAlive('https://i.redd.it/x.jpg', alive), true);
  const dead = async () => res(404, { 'content-type': 'text/html' });
  assert.strictEqual(await M.imageAlive('https://i.redd.it/x.jpg', dead), false);
  const noHead = async (u, o) => (o.method === 'HEAD' ? res(405) : res(206, { 'content-type': 'image/png' }));
  assert.strictEqual(await M.imageAlive('https://cdn.example/x.png', noHead), true);
  const boom = async () => { throw new Error('network'); };
  assert.strictEqual(await M.imageAlive('https://i.redd.it/x.jpg', boom), false);
});

test('firstAliveImage: بيقع على الـpreview لو الأصلي ميت', async () => {
  const f = async (u) => (u.includes('preview') ? res(200, { 'content-type': 'image/jpeg', 'content-length': '90000' }) : res(404));
  assert.strictEqual(await M.firstAliveImage(['https://i.redd.it/x.jpg', 'https://preview.redd.it/x.jpg'], f), 'https://preview.redd.it/x.jpg');
  assert.strictEqual(await M.firstAliveImage(['https://i.redd.it/x.jpg', null], async () => res(404)), null);
});
