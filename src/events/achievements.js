// الإنجازات والأوسمة: وسام تلقائي لكل عضو حسب نشاطه (مستوى، عملات، دعوات،
// ألعاب، عضوية، انتصارات ألعاب، صوت ليلي، Wrapped) بفحص دوري كل 10 دقائق،
// والأوسمة الجديدة بتتعلن في روم بيتحدد من الداشبورد (خدمة achievements).
// التعريفات والنقاط والتقدّم في src/badgeSystem.js — هنا المسح والعرض بس.
// أمر /badges بقى فروع: view (اللي معاه + ندرة + نقاط) / missing (التقدّم
// للي ناقصه، والسري 🔒 لحد ما يتاخد) / collectors (لوحة الجامعين).
// نفس أمر سلاش واحد، فعدد الأوامر ما اتغيرش.
const { Events, SlashCommandBuilder: B, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const dialect = require('../dialect');
const badgeSystem = require('../badgeSystem');
const { BADGES, byKey, MEMBERSHIP_KEYS } = badgeSystem;
const { embed, err, EPH, COLOR } = require('../utils');

const init = () => badgeSystem.ensure();

// بيبني metrics لكل عضو من كل المصادر، وبيرجّع Map(userId -> metrics)
async function collectMetrics(guild) {
  const gid = guild.id;
  const [users, invites, games, wins, night, viewed] = await Promise.all([
    db.q('SELECT user_id, level, balance, last_daily FROM users WHERE guild_id=$1', [gid]),
    db.q('SELECT inviter_id, joins, leaves FROM invite_stats WHERE guild_id=$1', [gid]),
    db.q('SELECT user_id, points FROM game_points WHERE guild_id=$1', [gid]),
    // الجداول دي ممكن ما تكونش اتعملت لسه في سيرفر قديم — غيابها مش خطأ
    db.q('SELECT user_id, game, wins FROM game_wins WHERE guild_id=$1', [gid]).catch(() => ({ rows: [] })),
    // صوت ليلي: ساعات 0-4 (يعني 00:00–04:59) من بيانات النشاط العميق
    db.q(`SELECT user_id, SUM(seconds)::bigint AS s FROM voice_activity_hourly
          WHERE guild_id=$1 AND EXTRACT(HOUR FROM hour_bucket) BETWEEN 0 AND 4
          GROUP BY user_id`, [gid]).catch(() => ({ rows: [] })),
    db.q('SELECT DISTINCT user_id FROM wrapped_views WHERE guild_id=$1', [gid]).catch(() => ({ rows: [] })),
  ]);
  const metrics = new Map();
  const get = (uid) => {
    if (!metrics.has(uid)) {
      metrics.set(uid, {
        level: 0, balance: 0, lastDaily: null, invites: 0, gamePoints: 0,
        joinedDays: 0, gameWins: {}, totalWins: 0, nightVoiceSeconds: 0, wrappedViewed: false,
      });
    }
    return metrics.get(uid);
  };
  for (const u of users.rows) {
    const m = get(u.user_id);
    m.level = Number(u.level) || 0;
    m.balance = Number(u.balance) || 0;
    m.lastDaily = u.last_daily;
  }
  for (const r of invites.rows) get(r.inviter_id).invites = Math.max(0, (r.joins || 0) - (r.leaves || 0));
  for (const r of games.rows) get(r.user_id).gamePoints = Number(r.points) || 0;
  for (const r of wins.rows) {
    const m = get(r.user_id);
    m.gameWins[r.game] = Number(r.wins) || 0;
    m.totalWins += Number(r.wins) || 0;
  }
  for (const r of night.rows) get(r.user_id).nightVoiceSeconds = Number(r.s) || 0;
  for (const r of viewed.rows) get(r.user_id).wrappedViewed = true;
  const now = Date.now();
  for (const m of guild.members.cache.values()) {
    if (!m.user.bot && m.joinedTimestamp) {
      get(m.id).joinedDays = Math.floor((now - m.joinedTimestamp) / 864e5);
    }
  }
  return metrics;
}

async function scanGuild(guild) {
  if (!(await access.ok(guild.id, 'achievements').catch(() => false))) return;
  await init();
  const metrics = await collectMetrics(guild);
  const revoked = await badgeSystem.revokedSet(guild.id).catch(() => new Set());
  const fresh = [];
  for (const [uid, m] of metrics) {
    for (const b of badgeSystem.earnedKeys(m)) {
      if (revoked.has(`${uid}:${b}`)) continue; // اتسحبت يدويًا من الداشبورد
      const r = await db.q('INSERT INTO badges(guild_id,user_id,badge) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [guild.id, uid, b]);
      if (r.rowCount) fresh.push([uid, b]);
    }
  }
  if (!fresh.length) return;
  // مفاتيح الداشبورد (خدمة achievements):
  // announce_enabled=false -> الشارات بتتسجل بصمت من غير إعلان عادي.
  // membership_enabled/channel -> احتفالات محطات العضوية لوحدها:
  //   مقفول = العضوية بتتسجل بصمت؛ روم مخصص = الاحتفال يروح له،
  //   ومن غير روم مخصص بيروح روم الإعلان العادي. المفتاحين مستقلين:
  //   قفل الإعلان العادي مش بيقفل احتفال العضوية والعكس.
  const c = await cfg.get(guild.id, 'achievements');
  const regular = new Map(); const membership = new Map();
  for (const [uid, b] of fresh) {
    const map = MEMBERSHIP_KEYS.has(b) ? membership : regular;
    if (!map.has(uid)) map.set(uid, []);
    map.get(uid).push(b);
  }
  if (c.announce_enabled !== false && regular.size) {
    const ch = c.announce_channel && guild.channels.cache.get(c.announce_channel);
    if (ch) await sendAnnouncement(guild, c, [...regular].slice(0, 20), false, ch);
  }
  if (c.membership_enabled !== false && membership.size) {
    const chId = c.membership_channel || c.announce_channel;
    const ch = chId && guild.channels.cache.get(chId);
    if (ch) await sendAnnouncement(guild, c, [...membership].slice(0, 20), true, ch);
  }
}

// إعلان مجموعة شارات في روم: إمبد + كارت صورة لكل عضو (حد أقصى 5).
async function sendAnnouncement(guild, c, entries, celebrate, ch) {
  const lines = entries.map(([uid, bs]) => {
    const line = `<@${uid}> ${bs.map((b) => `${byKey[b].icon} **${byKey[b].name}** (+${byKey[b].points} نقطة)`).join('، ')}`;
    return celebrate ? `🎉 ${line} — محطة عضوية جديدة، مبروك!` : line;
  });
  const d = await dialect.forGuild(guild.id).catch(() => 'masri');
  const e = new EmbedBuilder().setColor(COLOR).setTitle(dialect.t(d, 'achievementTitle')).setDescription(lines.join('\n')).setTimestamp();
  const embeds = [e];
  const files = [];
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
          title: celebrate ? 'محطة عضوية جديدة' : dialect.t(d, 'achievementCardTitle'),
          enTitle: celebrate ? 'Membership milestone' : 'Achievement unlocked',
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

// metrics عضو واحد لعرض التقدّم في /badges missing (نفس مصادر المسح)
async function metricsFor(guild, uid) {
  const gid = guild.id;
  const [u, inv, gp, wins, night, viewed] = await Promise.all([
    db.q('SELECT level, balance, last_daily FROM users WHERE guild_id=$1 AND user_id=$2', [gid, uid]),
    db.q('SELECT joins, leaves FROM invite_stats WHERE guild_id=$1 AND inviter_id=$2', [gid, uid]),
    db.q('SELECT points FROM game_points WHERE guild_id=$1 AND user_id=$2', [gid, uid]),
    db.q('SELECT game, wins FROM game_wins WHERE guild_id=$1 AND user_id=$2', [gid, uid]).catch(() => ({ rows: [] })),
    db.q(`SELECT COALESCE(SUM(seconds),0)::bigint AS s FROM voice_activity_hourly
          WHERE guild_id=$1 AND user_id=$2 AND EXTRACT(HOUR FROM hour_bucket) BETWEEN 0 AND 4`,
      [gid, uid]).catch(() => ({ rows: [{ s: 0 }] })),
    db.q('SELECT 1 FROM wrapped_views WHERE guild_id=$1 AND user_id=$2 LIMIT 1', [gid, uid]).catch(() => ({ rows: [] })),
  ]);
  const member = guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
  const gameWins = {};
  let totalWins = 0;
  for (const r of wins.rows) { gameWins[r.game] = Number(r.wins) || 0; totalWins += Number(r.wins) || 0; }
  return {
    level: Number(u.rows[0]?.level) || 0,
    balance: Number(u.rows[0]?.balance) || 0,
    lastDaily: u.rows[0]?.last_daily || null,
    invites: Math.max(0, (inv.rows[0]?.joins || 0) - (inv.rows[0]?.leaves || 0)),
    gamePoints: Number(gp.rows[0]?.points) || 0,
    joinedDays: member?.joinedTimestamp ? Math.floor((Date.now() - member.joinedTimestamp) / 864e5) : 0,
    gameWins,
    totalWins,
    nightVoiceSeconds: Number(night.rows[0]?.s) || 0,
    wrappedViewed: viewed.rows.length > 0,
  };
}

// بيانات كروت الشارات: مملوكة بندرة + ناقصة بتقدم + جامعين
async function badgeCardData(i, u) {
  const [owned, rarityMap, holders, metrics, collectorRows] = await Promise.all([
    badgeSystem.userBadges(i.guild.id, u.id),
    badgeSystem.rarity(i.guild.id),
    badgeSystem.holdersCount(i.guild.id),
    metricsFor(i.guild, u.id),
    badgeSystem.collectors(i.guild.id, 10),
  ]);
  const known = owned.filter((o) => byKey[o.key]);
  const ownedKeys = new Set(known.map((o) => o.key));
  const collectors = await Promise.all(collectorRows.map(async (r) => {
    const member = i.guild.members.cache.get(String(r.userId))
      || await i.guild.members.fetch(String(r.userId)).catch(() => null);
    const user = member?.user
      || await i.client.users.fetch(String(r.userId)).catch(() => null);
    return {
      userId: r.userId,
      name: member?.displayName || user?.globalName || user?.username || String(r.userId),
      count: r.count,
      points: r.points,
    };
  }));
  const rankIdx = collectorRows.findIndex((r) => String(r.userId) === String(u.id));
  return {
    username: u.username,
    avatarUrl: u.displayAvatarURL({ extension: 'png', size: 256 }),
    guildName: i.guild.name,
    targetId: u.id,
    totalBadges: BADGES.length,
    totalPoints: badgeSystem.badgePoints(known.map((o) => o.key)),
    collectorRank: rankIdx >= 0 ? rankIdx + 1 : null,
    owned: known.map((o) => ({
      badge: byKey[o.key],
      rarityPct: holders > 0 ? Math.round(((rarityMap.get(o.key) || 0) / holders) * 100) : 100,
    })),
    missing: BADGES.filter((b) => !ownedKeys.has(b.key)).map((b) => {
      const p = badgeSystem.progressFor(b, metrics);
      return { badge: b, secret: !!b.secret, current: p.current, target: p.target, ratio: p.ratio };
    }),
    collectors,
  };
}

// عرض كروت بصفحات (خاص) — view يبدأ بالنظرة العامة، missing بالناقصة،
// collectors بلوحة الجامعين. لو الرسم وقع، إمبد نصي بديل.
async function badgesCmd(i, startKind) {
  const u = i.options.getUser('user') || i.user;
  await i.deferReply({ flags: EPH });
  try {
    const data = await badgeCardData(i, u);
    const badgeCards = require('../badgeCards');
    const startPage = startKind === 'missing' ? 1
      : startKind === 'collectors' ? badgeCards.totalPages(data) - 1 : 0;
    const payload = await require('../cardPager').start('bdg', i.user.id, data, startPage);
    return i.editReply(payload);
  } catch (e) {
    console.error('[achievements:badge-cards]', e.message);
    const owned = await badgeSystem.userBadges(i.guild.id, u.id).catch(() => []);
    const known = owned.filter((o) => byKey[o.key]);
    const lines = known.map((o) => `${byKey[o.key].icon} **${byKey[o.key].name}** — ${byKey[o.key].points} نقطة`);
    const e2 = embed(
      lines.length ? lines.join('\n') : 'لسه مفيش أوسمة.',
      `🏅 أوسمة ${u.username}`,
    ).setThumbnail(u.displayAvatarURL({ size: 128 }))
      .setFooter({ text: `المجموع: ${known.length}/${BADGES.length} شارة` });
    return i.editReply({ embeds: [e2] });
  }
}

const cmds = [{
  data: new B().setName('badges').setDescription('أوسمة الإنجاز: عرض، الناقص، ولوحة الجامعين | Achievement badges')
    .addSubcommand((s) => s.setName('view').setDescription('الشارات اللي مع عضو (نقاط وندرة)')
      .addUserOption((o) => o.setName('user').setDescription('العضو (اختياري)')))
    .addSubcommand((s) => s.setName('missing').setDescription('الشارات الناقصة وتقدّمك فيها')
      .addUserOption((o) => o.setName('user').setDescription('العضو (اختياري)')))
    .addSubcommand((s) => s.setName('collectors').setDescription('لوحة أكتر الأعضاء جمعًا للشارات')),
  async execute(i) {
    if (!i.guild) return i.reply({ embeds: [err('الأمر ده جوه السيرفر بس.')], flags: EPH });
    await init();
    const sub = i.options.getSubcommand();
    if (sub === 'missing') return badgesCmd(i, 'missing');
    if (sub === 'collectors') return badgesCmd(i, 'collectors');
    return badgesCmd(i, 'view');
  },
}];

module.exports = [{ name: Events.ClientReady, once: true, execute(client) { startLoop(client); } }];
module.exports.cmds = cmds;
module.exports.BADGES = BADGES;
module.exports._pure = { collectMetrics, metricsFor };
