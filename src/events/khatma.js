// ختمة جماعية: السيرفر كله يختم القرآن مع بعض. كل عضو يحجز جزء (1-30) من زرار وبيدوس "خلّصت" لما يخلّصه.
// /khatma start | status | stop (start/stop للي معاه Manage Server). ملف مستقل: src/events/khatma.js (+ src/commands/khatma.js)
const { Events, SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const { embed, EPH } = require('../utils');

const MAX_ACTIVE = 3;            // أقصى عدد أجزاء مفتوحة للعضو الواحد
const STALE_HOURS = 72;          // الجزء المحجوز من غير تخليص بيتفك بعد كده

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q(`CREATE TABLE IF NOT EXISTS khatma (
        id SERIAL PRIMARY KEY, guild_id TEXT, channel_id TEXT, message_id TEXT, number INTEGER DEFAULT 1,
        status TEXT DEFAULT 'open', created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), finished_at TIMESTAMPTZ)`);
      await db.q(`CREATE TABLE IF NOT EXISTS khatma_parts (
        khatma_id INTEGER, part INTEGER, user_id TEXT, status TEXT DEFAULT 'taken',
        taken_at TIMESTAMPTZ DEFAULT NOW(), done_at TIMESTAMPTZ, PRIMARY KEY (khatma_id, part))`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const buttons = (disabled = false) => [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('kh:take').setLabel('احجز جزء').setEmoji('📖').setStyle(ButtonStyle.Primary).setDisabled(disabled),
  new ButtonBuilder().setCustomId('kh:done').setLabel('خلّصت جزئي').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(disabled),
  new ButtonBuilder().setCustomId('kh:mine').setLabel('أجزائي').setEmoji('🧾').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
  new ButtonBuilder().setCustomId('kh:release').setLabel('فكّ حجزي').setEmoji('↩️').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
)];

async function parts(id) {
  const { rows } = await db.q('SELECT part, user_id, status FROM khatma_parts WHERE khatma_id=$1 ORDER BY part', [id]);
  return rows;
}

function render(k, rows) {
  const by = new Map(rows.map((r) => [r.part, r]));
  const done = rows.filter((r) => r.status === 'done').length;
  const taken = rows.length - done;
  let grid = '';
  for (let p = 1; p <= 30; p++) {
    const r = by.get(p);
    grid += r ? (r.status === 'done' ? '🟩' : '🟨') : '⬜';
    if (p % 10 === 0) grid += '\n';
  }
  const pct = Math.round((done / 30) * 100);
  const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
  const lines = rows.map((r) => `${r.status === 'done' ? '✅' : '📖'} جزء **${r.part}** · <@${r.user_id}>`).join('\n');
  const finished = k.status === 'done';
  const e = embed(
    `${finished ? '🎉 **الحمد لله، اتمّت الختمة!** تقبّل الله منا ومنكم، ولا تنسوا الدعاء.\n\n' : 'اضغط **احجز جزء** وخد جزء من القرآن، واضغط **خلّصت جزئي** لما تخلّصه.\n\n'}` +
    `🟩 خلص  🟨 محجوز  ⬜ متاح\n\n${grid}\n${bar} **${pct}%** (${done}/30 خلصوا · ${taken} محجوز · ${30 - rows.length} متاح)` +
    (lines ? `\n\n${lines}` : ''),
    `📖 ختمة جماعية #${k.number}`).setColor(finished ? 0x2ecc71 : 0x17b7ad);
  return { embeds: [e], components: buttons(finished || k.status === 'closed'), allowedMentions: { parse: [] } };
}

async function current(gid) {
  const { rows: [k] } = await db.q("SELECT * FROM khatma WHERE guild_id=$1 AND status='open' ORDER BY id DESC LIMIT 1", [gid]);
  return k || null;
}

async function refresh(client, k) {
  try {
    const ch = client.channels.cache.get(k.channel_id) || await client.channels.fetch(k.channel_id).catch(() => null);
    const msg = ch && await ch.messages.fetch(k.message_id).catch(() => null);
    if (msg) await msg.edit(render(k, await parts(k.id)));
  } catch { /* ignore */ }
}

async function command(i) {
  await init();
  const sub = i.options.getSubcommand();
  const cur = await current(i.guild.id);
  if (sub === 'status') {
    if (!cur) return i.reply({ embeds: [embed('مفيش ختمة شغالة دلوقتي. ابدأ واحدة بـ `/khatma start`.')], flags: EPH });
    return i.reply({ ...render(cur, await parts(cur.id)), flags: EPH });
  }
  if (!i.memberPermissions?.has(P.ManageGuild)) return i.reply({ embeds: [embed('❌ الأمر ده للي معاه صلاحية Manage Server.')], flags: EPH });
  if (sub === 'stop') {
    if (!cur) return i.reply({ embeds: [embed('مفيش ختمة شغالة.')], flags: EPH });
    await db.q("UPDATE khatma SET status='closed', finished_at=NOW() WHERE id=$1", [cur.id]);
    await refresh(i.client, { ...cur, status: 'closed' });
    return i.reply({ embeds: [embed('اتقفلت الختمة.')], flags: EPH });
  }
  // start
  if (cur) return i.reply({ embeds: [embed(`❌ في ختمة شغالة بالفعل (#${cur.number}). اقفلها بـ \`/khatma stop\` أو استنى تخلص.`)], flags: EPH });
  const { rows: [n] } = await db.q('SELECT COALESCE(MAX(number),0)+1 AS n FROM khatma WHERE guild_id=$1', [i.guild.id]);
  const { rows: [k] } = await db.q('INSERT INTO khatma(guild_id,channel_id,number,created_by) VALUES($1,$2,$3,$4) RETURNING *', [i.guild.id, i.channelId, n.n, i.user.id]);
  const msg = await i.channel.send(render(k, [])).catch(async () => { await db.q('DELETE FROM khatma WHERE id=$1', [k.id]); return null; });
  if (!msg) return i.reply({ embeds: [embed('❌ مقدرتش أنشر في الروم ده. تأكد إن البوت يقدر يكتب هنا.')], flags: EPH });
  await db.q('UPDATE khatma SET message_id=$2 WHERE id=$1', [k.id, msg.id]);
  return i.reply({ embeds: [embed(`✅ بدأت الختمة #${k.number}.`)], flags: EPH });
}

async function onButton(i) {
  if (!i.isButton() || !i.customId.startsWith('kh:') || !i.guild) return;
  await init();
  const k = await current(i.guild.id);
  if (!k || k.message_id !== i.message.id) return i.reply({ embeds: [embed('الختمة دي خلصت أو اتقفلت.')], flags: EPH });
  const act = i.customId.slice(3);
  const uid = i.user.id;
  const say = (t) => i.followUp({ embeds: [embed(t)], flags: EPH }).catch(() => {});
  if (act === 'mine') {
    const rows = (await parts(k.id)).filter((r) => r.user_id === uid);
    return i.reply({ embeds: [embed(rows.length ? rows.map((r) => `${r.status === 'done' ? '✅ خلّصت' : '📖 محجوز'}: جزء **${r.part}**`).join('\n') : 'مفيش أجزاء باسمك. دوس **احجز جزء**.')], flags: EPH });
  }
  if (act === 'take') {
    const { rows: [c] } = await db.q("SELECT COUNT(*)::int AS n FROM khatma_parts WHERE khatma_id=$1 AND user_id=$2 AND status='taken'", [k.id, uid]);
    if (c.n >= MAX_ACTIVE) return i.reply({ embeds: [embed(`عندك ${c.n} أجزاء لسه ما خلّصتهاش. خلّصهم الأول وبعدين احجز تاني 🤍`)], flags: EPH });
    let got = null;
    for (let t = 0; t < 4 && !got; t++) {
      const r = await db.q(
        `INSERT INTO khatma_parts(khatma_id,part,user_id) SELECT $1, p, $2 FROM generate_series(1,30) p
         WHERE NOT EXISTS (SELECT 1 FROM khatma_parts WHERE khatma_id=$1 AND part=p) ORDER BY p LIMIT 1
         ON CONFLICT DO NOTHING RETURNING part`, [k.id, uid]);
      got = r.rows[0]?.part || null;
      if (!r.rowCount && !(await db.q('SELECT 1 FROM generate_series(1,30) p WHERE NOT EXISTS (SELECT 1 FROM khatma_parts WHERE khatma_id=$1 AND part=p)', [k.id])).rowCount) break;
    }
    if (!got) return i.reply({ embeds: [embed('كل الأجزاء اتحجزت! استنى لحد ما حد يفك حجزه أو يخلّص.')], flags: EPH });
    await i.update(render(k, await parts(k.id)));
    return say(`📖 حجزت **الجزء ${got}**. اقرأه واضغط **خلّصت جزئي** لما تخلص. جزاك الله خيرًا 🤍`);
  }
  if (act === 'done') {
    const r = await db.q(
      `UPDATE khatma_parts SET status='done', done_at=NOW() WHERE khatma_id=$1 AND part=(
         SELECT part FROM khatma_parts WHERE khatma_id=$1 AND user_id=$2 AND status='taken' ORDER BY taken_at LIMIT 1) RETURNING part`, [k.id, uid]);
    if (!r.rowCount) return i.reply({ embeds: [embed('مفيش جزء محجوز باسمك. دوس **احجز جزء** الأول.')], flags: EPH });
    const rows = await parts(k.id);
    if (rows.length === 30 && rows.every((x) => x.status === 'done')) {
      await db.q("UPDATE khatma SET status='done', finished_at=NOW() WHERE id=$1", [k.id]);
      await i.update(render({ ...k, status: 'done' }, rows));
      const who = [...new Set(rows.map((x) => x.user_id))];
      return i.channel.send({ content: `🎉 اتمّت **الختمة #${k.number}** بمشاركة ${who.map((u) => `<@${u}>`).join(' ')}\nتقبّل الله منا ومنكم 🤍`, allowedMentions: { parse: [] } }).catch(() => {});
    }
    await i.update(render(k, rows));
    return say(`✅ تقبّل الله، خلّصت **الجزء ${r.rows[0].part}**.`);
  }
  if (act === 'release') {
    const r = await db.q("DELETE FROM khatma_parts WHERE khatma_id=$1 AND user_id=$2 AND status='taken' RETURNING part", [k.id, uid]);
    if (!r.rowCount) return i.reply({ embeds: [embed('مفيش أجزاء محجوزة باسمك.')], flags: EPH });
    await i.update(render(k, await parts(k.id)));
    return say(`↩️ فكّيت حجز: ${r.rows.map((x) => `جزء ${x.part}`).join('، ')}.`);
  }
}

async function sweep(client) {
  await init();
  const { rows } = await db.q(`DELETE FROM khatma_parts WHERE status='taken' AND taken_at < NOW() - make_interval(hours => $1) RETURNING khatma_id`, [STALE_HOURS]);
  for (const id of [...new Set(rows.map((r) => r.khatma_id))]) {
    const { rows: [k] } = await db.q("SELECT * FROM khatma WHERE id=$1 AND status='open'", [id]);
    if (k) await refresh(client, k);
  }
}

module.exports = [
  { name: Events.ClientReady, once: true, execute: (client) => { setInterval(() => sweep(client).catch((e) => console.error('khatma sweep', e.message)), 10 * 60000).unref(); } },
  { name: Events.InteractionCreate, execute: onButton },
];
module.exports._render = render;
module.exports.cmds = [{
  category: '📖 الختمة',
  data: new B().setName('khatma').setDescription('ختمة جماعية للقرآن الكريم').setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('start').setDescription('ابدأ ختمة جماعية في الروم ده (للإدارة)'))
    .addSubcommand((s) => s.setName('status').setDescription('شوف تقدّم الختمة الحالية'))
    .addSubcommand((s) => s.setName('stop').setDescription('اقفل الختمة الحالية (للإدارة)')),
  cooldown: 3,
  execute: command,
}];
