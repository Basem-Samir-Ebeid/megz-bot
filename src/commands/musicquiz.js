// /musicquiz — مسابقة تخمين الأغاني من التلميحات (كلمات/عنوان مخربط)،
// التخمين برسائل الشات، والنقاط بتتحوّل عملات + XP. المحرك: src/musicQuiz.js
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const levels = require('../levels');
const deck = require('../gameDeck');
const Q = require('../musicQuiz');
const { embed, ok, err, EPH } = require('../utils');

const running = new Set(); // guildId — مسابقة واحدة بس في السيرفر

const DEFAULTS = { rounds: 5, seconds: 30, coins_per_point: 0.1, xp_per_win: 20, min_players: 1 };

async function runQuiz(i, conf) {
  const gid = i.guild.id;
  const channel = i.channel;
  const keys = await deck.drawMany(gid, 'musicquiz', Q.deckKeys(), conf.rounds);
  const songs = keys.map((k) => Q.songByKey(k)).filter(Boolean);
  const scores = new Map(); // uid -> points
  await i.editReply({ embeds: [embed(`هنلعب **${songs.length}** جولات. كل جولة تلميح — أول واحد يكتب اسم الأغنية صح في الشات يكسب الجولة! 🎧`, '🎵 مسابقة الموسيقى بدأت')] });

  for (let r = 0; r < songs.length; r++) {
    const song = songs[r];
    const clue = Q.clueFor(song, r + 1);
    const head = clue.kind === 'lyric' ? '🎤 خمّن الأغنية من الكلمات:' : '🔀 العنوان مخربط، رتّبه وخمن الأغنية:';
    await channel.send({ embeds: [embed(`${head}\n\n**${clue.text}**\n\n⏱️ عندك **${conf.seconds}** ثانية — الجولة ${r + 1}/${songs.length}`, '🎵 جولة جديدة')] }).catch(() => {});
    const started = Date.now();
    const limit = conf.seconds * 1000;
    const winner = await new Promise((resolve) => {
      const collector = channel.createMessageCollector({
        filter: (m) => !m.author.bot && m.guild?.id === gid,
        time: limit,
      });
      collector.on('collect', (m) => {
        if (Q.isCorrect(m.content, song)) { m.react('✅').catch(() => {}); collector.stop('won'); resolve({ user: m.author, elapsed: Date.now() - started }); }
      });
      collector.on('end', (_c, reason) => { if (reason !== 'won') resolve(null); });
    });
    if (winner) {
      const pts = Q.scoreFor(winner.elapsed, limit, true);
      scores.set(winner.user.id, (scores.get(winner.user.id) || 0) + pts);
      await channel.send({ embeds: [ok(`<@${winner.user.id}> جاوب صح: **${song.title}** — ${song.artist} (+${pts} نقطة)`)] }).catch(() => {});
    } else {
      await channel.send({ embeds: [embed(`⏰ الوقت خلص! الإجابة كانت: **${song.title}** — ${song.artist}`, 'محدش جاوب')] }).catch(() => {});
    }
  }

  if (!scores.size) { await channel.send({ embeds: [embed('انتهت المسابقة من غير فايزين المرة دي. جرّب تاني! 🎵', '🎵 مسابقة الموسيقى')] }).catch(() => {}); return; }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const medals = ['🥇', '🥈', '🥉'];
  const lines = [];
  for (let n = 0; n < ranked.length; n++) {
    const [uid, pts] = ranked[n];
    const coins = Math.floor(pts * conf.coins_per_point);
    if (coins > 0) {
      await db.getUser(gid, uid);
      await db.q('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [gid, uid, coins]);
    }
    if (conf.xp_per_win > 0 && n === 0) {
      const member = await i.guild.members.fetch(uid).catch(() => null);
      if (member) { const lv = await cfg.get(gid, 'levels'); await levels.applyGain(gid, member, { amount: conf.xp_per_win, kind: 'musicquiz', lv, channel, track: 'text' }).catch(() => {}); }
    }
    lines.push(`${medals[n] || `**${n + 1}.**`} <@${uid}> — **${pts}** نقطة${coins > 0 ? ` (+${coins} عملة)` : ''}`);
  }
  await channel.send({ embeds: [embed(lines.join('\n'), '🏆 نتيجة مسابقة الموسيقى')], allowedMentions: { parse: ['users'] } }).catch(() => {});
}

module.exports = {
  category: '🎮 ألعاب',
  data: new B().setName('musicquiz').setDescription('مسابقة تخمين الأغاني من التلميحات')
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption((o) => o.setName('rounds').setDescription('عدد الجولات (1-10)').setMinValue(1).setMaxValue(10)),
  async execute(i) {
    if (!(await access.ok(i.guild.id, 'fun').catch(() => true))) return i.reply({ embeds: [err('خدمة التسلية مش متاحة في السيرفر ده.')], flags: EPH });
    if (running.has(i.guild.id)) return i.reply({ embeds: [err('في مسابقة موسيقى شغالة بالفعل في السيرفر.')], flags: EPH });
    const c = { ...DEFAULTS, ...((await cfg.get(i.guild.id, 'fun').catch(() => ({}))).musicquiz || {}) };
    c.rounds = Math.min(10, Math.max(1, i.options.getInteger('rounds') || c.rounds));
    running.add(i.guild.id);
    await i.deferReply();
    try { await runQuiz(i, c); }
    catch (e) { console.error('[musicquiz]', e.message); await i.editReply({ embeds: [err('حصل خطأ ووقفت المسابقة.')] }).catch(() => {}); }
    finally { running.delete(i.guild.id); }
  },
  _defaults: DEFAULTS,
};
