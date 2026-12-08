// سويب المستويات الدوري: رتبة صاحب المركز الأول (top_role) + رسالة «نجوم الأسبوع» (highlights).
// بيشتغل من ClientReady بإنترفال داخلي (jobs.js مش بيتعدّل)، والمنطق في levels.sweepGuild.
const { Events } = require('discord.js');
const levels = require('../levels');

const EVERY = 10 * 60 * 1000;
let started = false;

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    if (started) return;
    started = true;
    const run = async () => {
      for (const guild of client.guilds.cache.values()) {
        await levels.sweepGuild(guild).catch((e) => console.error('[levels:sweep]', e.message));
      }
    };
    setTimeout(run, 60000).unref();
    setInterval(run, EVERY).unref();
  },
};
