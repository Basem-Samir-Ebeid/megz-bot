// فحص تجميع الأوامر: توجيه تفاعلات وهمية لفروع المجموعات الجديدة
// (/music, /mod, /eco, /info) والتأكد إنها بتوصل لهاندلر الأمر الأصلي،
// وإن resolve بيرجّع الاسم القديم صح (أساس الصلاحيات/الإحصائيات/التعطيل).
// تشغيل: node --test test/merge.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// ستَب لقاعدة البيانات قبل تحميل أي موديول أوامر (مفيش DB في بيئة الفحص)
const dbPath = require.resolve(path.join(__dirname, '..', 'src', 'db.js'));
const dbStub = new Proxy({
  q: async () => ({ rows: [], rowCount: 0 }),
  getUser: async () => ({ balance: 500, bank: 250, xp: 0, level: 1 }),
}, { get: (t, k) => (k in t ? t[k] : async () => ({ rows: [], rowCount: 0 })) });
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: dbStub };

// بنختار العنصر المجمّع نفسه: music.js بيصدّر /play المستقل قبل مجموعة /music
// (من 2026-12-08)، فالأول في المصفوفة مش شرط يكون المجموعة
const load = (f) => [].concat(require(path.join(__dirname, '..', 'src', 'commands', f))).find((c) => c.grouped);
const music = load('music.js');
const mod = load('moderation.js');
const eco = load('economy.js');
const info = load('info.js');

function fakeInteraction({ sub = null, group = null, user = null } = {}) {
  const calls = [];
  const me = { id: '111', tag: 'tester#0001' };
  const i = {
    user: me,
    guildId: '999',
    guild: { id: '999', ownerId: '222', members: { me: { voice: { channelId: null } }, fetch: async () => null } },
    member: { voice: { channel: null }, roles: { highest: { position: 1 }, cache: new Map() } },
    memberPermissions: { has: () => true },
    channelId: '555',
    channel: { parentId: null },
    options: {
      getSubcommand: () => sub,
      getSubcommandGroup: () => group,
      getUser: () => user,
      getString: () => null,
      getInteger: () => 1,
      getBoolean: () => null,
      getChannel: () => null,
    },
    reply: async (p) => { calls.push(p); return {}; },
    deferReply: async () => {},
    editReply: async (p) => { calls.push(p); return {}; },
    followUp: async (p) => { calls.push(p); return {}; },
  };
  return { i, calls };
}
const text = (calls) => JSON.stringify(calls);

test('resolve: الأسماء القديمة والمسارات', () => {
  const r1 = music.resolve(fakeInteraction({ sub: 'pause' }).i);
  assert.strictEqual(r1.oldName, 'pause'); assert.strictEqual(r1.path, 'pause');
  const r2 = music.resolve(fakeInteraction({ sub: 'move', group: 'edit' }).i);
  assert.strictEqual(r2.oldName, 'move'); assert.strictEqual(r2.path, 'edit move');
  const r3 = eco.resolve(fakeInteraction({ sub: 'view', group: 'bank' }).i);
  assert.strictEqual(r3.oldName, 'bank'); assert.strictEqual(r3.path, 'bank view');
  const r4 = mod.resolve(fakeInteraction({ sub: 'ban' }).i);
  assert.strictEqual(r4.oldName, 'ban'); assert.strictEqual(r4.perms, '4'); // BanMembers زي ما كان
});

test('routing: /music pause بيوصل لهاندلر pause', async () => {
  const { i, calls } = fakeInteraction({ sub: 'pause' });
  await music.execute(i);
  assert.ok(text(calls).includes('روم صوتي'), 'متوقع رد الحارس بتاع pause');
});

test('routing: /music edit move بيوصل لهاندلر move الأصلي', async () => {
  const { i, calls } = fakeInteraction({ sub: 'move', group: 'edit' });
  await music.execute(i);
  assert.ok(text(calls).includes('روم صوتي'), 'متوقع رد الحارس بتاع move');
});

test('routing: /mod ban بيوصل لهاندلر ban (هدف = النفس)', async () => {
  const { i, calls } = fakeInteraction({ sub: 'ban', user: { id: '111', tag: 'tester#0001' } });
  await mod.execute(i);
  assert.ok(text(calls).includes('على نفسك'), 'متوقع رفض استهداف النفس من هاندلر ban');
});

test('routing: /mod ban بيترفض من غير صلاحية BanMembers', async () => {
  const { i, calls } = fakeInteraction({ sub: 'ban', user: { id: '333', tag: 'x#1' } });
  i.memberPermissions = { has: () => false, missing: () => ['BanMembers'] };
  await mod.execute(i);
  assert.ok(text(calls).includes('Ban Members'), 'متوقع تسمية الصلاحية المطلوبة في رسالة الرفض');
});

test('routing: /eco balance بيوصل لهاندلر balance', async () => {
  const { i, calls } = fakeInteraction({ sub: 'balance' });
  await eco.execute(i);
  assert.ok(text(calls).includes('500'), 'متوقع عرض الرصيد من الستَب');
});

test('routing: /eco bank view بيوصل لهاندلر bank', async () => {
  const { i, calls } = fakeInteraction({ sub: 'view', group: 'bank' });
  await eco.execute(i);
  assert.ok(calls.length >= 1, 'متوقع رد من هاندلر البنك');
});

test('routing: /info docs بيوصل لهاندلر docs', async () => {
  const { i, calls } = fakeInteraction({ sub: 'docs' });
  await info.execute(i);
  assert.ok(text(calls).includes('الدوكس'), 'متوقع رد docs');
});

// /store رجع أمر مستقل (2026-12-22، حد حجم الأمر 8000): مش فرع جوه /eco،
// وبنفس العنصر الأصلي والفئة، وتوجيه فروعه شغال زي ما هو.
const store = [].concat(require(path.join(__dirname, '..', 'src', 'commands', 'store.js')))[0];

test('/store مستقل ومش جوه /eco', () => {
  assert.strictEqual(store.data.name, 'store');
  assert.strictEqual(store.category, '💰 الاقتصاد');
  assert.ok(!eco.listing().some((e) => e.path.startsWith('eco store')), 'store لسه ظاهر جوه /eco');
  assert.strictEqual(eco.resolve(fakeInteraction({ sub: 'list', group: 'store' }).i), null);
});

test('routing: /store add بيوصل لهاندلر المتجر (بيترفض من غير إدارة)', async () => {
  const { i, calls } = fakeInteraction({ sub: 'add' });
  i.memberPermissions = { has: () => false };
  await store.execute(i);
  assert.ok(text(calls).includes('للإدارة بس'), 'متوقع رفض الإدارة من هاندلر المتجر');
});
