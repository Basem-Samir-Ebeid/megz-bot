const db = require('../db');

// رتبة «مشترك»: بتتدّي لما الداشبورد يسجّل صف pending في member_sub_roles، وبتتشال لما اشتراك السيرفر يخلص.
async function grant(client) {
  const { rows } = await db.q("SELECT * FROM member_sub_roles WHERE status='pending' ORDER BY id LIMIT 10");
  for (const r of rows) {
    let status = 'active', note = '';
    try {
      const guild = client.guilds.cache.get(r.role_guild_id);
      if (!guild) throw Object.assign(new Error('البوت مش في سيرفر الدعم'), { final: true });
      const role = guild.roles.cache.get(r.role_id);
      if (!role) throw Object.assign(new Error('الرتبة مش موجودة'), { final: true });
      if (role.managed || role.position >= guild.members.me.roles.highest.position) throw Object.assign(new Error('الرتبة أعلى من رتبة البوت'), { final: true });
      const m = await guild.members.fetch(r.user_id).catch(() => null);
      if (!m) throw new Error('العضو مش في سيرفر الدعم (هحاول تاني)');
      if (!m.roles.cache.has(role.id)) await m.roles.add(role, 'اشتراك مفعّل (MeGz)');
      // تغيير خطة (عادي <-> VIP): نشيل الرتبة القديمة لو مفيش اشتراك تاني فعّال بيستخدمها
      if (r.prev_role_id && r.prev_role_id !== role.id) {
        const { rows: still } = await db.q(
          `SELECT 1 FROM member_sub_roles m2 JOIN subscriptions s ON s.guild_id=m2.sub_guild_id AND s.expires_at > NOW()
           WHERE m2.user_id=$1 AND m2.role_guild_id=$2 AND m2.role_id=$3 AND m2.status='active' AND m2.id<>$4 LIMIT 1`, [r.user_id, r.role_guild_id, r.prev_role_id, r.id]);
        if (!still.length && m.roles.cache.has(r.prev_role_id)) await m.roles.remove(r.prev_role_id, 'تغيير الخطة (MeGz)').catch(() => {});
        await db.q("UPDATE member_sub_roles SET prev_role_id='' WHERE id=$1", [r.id]);
      }
    } catch (e) {
      note = String(e.message || e).slice(0, 150);
      status = e.final || r.attempts >= 288 ? 'failed' : 'pending'; // محاولة كل 5 دقايق لحد يوم (288 محاولة)
      await db.q('UPDATE member_sub_roles SET status=$2, note=$3, attempts=attempts+1, updated_at=NOW() WHERE id=$1', [r.id, status, note]);
      continue;
    }
    await db.q('UPDATE member_sub_roles SET status=$2, note=$3, updated_at=NOW() WHERE id=$1', [r.id, status, note]);
  }
}

async function revoke(client) {
  const { rows } = await db.q(
    `SELECT m.* FROM member_sub_roles m WHERE m.status='active'
       AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.guild_id=m.sub_guild_id AND s.expires_at > NOW()) LIMIT 20`);
  for (const r of rows) {
    try {
      // لو العضو لسه عنده اشتراك تاني فعّال بنفس الرتبة منشيلهاش
      const { rows: other } = await db.q(
        `SELECT 1 FROM member_sub_roles m2 JOIN subscriptions s ON s.guild_id=m2.sub_guild_id AND s.expires_at > NOW()
         WHERE m2.user_id=$1 AND m2.role_guild_id=$2 AND m2.role_id=$3 AND m2.status='active' AND m2.id<>$4 LIMIT 1`, [r.user_id, r.role_guild_id, r.role_id, r.id]);
      if (!other.length) {
        const guild = client.guilds.cache.get(r.role_guild_id);
        const m = guild ? await guild.members.fetch(r.user_id).catch(() => null) : null;
        if (m && m.roles.cache.has(r.role_id)) await m.roles.remove(r.role_id, 'انتهى الاشتراك (MeGz)');
      }
      await db.q("UPDATE member_sub_roles SET status='removed', updated_at=NOW() WHERE id=$1", [r.id]);
    } catch (e) {
      await db.q('UPDATE member_sub_roles SET note=$2, updated_at=NOW() WHERE id=$1', [r.id, String(e.message).slice(0, 150)]);
    }
  }
}

function init(client) {
  db.q(`CREATE TABLE IF NOT EXISTS member_sub_roles (
    id SERIAL PRIMARY KEY, user_id TEXT, sub_guild_id TEXT, role_guild_id TEXT, role_id TEXT,
    status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, note TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE (user_id, sub_guild_id))`)
    .then(() => db.q(`ALTER TABLE member_sub_roles ADD COLUMN IF NOT EXISTS prev_role_id TEXT DEFAULT ''`))
    .catch((e) => console.error('[subroles] schema:', e.message));
  let busy = false;
  setInterval(async () => {
    if (busy) return; busy = true;
    try { await grant(client); await revoke(client); } catch (e) { console.error('[subroles]', e.message); }
    busy = false;
  }, 5 * 60000); // تخفيض Neon: رتب المشتركين كل 5 دقايق
}

module.exports = { init };
