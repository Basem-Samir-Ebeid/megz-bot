// إصلاح فجوات تدقيق 2026-12-29: بوابة الأوامر، كاش megz_config، تصادم
// موسيقى العيلة، والمفاتيح الوهمية. تشغيل: node --test test/gaps-fix-20261229.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://test:test@localhost/test';
const access = require('../src/access');

// ---------- بوابة الاشتراك/التعطيل ----------
test('gate: every command maps to a service (only documented khatma exempt)', () => {
  const dir = path.join(__dirname, '..', 'src', 'commands');
  const uncovered = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const m = require(path.join(dir, f));
    for (const c of [].concat(m)) {
      if (!c || !c.data) continue;
      if (c.grouped) {
        for (const e of c.listing()) {
          const eff = e.path.split(' ')[1];
          if (!access.featureForCommand(eff, e.category, e.path, c.data.name)) uncovered.push(e.path);
        }
      } else if (!access.featureForCommand(c.data.name, c.category, c.data.name, c.data.name)) {
        uncovered.push(c.data.name);
      }
    }
  }
  assert.deepStrictEqual(uncovered, ['khatma']);
});

test('gate: previously uncovered categories resolve to their service', () => {
  const cases = [
    ['badges', undefined, 'badges', 'achievements'],
    ['shop', undefined, 'shop', 'economy'],
    ['points', undefined, 'points', 'economy'],
    ['staffdm', undefined, 'staffdm', 'staffdm'],
    ['weeklyreport', undefined, 'weeklyreport', 'weeklyreport'],
    ['channels', '⚙️ الإعدادات', 'channels', 'settings'],
    ['cards', '🃏 الكروت', 'cards', 'cards'],
    ['birthday', '🎂 أعياد الميلاد', 'birthday', 'birthdays'],
    ['imagine', '🎨 توليد الصور', 'imagine', 'imagine'],
    ['freegames', '🎮 ألعاب', 'freegames', 'fun'],
    ['counting', '🎮 الألعاب', 'counting', 'chatgames'],
    ['trivia', '🎯 الأسئلة', 'trivia', 'trivia'],
    ['contest', '🎯 الأسئلة', 'contest', 'quiz'],
    ['gamesweek', '🏆 الأسبوع', 'gamesweek', 'weeklygames'],
    ['family', '👨‍👩‍👧 عائلة البوتات', 'family', 'family'],
    ['suggest', '💡 الاقتراحات', 'suggest', 'suggestions'],
    ['afk', '💤 AFK', 'afk', 'afk'],
    ['poll', '📊 التصويتات', 'poll', 'polls'],
    ['activity', '📊 النشاط', 'activity', 'activity'],
    ['sticky', '📌 الرسائل الثابتة', 'sticky', 'sticky'],
    ['invites', '📨 الدعوات', 'invites', 'invitetracker'],
    ['request-access', '🔒 قفل الرومات', 'request-access', 'roomlock'],
    ['votegrant', '🛠️ الإدارة', 'votegrant', 'moderation'],
    ['requestchannel', '⚙️ الإعدادات', 'music requestchannel', 'music'],
  ];
  for (const [name, cat, p, want] of cases) {
    const top = p.split(' ')[0];
    assert.strictEqual(access.featureForCommand(name, cat, p, top)?.feature, want, p);
    assert.ok(access.LABELS[want], `label for ${want}`);
  }
});

test('gate: documented premium exemptions (basic info, family, settings)', () => {
  for (const sub of ['status', 'privacy', 'terms', 'support', 'docs', 'forgetme']) {
    const g = access.featureForCommand(sub, undefined, `info ${sub}`, 'info');
    assert.strictEqual(g.feature, 'general', sub);
    assert.strictEqual(g.premiumExempt, true, sub);
  }
  const fam = access.featureForCommand('family', undefined, 'info family', 'info');
  assert.strictEqual(fam.feature, 'family');
  assert.strictEqual(fam.premiumExempt, true);
  assert.strictEqual(access.featureForCommand('wiki', undefined, 'info wiki', 'info').premiumExempt, false);
  assert.strictEqual(access.featureForCommand('family', '👨‍👩‍👧 عائلة البوتات', 'family', 'family').premiumExempt, true);
  assert.strictEqual(access.featureForCommand('setup', '⚙️ الإعدادات', 'setup', 'setup').premiumExempt, true);
  assert.strictEqual(access.featureForCommand('cards', '🃏 الكروت', 'cards', 'cards').premiumExempt, false);
  assert.strictEqual(access.featureForCommand('khatma', '📖 الختمة', 'khatma', 'khatma'), null);
});

// ---------- كاش megz_config ----------
test('megz_config notify payload parsing (targeted + full invalidation)', () => {
  const bridge = require('../src/bridge');
  assert.deepStrictEqual(bridge.handleConfigNotify('{"guild_id":"123","service":"music"}'), { gid: '123', service: 'music' });
  assert.deepStrictEqual(bridge.handleConfigNotify('{"guild_id":"123"}'), { gid: '123', service: null });
  assert.deepStrictEqual(bridge.handleConfigNotify(''), { gid: null, service: null });
  assert.deepStrictEqual(bridge.handleConfigNotify('not json'), { gid: null, service: null });
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'bridge.js'), 'utf8');
  assert.ok(src.includes("LISTEN megz_config"), 'same listener subscribes to megz_config');
  assert.strictEqual((src.match(/new Client\(/g) || []).length, 1, 'no extra LISTEN connection');
});

