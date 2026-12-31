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

const A = require('../src/memeArabic');

test('isArabicText: عربي واضح بس، والإنجليزي/الفاضي/المخلوط الغالب إنجليزي يترفض', () => {
  assert.strictEqual(A.isArabicText('لما الشغل يخلص أخيرًا 😂'), true);
  assert.strictEqual(A.isArabicText('POV: لما المرتب ينزل'), true);
  assert.strictEqual(A.isArabicText('funny meme lol'), false);
  assert.strictEqual(A.isArabicText('😂😂😂'), false);
  assert.strictEqual(A.isArabicText(''), false);
  assert.strictEqual(A.isArabicText(null), false);
  assert.strictEqual(A.isArabicText('lol ضحك'), false); // عربي قليل ولاتيني غالب
  assert.strictEqual(A.isArabicText('me when the weekend finally comes يا سلام'), false);
});

test('filterArabicMemes: بيخلي العربي بس ويرفض NSFW/سبويلر', () => {
  const list = [
    { title: 'ميم عربي مضحك', url: 'https://i.redd.it/a.jpg' },
    { title: 'english meme', url: 'https://i.redd.it/b.jpg' },
    { title: 'ميم عربي تاني', url: 'https://i.redd.it/c.jpg', nsfw: true },
    { title: 'ميم عربي تالت', url: 'https://i.redd.it/d.jpg', spoiler: true },
    { title: '', url: 'https://i.redd.it/e.jpg' },
  ];
  assert.deepStrictEqual(A.filterArabicMemes(list).map((m) => m.url), ['https://i.redd.it/a.jpg']);
  assert.deepStrictEqual(A.filterArabicMemes(null), []);
});

test('parseTelegramArabic: صورة بكابشن عربي بس، والإنجليزي/بلا كابشن/المموّهة تتخطى', () => {
  const msg = (id, caption, cls = '') => `<div class="tgme_widget_message_wrap"><div class="tgme_widget_message">`
    + `<a class="tgme_widget_message_photo_wrap${cls}" href="https://t.me/chan/${id}" style="background-image:url('https://cdn.telesco.pe/file/x${id}.jpg')"></a>`
    + (caption === null ? '' : `<div class="tgme_widget_message_text js-message_text" dir="auto">${caption}</div>`)
    + '</div></div>';
  const html = msg(1, 'لما النت يقطع في الجيم 😂') + msg(2, 'funny english meme') + msg(3, null)
    + msg(4, 'ميم عربي مموّه', ' blured') + msg(5, 'ضحك &amp; هزار مصري أصيل');
  const out = A.parseTelegramArabic(html, 'chan');
  assert.deepStrictEqual(out.map((x) => x.postLink), ['https://t.me/chan/1', 'https://t.me/chan/5']);
  assert.strictEqual(out[0].title, 'لما النت يقطع في الجيم 😂');
});

test('المصادر الافتراضية عربية بس ومفيهاش مصادر إنجليزية', () => {
  assert.deepStrictEqual(M.DEFAULT_SUBS, ['egyptian_memes', 'ArabMemes', 'arabfunny']);
  assert.ok(!M.DEFAULT_TG.includes('bestmemes'));
});
