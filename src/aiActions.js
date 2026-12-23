'use strict';
// 🤖 تنفيذ نوايا شات AI: لما العضو يطلب حاجة معينة (تقرير العيلة، حالة البوت،
// إحصائيات السيرفر...) البوت ينفذها فعلًا ويرد بالنتيجة، بدل ما الـAI يرفض
// بحجة مفيش صلاحية/بيانات. القراءات الآمنة فورية، وأفعال الكتابة/الإشراف
// محتاجة صلاحية أدمن + تأكيد صريح «أكد» خلال 5 دقايق.
const db = require('./db');
const botRole = require('./botRole');
const { fmtAgo } = require('./familyWatch');

const norm = (s) => String(s || '')
  .replace(/[ً-ٰٟ]/g, '')
  .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/\s+/g, ' ').trim().toLowerCase();

// نية => نمط على النص المُطبَّع. الترتيب مهم (الأخص الأول).
const INTENTS = [
  ['family_report', /(تقرير|حاله|فحص|شيك|تشيك|check).*(العيله|البوتات|family)|(العيله|family).*(تقرير|حاله|فحص|اونلاين|شغال)/],
  ['bot_status', /(حاله|status).*(البوت|bot)|(البوت).*(شغال|اونلاين|online)|(^|\s)(بينج|ping)(\s|$|كام)/],
  ['server_stats', /(احصائيات|احصاءات|stats|عدد الاعضاء|كام عضو|اعضاء السيرفر|حاله السيرفر)/],
  ['my_balance', /(رصيدي|معايا كام|عملاتي|فلوسي)/],
  ['announce', /^(اعلن|انشر|قول|ابعت رساله|announce)\s*[:：]?\s+(.+)$/],
  ['timeout', /^(اعمل تايم ?اوت|كتم|اسكت|timeout|mute)\s+<@!?(\d+)>(?:\s+(\d+)\s*(دقيقه|دقايق|ساعه|ساعات)?)?/],
  ['kick', /^(اطرد|kick)\s+<@!?(\d+)>/],
  ['confirm', /^(اكد|تاكيد|نفذ|confirm|yes|ايوه نفذ)[.!؟\s]*$/],
  ['cancel', /^(الغي|الغاء|cancel|لا بلاش)[.!؟\s]*$/],
];

function detectIntent(text) {
  const t = norm(text);
  if (!t || t.length > 500) return null;
  for (const [name, re] of INTENTS) {
    const m = t.match(re);
    if (m) return { name, match: m, text: t };
  }
  return null;
}

const pending = new Map(); // userId -> { action, guildId, channelId, expires }
const CONFIRM_MS = 5 * 60 * 1000;

function isAdminIn(guild, userId) {
  if (!guild) return false;
  if (guild.ownerId === userId) return true;
  const m = guild.members.cache.get(userId);
  return !!m?.permissions?.has?.('Administrator');
}
// في الخاص: صاحب/أدمن أي سيرفر البوت فيه (أو GUILD_ID المضبوط).
function adminGuildFor(client, userId, preferred) {
  if (preferred && isAdminIn(preferred, userId)) return preferred;
  const gid = process.env.GUILD_ID;
  const main = gid && client.guilds.cache.get(gid);
  if (main && isAdminIn(main, userId)) return main;
  for (const g of client.guilds.cache.values()) if (isAdminIn(g, userId)) return g;
  return null;
}

async function familyReport(client) {
  const { rows } = await db.q('SELECT bot_id,name,guild_count,ping,last_heartbeat FROM bot_family_status').catch(() => ({ rows: [] }));
  const errs = await db.q("SELECT DISTINCT ON (source) source,where_at,message,created_at FROM error_log WHERE source LIKE 'bot:%' ORDER BY source,id DESC").catch(() => ({ rows: [] }));
  const byId = Object.fromEntries(rows.map((r) => [r.bot_id, r]));
  const errBy = Object.fromEntries(errs.rows.map((r) => [String(r.source).slice(4), r]));
  const now = Date.now();
  const lines = botRole.IDS.map((id) => {
    const r = byId[id];
    const online = id === 'main' ? true : (!!r?.last_heartbeat && now - new Date(r.last_heartbeat).getTime() < 180000);
    const guilds = id === 'main' ? client.guilds.cache.size : (r?.guild_count ?? '—');
    const ping = id === 'main' ? Math.round(client.ws.ping) : (r?.ping ?? '—');
    const hb = id === 'main' ? 'دلوقتي' : fmtAgo(r?.last_heartbeat, now);
    const e = errBy[id];
    const err = e ? `\n   ⚠️ آخر خطأ (${e.where_at || '?'}، ${fmtAgo(e.created_at, now)}): ${String(e.message || '').slice(0, 140)}` : '';
    return `${online ? '🟢' : '🔴'} **${r?.name || botRole.NAMES[id]}** — ${online ? 'أونلاين' : 'أوفلاين'} · ${guilds} سيرفر · ping ${ping}ms · آخر نبضة: ${hb}${err}`;
  });
  return `👨‍👩‍👧 **تقرير عيلة MeGz** (دلوقتي)\n${lines.join('\n')}`.slice(0, 1900);
}

