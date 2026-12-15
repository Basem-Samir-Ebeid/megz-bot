// MeGz: بيشغّل جسر الداشبورد ← البوت (bot_commands) لو مش شغال.
// تخفيض Neon: شيلنا باتش تسريع الفحص لثانية واحدة — الجسر نفسه بقى
// LISTEN/NOTIFY أساسي + فحص احتياطي كل 5 دقايق (شوف bridge.js).
const { Events } = require('discord.js');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    if (global.__megzBridgeStarted) return;
    global.__megzBridgeStarted = true;
    const { startBridge } = require('../bridge');
    try { await startBridge(client); console.log('[zbridge] الجسر اشتغل'); }
    catch (e) { console.error('[zbridge]', e.message); }
  },
};
