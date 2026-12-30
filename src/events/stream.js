// 🎥 أحداث خدمة الستريم: تشغيل البولرز عند الإقلاع + أوامر الشات البريفكس
// في الروم المضبوط من الداشبورد. مفيش سلاش كوماندز جديدة (سقف 93/100).
const { Events } = require('discord.js');
const stream = require('../stream');

module.exports = [
  {
    name: Events.ClientReady,
    once: true,
    execute(client) { stream.start(client); },
  },
  {
    name: Events.MessageCreate,
    async execute(msg) {
      await stream.handleDiscordMessage(msg).catch((e) => console.error('[stream]', e.message));
    },
  },
];
