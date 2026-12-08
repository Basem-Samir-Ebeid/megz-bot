// هايلايتس (Dyno-style): /highlight add|remove|list — العضو بيتابع كلمات،
// وأي رسالة فيها كلمة من كلماته توصله تنبيه في الخاص (أو منشن في الروم لو الخاص مقفول).
// مقفولة افتراضيًا (highlights.enabled=false).
const { Events, SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const core = require('../highlightsCore');
const { embed, ok, err, EPH } = require('../utils');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS highlight_subs (
        id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, keyword TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE(guild_id, user_id, keyword))`);
      await db.q(`CREATE TABLE IF NOT EXISTS highlight_alerts (
        id SERIAL PRIMARY KEY, guild_id TEXT, user_id TEXT, keyword TEXT,
        channel_id TEXT, message_id TEXT, via TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q('CREATE INDEX IF NOT EXISTS idx_highlight_subs_guild ON highlight_subs(guild_id)');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
async function active(gid) {
  const c = await cfg.get(gid, 'highlights');
  if (!c.enabled) return null;
  if (!(await access.ok(gid, 'highlights').catch(() => true))) return null;
  return c;
}

const normBlocklist = (v) => (Array.isArray(v) ? v : []).map((x) => (typeof x === 'string' ? x : x?.word || '')).filter(Boolean);
const limiter = new core.RateLimiter(10 * 6e4); // بيُعاد ضبطه من الإعدادات في كل رسالة
let lastPrune = 0;

async function onMessage(msg) {
  if (!msg.guild || !msg.content || msg.author.bot) return;
  const c = await active(msg.guild.id).catch(() => null);
  if (!c) return;
  await init();
  const windowMs = Math.max(1, Number(c.rate_limit_minutes) || 10) * 6e4;
  if (limiter.windowMs !== windowMs) limiter.windowMs = windowMs;
  const now = Date.now();
  if (now - lastPrune > 3600e3) { lastPrune = now; limiter.prune(now); }

  const { rows: subs } = await db.q('SELECT user_id, keyword FROM highlight_subs WHERE guild_id=$1', [msg.guild.id]);
  if (!subs.length) return;
  const plan = core.planAlerts(
    { authorId: msg.author.id, authorBot: msg.author.bot, authorCreatedMs: msg.author.createdTimestamp, content: msg.content },
    subs, { blocklist: normBlocklist(c.blocklist), minAccountDays: Number(c.min_account_days) || 0 }, limiter, now);
  for (const a of plan) {
    const member = msg.guild.members.cache.get(a.userId) || await msg.guild.members.fetch(a.userId).catch(() => null);
    if (!member) continue; // المشترك ساب السيرفر
    if (msg.channel?.permissionsFor?.(member)?.has?.('ViewChannel') === false) continue; // مش شايف الروم أصلًا
    const e = embed(
      `كلمة **${a.keyword}** اتذكرت في ${msg.channel}:\n> ${String(msg.content).slice(0, 500)}\n\n[اقفز للرسالة](${msg.url})`,
      '🔔 هايلايت');
    let via = 'dm';
    const sent = await member.send({ embeds: [e] }).then(() => true).catch(() => false);
    if (!sent) {
      via = 'channel';
      if (c.dm_fallback_channel === false) continue;
      await msg.channel.send({ content: `<@${a.userId}>`, embeds: [e], allowedMentions: { users: [a.userId] } }).catch(() => {});
    }
    await db.q('INSERT INTO highlight_alerts(guild_id,user_id,keyword,channel_id,message_id,via) VALUES($1,$2,$3,$4,$5,$6)',
      [msg.guild.id, a.userId, a.keyword, msg.channelId, msg.id, via]).catch(() => {});
  }
}

async function command(i) {
  const c = await active(i.guild.id);
  if (!c) return i.reply({ embeds: [err('الهايلايتس مش مفعّلة في السيرفر ده.')], flags: EPH });
  await init();
  const sub = i.options.getSubcommand();
  const maxKw = Math.max(1, Number(c.max_keywords) || 10);

  if (sub === 'add') {
    const kw = i.options.getString('الكلمة', true).trim().slice(0, 60);
    if (kw.length < 2) return i.reply({ embeds: [err('الكلمة قصيرة أوي (حرفين على الأقل).')], flags: EPH });
    if (core.containsBlocked(kw, normBlocklist(c.blocklist))) return i.reply({ embeds: [err('الكلمة دي محظورة في السيرفر ده.')], flags: EPH });
    const { rows: [n] } = await db.q('SELECT COUNT(*)::int AS n FROM highlight_subs WHERE guild_id=$1 AND user_id=$2', [i.guild.id, i.user.id]);
    if (n.n >= maxKw) return i.reply({ embeds: [err(`وصلت للحد الأقصى (${maxKw} كلمات).`)], flags: EPH });
    const { rowCount } = await db.q('INSERT INTO highlight_subs(guild_id,user_id,keyword) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [i.guild.id, i.user.id, kw]);
    return i.reply({ embeds: [rowCount ? ok(`بقيت متابع «${kw}» — أي رسالة فيها الكلمة هتوصلك في الخاص.`) : err('الكلمة دي عندك بالفعل.')], flags: EPH });
  }
  if (sub === 'remove') {
    const kw = i.options.getString('الكلمة', true).trim();
    const { rowCount } = await db.q('DELETE FROM highlight_subs WHERE guild_id=$1 AND user_id=$2 AND keyword=$3', [i.guild.id, i.user.id, kw]);
    return i.reply({ embeds: [rowCount ? ok(`شيلت متابعة «${kw}».`) : err('الكلمة دي مش عندك.')], flags: EPH });
  }
  const { rows } = await db.q('SELECT keyword FROM highlight_subs WHERE guild_id=$1 AND user_id=$2 ORDER BY id', [i.guild.id, i.user.id]);
  if (!rows.length) return i.reply({ embeds: [embed('مش متابع أي كلمات. زوّد بـ /highlight add')], flags: EPH });
  return i.reply({ embeds: [embed(rows.map((r) => `• ${r.keyword}`).join('\n'), '🔔 كلماتك')], flags: EPH });
}

module.exports = [{ name: Events.MessageCreate, execute: (msg) => onMessage(msg).catch((e) => console.error('[highlights]', e.message)) }];
module.exports.onMessage = onMessage;
module.exports.init = init;
module.exports.cmds = [{
  category: '🔔 الهايلايتس',
  data: new B().setName('highlight').setDescription('تابع كلمات ووصلك تنبيه لما تتذكر').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('add').setDescription('تابع كلمة').addStringOption((o) => o.setName('الكلمة').setDescription('الكلمة أو العبارة').setRequired(true).setMaxLength(60)))
    .addSubcommand((s) => s.setName('remove').setDescription('شيل متابعة كلمة').addStringOption((o) => o.setName('الكلمة').setDescription('الكلمة').setRequired(true).setMaxLength(60)))
    .addSubcommand((s) => s.setName('list').setDescription('كلماتك')),
  execute: command,
}];