async function execute(message, intent) {
  const client = message.client;
  const uid = message.author.id;
  const guild = message.guild || adminGuildFor(client, uid, null);
  const admin = !!guild && isAdminIn(guild, uid);
  const reply = (t) => message.reply({ content: String(t).slice(0, 1900), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});

  switch (intent.name) {
    case 'family_report': {
      if (!admin) return reply('❌ تقرير العيلة لصاحب السيرفر والأدمن بس.');
      return reply(await familyReport(client));
    }
    case 'bot_status': {
      return reply(`🟢 **${botRole.me.name}** أونلاين · ${client.guilds.cache.size} سيرفر · ping ${Math.round(client.ws.ping)}ms · شغال من ${fmtAgo(client.readyTimestamp)}`);
    }
    case 'server_stats': {
      if (!guild) return reply('❌ مش لاقي سيرفر مشترك بينا أعرض إحصائياته. كلمني جوه السيرفر.');
      const g = guild;
      const bots = g.members.cache.filter((m) => m.user.bot).size;
      return reply(`📊 **${g.name}**\n👥 الأعضاء: **${g.memberCount}** (منهم ${bots} بوت في الكاش)\n💬 الرومات: **${g.channels.cache.size}** · 🎭 الرولات: **${g.roles.cache.size}**\n👑 صاحب السيرفر: <@${g.ownerId}>`);
    }
    case 'my_balance': {
      if (!guild) return reply('❌ الرصيد مربوط بسيرفر — كلمني جوه السيرفر.');
      const { rows } = await db.q('SELECT balance FROM users WHERE guild_id=$1 AND user_id=$2', [guild.id, uid]).catch(() => ({ rows: [] }));
      return reply(`💰 رصيدك في **${guild.name}**: **${rows[0]?.balance ?? 0}** عملة`);
    }
    case 'announce':
    case 'timeout':
    case 'kick': {
      if (!admin || !guild) return reply('❌ الفعل ده لصاحب السيرفر والأدمن بس.');
      const action = { name: intent.name, guildId: guild.id, channelId: message.channelId };
      if (intent.name === 'announce') action.text = message.content.replace(/^[^:：]+[:：]?\s+/, '').slice(0, 1500);
      else {
        action.targetId = intent.match[2];
        if (intent.name === 'timeout') {
          const n = Number(intent.match[3]) || 10;
          action.minutes = /ساع/.test(intent.match[4] || '') ? n * 60 : n;
        }
      }
      pending.set(uid, { action, expires: Date.now() + CONFIRM_MS });
      const what = intent.name === 'announce' ? `أنشر الإعلان ده في الروم دي:\n> ${action.text.slice(0, 300)}`
        : intent.name === 'timeout' ? `أعمل تايم أوت لـ<@${action.targetId}> لمدة ${action.minutes} دقيقة`
        : `أطرد <@${action.targetId}> من السيرفر`;
      return reply(`⚠️ هـ${what}\nاكتب **أكد** للتنفيذ أو **إلغي** للإلغاء (خلال 5 دقايق).`);
    }
    case 'confirm': {
      const p = pending.get(uid);
      if (!p || p.expires < Date.now()) { pending.delete(uid); return null; } // مش تأكيد لفعل معلق => سيبه للـAI
      pending.delete(uid);
      const g = client.guilds.cache.get(p.action.guildId);
      if (!g || !isAdminIn(g, uid)) return reply('❌ صلاحيتك اتغيرت، الفعل اتلغى.');
      try {
        if (p.action.name === 'announce') {
          const ch = await client.channels.fetch(p.action.channelId).catch(() => null);
          if (!ch?.send) return reply('❌ مش قادر أوصل للروم دي.');
          await ch.send({ content: `📢 ${p.action.text}`, allowedMentions: { parse: [] } });
          return reply('✅ اتنشر الإعلان.');
        }
        const member = await g.members.fetch(p.action.targetId).catch(() => null);
        if (!member) return reply('❌ العضو مش موجود في السيرفر.');
        if (p.action.name === 'timeout') {
          await member.timeout(p.action.minutes * 60000, `AI chat action by ${message.author.tag}`);
          return reply(`✅ اتعمل تايم أوت لـ<@${p.action.targetId}> لمدة ${p.action.minutes} دقيقة.`);
        }
        await member.kick(`AI chat action by ${message.author.tag}`);
        return reply(`✅ اتطرد <@${p.action.targetId}> من السيرفر.`);
      } catch (e) {
        return reply(`❌ مقدرتش أنفذ: ${String(e.message || e).slice(0, 200)}`);
      }
    }
    case 'cancel': {
      if (!pending.has(uid)) return null;
      pending.delete(uid);
      return reply('✅ اتلغى الفعل المعلّق.');
    }
    default: return null;
  }
}

// بيرجع true لو النية اتنفذت (وما يروحش للـAI)، false لو كلام عادي.
async function tryHandle(message) {
  if (botRole.me.id !== 'main') return false; // الأساسي بس بينفذ
  const intent = detectIntent(message.content.replace(/<@!?\d+>/g, (m) => (m.includes(message.client.user.id) ? '' : m)));
  if (!intent) return false;
  if ((intent.name === 'confirm' || intent.name === 'cancel') && !pending.has(message.author.id)) return false;
  await execute(message, intent);
  return true;
}

module.exports = { detectIntent, tryHandle, familyReport, norm, INTENTS, _pending: pending };
