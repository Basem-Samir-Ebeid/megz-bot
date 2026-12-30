// ترتيب الألعاب الأسبوعي مع جوايز تلقائية: أكتر 3 أعضاء كسبوا نقاط ألعاب في الأسبوع بياخدوا عملات اقتصاد (والأول ممكن ياخد رتبة البطل).
// بيشتغل من خدمة «بطل الألعاب الأسبوعي» في الداشبورد (مقفولة افتراضيًا). + أمر /gamesweek لعرض الترتيب الحالي.
// ملف مستقل: src/events/weeklygames.js (+ src/commands/gamesweek.js)
const { Events, SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { embed, EPH, memberLabel, memberLabels } = require('../utils');

const TZ = 'Africa/Cairo';
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS game_week_snap (guild_id TEXT, week TEXT, user_id TEXT, points INTEGER, PRIMARY KEY (guild_id, week, user_id))');
      await db.q('CREATE TABLE IF NOT EXISTS game_week_state (guild_id TEXT, week TEXT, snapped BOOLEAN DEFAULT TRUE, finalized BOOLEAN DEFAULT FALSE, PRIMARY KEY (guild_id, week))');
      await db.q('CREATE TABLE IF NOT EXISTS game_week_champion (guild_id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT)');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// مفتاح الأسبوع (ISO، الاثنين أول يوم) بتوقيت القاهرة
function weekKey(d = new Date()) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d); // YYYY-MM-DD
  const t = new Date(`${day}T00:00:00Z`);
  const dow = (t.getUTCDay() + 6) % 7; // الاثنين = 0
  t.setUTCDate(t.getUTCDate() - dow + 3);                    // الخميس بتاع نفس الأسبوع
  const y = t.getUTCFullYear();
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const wk = 1 + Math.round(((t - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${y}-W${String(wk).padStart(2, '0')}`;
}
const prevWeekKey = (d = new Date()) => weekKey(new Date(d.getTime() - 7 * 864e5));
const cairoHour = (d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(d)) % 24;

async function snapshot(gid, week) {
  await db.q('INSERT INTO game_week_snap(guild_id,week,user_id,points) SELECT guild_id,$2,user_id,points FROM game_points WHERE guild_id=$1 ON CONFLICT DO NOTHING', [gid, week]);
  await db.q('INSERT INTO game_week_state(guild_id,week) VALUES($1,$2) ON CONFLICT DO NOTHING', [gid, week]);
}

// النقاط المكسوبة منذ لقطة الأسبوع
async function standings(gid, week, limit = 10) {
  const { rows } = await db.q(
    `SELECT p.user_id, (p.points - COALESCE(s.points,0))::int AS gained FROM game_points p
     LEFT JOIN game_week_snap s ON s.guild_id=p.guild_id AND s.week=$2 AND s.user_id=p.user_id
     WHERE p.guild_id=$1 AND p.points - COALESCE(s.points,0) > 0 ORDER BY gained DESC, p.user_id LIMIT $3`, [gid, week, limit]);
  return rows;
}

const MEDAL = ['🥇', '🥈', '🥉'];
const color = (c) => (/^#[0-9a-f]{6}$/i.test(c.color || '') ? parseInt(c.color.slice(1), 16) : 0xf5b301);

async function finalize(g, c, prev, cur) {
  const top = await standings(g.id, prev, 3);
  const prizes = [Number(c.prize1) || 0, Number(c.prize2) || 0, Number(c.prize3) || 0];
  const labels = await memberLabels(g, top.map((x) => x.user_id));
  const lines = [];
  for (let i = 0; i < top.length; i++) {
    const amt = Math.max(0, Math.min(1e7, prizes[i]));
    if (amt > 0) await db.q('INSERT INTO users(guild_id,user_id,balance) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET balance=users.balance+$3', [g.id, top[i].user_id, amt]);
    lines.push(`${MEDAL[i]} ${labels.get(String(top[i].user_id))} · **${top[i].gained}** نقطة${amt ? ` · 💰 +${amt}` : ''}`);
  }
  // رتبة البطل
  if (top.length && /^\d{17,20}$/.test(c.champion_role || '')) {
    try {
      const { rows: [old] } = await db.q('SELECT user_id FROM game_week_champion WHERE guild_id=$1', [g.id]);
      if (old && old.user_id !== top[0].user_id) { const om = await g.members.fetch(old.user_id).catch(() => null); if (om) await om.roles.remove(c.champion_role, 'M̷e̷G̷z̷: بطل الألعاب الأسبوعي').catch(() => {}); }
      const nm = await g.members.fetch(top[0].user_id).catch(() => null);
      if (nm) await nm.roles.add(c.champion_role, 'M̷e̷G̷z̷: بطل الألعاب الأسبوعي').catch(() => {});
      await db.q('INSERT INTO game_week_champion(guild_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT (guild_id) DO UPDATE SET user_id=$2, role_id=$3', [g.id, top[0].user_id, c.champion_role]);
    } catch { /* ignore */ }
  }
  const ch = g.channels.cache.get(c.channel);
  if (ch) {
    const e = embed(top.length ? `🏆 **أبطال الألعاب الأسبوع اللي فات**\n\n${lines.join('\n')}${c.champion_role && top.length ? `\n\nمبروك لـ ${labels.get(String(top[0].user_id))} رتبة <@&${c.champion_role}>!` : ''}\n\nأسبوع جديد، كل نقطة بتتحسب من الأول 🎮` : 'محدش كسب نقاط ألعاب الأسبوع اللي فات. العبوا الأسبوع ده! 🎮', '🎮 بطل الألعاب الأسبوعي').setColor(color(c));
    await ch.send({ content: c.mention_role ? `<@&${c.mention_role}>` : undefined, embeds: [e], allowedMentions: { parse: [], roles: c.mention_role ? [c.mention_role] : [], users: top.map((x) => x.user_id) } }).catch(() => {});
  }
  return top;
}

async function runGuild(g, now = new Date()) {
  const c = await cfg.get(g.id, 'weeklygames');
  if (!c.enabled || !c.channel) return null;
  if (!(await access.ok(g.id, 'weeklygames').catch(() => true))) return null;
  const cur = weekKey(now), prev = prevWeekKey(now);
  const { rows: [st] } = await db.q('SELECT * FROM game_week_state WHERE guild_id=$1 AND week=$2', [g.id, cur]);
  if (!st) await snapshot(g.id, cur);                       // أول مرة في الأسبوع: ناخد لقطة
  if (cairoHour(now) < (Number.isFinite(Number(c.hour)) ? Number(c.hour) : 12)) return null;
  const { rows: [ps] } = await db.q('SELECT * FROM game_week_state WHERE guild_id=$1 AND week=$2', [g.id, prev]);
  if (!ps || ps.finalized) return null;                     // مفيش لقطة للأسبوع اللي فات (أول أسبوع) أو اتنشر
  const claim = await db.q('UPDATE game_week_state SET finalized=TRUE WHERE guild_id=$1 AND week=$2 AND finalized=FALSE RETURNING 1', [g.id, prev]);
  if (!claim.rowCount) return null;
  return finalize(g, c, prev, cur);
}

async function tick(client) {
  await init();
  for (const g of client.guilds.cache.values()) { try { await runGuild(g); } catch (e) { console.error('[weeklygames]', g.id, e.message); } }
}

async function command(i) {
  await init();
  const c = await cfg.get(i.guild.id, 'weeklygames');
  if (!c.enabled) return i.reply({ embeds: [embed('بطل الألعاب الأسبوعي مش مفعّل في السيرفر ده.')], flags: EPH });
  const wk = weekKey();
  const { rows: [st] } = await db.q('SELECT 1 FROM game_week_state WHERE guild_id=$1 AND week=$2', [i.guild.id, wk]);
  if (!st) await snapshot(i.guild.id, wk);
  const top = await standings(i.guild.id, wk, 10);
  const labels = await memberLabels(i.guild, top.map((r) => r.user_id));
  return i.reply({ embeds: [embed(top.length ? top.map((r, n) => `${MEDAL[n] || `**${n + 1}.**`} ${labels.get(String(r.user_id))} · **${r.gained}** نقطة`).join('\n') : 'لسه محدش كسب نقاط الأسبوع ده. العبوا! 🎮', `🏆 ترتيب الألعاب (الأسبوع ${wk})`).setColor(color(c))], allowedMentions: { parse: [] } });
}

module.exports = [{ name: Events.ClientReady, once: true, execute: (client) => { setTimeout(() => tick(client).catch(() => {}), 30000).unref(); setInterval(() => tick(client).catch((e) => console.error('[weeklygames]', e.message)), 5 * 60000).unref(); } }];
module.exports._t = { weekKey, prevWeekKey, standings, snapshot, runGuild, init };
module.exports.cmds = [{
  category: '🏆 الأسبوع',
  data: new B().setName('gamesweek').setDescription('ترتيب نقاط الألعاب هذا الأسبوع').setContexts(InteractionContextType.Guild),
  cooldown: 5,
  execute: command,
}];
