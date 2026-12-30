// MeGz: تذكير انتهاء الاشتراكات + تقرير إيرادات الشهر (ملف مستقل، مفيش تعديل على أي ملف تاني).
// بيبعت لصاحب البوت: (1) تنبيه قبل انتهاء أي اشتراك بـ 3 أيام (مرة واحدة لكل تاريخ انتهاء)،
// (2) تقرير إيرادات الشهر اللي فات في أول يوم من الشهر الجديد.
// الوجهة من لوحة المالك: notify_user_id (خاص) و/أو reminder_channel_id (روم). لو الاتنين فاضيين مش بيبعت حاجة.
const { Events, EmbedBuilder } = require('discord.js');
const db = require('../db');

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
    if (await send(client, embed, userId, channelId)) await db.q('UPDATE subscriptions SET reminded_for=expires_at WHERE guild_id=$1', [r.guild_id]); // من الداتابيز مباشرة: تاريخ JS بيقصّ الميكروثواني فكان التذكير بيتكرر
  }
}

async function checkMonthly(client, userId, channelId) {
  const { rows: [cur] } = await db.q(`SELECT to_char(NOW() AT TIME ZONE 'Africa/Cairo','YYYY-MM') AS m, to_char((NOW() AT TIME ZONE 'Africa/Cairo') - interval '1 month','YYYY-MM') AS prev`);
  const last = await getSetting('last_report_month');
  if (last === cur.m) return;
  const save = () => db.q(`INSERT INTO platform_settings(key,value) VALUES('last_report_month',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(cur.m)]);
  if (!last) { await save(); return; } // أول تشغيل: نسجّل الشهر الحالي من غير ما نبعت تقرير قديم
  const { rows: [t] } = await db.q(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount_num),0)::float AS total FROM payment_requests
     WHERE status='approved' AND to_char(decided_at AT TIME ZONE 'Africa/Cairo','YYYY-MM')=$1`, [cur.prev]);
  const embed = new EmbedBuilder()
    .setColor(0x2ecc71)
    .setTitle(`📊 تقرير إيرادات ${cur.prev}`)
    .addFields({ name: 'الإيراد', value: `${t.total.toLocaleString('en-US')} جنيه`, inline: true }, { name: 'عدد العمليات', value: String(t.n), inline: true });
  if (await send(client, embed, userId, channelId)) await save();
}

// ============================================================
// إضافات موجة النمو (2026-12-10): تذكير العملاء + إشعارات الإحالة
// ============================================================
const dashBase = () => (process.env.DASHBOARD_URL || 'https://megz-dashboard.vercel.app').replace(/\/$/, '');

async function ensureGrowthTables() {
  await db.q(`CREATE TABLE IF NOT EXISTS sub_customer_reminders (
    guild_id TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, stage TEXT NOT NULL,
    sent_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, expires_at, stage))`);
  await db.q(`CREATE TABLE IF NOT EXISTS guild_referrals (
    id SERIAL PRIMARY KEY, referrer_guild TEXT NOT NULL, referred_guild TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL, bound_at TIMESTAMPTZ DEFAULT NOW(), rewarded_at TIMESTAMPTZ,
    reward_kind TEXT, notified_at TIMESTAMPTZ)`);
  await db.q(`CREATE TABLE IF NOT EXISTS referral_credits (
    id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, days INT NOT NULL DEFAULT 30,
    source_guild TEXT, status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT NOW(), applied_at TIMESTAMPTZ)`);
}

