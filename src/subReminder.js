const { EmbedBuilder } = require('discord.js');
const db = require('./db');

const REMIND_DAYS = 3;

async function getSetting(key) {
  const { rows } = await db.q('SELECT value FROM platform_settings WHERE key=$1', [key]);
  const v = rows[0]?.value;
  return typeof v === 'string' ? v.trim() : '';
}

async function send(client, embed, userId, channelId) {
  let sent = false;
  if (userId) {
    try { const u = await client.users.fetch(userId); await u.send({ embeds: [embed] }); sent = true; }
    catch (e) { console.error('[sub-reminder] DM failed:', e.message); }
  }
  if (channelId) {
    try { const ch = await client.channels.fetch(channelId); await ch.send({ embeds: [embed] }); sent = true; }
    catch (e) { console.error('[sub-reminder] channel failed:', e.message); }
  }
  return sent;
}

// تذكير قبل انتهاء الاشتراك بـ 3 أيام (مرة واحدة لكل تاريخ انتهاء)
async function checkExpiry(client, userId, channelId) {
  const { rows } = await db.q(
    `SELECT s.guild_id, s.expires_at, p.name AS plan_name FROM subscriptions s LEFT JOIN plans p ON p.id=s.plan_id
     WHERE s.expires_at > NOW() AND s.expires_at <= NOW() + make_interval(days => $1)
       AND (s.reminded_for IS NULL OR s.reminded_for <> s.expires_at) ORDER BY s.expires_at LIMIT 20`, [REMIND_DAYS]);
  const base = (process.env.DASHBOARD_URL || 'https://megz-dashboard.vercel.app').replace(/\/$/, '');
  for (const r of rows) {
    const guild = client.guilds.cache.get(r.guild_id);
    const left = Math.max(0, Math.ceil((new Date(r.expires_at) - Date.now()) / 864e5));
    const embed = new EmbedBuilder()
      .setColor(0xf1c40f)
      .setTitle('⏰ اشتراك قرب يخلص')
      .addFields(
        { name: 'السيرفر', value: `${guild?.name || 'غير معروف'} (\`${r.guild_id}\`)` },
        { name: 'الخطة', value: r.plan_name || '—', inline: true },
        { name: 'باقي', value: `${left} يوم`, inline: true },
        { name: 'بينتهي', value: `<t:${Math.floor(new Date(r.expires_at).getTime() / 1000)}:F>` },
      )
      .setDescription(`ممكن تجدّد أو تمدد من لوحة المالك:\n${base}/admin`);
    if (await send(client, embed, userId, channelId)) await db.q('UPDATE subscriptions SET reminded_for=$2 WHERE guild_id=$1', [r.guild_id, r.expires_at]);
  }
}

// تقرير إيرادات الشهر اللي فات (أول يوم/أي يوم بعده لو البوت كان واقف)
async function checkMonthly(client, userId, channelId) {
  const { rows: [cur] } = await db.q(`SELECT to_char(NOW() AT TIME ZONE 'Africa/Cairo','YYYY-MM') AS m, to_char((NOW() AT TIME ZONE 'Africa/Cairo') - interval '1 month','YYYY-MM') AS prev`);
  const last = await getSetting('last_report_month');
  if (last === cur.m) return;
  if (!last) { // أول تشغيل: ما نبعتش تقرير قديم، بس نسجل الشهر الحالي
    await db.q(`INSERT INTO platform_settings(key,value) VALUES('last_report_month',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(cur.m)]);
    return;
  }
  const { rows: [t] } = await db.q(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount_num),0)::float AS total FROM payment_requests
     WHERE status='approved' AND to_char(decided_at AT TIME ZONE 'Africa/Cairo','YYYY-MM')=$1`, [cur.prev]);
  const embed = new EmbedBuilder()
    .setColor(0x2ecc71)
    .setTitle(`📊 تقرير إيرادات ${cur.prev}`)
    .addFields({ name: 'الإيراد', value: `${t.total.toLocaleString('en-US')} جنيه`, inline: true }, { name: 'عدد العمليات', value: String(t.n), inline: true });
  if (await send(client, embed, userId, channelId)) {
    await db.q(`INSERT INTO platform_settings(key,value) VALUES('last_report_month',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(cur.m)]);
  }
}

async function check(client) {
  const userId = await getSetting('notify_user_id');
  const channelId = await getSetting('reminder_channel_id');
  if (!userId && !channelId) return;
  await checkExpiry(client, userId, channelId);
  await checkMonthly(client, userId, channelId);
}

async function startSubReminder(client) {
  try {
    await db.q('ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS reminded_for TIMESTAMPTZ');
    await db.q('ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS amount_num NUMERIC');
  } catch (e) { console.error('[sub-reminder] schema:', e.message); }
  const run = () => check(client).catch((e) => console.error('[sub-reminder]', e.message));
  setTimeout(run, 30000);
  setInterval(run, 60 * 60 * 1000);
}

module.exports = { startSubReminder };
