const { Events } = require('discord.js');
const { buttons, modals } = require('../buttons');
const { err, EPH } = require('../utils');
const sv = require('../services');
const access = require('../access');
const { report } = require('../errors');

const cooldowns = new Map();

module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    try {
      if (i.isChatInputCommand() || i.isContextMenuCommand()) {
        const cmd = i.client.commands.get(i.commandName);
        if (!cmd) return;
        // وضع الصيانة (من لوحة المالك): الأوامر بتتوقف برسالة الصيانة — ما عدا help/ping ومالك البوت
        if (i.guild && !sv.ALWAYS_ALLOWED.has(cmd.data.name)) {
          const mp = await access.platform().catch(() => null);
          if (mp?.maintenance_on) {
            const bypass = String(mp.notify_user_id || '') === i.user.id
              || (await access.userOverride(i.user.id, '*').catch(() => null)) === 'allow';
            if (!bypass) return i.reply({ embeds: [err(`🛠️ ${String(mp.maintenance_msg || '').trim() || 'البوت في صيانة حاليًا، هنرجع قريب.'}`)], flags: EPH });
          }
        }
        // الاشتراك + توقف الخدمة + الأوامر المعطّلة (من الداشبورد)
        const feature = access.CATEGORY_FEATURE[cmd.category];
        if (feature && i.guild && !sv.ALWAYS_ALLOWED.has(cmd.data.name)) {
          const label = access.LABELS[feature];
          // Kill switch المنصة: الخدمة معطّلة عالميًا من إدارة المنصة (من غير أي استثناء)
          if (await access.isGloballyDisabled(feature)) {
            return i.reply({ embeds: [err('⛔ الخدمة دي معطّلة مؤقتاً من إدارة المنصة، هرجع قريب.')], flags: EPH });
          }
          if (!(await access.hasAccess(i.guild.id, feature, i.user.id))) {
            const url = access.dashboardUrl(i.guild.id);
            return i.reply({ embeds: [err(`👑 خدمة **${label}** متاحة للمشتركين فقط.${url ? `\nللاشتراك: ${url}` : ''}`)], flags: EPH });
          }
          const st = (await access.state(i.guild.id))[feature];
          if (st?.enabled === false) return i.reply({ embeds: [err(`خدمة **${label}** متوقفة حاليًا من لوحة التحكم.`)], flags: EPH });
          if (st?.disabled_commands?.includes(cmd.data.name)) return i.reply({ embeds: [err('الأمر ده معطّل من لوحة التحكم.')], flags: EPH });
        }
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
      } else if (i.isAutocomplete()) {
        // اقتراحات أثناء الكتابة (حاليًا أوامر الموسيقى): بتعدّي من غير فحوصات الاشتراك/الصيانة، وأي خطأ فيها بيعدّي بصمت
        const cmd = i.client.commands.get(i.commandName);
        if (cmd?.autocomplete) { try { await cmd.autocomplete(i); } catch { /* ignore */ } }
      } else if (i.isButton() || i.isStringSelectMenu() || i.isUserSelectMenu()) {
        const handler = buttons[i.customId.split(':')[0]];
        if (handler) await handler(i);
      } else if (i.isModalSubmit()) {
        const handler = modals[i.customId.split(':')[0]];
        if (handler) await handler(i);
      }
    } catch (e) {
      console.error('[interaction]', e);
      report('interactionCreate', e);
      const payload = { embeds: [err('حصل خطأ غير متوقع.')], flags: EPH };
      if (i.replied || i.deferred) i.followUp(payload).catch(() => {});
      else i.reply(payload).catch(() => {});
    }
  },
};
