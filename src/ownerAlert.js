const cfg = require('./config');

// تنبيه مالك السيرفر في الخاص بنسخة من إمبدات الحماية المهمة (antinuke / protection / econwatch).
// بيقف لو الإعداد protection.owner_dm_alerts = false. أي فشل (خاص مقفول...) بيتبتلع بصمت.
async function alertOwner(guild, embed) {
  try {
    const p = await cfg.get(guild.id, 'protection');
    if (p.owner_dm_alerts === false) return;
    const owner = await guild.fetchOwner().catch(() => null);
    if (!owner) return;
    await owner.send({ embeds: [embed] }).catch(() => {});
  } catch { /* تنبيه اختياري: ميوقعش أي حاجة */ }
}

module.exports = { alertOwner };
