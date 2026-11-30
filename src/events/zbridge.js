// MeGz: بيشغّل جسر الداشبورد ← البوت (bot_commands) لو مش شغال، وبيخلّي الفحص كل ثانية بدل ثانيتين.
// ملف مستقل: مفيش تعديل على أي ملف تاني. لو الجسر شغّال من ملف تاني مفيش ضرر (الأوامر بتتاخد مرة واحدة).
const { Events } = require('discord.js');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    if (global.__megzBridgeStarted) return;
    global.__megzBridgeStarted = true;
    const { startBridge } = require('../bridge');
    const orig = global.setInterval;
    let swapped = false;
    global.setInterval = function (fn, ms, ...rest) {
      if (!swapped && ms === 2000 && typeof fn === 'function' && String(fn).includes('tick(client)')) { swapped = true; ms = 1000; }
      return orig.call(this, fn, ms, ...rest);
    };
    try { await startBridge(client); console.log('[zbridge] الجسر اشتغل'); }
    catch (e) { console.error('[zbridge]', e.message); }
    finally { global.setInterval = orig; }
  },
};
