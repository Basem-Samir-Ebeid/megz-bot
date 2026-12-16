// مسابقة دينية حيّة عند الطلب (غير المسابقة اليومية المجدولة في quiz.js — دي إضافة فوقها):
// منشّط (أو بدء تلقائي بعد مهلة اللوبي) بيفتح مسابقة في روم، اللاعبين بينضمّوا بزر،
// جولات بعدد قابل للضبط، كل جولة سؤال مؤقّت والنقاط حسب السرعة، إيقاف يدوي،
// ومنصّة تتويج في الآخر. كل جولة تالتة (قابلة للضبط) سؤال «أكمل الآية» بإجابة مكتوبة.
// النقاط بتروح لجدول ترتيب خاص بالمسابقات الدينية (contest_scores) — منفصل تمامًا
// عن عملات الاقتصاد ونقاط الألعاب العامة. الأسئلة من نفس بنك quiz.js (~150 سؤال)
// وبتتسحب بـ gameDeck (من غير تكرار داخل السيرفر لحد ما البنك يخلص).
const { Events, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../db');
const deck = require('../gameDeck');
const cfg = require('../config');
const access = require('../access');
const { embed, EPH, memberLabels } = require('../utils');
const { Q } = require('./quiz')._t;
const verseBank = require('../verseBank');

const L = ['أ', 'ب', 'ج', 'د'];
const shuffle = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const clampN = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.floor(n))) : d; };

// ===== منطق نقي (بيتختبر في الـ harness) =====
// النقاط: قاعدة 100 + بونص سرعة لحد 100 (الإجابة اللحظية = 200، عند آخر الوقت = 100)
function scoreFor(elapsedMs, limitMs, correct) {
  if (!correct || !(limitMs > 0)) return 0;
  const f = Math.max(0, Math.min(1, 1 - Math.max(0, elapsedMs) / limitMs));
  return 100 + Math.round(100 * f);
}
// نوع جولة رقم n (1-based): «أكمل الآية» كل verseEvery جولة (0 = مقفولة)
function planQuestionType(roundNo, verseEvery) {
  return verseEvery > 0 && roundNo % verseEvery === 0 ? 'verse' : 'mc';
}
// خطوة ماكينة الحالة: من (رقم الجولة الحالي، عدد الجولات) → الجولة الجاية ولا النهاية؟
function nextStep(roundNo, rounds) {
  return roundNo >= rounds ? { action: 'finish' } : { action: 'question', roundNo: roundNo + 1 };
}
// ترتيب اللاعبين: نقاط تنازليًا، وكسر التعادل بالأقدم انضمامًا (ترتيب الإدخال)
function rankPlayers(players) {
  return players.map((p, i) => ({ ...p, _i: i })).sort((a, b) => (b.score - a.score) || (a._i - b._i));
}
function podiumText(players) {
  const r = rankPlayers(players);
  if (!r.length) return 'مفيش لاعبين.';
  const medals = ['🥇', '🥈', '🥉'];
  return r.map((p, i) => `${medals[i] || `**${i + 1}.**`} <@${p.user_id}> — **${p.score}** نقطة`).join('\n');
}
// بيبني سؤال جولة من مصادر محقونة (deck/آيات) — الإنتاج بيحقن المصادر الحقيقية
async function questionForRound(roundNo, conf, deps) {
  const type = planQuestionType(roundNo, conf.verseEvery);
  if (type === 'verse') {
    const v = await deps.getVerse();
    const q = v && verseBank.makeVerseQuestion(v, deps.rng || Math.random);
    if (q) return { type: 'verse', prompt: q.prompt, answer: q.answer, fullText: q.fullText, surah: q.surah, ayah: q.ayah, part: q.part };
    // لو الآية قصيرة/مش صالحة: ارجع لسؤال اختياري
  }
  const e = await deps.drawMc();
  const ord = shuffle([0, 1, 2, 3]);
  return { type: 'mc', q: e[0], right: e[1], wrongs: e[2], ord };
}

