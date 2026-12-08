// تشغيل محرك العدادات العامة: مسح دوري بيحدّث أسماء رومات الإحصائيات (خدمة stats).
const { Events } = require('discord.js');

module.exports = [{
  name: Events.ClientReady, once: true,
  execute: (client) => {
    try { require('../counters').start(client); }
    catch (e) { console.error('[counters] start', e.message); }
  },
}];
