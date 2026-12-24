// شات AI: بيرد على الأعضاء في روم محدد (وثريداته) وفي الخاص، زي ChatGPT.
// موديلات متعددة بيختار العضو منها، ذاكرة دائمة لكل (عضو، روم/ثريد)، وكريدت موحّد
// بعملات السيرفر (users.balance) مع حصة مجانية يومية واسترجاع عند فشل الـ API.
// المنطق كله في src/aichatCore.js — الملف ده توصيلات ديسكورد بس.
// المفتاح بييجي من متغير بيئة AI_API_KEY على السيرفر بس، ومش بيتخزن في الداشبورد ولا الداتابيز.
const { Events, PermissionFlagsBits: P, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const cfg = require('../config');
const access = require('../access');
const db = require('../db');
const core = require('../aichatCore');
const { embed, err, EPH } = require('../utils');
const errors = require('../errors');

const store = core.createStore(db);
store.ensure().catch((e) => console.error('[aichat] schema', e.message));

// قيد اختياري على السيرفرات: لو AI_GUILD_IDS مضبوط وغير فاضي بيقيّد الخدمة على السيرفرات دي بس.
const ALLOWED = (() => {
  const ids = String(process.env.AI_GUILD_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
  return ids.length ? new Set(ids) : null;
})();

const userHits = new Map(); // `${scope}:${user}` -> [timestamps]
const lastReq = new Map();  // `${scope}:${user}` -> ts
const guildDay = new Map(); // guild -> { day, n }
const queues = new Map();   // convKey -> Promise
const warned = new Map();
const DAY_CAP = 1000;

async function notifyOwner(guild, text) {
  const k = guild.id + '|' + text; if ((warned.get(k) || 0) > Date.now()) return;
  warned.set(k, Date.now() + 12 * 3600 * 1000);
  console.error('[aichat]', guild.id, text);
  try { const o = await guild.fetchOwner(); await o.send({ embeds: [embed(text, '⚠️ شات AI: مشكلة')] }); } catch { /* */ }
}

function limited(c, scope, uid) {
  const k = `${scope}:${uid}`, now = Date.now();
  const cd = Math.max(3, Math.min(300, Number(c.cooldown_seconds) || 10)) * 1000;
  if (now - (lastReq.get(k) || 0) < cd) return 'cooldown';
  const cap = Math.max(1, Math.min(200, Number(c.max_per_hour) || 20));
  const hits = (userHits.get(k) || []).filter((t) => now - t < 3600000);
  if (hits.length >= cap) { userHits.set(k, hits); return 'hour'; }
  hits.push(now); userHits.set(k, hits); lastReq.set(k, now);
  return null;
}
function guildDayLimited(gid) {
  const d = new Date().toISOString().slice(0, 10); let g = guildDay.get(gid);
  if (!g || g.day !== d) g = { day: d, n: 0 };
  if (g.n >= DAY_CAP) return true;
  g.n++; guildDay.set(gid, g);
  return false;
}

const ERR_SAY = {
  rate: 'الشات مشغول دلوقتي، جرب تاني بعد دقيقة 🙏',
};
async function ownerAlertFor(guild, res) {
  if (!guild) { console.error('[aichat] dm', res.err, res.detail || ''); return; }
  if (res.err === 'nokey') await notifyOwner(guild, 'شات AI: مفيش مفتاح API على السيرفر. ضيف متغير البيئة AI_API_KEY وريستارت للبوت.');
  else if (res.err === 'auth') await notifyOwner(guild, `شات AI: المفتاح مرفوض من المزود (${res.detail}). راجع AI_API_KEY ولينك الـ API والموديل.`);
  else if (res.err === 'badurl') await notifyOwner(guild, 'شات AI: لينك الـ API لازم يبدأ بـ https://');
  else if (res.err === 'empty') await notifyOwner(guild, 'شات AI: المزود رجّع رد فاضي (ممكن الموديل استهلك الحد في التفكير أو الرد اتحجب). جرب موديل تاني.');
  else if (res.err === 'net') await notifyOwner(guild, `شات AI: مقدرتش أوصل للمزود (${res.detail}). راجع النت على السيرفر ولينك الـ API.`);
  else if (res.err === 'http' || res.err === 'bad') await notifyOwner(guild, `شات AI: المزود رجّع خطأ: ${res.detail || 'رد غير مفهوم'}. راجع اسم الموديل ولينك الـ API.`);
}

// بيجهّز محادثة واحدة من الأول للآخر: موديل + كريدت + ذاكرة + نداء + حفظ.
// scope: { gid (أو 'DM'), uid, convKey, c, userName, guild|null, isDM }
async function runConversation(scope, text, replyFn, typingFn) {
  const { gid, uid, convKey, c } = scope;
  const pick = Object.prototype.hasOwnProperty.call(scope, 'pickOverride') ? scope.pickOverride
    : scope.isDM ? null : await store.getPick(gid, uid).catch(() => null);
  const { model } = core.resolveModel(c, pick);
  const cost = scope.isDM ? 0 : core.computeCost(c, model, text);

  let charge = { ok: true, paid: 0, usedFree: false, cost: 0 };
  if (!scope.isDM && cost > 0) {
    charge = await store.charge(gid, uid, cost, model, c.free_daily_calls);
    if (!charge.ok) {
      const bal = charge.balance ?? 0;
      await replyFn(`💰 رصيدك مش كفاية للرد ده: التكلفة **${cost}** عملة وانت معاك **${bal}**.\nتقدر تكسب عملات من \`/daily\` و \`/work\` والألعاب، أو استنى الحصة المجانية بكرة (${c.free_daily_calls} ردود مجانية يوميًا).`);
      return { ok: false, reason: 'insufficient' };
    }
  }
  if (scope.isDM) {
    // الخاص: حد يومي من ai_usage على نطاق DM (من غير عملات)
    const usage = await store.getUsage('DM', uid).catch(() => ({ calls: 0 }));
    if (c.dm_daily_limit > 0 && usage.calls >= c.dm_daily_limit) {
      await replyFn('وصلت للحد اليومي في الخاص 🙏 كلمني جوه أي سيرفر مشترك أو استنى بكرة.');
      return { ok: false, reason: 'dm_limit' };
    }
  }

  let state = await store.loadConv(gid, uid, convKey).catch(() => ({ messages: [], summary: '' }));
  state = await core.trimState(state, c, (old) => core.summarizeWithAi(c, old)).catch(() => state);
  const name = String(scope.userName || 'عضو').replace(/[\r\n]/g, ' ').slice(0, 40);
  const history = [...core.windowForSend(state, c), { role: 'user', content: `${name}: ${text}` }];
  if (typingFn) typingFn();
  const res = await core.complete(c, history, { model, summary: state.summary });
  if (res.err) {
    if (charge.paid || charge.usedFree) await store.refund(gid, uid, charge, model).catch(() => {});
    console.error('[aichat] all models failed', res.err, res.detail || '', 'model', model);
    errors.report('aichat', `AI chat failed: ${res.err} ${res.detail || ''} (model ${model})`).catch(() => {});
    await ownerAlertFor(scope.guild, res);
    // رد احتياطي للأسئلة البسيطة بدل الاعتذار العام
    if (/انت مين|إنت مين|من انت|من أنت|who are you/i.test(text)) {
      await replyFn('أنا M̷e̷G̷z̷ 🤖 مساعدك الذكي جوه السيرفر. أقدر أجاوبك وأساعدك، وأعمل تقرير عيلة البوتات وحالة البوت وإحصائيات السيرفر ورصيدك لو طلبتها.');
    } else {
      await replyFn(ERR_SAY[res.err] || 'معلش، حصلت مشكلة ومقدرتش أرد دلوقتي 🙏 جرب تاني بعد شوية، ولو اتكررت بلغ صاحب السيرفر.');
    }
    return { ok: false, reason: res.err };
  }
  if (scope.isDM) { // عدّاد الخاص بس (calls) — من غير لمس رصيد
    try {
      await db.q('INSERT INTO ai_usage(guild_id,user_id,day) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', ['DM', uid, store.dayOf()]);
      await db.q('UPDATE ai_usage SET calls=calls+1 WHERE guild_id=$1 AND user_id=$2 AND day=$3', ['DM', uid, store.dayOf()]);
    } catch { /* */ }
  }
  state.messages = [...state.messages, { role: 'user', content: `${name}: ${text}` }, { role: 'assistant', content: res.text.slice(0, 2000) }];
  state = await core.trimState(state, c, (old) => core.summarizeWithAi(c, old)).catch(() => state);
  await store.saveConv(gid, uid, convKey, state).catch((e) => console.error('[aichat] save', e.message));
  const parts = core.splitText(res.text);
  for (const part of parts) await replyFn(part);
  return { ok: true, model, cost: charge.paid, usedFree: charge.usedFree };
}

function enqueue(convKey, fn) {
  const prev = queues.get(convKey) || Promise.resolve();
  const job = prev.catch(() => {}).then(fn);
  queues.set(convKey, job);
  job.finally(() => { if (queues.get(convKey) === job) queues.delete(convKey); }).catch(() => {});
  return job;
}

async function handleGuildMessage(message) {
  const gid = message.guild.id;
  if (ALLOWED && !ALLOWED.has(gid)) return;
  const c = core.normCfg(await cfg.get(gid, 'aichat'));
  if (!c.enabled || !core.inChatScope(c, message.channel, message.channelId)) return;
  if (!(await access.ok(gid, 'aichat').catch(() => true))) return;
  const me = message.guild.members.me;
  if (!me || !message.channel.permissionsFor(me)?.has([P.ViewChannel, P.SendMessages])) { await notifyOwner(message.guild, 'شات AI: البوت مش قادر يبعت في روم الشات (محتاج View وSend).'); return; }
  const text = message.content.replace(/<@!?\d+>/g, '').trim().slice(0, 2000);
  if (!text || text.startsWith('//')) return;
  const lim = limited(c, gid, message.author.id);
  if (lim === 'cooldown') { message.react('⏳').catch(() => {}); return; }
  if (lim === 'hour') { message.reply({ content: 'وصلت للحد الأقصى من الرسايل في الساعة دي، جرب تاني بعد شوية 🙏', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {}); return; }
  if (guildDayLimited(gid)) { message.reply({ content: 'الشات وصل للحد اليومي للسيرفر، هيرجع بكرة 🙏', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {}); return; }

  const convKey = core.conversationKey(message.channel, message.channelId);
  const qKey = `${gid}:${message.author.id}:${convKey}`;
  let first = true;
  await enqueue(qKey, () => runConversation(
    { gid, uid: message.author.id, convKey, c, guild: message.guild, isDM: false, userName: message.member?.displayName || message.author.username },
    text,
    async (part) => {
      const payload = { content: part, allowedMentions: { parse: [], repliedUser: false } };
      if (first) { first = false; await message.reply({ ...payload, failIfNotExists: false }); }
      else await message.channel.send(payload);
    },
    () => message.channel.sendTyping().catch(() => {}),
  ));
}

async function handleDmMessage(message) {
  if (process.env.AI_DM_DISABLED === '1') return;
  const c = core.normCfg({}); // الخاص بيشتغل بالافتراضيات (مفيش ضبط سيرفر)
  if (!c.dm_enabled) return;
  const text = message.content.replace(/<@!?\d+>/g, '').trim().slice(0, 2000);
  if (!text || text.startsWith('//')) return;
  const lim = limited(c, 'DM', message.author.id);
  if (lim === 'cooldown') { message.react('⏳').catch(() => {}); return; }
  if (lim === 'hour') { message.reply({ content: 'وصلت للحد الأقصى من الرسايل في الساعة دي، جرب تاني بعد شوية 🙏', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {}); return; }
  const convKey = core.conversationKey(message.channel, message.channelId);
  let first = true;
  await enqueue(`DM:${message.author.id}:${convKey}`, () => runConversation(
    { gid: 'DM', uid: message.author.id, convKey, c, guild: null, isDM: true, userName: message.author.username },
    text,
    async (part) => {
      const payload = { content: part, allowedMentions: { parse: [], repliedUser: false } };
      if (first) { first = false; await message.reply({ ...payload, failIfNotExists: false }); }
      else await message.channel.send(payload);
    },
    () => message.channel.sendTyping().catch(() => {}),
  ));
}

async function handle(message) {
  if (message.author.bot || message.webhookId || !message.content) return;
  // تنفيذ النوايا قبل الـAI: طلب معين => يتنفذ ويترد بالنتيجة (من غير كريدت).
  // في السيرفر: روم الشات أو منشن للبوت بس. في الخاص: دايمًا.
  try {
    const mentioned = message.mentions?.has?.(message.client.user.id);
    let inScope = !message.guild || mentioned;
    if (message.guild && !inScope) {
      const c = core.normCfg(await cfg.get(message.guild.id, 'aichat'));
      inScope = c.enabled && core.inChatScope(c, message.channel, message.channelId);
    }
    if (inScope && await require('../aiActions').tryHandle(message)) return;
  } catch (e) { console.error('[aichat] action', e.message); }
  if (message.guild) return handleGuildMessage(message);
  return handleDmMessage(message);
}

// اختيار الموديل من قايمة /ai model (customId: ai:model)
async function handleModelSelect(i) {
  if (!i.isStringSelectMenu() || i.customId !== 'ai:model') return;
  if (!i.guild) return i.reply({ embeds: [err('اختيار الموديل متاح جوه السيرفرات بس.')], flags: EPH }).catch(() => {});
  const c = core.normCfg(await cfg.get(i.guild.id, 'aichat'));
  const model = String(i.values?.[0] || '');
  if (!core.allowedModels(c).includes(model)) return i.reply({ embeds: [err('الموديل ده مش متاح في السيرفر ده.')], flags: EPH }).catch(() => {});
  await store.setPick(i.guild.id, i.user.id, model);
  const mult = core.modelMultiplier(c, model);
  return i.reply({ embeds: [embed(`🤖 موديلك بقى **${model}** (مضاعف التكلفة ×${mult}) — هيتطبق على ردودك الجاية.`, '✅ اتحفظ اختيارك')], flags: EPH }).catch(() => {});
}

function modelMenuRow(c, current) {
  const opts = core.allowedModels(c).map((m) => ({
    label: m.slice(0, 100),
    value: m,
    description: `مضاعف التكلفة ×${core.modelMultiplier(c, m)}${m === current ? ' · اختيارك الحالي' : ''}`.slice(0, 100),
    default: m === current,
  }));
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('ai:model').setPlaceholder('اختار الموديل اللي يرد عليك').addOptions(opts));
}

module.exports = [
  { name: Events.MessageCreate, execute: (message) => handle(message).catch((e) => console.error('aichat', e.message)) },
  { name: Events.InteractionCreate, execute: (i) => handleModelSelect(i).catch((e) => console.error('aichat:select', e.message)) },
];
module.exports.handle = handle;
module.exports._t = { runConversation, store, modelMenuRow, limited };
