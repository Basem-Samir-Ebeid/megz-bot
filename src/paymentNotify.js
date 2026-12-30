const { EmbedBuilder } = require('discord.js');
const db = require('./db');

async function getSetting(key) {
  const { rows } = await db.q('SELECT value FROM platform_settings WHERE key=$1', [key]);
  const v = rows[0]?.value;
  return typeof v === 'string' ? v.trim() : '';
}

async function check(client) {
  const { rows } = await db.q("SELECT * FROM payment_requests WHERE status='pending' AND COALESCE(notified,false)=false ORDER BY id LIMIT 10");
  if (!rows.length) return;
  const userId = await getSetting('notify_user_id');
  const channelId = await getSetting('notify_channel_id');
  if (!userId && !channelId) return; // not configured yet, try again later
  const base = (process.env.DASHBOARD_URL || 'https://megz-dashboard.vercel.app').replace(/\/$/, '');
  for (const r of rows) {
    const guild = client.guilds.cache.get(r.guild_id);
    const embed = new EmbedBuilder()
      .setColor(0x6c63ff)
      .setTitle('💰 طلب دفع جديد (InstaPay)')
      .addFields(
        { name: 'السيرفر', value: `${guild?.name || 'غير معروف'} (\`${r.guild_id}\`)` },
        { name: 'مقدّم الطلب', value: `${r.user_name || ''} (\`${r.user_id}\`)` },
        { name: 'المبلغ', value: r.amount_text || '—', inline: true },
        { name: 'المدة', value: `${r.days || 30} يوم`, inline: true },
        { name: 'مرجع التحويل', value: r.reference || '—' },
      )
      .setDescription(`راجع التحويل على InstaPay ثم وافق من لوحة المالك:\n${base}/admin`)
      .setTimestamp(new Date(r.created_at));
    let sent = false;
    if (userId) {
      try { const u = await client.users.fetch(userId); await u.send({ embeds: [embed] }); sent = true; }
      catch (e) { console.error('[payment-notify] DM failed:', e.message); }
    }
    if (channelId) {
      try { const ch = await client.channels.fetch(channelId); await ch.send({ embeds: [embed] }); sent = true; }
      catch (e) { console.error('[payment-notify] channel failed:', e.message); }
    }
    if (sent) await db.q('UPDATE payment_requests SET notified=true WHERE id=$1', [r.id]);
  }
}

function startPaymentNotify(client) {
  const run = () => check(client).catch((e) => console.error('[payment-notify]', e.message));
  setTimeout(run, 15000);
  setInterval(run, 5 * 60000); // تخفيض Neon: إشعار طلبات الدفع كل 5 دقايق
}

module.exports = { startPaymentNotify };