// تذكير مالك السيرفر نفسه (العميل): قبل انتهاء اشتراك سيرفره بـ 3 أيام + بعد انتهائه بيوم.
// مرة واحدة لكل تاريخ انتهاء ولكل مرحلة (مفتاح الجدول). لو الخاص مقفول بنتخطى بهدوء وبنعيد المحاولة في الفحص الجاي.
async function checkCustomerReminders(client) {
  const stages = [
    { stage: 'before', cond: `s.expires_at > NOW() AND s.expires_at <= NOW() + make_interval(days => ${REMIND_DAYS})` },
    { stage: 'after', cond: `s.expires_at <= NOW() - INTERVAL '1 day' AND s.expires_at >= NOW() - INTERVAL '4 days'` },
  ];
  for (const { stage, cond } of stages) {
    const { rows } = await db.q(
      `SELECT s.guild_id, s.expires_at, p.name AS plan_name FROM subscriptions s LEFT JOIN plans p ON p.id=s.plan_id
       WHERE ${cond} AND NOT EXISTS (
         SELECT 1 FROM sub_customer_reminders r WHERE r.guild_id=s.guild_id AND r.expires_at=s.expires_at AND r.stage=$1
       ) ORDER BY s.expires_at LIMIT 20`, [stage]);
    for (const r of rows) {
      const guild = client.guilds.cache.get(r.guild_id);
      if (!guild?.ownerId) continue;
      const owner = await client.users.fetch(guild.ownerId).catch(() => null);
      if (!owner) continue;
      const ts = Math.floor(new Date(r.expires_at).getTime() / 1000);
      const left = Math.ceil((new Date(r.expires_at) - Date.now()) / 864e5);
      const link = `${dashBase()}/dashboard/${r.guild_id}/subscription`;
      const embed = new EmbedBuilder().setColor(0xf1c40f);
      if (stage === 'before') {
        embed.setTitle('⏰ اشتراك سيرفرك قرب يخلص')
          .setDescription(`اشتراك سيرفر **${guild.name}** (خطة ${r.plan_name || '—'}) هينتهي <t:${ts}:F> — باقي ${left} يوم.\n\n**للتجديد:** ادخل صفحة الاشتراك من الزر/الرابط تحت، حوّل قيمة الخطة على **InstaPay** الموضّح في الصفحة، وابعت طلب التجديد — التفعيل يدوي وبيتم في أقرب وقت.\n${link}`);
      } else {
        embed.setTitle('⌛ اشتراك سيرفرك انتهى')
          .setDescription(`اشتراك سيرفر **${guild.name}** (خطة ${r.plan_name || '—'}) انتهى <t:${ts}:F>، والخدمات المدفوعة اتقفلت مؤقتًا.\n\n**للتجديد:** ادخل صفحة الاشتراك، حوّل قيمة الخطة على **InstaPay** الموضّح في الصفحة، وابعت طلب التجديد — التفعيل يدوي وبيتم في أقرب وقت، وكل إعداداتك محفوظة زي ما هي.\n${link}`);
      }
      try {
        await owner.send({ embeds: [embed] });
        await db.q('INSERT INTO sub_customer_reminders(guild_id, expires_at, stage) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [r.guild_id, r.expires_at, stage]);
      } catch (e) { console.error('[sub-reminder] customer DM failed:', e.message); /* خاص مقفول: تخطي بهدوء */ }
    }
  }
}

// إشعار المُحيل لما مكافأة الإحالة تنزل (تمديد فوري أو رصيد أيام) — البوت بيعلّمها notified بعد الإرسال.
async function checkReferralNotices(client) {
  const { rows } = await db.q(
    `SELECT * FROM guild_referrals WHERE rewarded_at IS NOT NULL AND notified_at IS NULL ORDER BY rewarded_at LIMIT 10`);
  for (const r of rows) {
    const guild = client.guilds.cache.get(r.referrer_guild);
    if (!guild?.ownerId) continue;
    const owner = await client.users.fetch(guild.ownerId).catch(() => null);
    if (!owner) continue;
    const referred = client.guilds.cache.get(r.referred_guild);
    const embed = new EmbedBuilder().setColor(0xf1c40f).setTitle('🎉 مكافأة إحالة وصلت!')
      .setDescription(r.reward_kind === 'credit'
        ? `سيرفر **${referred?.name || r.referred_guild}** اشترك في M̷e̷G̷z̷ عن طريق رابط إحالة سيرفرك **${guild.name}**، فاتسجل لك **30 يوم** رصيد إحالة — هيتضافوا تلقائيًا مع أول تجديد أو تفعيل لاشتراك سيرفرك. شكرًا إنك بتكبّر مجتمع M̷e̷G̷z̷ 💛`
        : `سيرفر **${referred?.name || r.referred_guild}** اشترك في M̷e̷G̷z̷ عن طريق رابط إحالة سيرفرك **${guild.name}**، فاتضاف **30 يوم** لاشتراك سيرفرك الحالي تلقائيًا. شكرًا إنك بتكبّر مجتمع M̷e̷G̷z̷ 💛`);
    try {
      await owner.send({ embeds: [embed] });
      await db.q('UPDATE guild_referrals SET notified_at=NOW() WHERE id=$1', [r.id]);
    } catch (e) { console.error('[sub-reminder] referral DM failed:', e.message); }
  }
}

async function check(client) {
  const userId = await getSetting('notify_user_id');
  const channelId = await getSetting('reminder_channel_id');
  if (!userId && !channelId) return;
  await checkExpiry(client, userId, channelId);
  await checkMonthly(client, userId, channelId);
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    try {
      await db.q('ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS reminded_for TIMESTAMPTZ');
      await db.q('ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS amount_num NUMERIC');
      await ensureGrowthTables();
    } catch (e) { console.error('[sub-reminder] schema:', e.message); }
    const run = () => {
      check(client).catch((e) => console.error('[sub-reminder]', e.message));
      checkCustomerReminders(client).catch((e) => console.error('[sub-reminder:customer]', e.message));
      checkReferralNotices(client).catch((e) => console.error('[sub-reminder:referral]', e.message));
    };
    setTimeout(run, 40000).unref();
    setInterval(run, 60 * 60 * 1000).unref();
  },
};
