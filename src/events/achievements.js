// الإنجازات والأوسمة: وسام تلقائي لكل عضو حسب نشاطه (مستوى، عملات، دعوات، ألعاب، أول راتب، قدم العضوية)
// بفحص دوري كل 10 دقائق، والأوسمة الجديدة بتتعلن في روم بيتحدد من الداشبورد (خدمة achievements).
// + أمر /badges يعرض أوسمة أي عضو. ملف جديد مستقل، مفيش تعديل على أي ملف موجود.
const { Events, SlashCommandBuilder: B, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const dialect = require('../dialect');
const { embed, err, EPH, COLOR } = require('../utils');

const BADGES = [
  { key: 'first_daily', icon: '🌅', name: 'أول راتب', desc: 'استلم الراتب اليومي أول مرة' },
  { key: 'level5', icon: '⭐', name: 'نجم صاعد', desc: 'وصل للمستوى 5' },
  { key: 'level10', icon: '🌟', name: 'نجم لامع', desc: 'وصل للمستوى 10' },
  { key: 'level25', icon: '💫', name: 'أسطورة السيرفر', desc: 'وصل للمستوى 25' },
  { key: 'rich', icon: '💰', name: 'جيب مليان', desc: 'جمع 10,000 عملة' },
  { key: 'recruiter', icon: '📣', name: 'مسوّق السيرفر', desc: 'جاب 5 أعضاء بدعواته' },
  { key: 'gamer', icon: '🎮', name: 'بطل الألعاب', desc: 'جمع 50 نقطة ألعاب' },
  { key: 'veteran', icon: '🎖️', name: 'قديم الخير', desc: 'عضو في السيرفر من 90 يوم' },
];
const byKey = Object.fromEntries(BADGES.map((b) => [b.key, b]));

let ready = null;
function init() {
  if (!ready) {
    ready = db.q(`CREATE TABLE IF NOT EXISTS badges (
      guild_id TEXT, user_id TEXT, badge TEXT, awarded_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (guild_id, user_id, badge))`).catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function scanGuild(guild) {
  if (!(await access.ok(guild.id, 'achievements').catch(() => false))) return;
  const [users, invites, games] = await Promise.all([
    db.q('SELECT user_id, level, balance, last_daily FROM users WHERE guild_id=$1', [guild.id]),
    db.q('SELECT inviter_id, joins, leaves FROM invite_stats WHERE guild_id=$1', [guild.id]),
    db.q('SELECT user_id, points FROM game_points WHERE guild_id=$1', [guild.id]),
  ]);
  const earned = new Map();
  const add = (uid, b) => { if (!earned.has(uid)) earned.set(uid, new Set()); earned.get(uid).add(b); };
  for (const u of users.rows) {
    if (u.last_daily) add(u.user_id, 'first_daily');
    if (u.level >= 5) add(u.user_id, 'level5');
    if (u.level >= 10) add(u.user_id, 'level10');
    if (u.level >= 25) add(u.user_id, 'level25');
    if (Number(u.balance) >= 10000) add(u.user_id, 'rich');
  }
  for (const r of invites.rows) if ((r.joins || 0) - (r.leaves || 0) >= 5) add(r.inviter_id, 'recruiter');
  for (const r of games.rows) if (r.points >= 50) add(r.user_id, 'gamer');
  const cutoff = Date.now() - 90 * 864e5;
  for (const m of guild.members.cache.values()) {
    if (!m.user.bot && m.joinedTimestamp && m.joinedTimestamp < cutoff) add(m.id, 'veteran');
  }
  const fresh = [];
  for (const [uid, set] of earned) {
    for (const b of set) {
      const r = await db.q('INSERT INTO badges(guild_id,user_id,badge) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, uid, b]);
      if (r.rowCount) fresh.push([uid, b]);
    }
  }
  if (!fresh.length) return;
  const c = await cfg.get(guild.id, 'achievements');
  const ch = c.announce_channel && guild.channels.cache.get(c.announce_channel);
  if (!ch) return;
  const per = new Map();
  for (const [uid, b] of fresh) { if (!per.has(uid)) per.set(uid, []); per.get(uid).push(b); }
  const entries = [...per].slice(0, 20);
  const lines = entries.map(([uid, bs]) => `<@${uid}> ${bs.map((b) => `${byKey[b].icon} **${byKey[b].name}**`).join('، ')}`);
  const d = await dialect.forGuild(guild.id).catch(() => 'masri');
  const e = new EmbedBuilder().setColor(COLOR).setTitle(dialect.t(d, 'achievementTitle')).setDescription(lines.join('\n')).setTimestamp();
  const embeds = [e];
  const files = [];
  // كارت صورة لكل عضو خد وسام جديد (حد أقصى 5 كروت في المسحة الواحدة عشان
  // منزحمش الروم؛ الباقي بيبان في سطور الإمبد فوق). لو الكارت فشل، النص بيكفي.
  if (c.card_enabled !== false) {
    const { achievementCard } = require('../achievementCard');
    let n = 0;
    for (const [uid, bs] of entries) {
      if (n >= 5) break;
      try {
        const member = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
        const user = member ? member.user : await guild.client.users.fetch(uid).catch(() => null);
        if (!user) continue;
        const buf = await achievementCard({
          username: member ? member.displayName : user.username,
          avatarUrl: user.displayAvatarURL({ extension: 'png', size: 256 }),
          title: dialect.t(d, 'achievementCardTitle'),
          subtitle: bs.map((b) => `${byKey[b].icon} ${byKey[b].name}`).join('، '),
          guildName: guild.name,
        });
        const name = `achievement-${n}.png`;
        files.push(new AttachmentBuilder(buf, { name }));
        embeds.push(new EmbedBuilder().setColor(COLOR).setImage(`attachment://${name}`));
        n++;
      } catch (err) { console.error('[achievements:card]', err.message); }
    }
  }
  await ch.send({ embeds, files }).catch(() => {});
}

function startLoop(client) {
  const run = async () => {
    await init();
    for (const g of client.guilds.cache.values()) await scanGuild(g).catch((e) => console.error('[achievements]', g.id, e.message));
  };
  setTimeout(run, 80000);
  setInterval(run, 10 * 60000);
}

const cmds = [{
  data: new B().setName('badges').setDescription('عرض أوسمة الإنجاز | Show achievement badges')
    .addUserOption((o) => o.setName('user').setDescription('العضو (اختياري)')),
  async execute(i) {
    if (!i.guild) return i.reply({ embeds: [err('الأمر ده جوه السيرفر بس.')], flags: EPH });
    await init();
    const u = i.options.getUser('user') || i.user;
    const { rows } = await db.q('SELECT badge FROM badges WHERE guild_id=$1 AND user_id=$2 ORDER BY awarded_at', [i.guild.id, u.id]);
    const e = embed(rows.length
      ? rows.map((r) => { const b = byKey[r.badge]; return b ? `${b.icon} **${b.name}** — ${b.desc}` : null; }).filter(Boolean).join('\n')
      : 'لسه مفيش أوسمة.', `🏅 أوسمة ${u.username}`);
    e.setThumbnail(u.displayAvatarURL({ size: 128 }));
    return i.reply({ embeds: [e] });
  },
}];

module.exports = [{ name: Events.ClientReady, once: true, execute(client) { startLoop(client); } }];
module.exports.cmds = cmds;
module.exports.BADGES = BADGES;