// ===== التخزين =====
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS contest_sessions (
        id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, host_id TEXT,
        status TEXT DEFAULT 'lobby', rounds INTEGER DEFAULT 5, round_no INTEGER DEFAULT 0,
        q_seconds INTEGER DEFAULT 30, cur JSONB, round_started_at BIGINT DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.q(`CREATE TABLE IF NOT EXISTS contest_players (
        session_id INTEGER, user_id TEXT, name TEXT, score INTEGER DEFAULT 0,
        PRIMARY KEY (session_id, user_id))`);
      await db.q(`CREATE TABLE IF NOT EXISTS contest_answers (
        session_id INTEGER, round_no INTEGER, user_id TEXT, correct BOOLEAN, points INTEGER DEFAULT 0,
        PRIMARY KEY (session_id, round_no, user_id))`);
      await db.q(`CREATE TABLE IF NOT EXISTS contest_scores (
        guild_id TEXT, user_id TEXT, name TEXT, points INTEGER DEFAULT 0, wins INTEGER DEFAULT 0, contests INTEGER DEFAULT 0,
        updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function conf(gid) {
  const c = await cfg.get(gid, 'quiz');
  return {
    raw: c,
    enabled: !!(c.enabled && c.contest_enabled),
    channel: c.contest_channel || c.channel || null,
    rounds: clampN(c.contest_rounds, 5, 1, 20),
    seconds: clampN(c.contest_seconds, 30, 10, 120),
    minPlayers: clampN(c.contest_min_players, 2, 1, 50),
    verseEvery: clampN(c.contest_verse_every, 3, 0, 10),
    lobbySeconds: clampN(c.contest_lobby_seconds, 60, 10, 600),
  };
}

const getSession = async (id) => (await db.q('SELECT * FROM contest_sessions WHERE id=$1', [id])).rows[0];
const getPlayers = async (id) => (await db.q('SELECT * FROM contest_players WHERE session_id=$1 ORDER BY score DESC', [id])).rows;

// مؤقّتات الجولات/اللوبي في الذاكرة (الحالة الدائمة في الداتابيز)
const timers = new Map();
function setT(id, key, fn, ms) {
  const m = timers.get(id) || new Map();
  clearTimeout(m.get(key));
  m.set(key, setTimeout(() => fn().catch((e) => console.error('[contest]', e.message)), ms).unref?.() || m.get(key));
  timers.set(id, m);
}
function clearTimers(id) { const m = timers.get(id); if (m) { for (const t of m.values()) clearTimeout(t); timers.delete(id); } }
let clientRef = null;
const chan = (s) => clientRef?.channels.cache.get(s.channel_id);

function lobbyView(s, players) {
  const list = players.length ? players.map((p) => `• <@${p.user_id}>`).join('\n') : 'لسه مفيش حد انضم…';
  const e = embed(`المضيف: <@${s.host_id}>\nعدد الجولات: **${s.rounds}** · وقت السؤال: **${s.q_seconds}** ثانية\n\n**اللاعبون (${players.length}):**\n${list}\n\nاضغط **انضم** وادخل المسابقة، والمضيف يقدر يبدأ في أي وقت (أو هتبدأ تلقائيًا).`, '🏆 مسابقة دينية حيّة').setColor(0xc9a227);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`rc:join:${s.id}`).setLabel('انضم للمسابقة').setEmoji('🙋').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`rc:start:${s.id}`).setLabel('ابدأ').setEmoji('▶️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`rc:stop:${s.id}`).setLabel('إيقاف').setEmoji('⏹️').setStyle(ButtonStyle.Danger));
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}

function questionView(s, cur) {
  const head = `🏆 مسابقة دينية · جولة **${s.round_no}/${s.rounds}** · ⏱️ <t:${Math.floor((Number(s.round_started_at) + s.q_seconds * 1000) / 1000)}:R>`;
  if (cur.type === 'verse') {
    const e = embed(`${head}\n\n📖 **أكمل الآية:**\n﴿ ${cur.prompt} ﴾\n\n*سورة ${cur.surah} — آية ${cur.ayah}${cur.part ? ' (جزء من الآية)' : ''}*\n\nاضغط الزر واكتب الكلمة الناقصة. النقاط حسب السرعة!`, '🕌 أكمل الآية').setColor(0x17b7ad);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rc:v:${s.id}:${s.round_no}`).setLabel('✍️ أكمِل الآية').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`rc:stop:${s.id}`).setLabel('إيقاف').setEmoji('⏹️').setStyle(ButtonStyle.Danger));
    return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
  }
  const opts = cur.ord.map((o) => (o === 0 ? cur.right : cur.wrongs[o - 1]));
  const e = embed(`${head}\n\n**${cur.q}**\n\n${opts.map((o, i) => `**${L[i]}.** ${o}`).join('\n')}\n\nأول إجابة صح بتاخد أعلى نقاط — النقاط حسب السرعة!`, '🧠 سؤال المسابقة').setColor(0xc9a227);
  const row = new ActionRowBuilder().addComponents(opts.map((_, i) => new ButtonBuilder().setCustomId(`rc:a:${s.id}:${s.round_no}:${i}`).setLabel(L[i]).setStyle(ButtonStyle.Primary)));
  const row2 = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`rc:stop:${s.id}`).setLabel('إيقاف').setEmoji('⏹️').setStyle(ButtonStyle.Danger));
  return { embeds: [e], components: [row, row2], allowedMentions: { parse: [] } };
}

