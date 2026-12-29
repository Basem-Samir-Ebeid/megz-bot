const { Routes } = require('discord.js');
const botRole = require('./botRole');
const db = require('./db');
const cfg = require('./config');
const access = require('./access');

async function makeBackup(client, guild, kind = 'auto') {
  const [channels, roles] = await Promise.all([
    client.rest.get(Routes.guildChannels(guild.id)),
    client.rest.get(Routes.guildRoles(guild.id)),
  ]);
  const data = { guild: { id: guild.id, name: guild.name }, roles, channels, createdAt: new Date().toISOString() };
  try { const rich = await require('./features/backupRestore').buildSnapshot(guild); data.bans = rich.bans; data.emojis = rich.emojis; data.members = rich.members; data.guild = { ...data.guild, ...rich.guild }; data.v = 2; } catch { /* keep v1 */ }
  // لقطة الإعدادات: لو فشلت، النسخة بتتبنى من غيرها (settings: null) ومتوقفش النسخ
  try {
    const [sc, gs, ss] = await Promise.all([
      db.q('SELECT service, config FROM service_config WHERE guild_id=$1', [guild.id]),
      db.q('SELECT * FROM guild_settings WHERE guild_id=$1', [guild.id]),
      db.q('SELECT service, enabled, disabled_commands FROM service_state WHERE guild_id=$1', [guild.id]),
    ]);
    data.settings = { service_config: sc.rows, guild_settings: gs.rows[0] || null, service_state: ss.rows };
  } catch (e) { console.error('[backup:settings]', e.message); data.settings = null; }
  await db.q('INSERT INTO backups(guild_id,kind,data) VALUES($1,$2,$3)', [guild.id, kind, JSON.stringify(data)]);
  const tier = await access.planTier(guild.id, 'backup').catch(() => 0);
  const keepCap = tier >= 2 ? 10 : tier >= 1 ? 5 : 3;
  const keep = Math.min(keepCap, Math.max(1, Number((await cfg.get(guild.id, 'backup')).keep) || 5));
  await db.q(
    `DELETE FROM backups WHERE guild_id=$1 AND kind=$2 AND id NOT IN (
       SELECT id FROM backups WHERE guild_id=$1 AND kind=$2 ORDER BY id DESC LIMIT $3)`, [guild.id, kind, keep]);
}

async function statsJob(client) {
  for (const g of client.guilds.cache.values()) {
    const s = await cfg.get(g.id, 'stats');
    if (!s.members_channel && !s.bots_channel && !s.voice_channel) continue;
    if (!(await access.ok(g.id, 'stats'))) continue;
    const counters = require('./counters');
    const rename = async (id, type, count) => {
      const ch = id && g.channels.cache.get(id);
      if (!ch) return;
      const name = counters.renderTemplate({ type }, { count }, ch.name);
      if (ch.name !== name) await ch.setName(name).catch(() => {});
    };
    await rename(s.members_channel, 'members', g.memberCount);
    if (s.bots_channel) {
      await g.members.fetch().catch(() => {});
      const n = g.members.cache.filter((m) => m.user.bot).size;
      await rename(s.bots_channel, 'bots', n);
    }
    const v = g.voiceStates.cache.filter((x) => x.channelId && !x.member?.user.bot).size;
    await rename(s.voice_channel, 'voice', v);
  }
}

async function tempVoiceCleanup(client) {
  const { rows } = await db.q('SELECT channel_id FROM temp_voice');
  for (const r of rows) {
    const ch = client.channels.cache.get(r.channel_id);
    if (!ch) { await db.q('DELETE FROM temp_voice WHERE channel_id=$1', [r.channel_id]); continue; }
    if (ch.members?.size === 0) {
      await ch.delete('M̷e̷G̷z̷: روم مؤقت فاضي').catch(() => {});
      await db.q('DELETE FROM temp_voice WHERE channel_id=$1', [r.channel_id]);
    }
  }
}

async function autoBackups(client) {
  for (const g of client.guilds.cache.values()) {
    const b = await cfg.get(g.id, 'backup');
    if (!b.auto || !(await access.ok(g.id, 'backup'))) continue;
    const { rows } = await db.q("SELECT MAX(created_at) AS t FROM backups WHERE guild_id=$1 AND kind='auto'", [g.id]);
    const last = rows[0].t ? new Date(rows[0].t).getTime() : 0;
    const tier = await access.planTier(g.id, 'backup').catch(() => 0);
    const minH = tier >= 2 ? 1 : tier >= 1 ? 12 : 24; // جدول أسرع من اليومي = Prime+
    const everyH = Math.max(minH, Number(b.interval_hours) || 24);
    if (Date.now() - last < everyH * 36e5) continue;
    // وقت يومي ثابت اختياري (HH:MM بتوقيت schedule_tz) — بيتنفذ في أول فحص بعد الوقت ده
    if (/^\d{1,2}:\d{2}$/.test(String(b.schedule_time || ''))) {
      const nowTz = new Date().toLocaleTimeString('en-GB', { timeZone: b.schedule_tz || 'Africa/Cairo', hour12: false }).slice(0, 5);
      const [hh, mm] = String(b.schedule_time).split(':').map(Number);
      const target = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      if (nowTz < target) continue;
      const lastDay = last ? new Date(last).toLocaleDateString('en-CA', { timeZone: b.schedule_tz || 'Africa/Cairo' }) : '';
      const today = new Date().toLocaleDateString('en-CA', { timeZone: b.schedule_tz || 'Africa/Cairo' });
      if (lastDay === today) continue;
    }
    await makeBackup(client, g, 'auto');
  }
}

