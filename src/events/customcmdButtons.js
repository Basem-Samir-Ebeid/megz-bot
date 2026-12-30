// أزرار الأوامر المخصصة الذكية (ccbtn:<name>:<idx>) — الرد/منح/إزالة/تبديل رتبة.
// المنطق كله في customCmds.handleButton (نفس حواجز أكشنز القوالب للرتب الخطرة).
const { Events } = require('discord.js');
const customCmds = require('../customCmds');

module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    if (!i.isButton?.() || !String(i.customId || '').startsWith('ccbtn:')) return;
    try { await customCmds.handleButton(i); }
    catch (e) {
      console.error('[customcmdButtons]', e.message);
      if (!i.replied && !i.deferred) i.reply({ content: 'حصل خطأ، جرّب تاني.', flags: 64 }).catch(() => {});
    }
  },
};
