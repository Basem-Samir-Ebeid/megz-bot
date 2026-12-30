const { Events, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const msgs = require('../message');
const stats = require('../stats');
const invites = require('../invites');
const { renderWelcome } = require('../welcomeImage');
const joinCounter = require('../joinCounter');
const welcomeConfig = require('../welcomeConfig');
const dialect = require('../dialect');

// القوالب الافتراضية باللهجة المختارة للسيرفر — القالب المخصص من الداشبورد بيكسب دايمًا
const defaultWelcome = (d) => ({ embeds: [{ title: dialect.t(d, 'welcomeTitle'), description: dialect.t(d, 'welcomeDesc', { user: '[user]', serverName: '[serverName]', memberCount: '[memberCount]' }), color: '#7c5cff' }] });
const defaultLeave = (d) => ({ embeds: [{ title: dialect.t(d, 'leaveTitle'), description: dialect.t(d, 'leaveDesc', { userName: '[userName]' }), color: '#ff5c7a' }] });

module.exports = [
  {
    name: Events.GuildMemberAdd,
    async execute(m) {
      stats.join(m.guild.id);
      // عدّاد الانضمام التراكمي: بيزيد مع كل انضمام ومش بينقص أبدًا (ولا مع المغادرة) — {memberNumber}
      let memberNumber = m.guild.memberCount;
      try { memberNumber = await joinCounter.bump(m.guild.id); } catch (e) { console.error('[join-counter]', e.message); }
      if (!(await access.ok(m.guild.id, 'welcome'))) return;
      const s = await db.getSettings(m.guild.id);
      const w = await cfg.get(m.guild.id, 'welcome');
      if (m.user.bot && w.autorole_bots && access.guardRoleGrant(m.guild, w.autorole_bots, 'welcome-autorole-bots')) m.roles.add(w.autorole_bots).catch(() => {});
      if (!m.user.bot && s.autorole && access.guardRoleGrant(m.guild, s.autorole, 'welcome-autorole')) m.roles.add(s.autorole).catch(() => {});
      const vars = { ...msgs.memberVars(m), memberNumber, ...(await invites.vars(m, await invites.track(m))) };

      // رسالة خاصة
      if (w.dm_enabled) {
        const dm = msgs.build(w.dm_msg, vars) || (w.dm_message ? { content: msgs.fill(w.dm_message, vars) } : null);
        if (dm) m.send(dm).catch(() => {});
      }

      // رسالة الترحيب في الروم
      if (!s.welcome_channel) return;
      const ch = m.guild.channels.cache.get(s.welcome_channel);
      if (!ch) return;
      let template = w.welcome_msg;
      if (msgs.isEmpty(template)) template = s.welcome_message ? { content: s.welcome_message } : defaultWelcome(await dialect.forGuild(m.guild.id).catch(() => 'masri'));
      let payload = msgs.build(template, vars);
      // الوضع الموسمي (رمضان): نص ترحيب موسمي بيحل محل القالب العادي طول ما إحنا في رمضان
      try {
        const oc = await cfg.get(m.guild.id, 'occasions');
        if (oc?.seasonal_mode && oc?.seasonal_welcome_text) {
          const { hijri } = require('./occasions')._t;
          if (hijri(new Date(), Number(oc.hijri_offset) || 0).m === 9) {
            const seasonal = msgs.build({ content: msgs.fill(String(oc.seasonal_welcome_text), vars) }, vars);
            if (seasonal) payload = seasonal;
          }
        }
      } catch { /* الموسمي اختياري: أي خطأ ونكمّل بالقالب العادي */ }
      if (!payload) return;

      if (w.image_enabled) {
        try {
          const tr = require('../welcomeRender');
          // المحرر الحر (card_free_enabled) بيغلّب القوالب؛ renderTemplate نفسه بيرجع للقالب لو الإعداد الحر ناقص
          const useTemplate = welcomeConfig.pickRenderMode(w, tr.isTemplate) !== 'classic';
          const buf = await (useTemplate ? tr.renderTemplate : renderWelcome)(
            { bg_url: w.image_bg, bg_file: w.image_bg_file, template: w.image_template, accent_custom: w.image_accent_custom, title: w.image_title, subtitle: w.image_subtitle, text_color: w.image_text_color, accent_color: w.image_accent, show_avatar: w.image_avatar, avatar_shape: w.image_shape, free: w },
            { username: m.displayName, avatarUrl: m.displayAvatarURL({ extension: 'png', size: 256 }), serverName: m.guild.name, memberCount: m.guild.memberCount, memberNumber });
          payload.files = [new AttachmentBuilder(buf, { name: 'welcome.png' })];
          if (payload.embeds[0]) payload.embeds[0].setImage('attachment://welcome.png');
        } catch (e) { console.error('[welcome-image]', e.message); }
      }
      const sent = await ch.send(payload).catch(() => null);
      // حذف تلقائي بعد X دقيقة (0 = مقفول)
      welcomeConfig.scheduleAutoDelete(sent, w.auto_delete_minutes);
    },
  },
  {
    name: Events.GuildMemberRemove,
    async execute(m) {
      stats.leave(m.guild.id);
      invites.onLeave(m);
      if (!(await access.ok(m.guild.id, 'welcome'))) return;
      const s = await db.getSettings(m.guild.id);
      if (!s.leave_channel) return;
      const ch = m.guild.channels.cache.get(s.leave_channel);
      if (!ch) return;
      const w = await cfg.get(m.guild.id, 'welcome');
      const payload = msgs.build(msgs.isEmpty(w.leave_msg) ? defaultLeave(await dialect.forGuild(m.guild.id).catch(() => 'masri')) : w.leave_msg, msgs.memberVars(m));
      if (payload) {
        const sent = await ch.send(payload).catch(() => null);
        // حذف تلقائي بعد X دقيقة (0 = مقفول) — عدّاد الانضمام مش بيتنقص مع المغادرة قصدًا
        welcomeConfig.scheduleAutoDelete(sent, w.leave_auto_delete_minutes);
      }
    },
  },
];