async function voiceOnlineJob(client) {
  for (const g of client.guilds.cache.values()) {
    // الدمج: مراكز فويس أونلاين بقت جزء من خدمة stats. بنقرأ hubs منها الأول،
    // ولو فاضية بنقع على إعدادات خدمة voiceonline القديمة زي ما هي (توافق خلفي لأي سيرفر مظبطها قبل الدمج).
    const s = await cfg.get(g.id, 'stats');
    let hubs = [...(s.hubs || [])];
    let allowed = hubs.length && (await access.ok(g.id, 'stats').catch(() => false));
    if (!hubs.length) {
      const v = await cfg.get(g.id, 'voiceonline');
      hubs = [...(v.hubs || [])];
      if (v.channel) hubs.push({ channel: v.channel, template: v.template, ignore_channels: [], ignore_bots: true });
      allowed = hubs.length && (await access.ok(g.id, 'voiceonline').catch(() => false));
    }
    if (!allowed) continue;
    for (const h of hubs) {
      const ch = g.channels.cache.get(h.channel);
      const n = [...g.voiceStates.cache.values()].filter((s) => s.channelId && !(h.ignore_channels || []).includes(s.channelId) && !(h.ignore_bots !== false && s.member?.user.bot)).length;
      const name = String(h.template || '🔊 متواجدين: {count}').replaceAll('{count}', n).replaceAll('[count]', n).slice(0, 100);
      if (ch && ch.name !== name) await ch.setName(name).catch(() => {});
    }
  }
}

async function pruneLogs() {
  await db.q("DELETE FROM event_log WHERE created_at < NOW() - INTERVAL '30 days'");
  await db.q("DELETE FROM audit_log WHERE created_at < NOW() - INTERVAL '90 days'");
  await db.q("DELETE FROM channel_stats WHERE day < CURRENT_DATE - 45");
  await db.q("DELETE FROM bot_commands WHERE status IN ('done','expired') AND created_at < NOW() - INTERVAL '7 days'").catch(() => {});
  await db.q("DELETE FROM scheduled_messages WHERE status='done' AND COALESCE(last_run, created_at) < NOW() - INTERVAL '30 days'").catch(() => {});
  await db.q("DELETE FROM daily_stats WHERE day < CURRENT_DATE - 180").catch(() => {});
  await db.q("DELETE FROM member_daily_stats WHERE day < CURRENT_DATE - 90").catch(() => {});
}

// تشغيل مهمة مجدولة بأمان تام: الخطأ المتزامن، والوعد المرفوض، وقيمة الرجوع اللي مش وعد أصلًا
// (دالة متزامنة بترجع undefined زي automod.start قديمًا) — كلها بتتلقط وبتتسجل، وعمرها ما توقّع البوت.
// النسخة القديمة كانت بتعمل fn(client).catch(...) مباشرة: أي دالة ترجع undefined كانت بتضرب
// TypeError جوه التايمر → uncaughtException → خروج وكراش لوب مع كل إقلاع.
function runJob(name, fn, client) {
  return Promise.resolve()
    .then(() => fn(client))
    .catch((e) => console.error(`[job:${name}]`, e.message));
}

function startJobs(client) {
  const safe = (name, fn, every, first) => {
    const run = () => { runJob(name, fn, client); };
    setTimeout(run, first);
    setInterval(run, every);
  };
  if (botRole.me.role !== 'main' && botRole.me.role !== 'quran') return; // مهام العيلة: الأساسي + بوت القرآن بس
  if (botRole.me.role === 'quran') {
    // كل الخدمات الإسلامية على بوت القرآن: الإذاعة + الأذكار/الأدعية/الآيات + الأذان
    safe('quranradio', (c) => require('./quranRadio').tick(c), 30000, 25000);
    safe('islamic', (c) => require('./islamic').periodic(c), 60000, 55000);
    safe('prayer', (c) => require('./islamic').prayerJob(c), 60000, 50000);
    return;
  }
  safe('prune', pruneLogs, 24 * 3600000, 90000);
  safe('stats', statsJob, 10 * 60000, 30000);
  safe('voiceonline', voiceOnlineJob, 10 * 60000, 40000);
  safe('voice', (c) => require('./levels').voiceTick(c), 60000, 45000);
  safe('tempvoice', tempVoiceCleanup, 5 * 60000, 20000);
  safe('backups', autoBackups, 30 * 60000, 60000);
  safe('autopurge', (c) => require('./purge').sweep(c), 5 * 60000, 70000);
  safe('phishing', (c) => require('./automod').start(c), 12 * 3600000, 15000);
  safe('events', (c) => require('./eventsCore').tick(c), 60000, 35000);
  safe('counting-champion', (c) => require('./events/chatgames')._t.championSweep(c), 6 * 3600000, 120000);
  safe('bank-interest', () => require('./features/econitems').bankInterestSweep(), 3600000, 180000);
}

module.exports = { startJobs, makeBackup, _t: { runJob } };
