const { Events } = require('discord.js');
const buttons = require('../buttons');
const { err, EPH } = require('../utils');
const sv = require('../services');

const cooldowns = new Map();

module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    try {
      if (i.isChatInputCommand()) {
        const cmd = i.client.commands.get(i.commandName);
        if (!cmd) return;
        // الخدمة لازم تكون مفعّلة في الروم ده
        const service = sv.CATEGORY_SERVICE[cmd.category];
        if (service && i.guild && !sv.ALWAYS_ALLOWED.has(cmd.data.name)) {
          const cid = sv.chanId(i.channel, i.channelId);
          if (!(await sv.isEnabled(i.guild.id, cid, service))) {
            const where = (await sv.enabledChannels(i.guild, service)).slice(0, 5).map((c) => `<#${c.id}>`).join(' ');
            return i.reply({
              embeds: [err(`خدمة ${sv.LABEL[service]} مش متاحة في الروم ده.${where ? `\nاستخدمها في: ${where}` : ''}`)],
              flags: EPH,
            });
          }
        }
        const key = `${i.commandName}:${i.user.id}`;
        const now = Date.now();
        if ((cooldowns.get(key) || 0) > now)
          return i.reply({ embeds: [err('استنى شوية قبل ما تستخدم الأمر تاني.')], flags: EPH });
        cooldowns.set(key, now + (cmd.cooldown ?? 2) * 1000);
        setTimeout(() => cooldowns.delete(key), 10000).unref();
        await cmd.execute(i);
      } else if (i.isButton()) {
        const handler = buttons[i.customId.split(':')[0]];
        if (handler) await handler(i);
      }
    } catch (e) {
      console.error('[interaction]', e);
      const payload = { embeds: [err('حصل خطأ غير متوقع.')], flags: EPH };
      if (i.replied || i.deferred) i.followUp(payload).catch(() => {});
      else i.reply(payload).catch(() => {});
    }
  },
};
