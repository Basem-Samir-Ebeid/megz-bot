const { test } = require('node:test');
const assert = require('node:assert');
const counters = require('../src/counters');

test('default counter names are English', () => {
  assert.equal(counters.renderTemplate({ type: 'members' }, { count: 35 }), '👥 Members: 35');
  assert.equal(counters.renderTemplate({ type: 'voice' }, { count: 0 }), '🔊 Voice: 0');
  assert.equal(counters.renderTemplate({ type: 'bots' }, { count: 6 }), '🤖 Bots: 6');
});

test('existing English channel name is preserved, only number changes', () => {
  assert.equal(counters.renderTemplate({ type: 'members' }, { count: 35 }, '👥 Members: 30'), '👥 Members: 35');
  assert.equal(counters.renderTemplate({ type: 'voice' }, { count: 2 }, '🔊 In Voice'), '🔊 In Voice: 2');
  assert.equal(counters.renderTemplate({ type: 'bots' }, { count: 6 }, '🤖 Bots: 1'), '🤖 Bots: 6');
});

test('dashboard/custom template wins over existing name', () => {
  assert.equal(
    counters.renderTemplate({ type: 'members', template: '👥 الأعضاء: {count}' }, { count: 35 }, '👥 Members: 30'),
    '\u200E👥 \u2068الأعضاء\u2069: 35');
});

test('arabic name preserved but bidi-isolated so emoji stays left, number right', () => {
  assert.equal(counters.renderTemplate({ type: 'members' }, { count: 35 }, '👥 أعضاء السيرفر: 30'),
    '\u200E👥 \u2068أعضاء السيرفر\u2069: 35');
  assert.equal(counters.fixChannelName('Members: 35'), 'Members: 35');
  const once = counters.fixChannelName('👥 الأعضاء: 35');
  assert.equal(counters.fixChannelName(once), once);
});

test('legacy definitions carry no forced template', () => {
  const defs = counters.buildDefinitions({ members_channel: '1', bots_channel: '2', voice_channel: '3', counters: [] });
  assert.equal(defs.length, 3);
  assert.ok(defs.every((d) => d.template === null));
});

test('old forced Arabic default converts back to English', () => {
  assert.equal(counters.renderTemplate({ type: 'members' }, { count: 35 }, '👥 الأعضاء: 35'), '👥 Members: 35');
  assert.equal(counters.renderTemplate({ type: 'voice' }, { count: 0 }, '🔊 في الصوت: 0'), '🔊 Voice: 0');
  assert.equal(counters.renderTemplate({ type: 'bots' }, { count: 6 }, '🤖 البوتات: 6'), '🤖 Bots: 6');
});
