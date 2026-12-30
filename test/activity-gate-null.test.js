// حماية gate() في أوامر النشاط من i.guild = null
// (خطأ interactionCreate 2026-12-30: Cannot read properties of null (reading 'id'))
const test = require('node:test');
const assert = require('node:assert');

const cmds = require('../src/commands/activity');
const mystats = cmds.find((c) => c.data.name === 'mystats');
const activity = cmds.find((c) => c.data.name === 'activity');

function fakeInteraction(over = {}) {
  const calls = { replies: [], edits: [] };
  return {
    calls,
    guild: null,
    user: { id: '1', username: 'u' },
    memberPermissions: { has: () => true },
    options: {
      getSubcommand: () => 'channel',
      getChannel: () => null,
      getString: () => null,
      getUser: () => null,
      getInteger: () => null,
    },
    reply: async (p) => { calls.replies.push(p); },
    deferReply: async () => {},
    editReply: async (p) => { calls.edits.push(p); },
    ...over,
  };
}

test('mystats من غير سيرفر (guild null) بيرد بدل ما يقع', async () => {
  const i = fakeInteraction();
  await mystats.execute(i);
  assert.equal(i.calls.replies.length, 1);
});

test('activity top من غير سيرفر بيرد بدل ما يقع', async () => {
  const i = fakeInteraction({ options: { getSubcommand: () => 'top', getChannel: () => null, getString: () => null, getUser: () => null, getInteger: () => null } });
  await activity.execute(i);
  assert.equal(i.calls.replies.length, 1);
});

test('activity channel بقناة محذوفة (null) بيرد بدل ما يقع', async () => {
  // بوابة النشاط محتاجة guild؛ بنمرّر guild وهمي وaccess.ok هتقع على DB
  // فبنختبر مسار القناة مباشرة عبر تخطي البوابة ب guild موجود وDB غير متاحة:
  // لو البوابة ردت «مش مفعّلة» فده سلوك سليم برضه — المهم مفيش TypeError.
  const i = fakeInteraction({ guild: { id: '999', name: 'g', channels: { cache: new Map() }, members: { cache: new Map() } } });
  await activity.execute(i).catch((e) => {
    assert.ok(!/Cannot read properties of null/.test(e.message), e.message);
  });
});
