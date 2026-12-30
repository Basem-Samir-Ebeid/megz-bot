// اختبارات نقية: أوامر ذكية/دخل + تصعيد أوتومود + عمليات رتب جماعية + تسمية سمعة
const test = require('node:test');
const assert = require('node:assert');

const cc = require('../src/customCmds')._test;
const am = require('../src/automod');
const ops = require('../src/features/smartOps')._test;
const rep = require('../src/reputation');

test('income normalize clamps and swaps min/max', () => {
  const inc = cc.normalizeIncome({ income: { min: 500, max: 100, multipliers: [{ role: '123456789012345678', multiplier: 99 }, { role: 'bad', multiplier: 2 }] } });
  assert.strictEqual(inc.min, 100); assert.strictEqual(inc.max, 500);
  assert.strictEqual(inc.multipliers.length, 1);
  assert.strictEqual(inc.multipliers[0].multiplier, 10);
  assert.match(inc.success_msg, /\{amount\}/);
});

test('multiplier picks highest matching, never stacks', () => {
  const ms = [{ role: '111111111111111111', multiplier: 2 }, { role: '222222222222222222', multiplier: 3 }];
  assert.strictEqual(cc.pickMultiplier(['111111111111111111', '222222222222222222'], ms), 3);
  assert.strictEqual(cc.pickMultiplier([], ms), 1);
});

test('conditions AND semantics', () => {
  const ctx = { roleIds: ['111111111111111111'], channelId: '999', argsText: 'hello world', rand: 0.4 };
  assert.strictEqual(cc.evalConditions([{ type: 'has_role', value: '111111111111111111' }, { type: 'args_contains', value: 'WORLD' }], ctx), true);
  assert.strictEqual(cc.evalConditions([{ type: 'no_role', value: '111111111111111111' }], ctx), false);
  assert.strictEqual(cc.evalConditions([{ type: 'in_channel', value: '888' }], ctx), false);
  assert.strictEqual(cc.evalConditions([{ type: 'chance', value: 50 }], ctx), true);
  assert.strictEqual(cc.evalConditions([{ type: 'chance', value: 30 }], ctx), false);
  assert.strictEqual(cc.evalConditions([], ctx), true);
});

test('buttons sanitized to 5 with safe actions', () => {
  const btns = cc.sanitizeButtons({ buttons: Array.from({ length: 8 }, (_, i) => ({ label: `b${i}`, action: 'eval' })) });
  assert.strictEqual(btns.length, 5);
  assert.strictEqual(btns[0].action, 'reply');
});

test('wait formatting Arabic', () => {
  assert.match(cc.formatWait(30000), /ثانية/);
  assert.match(cc.formatWait(3600000), /ساعة/);
  assert.match(cc.formatWait(90000000), /يوم/);
});

test('escalation ladder warn->timeout->ban, ban off by default, AI never bans', () => {
  const dflt = am.escalationConfig({});
  assert.strictEqual(dflt.ban_at, 0);
  assert.strictEqual(am.nextEscalation(1, dflt, 'links'), null);
  assert.strictEqual(am.nextEscalation(2, dflt, 'links'), 'warn');
  assert.strictEqual(am.nextEscalation(3, dflt, 'links'), 'timeout');
  assert.strictEqual(am.nextEscalation(99, dflt, 'links'), 'timeout');
  const withBan = am.escalationConfig({ escalation_ban_at: 5 });
  assert.strictEqual(am.nextEscalation(5, withBan, 'links'), 'ban');
  assert.strictEqual(am.nextEscalation(5, withBan, 'ai'), 'timeout');
  assert.strictEqual(am.nextEscalation(5, am.escalationConfig({ escalation_enabled: false, escalation_ban_at: 5 }), 'links'), null);
});

test('per-rule exemptions resolve from flat keys', () => {
  const a = { links_exempt_roles: ['111111111111111111'], words_exempt_channels: ['222'] };
  const msg = { member: { roles: { cache: new Map([['111111111111111111', {}]]) } } };
  // discord.js Collection has .has like Map
  assert.strictEqual(am.isRuleExempt(a, 'links', msg, '333'), true);
  assert.strictEqual(am.isRuleExempt(a, 'words', msg, '222'), true);
  assert.strictEqual(am.isRuleExempt(a, 'words', msg, '333'), false);
});

test('bulk plan filters, skips already-correct, caps', () => {
  const mk = (id, bot, roles) => ({ id, user: { bot }, roles: { cache: new Map(roles.map((r) => [r, {}])) } });
  const members = [mk('1', false, []), mk('2', false, ['R']), mk('3', true, []), mk('4', false, ['F'])];
  let plan = ops.planBulk(members, { action: 'add', roleId: 'R', filter: 'humans', cap: 200 });
  assert.deepStrictEqual(plan.targets.map((m) => m.id), ['1', '4']);
  plan = ops.planBulk(members, { action: 'remove', roleId: 'R', filter: 'all', cap: 200 });
  assert.deepStrictEqual(plan.targets.map((m) => m.id), ['2']);
  plan = ops.planBulk(members, { action: 'add', roleId: 'R', filter: 'no_role', filterRoleId: 'F', cap: 200 });
  assert.deepStrictEqual(plan.targets.map((m) => m.id), ['1']);
  plan = ops.planBulk(members, { action: 'add', roleId: 'R', filter: 'all', cap: 2 });
  assert.strictEqual(plan.targets.length, 2); assert.strictEqual(plan.truncated, true); assert.strictEqual(plan.matched, 3);
});

test('reputation label rename with clamps', () => {
  assert.deepStrictEqual(rep.label({}), { name: 'سمعة', emoji: '⭐' });
  assert.deepStrictEqual(rep.label({ name: 'نقاط الشرف', emoji: '🏆' }), { name: 'نقاط الشرف', emoji: '🏆' });
  assert.strictEqual(rep.label({ name: 'x'.repeat(50) }).name.length, 30);
});