async function startCmd(i) {
  await init();
  const cf = await conf(i.guild.id);
  if (!cf.enabled) return i.reply({ embeds: [embed('المسابقات الحيّة مش مفعّلة في السيرفر ده (من إعدادات خدمة المسابقة الدينية).')], flags: EPH });
  if (!(await access.ok(i.guild.id, 'quiz').catch(() => true))) return i.reply({ embeds: [embed('الخدمة دي متاحة للمشتركين بس.')], flags: EPH });
  if (cf.channel && i.channelId !== cf.channel) return i.reply({ embeds: [embed(`المسابقات بتتلعب في <#${cf.channel}> بس.`)], flags: EPH });
  const { rows: act } = await db.q("SELECT id FROM contest_sessions WHERE guild_id=$1 AND status IN ('lobby','open')", [i.guild.id]);
  if (act.length) return i.reply({ embeds: [embed('في مسابقة شغالة بالفعل في السيرفر. استنّى لما تخلص أو وقّفها.')], flags: EPH });
  const rounds = clampN(i.options.getInteger('rounds'), cf.rounds, 1, 20);
  const { rows: [s] } = await db.q('INSERT INTO contest_sessions(guild_id,channel_id,host_id,rounds,q_seconds) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [i.guild.id, i.channelId, i.user.id, rounds, cf.seconds]);
  await db.q('INSERT INTO contest_players(session_id,user_id,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [s.id, i.user.id, i.member?.displayName || i.user.username]);
  const players = await getPlayers(s.id);
  const msg = await i.reply({ ...lobbyView(s, players), fetchReply: true });
  await db.q('UPDATE contest_sessions SET message_id=$2 WHERE id=$1', [s.id, msg.id]);
  setT(s.id, 'lobby', async () => { const cur = await getSession(s.id); if (cur && cur.status === 'lobby') begin(cur); }, cf.lobbySeconds * 1000);
}

async function begin(s) {
  const { rows: [u] } = await db.q("UPDATE contest_sessions SET status='open' WHERE id=$1 AND status='lobby' RETURNING *", [s.id]);
  if (!u) return;
  const cf = await conf(u.guild_id);
  const players = await getPlayers(u.id);
  const ch = chan(u);
  if (players.length < cf.minPlayers) {
    await db.q("UPDATE contest_sessions SET status='done' WHERE id=$1", [u.id]);
    clearTimers(u.id);
    if (ch && u.message_id) { const m = await ch.messages.fetch(u.message_id).catch(() => null); if (m) await m.edit({ embeds: [embed(`اتلغت المسابقة: محتاجة على الأقل **${cf.minPlayers}** لاعبين، وانضم ${players.length} بس.`, '🏆 مسابقة دينية حيّة')], components: [] }).catch(() => {}); }
    return;
  }
  if (ch && u.message_id) { const m = await ch.messages.fetch(u.message_id).catch(() => null); if (m) await m.edit({ embeds: [embed('بدأت المسابقة! 🎉 أول سؤال نازل حالًا…', '🏆 مسابقة دينية حيّة')], components: [] }).catch(() => {}); }
  await runRound(u, 1);
}

async function runRound(s, roundNo) {
  const cf = await conf(s.guild_id);
  const deps = {
    drawMc: async () => { const t = await deck.draw(s.guild_id, 'contest', Q.map((x) => x[0])); return Q.find((x) => x[0] === t) || Q[0]; },
    getVerse: () => verseBank.fetchVerse(),
  };
  const cur = await questionForRound(roundNo, { verseEvery: cf.verseEvery }, deps);
  const started = Date.now();
  const { rows: [u] } = await db.q('UPDATE contest_sessions SET round_no=$2, cur=$3, round_started_at=$4 WHERE id=$1 AND status=$5 RETURNING *',
    [s.id, roundNo, JSON.stringify(cur), started, 'open']);
  if (!u) return;
  const ch = chan(u);
  if (!ch) return;
  const msg = await ch.send(questionView(u, cur)).catch(() => null);
  if (msg) await db.q('UPDATE contest_sessions SET message_id=$2 WHERE id=$1', [u.id, msg.id]);
  setT(u.id, 'round', () => closeRound(u.id), u.q_seconds * 1000);
}

async function recordAnswer(s, user, correct) {
  const elapsed = Date.now() - Number(s.round_started_at || Date.now());
  const pts = scoreFor(elapsed, s.q_seconds * 1000, correct);
  const ins = await db.q('INSERT INTO contest_answers(session_id,round_no,user_id,correct,points) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING 1',
    [s.id, s.round_no, user.id, correct, pts]);
  if (!ins.rowCount) return null;
  if (pts) await db.q('UPDATE contest_players SET score=score+$3 WHERE session_id=$1 AND user_id=$2', [s.id, user.id, pts]);
  return pts;
}

// لو كل اللاعبين جاوبوا، اقفل الجولة بدري
async function maybeEarlyClose(s) {
  const { rows: [a] } = await db.q('SELECT COUNT(*)::int n FROM contest_answers WHERE session_id=$1 AND round_no=$2', [s.id, s.round_no]);
  const players = await getPlayers(s.id);
  if (players.length && a.n >= players.length) { clearTimers(s.id); await closeRound(s.id); }
}

async function closeRound(id) {
  const s = await getSession(id);
  if (!s || s.status !== 'open' || !s.cur) return;
  const cur = typeof s.cur === 'string' ? JSON.parse(s.cur) : s.cur;
  const { rows: roundAns } = await db.q('SELECT user_id, points FROM contest_answers WHERE session_id=$1 AND round_no=$2 AND correct ORDER BY points DESC', [id, s.round_no]);
  const answerLine = cur.type === 'verse' ? `📖 الإجابة: **${cur.answer}**\n﴿ ${cur.fullText} ﴾ — سورة ${cur.surah}، آية ${cur.ayah}` : `✅ الإجابة الصحيحة: **${cur.right}**`;
  const scorers = roundAns.length ? roundAns.map((a) => `<@${a.user_id}> +${a.points}`).join(' · ') : 'محدش جاوب صح الجولة دي.';
  const ch = chan(s);
  if (ch && s.message_id) {
    const m = await ch.messages.fetch(s.message_id).catch(() => null);
    if (m) await m.edit({ embeds: [embed(`${answerLine}\n\n🏅 نقاط الجولة: ${scorers}`, `انتهت الجولة ${s.round_no}/${s.rounds}`).setColor(0x17b7ad)], components: [] }).catch(() => {});
  }
  const step = nextStep(s.round_no, s.rounds);
  if (step.action === 'finish') setT(id, 'next', () => finish(id, 'done'), 3000);
  else setT(id, 'next', async () => { const cur2 = await getSession(id); if (cur2 && cur2.status === 'open') runRound(cur2, step.roundNo); }, 3000);
}

async function finish(id, reason) {
  const { rows: [s] } = await db.q("UPDATE contest_sessions SET status='done' WHERE id=$1 AND status IN ('lobby','open') RETURNING *", [id]);
  if (!s) return;
  clearTimers(id);
  const players = await getPlayers(id);
  const ranked = rankPlayers(players);
  // تحديث جدول الترتيب الخاص بالمسابقات
  for (const p of players) {
    await db.q(`INSERT INTO contest_scores(guild_id,user_id,name,points,wins,contests) VALUES($1,$2,$3,$4,$5,1)
      ON CONFLICT (guild_id,user_id) DO UPDATE SET points=contest_scores.points+$4, wins=contest_scores.wins+$5, contests=contest_scores.contests+1, name=$3, updated_at=NOW()`,
      [s.guild_id, p.user_id, p.name || '', p.score, 0]);
  }
  if (ranked.length && ranked[0].score > 0) {
    const top = ranked[0].score;
    for (const p of ranked.filter((x) => x.score === top)) await db.q('UPDATE contest_scores SET wins=wins+1 WHERE guild_id=$1 AND user_id=$2', [s.guild_id, p.user_id]);
  }
  const ch = chan(s);
  if (ch) {
    const title = reason === 'stopped' ? '⏹️ اتوقفت المسابقة — النتائج النهائية' : '🏆 النتائج النهائية للمسابقة';
    await ch.send({ embeds: [embed(`${podiumText(players)}\n\nشكرًا لكل اللي شاركوا! شوف الترتيب العام بأمر \`/contest leaderboard\``, title).setColor(0xc9a227)], allowedMentions: { parse: [] } }).catch(() => {});
  }
}

const isHost = (s, i) => i.user.id === s.host_id || i.member?.permissions?.has?.('ManageMessages');

async function onButton(i) {
  if (!i.guild) return;
  const id = i.customId || '';
  if (i.isModalSubmit()) {
    if (!id.startsWith('rcm:')) return;
    await init();
    const [, sid, round] = id.split(':');
    const s = await getSession(Number(sid));
    if (!s || s.status !== 'open' || Number(round) !== s.round_no) return i.reply({ embeds: [embed('الجولة دي خلصت.')], flags: EPH });
    const players = await getPlayers(s.id);
    if (!players.some((p) => p.user_id === i.user.id)) return i.reply({ embeds: [embed('لازم تنضم للمسابقة الأول من رسالة اللوبي.')], flags: EPH });
    const cur = typeof s.cur === 'string' ? JSON.parse(s.cur) : s.cur;
    if (!cur || cur.type !== 'verse') return i.reply({ embeds: [embed('الجولة دي مش سؤال آية.')], flags: EPH });
    const answer = i.fields.getTextInputValue('answer');
    const correct = verseBank.checkAnswer(answer, cur.answer);
    const pts = await recordAnswer(s, i.user, correct);
    if (pts === null) return i.reply({ embeds: [embed('إنت جاوبت على الجولة دي بالفعل.')], flags: EPH });
    await i.reply({ embeds: [embed(correct ? `✅ صح! كسبت **${pts}** نقطة (النص الكامل بيظهر آخر الجولة).` : '❌ مش هي دي الكلمة الناقصة. الجولة الجاية أحسن!')], flags: EPH });
    return maybeEarlyClose(s);
  }
  if (!i.isButton() || !id.startsWith('rc:')) return;
  await init();
  const parts = id.split(':');
  const act = parts[1];
  const s = await getSession(Number(parts[2]));
  if (!s) return i.reply({ embeds: [embed('المسابقة دي مش موجودة.')], flags: EPH });
  if (act === 'join') {
    if (s.status !== 'lobby') return i.reply({ embeds: [embed('المسابقة بدأت بالفعل، استنّى الجاية.')], flags: EPH });
    const ins = await db.q('INSERT INTO contest_players(session_id,user_id,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1', [s.id, i.user.id, i.member?.displayName || i.user.username]);
    if (!ins.rowCount) return i.reply({ embeds: [embed('إنت منضم بالفعل 🙂')], flags: EPH });
    const players = await getPlayers(s.id);
    return i.update(lobbyView(s, players));
  }
  if (act === 'start') {
    if (!isHost(s, i)) return i.reply({ embeds: [embed('المضيف بس يقدر يبدأ المسابقة.')], flags: EPH });
    if (s.status !== 'lobby') return i.reply({ embeds: [embed('المسابقة شغالة بالفعل.')], flags: EPH });
    await i.deferUpdate().catch(() => {});
    return begin(s);
  }
  if (act === 'stop') {
    if (!isHost(s, i)) return i.reply({ embeds: [embed('المضيف بس يقدر يوقف المسابقة.')], flags: EPH });
    await i.deferUpdate().catch(() => {});
    return finish(s.id, 'stopped');
  }
  if (act === 'v') {
    if (s.status !== 'open' || Number(parts[3]) !== s.round_no) return i.reply({ embeds: [embed('الجولة دي خلصت.')], flags: EPH });
    const players = await getPlayers(s.id);
    if (!players.some((p) => p.user_id === i.user.id)) return i.reply({ embeds: [embed('لازم تنضم للمسابقة الأول.')], flags: EPH });
    const modal = new ModalBuilder().setCustomId(`rcm:${s.id}:${s.round_no}`).setTitle('أكمل الآية')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('answer').setLabel('الكلمة (أو الكلمتين) الناقصة').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(60)));
    return i.showModal(modal);
  }
  if (act === 'a') {
    if (s.status !== 'open' || Number(parts[3]) !== s.round_no) return i.reply({ embeds: [embed('الجولة دي خلصت.')], flags: EPH });
    const players = await getPlayers(s.id);
    if (!players.some((p) => p.user_id === i.user.id)) return i.reply({ embeds: [embed('لازم تنضم للمسابقة الأول من رسالة اللوبي.')], flags: EPH });
    const cur = typeof s.cur === 'string' ? JSON.parse(s.cur) : s.cur;
    if (!cur || cur.type !== 'mc') return i.reply({ embeds: [embed('الجولة دي مش سؤال اختياري.')], flags: EPH });
    const k = Number(parts[4]);
    const correct = cur.ord[k] === 0;
    const pts = await recordAnswer(s, i.user, correct);
    if (pts === null) return i.reply({ embeds: [embed('إنت جاوبت على الجولة دي بالفعل.')], flags: EPH });
    await i.reply({ embeds: [embed(correct ? `✅ إجابة صح! كسبت **${pts}** نقطة.` : '❌ إجابة غلط. ركّز في الجولة الجاية!')], flags: EPH });
    return maybeEarlyClose(s);
  }
}

