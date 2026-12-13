// أوامر /ai: سؤال مباشر، اختيار الموديل، الرصيد، وتصفير الذاكرة.
// المنطق (موديلات/ذاكرة/كريدت) في src/aichatCore.js، والتنفيذ المشترك مع روم الشات
// في src/events/aichat.js (runConversation) — هنا توصيلات سلاش بس.
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const db = require('../db');
const core = require('../aichatCore');
const { embed, ok, err, EPH } = require('../utils');

const category = '🤖 الذكاء الاصطناعي';
const store = core.createStore(db);
const aichatEvent = require('../events/aichat');

async function guildCfg(i) { return core.normCfg(await cfg.get(i.guild.id, 'aichat')); }

module.exports = [
  {
    category,
    data: new B().setName('ai').setDescription('الذكاء الاصطناعي: اسأل، اختار موديل، شوف رصيدك')
      .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM)
      .addSubcommand((s) => s.setName('ask').setDescription('اسأل M̷e̷G̷z̷ سؤال')
        .addStringOption((o) => o.setName('prompt').setDescription('سؤالك').setRequired(true).setMaxLength(2000))
        .addStringOption((o) => o.setName('model').setDescription('موديل معين للرد ده بس (من /ai models)')))
      .addSubcommand((s) => s.setName('model').setDescription('اختار الموديل اللي يرد عليك دايمًا'))
      .addSubcommand((s) => s.setName('models').setDescription('الموديلات المتاحة في السيرفر وتكلفتها'))
      .addSubcommand((s) => s.setName('balance').setDescription('رصيدك وحصتك المجانية وموديلك الحالي'))
      .addSubcommand((s) => s.setName('reset').setDescription('صفّر ذاكرة محادثتك هنا وابدأ من جديد')),
    async execute(i) {
      const sub = i.options.getSubcommand();
      const isDM = !i.guild;
      const gid = isDM ? 'DM' : i.guild.id;
      const c = isDM ? core.normCfg({}) : await guildCfg(i);
      if (!isDM) {
        if (!c.enabled) return i.reply({ embeds: [err('شات AI مش مفعّل في السيرفر ده.')], flags: EPH });
        if (!(await access.ok(gid, 'aichat', i.user.id).catch(() => true))) return i.reply({ embeds: [err('خدمة شات AI غير متاحة حاليًا (متوقفة أو للمشتركين فقط).')], flags: EPH });
      }
      const convKey = core.conversationKey(i.channel, i.channelId);

      if (sub === 'models') {
        const pick = isDM ? null : await store.getPick(gid, i.user.id).catch(() => null);
        const { model: current } = core.resolveModel(c, pick);
        const lines = core.allowedModels(c).map((m) => `• **${m}** — مضاعف ×${core.modelMultiplier(c, m)}${m === current ? ' ← الحالي' : ''}`);
        return i.reply({ embeds: [embed(`${lines.join('\n')}\n\nالتكلفة الأساسية: ${core.computeCost(c, current, 'x') ? `من **${c.cost_per_1k_chars > 0 ? `${c.cost_per_1k_chars} لكل 1000 حرف` : `${c.cost_flat} عملة للرد`}** × مضاعف الموديل` : 'مجانية (الكريدت مقفول)'}`, '🤖 الموديلات المتاحة')], flags: EPH });
      }

      if (sub === 'model') {
        if (isDM) return i.reply({ embeds: [err('اختيار الموديل متاح جوه السيرفرات بس.')], flags: EPH });
        const pick = await store.getPick(gid, i.user.id).catch(() => null);
        const { model: current } = core.resolveModel(c, pick);
        return i.reply({ embeds: [embed(`موديلك الحالي: **${current}**\nاختار من القايمة وهيتطبق على كل ردودك الجاية في السيرفر ده.`, '🤖 اختيار الموديل')], components: [aichatEvent._t.modelMenuRow(c, current)], flags: EPH });
      }

      if (sub === 'balance') {
        const pick = isDM ? null : await store.getPick(gid, i.user.id).catch(() => null);
        const { model: current } = core.resolveModel(c, pick);
        if (isDM) {
          const usage = await store.getUsage('DM', i.user.id).catch(() => ({ calls: 0 }));
          return i.reply({ embeds: [embed(`🤖 الموديل: **${current}**\n💬 ردود الخاص النهاردة: **${usage.calls}**${c.dm_daily_limit > 0 ? ` / ${c.dm_daily_limit}` : ''}\nالخاص ملوش عملات — الكريدت بيشتغل جوه السيرفرات بس.`, '🤖 حساب AI')], flags: EPH });
        }
        const bal = await store.getBalance(gid, i.user.id);
        const usage = await store.getUsage(gid, i.user.id);
        const freeLeft = Math.max(0, c.free_daily_calls - usage.free_used);
        const conv = await store.loadConv(gid, i.user.id, convKey).catch(() => ({ messages: [] }));
        return i.reply({
          embeds: [embed(
            `💰 رصيد عملاتك: **${bal.toLocaleString()}** عملة\n🎁 ردود مجانية فاضلة النهاردة: **${freeLeft}** من ${c.free_daily_calls}\n🤖 موديلك: **${current}** (×${core.modelMultiplier(c, current)})\n💸 تكلفة الرد الجاي تقريبًا: **${core.computeCost(c, current, 'سؤال تجريبي متوسط الطول هنا')}** عملة بعد الحصة المجانية\n🧠 رسايل محفوظة في محادثة الروم دي: **${conv.messages.length}**\n\nتكسب عملات من \`/daily\` و \`/work\` والألعاب والمسابقات.`,
            '🤖 رصيد AI')],
          flags: EPH,
        });
      }

      if (sub === 'reset') {
        await store.clearConv(gid, i.user.id, convKey);
        return i.reply({ embeds: [ok('اتصفّرت ذاكرة محادثتك هنا. هنبدأ من جديد 🧠✨')], flags: EPH });
      }

      // ask
      const prompt = i.options.getString('prompt');
      const modelOpt = i.options.getString('model');
      if (modelOpt && !core.allowedModels(c).includes(modelOpt)) {
        return i.reply({ embeds: [err(`الموديل \`${modelOpt}\` مش متاح هنا. شوف المتاح بـ \`/ai models\`.`)], flags: EPH });
      }
      await i.deferReply();
      const replies = [];
      const scope = {
        gid, uid: i.user.id, convKey, c, guild: i.guild || null, isDM,
        userName: i.member?.displayName || i.user.username,
      };
      // اختيار الموديل للأمر ده بس بيتبعت كـ pickOverride مؤقت (من غير حفظ)
      if (modelOpt) scope.pickOverride = modelOpt;
      await aichatEvent._t.runConversation(scope, prompt, async (part) => { replies.push(part); }, null);
      const text = replies.join('\n') || 'معلش، حصلت مشكلة ومقدرتش أرد دلوقتي 🙏';
      const parts = core.splitText(text);
      await i.editReply({ content: parts[0], allowedMentions: { parse: [] } }).catch(() => {});
      for (const part of parts.slice(1)) await i.followUp({ content: part, allowedMentions: { parse: [] } }).catch(() => {});
      return undefined;
    },
  },
];
