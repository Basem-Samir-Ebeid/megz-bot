const { Events } = require('discord.js');
const cfg = require('../config');
const { embed } = require('../utils');
const { log } = require('../log');
const { alertOwner } = require('../ownerAlert');
const access = require('../access');

const raids = new Map();
const rejoins = new Map();

module.exports = {
  name: Events.GuildMemberAdd,
  async execute(m) {
    if (m.id === m.client.user.id) return;
    if (!(await access.ok(m.guild.id, 'protection'))) return;
    const p = await cfg.get(m.guild.id, 'protection');
    // كل تحذيرات الحماية بتروح للسجل + نسخة خاص لمالك السيرفر (لو التنبيهات مفعّلة)
    const warn = async (title, text) => {
      const e = embed(text, title);
      await Promise.all([log(m.guild, e, 'moderation'), alertOwner(m.guild, e)]);
    };

    // منع البوتات غير المصرّح بيها
    if (m.user.bot) {
      if (!p.block_bots) return;
      const allowed = String(p.allowed_bots || '').split(/[,\s]+/).filter(Boolean);
      if (allowed.includes(m.id)) return;
      await m.kick('MeGz: حماية من البوتات').catch(() => {});
      return warn('🛡️ بوت اتطرد', `**البوت:** ${m.user.tag} (${m.id})`);
    }

    // الحد الأدنى لعمر الحساب
    if (p.min_account_days > 0) {
      const age = (Date.now() - m.user.createdTimestamp) / 864e5;
      if (age < p.min_account_days) {
        await m.send(`حسابك جديد جدًا للدخول لـ **${m.guild.name}** (لازم ${p.min_account_days} يوم على الأقل).`).catch(() => {});
        await m.kick('MeGz: حساب جديد').catch(() => {});
        return warn('🛡️ حساب جديد اتطرد', `**العضو:** ${m.user.tag}\n**عمر الحساب:** ${Math.floor(age)} يوم`);
      }
    }

    // مانع الدخول المتكرر
    if (Number(p.rejoin_limit) > 0) {
      const k = `${m.guild.id}:${m.id}`, now = Date.now();
      const arr = (rejoins.get(k) || []).filter((t) => now - t < (Number(p.rejoin_minutes) || 10) * 60000);
      arr.push(now); rejoins.set(k, arr);
      if (arr.length >= p.rejoin_limit) {
        rejoins.delete(k);
        await m.ban({ reason: 'MeGz: دخول وخروج متكرر' }).catch(() => {});
        return warn('🛡️ حظر دخول متكرر', `**العضو:** ${m.user.tag}
دخل ${arr.length} مرة خلال ${p.rejoin_minutes} دقيقة.`);
      }
    }

    // حماية من الهجوم الجماعي (Raid)
    if (p.raid_enabled) {
      const now = Date.now();
      const st = raids.get(m.guild.id) || { times: [], until: 0 };
      st.times = st.times.filter((t) => now - t < p.raid_seconds * 1000);
      st.times.push(now);
      if (st.times.length >= p.raid_joins && st.until < now) {
        st.until = now + p.raid_minutes * 60000;
        warn('🚨 هجوم جماعي', `دخل ${st.times.length} عضو في ${p.raid_seconds} ثانية.\nأي عضو جديد هيتطرد لمدة ${p.raid_minutes} دقيقة.`);
      }
      raids.set(m.guild.id, st);
      if (st.until > now) await m.kick('MeGz: وضع الحماية من الهجوم').catch(() => {});
    }
  },
};