async function leaderboardCmd(i) {
  await init();
  const { rows } = await db.q('SELECT * FROM contest_scores WHERE guild_id=$1 ORDER BY points DESC LIMIT 10', [i.guild.id]);
  if (!rows.length) return i.reply({ embeds: [embed('لسه مفيش نتائج مسابقات في السيرفر ده. ابدأ واحدة بـ `/contest start` 🏆')], flags: EPH });
  const medals = ['🥇', '🥈', '🥉'];
  const labels = await memberLabels(i.guild, rows.map((r) => r.user_id));
  const lines = rows.map((r, x) => `${medals[x] || `**${x + 1}.**`} ${labels.get(String(r.user_id))} — **${r.points}** نقطة · 🏆 ${r.wins} فوز · 🎮 ${r.contests} مسابقة`);
  return i.reply({ embeds: [embed(lines.join('\n'), '🏆 ترتيب المسابقات الدينية').setColor(0xc9a227)], allowedMentions: { parse: [] } });
}

async function command(i) {
  try {
    const sub = i.options.getSubcommand();
    if (sub === 'start') return await startCmd(i);
    if (sub === 'leaderboard') return await leaderboardCmd(i);
    if (sub === 'stop') {
      await init();
      const { rows: [s] } = await db.q("SELECT * FROM contest_sessions WHERE guild_id=$1 AND status IN ('lobby','open')", [i.guild.id]);
      if (!s) return i.reply({ embeds: [embed('مفيش مسابقة شغالة دلوقتي.')], flags: EPH });
      if (!isHost(s, i)) return i.reply({ embeds: [embed('المضيف بس يقدر يوقف المسابقة.')], flags: EPH });
      await i.reply({ embeds: [embed('⏹️ بيتم إيقاف المسابقة…')] });
      return finish(s.id, 'stopped');
    }
  } catch (e) {
    console.error('[contest]', e);
    return (i.replied || i.deferred ? i.followUp : i.reply).call(i, { embeds: [embed('حصل خطأ، جرب تاني.')], flags: EPH }).catch(() => {});
  }
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: async (client) => { clientRef = client; await init().catch(() => {}); await db.q("UPDATE contest_sessions SET status='done' WHERE status IN ('lobby','open') AND created_at < NOW() - INTERVAL '2 hours'").catch(() => {}); } },
  { name: Events.InteractionCreate, execute: (i) => { clientRef = i.client; return onButton(i).catch((e) => console.error('[contest]', e.message)); } },
];
module.exports._t = { scoreFor, planQuestionType, nextStep, rankPlayers, podiumText, questionForRound, init };
module.exports.cmds = [{
  category: '🎯 الأسئلة',
  data: new B().setName('contest').setDescription('مسابقة دينية حيّة بجولات ونقاط سرعة وترتيب خاص').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('start').setDescription('ابدأ مسابقة دينية حيّة جديدة').addIntegerOption((o) => o.setName('rounds').setDescription('عدد الجولات (اختياري)').setMinValue(1).setMaxValue(20)))
    .addSubcommand((s) => s.setName('stop').setDescription('اوقف المسابقة الشغالة دلوقتي'))
    .addSubcommand((s) => s.setName('leaderboard').setDescription('ترتيب المسابقات الدينية في السيرفر')),
  cooldown: 5,
  execute: command,
}];
