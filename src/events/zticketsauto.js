// MeGz: أتمتة التذاكر — تتبّع النشاط داخل رومات/ثريدات التذاكر + إغلاق الخاملة تلقائيًا.
// ملف مستقل: أي رسالة في تذكرة مفتوحة بتحدّث last_activity وبتلغي تحذير الإغلاق،
// وفحص كل 5 دقائق بيحذّر ثم يقفل التذاكر الخاملة حسب إعدادات اللوحة/الخدمة.
// Wave2/STAFF: + تسجيل أول رد من الطاقم (إحصائيات) + نشر ردود الداشبورد كل 30 ثانية
// + تنضيف روابط النسخ العامة المنتهية يوميًا.
const { Events } = require('discord.js');
const tk = require('../tickets');
const cfg = require('../config');
const staffTools = require('../ticketStaff');
const { isTransientDbError } = require('../db');
const logSweep = (tag) => (e) => (isTransientDbError(e) ? console.warn : console.error)(tag, e.message);

module.exports = [
  {
    name: Events.MessageCreate,
    async execute(m) {
      if (!m.guild || m.author?.bot) return;
      // touch بيعمل UPDATE مشروط بوجود تذكرة مفتوحة بنفس channel_id — آمن على أي روم
      await tk.touch(m.channelId).catch(() => {});
      // أول رد من الطاقم: بنبني isStaffFn هنا (cfg + لوحة التذكرة) عشان منعملش require دائري
      await staffTools.noteStaffMessage(m, async (member, t) => {
        const c = await cfg.get(m.guild.id, 'tickets').catch(() => ({}));
        const panel = (c.panels || []).find((p) => p.id === t.panel_id);
        return tk.isStaff(member, panel);
      }).catch(() => {});
    },
  },
  {
    name: Events.ClientReady,
    once: true,
    execute(client) {
      setInterval(() => tk.sweep(client).catch(logSweep('[tickets:sweep]')), 5 * 60000).unref();
      setTimeout(() => tk.sweep(client).catch(() => {}), 90000).unref();
      // نشر ردود الداشبورد المعلّقة في رومات التذاكر
      setInterval(() => staffTools.sweepReplies(client).catch(logSweep('[tickets:dash-replies]')), 60000).unref();
      setTimeout(() => staffTools.sweepReplies(client).catch(() => {}), 45000).unref();
      // تنضيف روابط النسخ العامة المنتهية
      setInterval(() => staffTools.pruneTranscripts().catch(() => {}), 24 * 3600000).unref();
    },
  },
];
