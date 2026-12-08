// أحداث تتبّع النشاط العميق — ملف مستقل بيسجّل نفسه تلقائيًا من index.js
// (اللودر بيحمّل كل ملفات src/events). وجود معالج تاني لـ VoiceStateUpdate
// (tempvoice في voice.js) وMessageCreate (messageCreate.js) عادي في
// discord.js: كل المعالجات بتشتغل، ودي مش بتلمس ملفات حد تاني.
const { Events } = require('discord.js');
const activity = require('../activity');
const sv = require('../services');

module.exports = [
  {
    name: Events.ClientReady,
    once: true,
    async execute(client) {
      activity.init(client);
    },
  },
  {
    name: Events.VoiceStateUpdate,
    async execute(o, n) {
      await activity.onVoiceState(o, n);
    },
  },
  {
    name: Events.MessageCreate,
    async execute(msg) {
      if (!msg.guild || msg.author?.bot || !msg.member) return;
      activity.onMessage(msg, sv.chanId(msg.channel, msg.channelId));
    },
  },
];