// ---------- تصادم موسيقى العيلة ----------
test('music tables migration is idempotent-shaped and bot_role scoped', async () => {
  const session = require('../src/musicSession');
  assert.deepStrictEqual(Object.keys(session.MUSIC_TABLES).sort(),
    ['music_request_panel', 'music_sessions', 'music_state']);
  for (const [table, cols] of Object.entries(session.MUSIC_TABLES)) {
    const sql = session.migrateSql(table, cols).join('\n');
    assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS bot_role'), table);
    assert.ok(sql.includes("SET bot_role='main'"), `${table} legacy rows become main`);
    assert.ok(sql.includes('PRIMARY KEY (guild_id, bot_role)'), table);
    assert.ok(!/DROP TABLE|TRUNCATE|DELETE FROM/.test(sql), `${table} migration never deletes data`);
  }
  // migrateMusicTables runs every statement through the injected query fn
  const seen = [];
  await session.migrateMusicTables(async (sql) => { seen.push(sql); return { rows: [] }; });
  assert.strictEqual(seen.length, 12); // 3 tables × 4 statements
  // runtime queries are scoped to this bot only
  const control = fs.readFileSync(path.join(__dirname, '..', 'src', 'musicControl.js'), 'utf8');
  assert.ok(!control.includes("DELETE FROM music_state')"), 'boot no longer wipes all bots state');
  assert.ok(control.includes('DELETE FROM music_state WHERE bot_role=$1'));
  const sess = fs.readFileSync(path.join(__dirname, '..', 'src', 'musicSession.js'), 'utf8');
  assert.ok(sess.includes('FROM music_sessions WHERE bot_role=$1'), 'resume picks own sessions only');
});

// ---------- المفاتيح الوهمية ----------
test('bank interest: daily percent, cap, catch-up limit, safety clamp', () => {
  const { interestFor } = require('../src/features/econitems');
  const DAY = 864e5;
  assert.deepStrictEqual(interestFor(10000, 0.1, 5, DAY), { interest: 10, days: 1, rate: 0.1 });
  assert.strictEqual(interestFor(10000, 10, 5, DAY).interest, 500); // cap wins
  assert.strictEqual(interestFor(10000, 100, 0, DAY).rate, 25); // absolute safety clamp
  assert.strictEqual(interestFor(10000, 1, 5, 90 * DAY).days, 30); // catch-up capped
  assert.strictEqual(interestFor(100, 0.1, 5, DAY).interest, 0); // tiny balance accrues
  assert.strictEqual(interestFor(0, 1, 5, DAY).interest, 0);
  assert.strictEqual(interestFor(10000, 1, 5, DAY / 2).days, 0); // not a full day yet
});

test('backup restore_preset/include_* config wiring', () => {
  const b = require('../src/features/backupRestore');
  // config preset becomes the default only when the command specifies nothing
  assert.strictEqual(b.effectivePayload({}, { restore_preset: 'members' }).preset, 'members');
  assert.strictEqual(b.effectivePayload({ mode: 'merge' }, { restore_preset: 'full' }).preset, undefined);
  assert.strictEqual(b.effectivePayload({ preset: 'safe' }, { restore_preset: 'full' }).preset, 'safe');
  assert.strictEqual(b.effectivePayload({ components: ['roles'] }, { restore_preset: 'full' }).preset, undefined);
  // include_*=false drops components; explicit component choice wins
  assert.deepStrictEqual(
    b.applyIncludeConfig(['roles', 'bans', 'members', 'emojis'], { include_bans: false, include_emojis: false }, {}),
    ['roles', 'members']);
  assert.deepStrictEqual(
    b.applyIncludeConfig(['bans'], { include_bans: false }, { components: ['bans'] }), ['bans']);
});

test('music sources_off blocks by track source and by URL', () => {
  const ops = require('../src/musicOps');
  const mc = { sources_off: ['vimeo', 'apple_music'] };
  assert.strictEqual(ops.blockedReason({ title: 'x', url: 'https://vimeo.com/1' }, mc)?.kind, 'source');
  assert.strictEqual(ops.blockedReason({ title: 'x', source: 'apple_music', url: 'https://music.apple.com/x' }, mc)?.kind, 'source');
  assert.strictEqual(ops.blockedReason({ title: 'x', source: 'youtube', url: 'https://youtu.be/1' }, mc), null);
  assert.strictEqual(ops.blockedReason({ title: 'x', url: 'https://example.com/a.mp3' }, { sources_off: ['attachment'] })?.kind, 'source');
  assert.strictEqual(ops.blockedReason({ title: 'x', url: 'https://vimeo.com/1' }, {}), null);
});

test('activity retention clamp', () => {
  const activity = require('../src/activity');
  assert.strictEqual(activity._pure.clampRetention(90), 90);
  assert.strictEqual(activity._pure.clampRetention(1), 7);
  assert.strictEqual(activity._pure.clampRetention(99999), 3650);
  assert.strictEqual(activity._pure.clampRetention(undefined), 90);
});
