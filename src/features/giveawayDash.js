// قيف أواي من الداشبورد: بيستخدم نفس جدول/زر/لوب الإنهاء الموجودين (giveaways + gw_join + ready.js)
const db = require('../db');
const cfg = require('../config');
const msgs = require('../message');
const { embed } = require('../utils');
const { endGiveaway, reroll } = require('../giveaway');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const EMOJI = '🎉';

async function ensure() {
  await db.q(`CREATE TABLE IF NOT EXISTS giveaway_entries (giveaway_id INTEGER, user_id TEXT, PRIMARY KEY (giveaway_id, user_id))`);
  await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS entry_mode TEXT DEFAULT 'button'`);
  await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS winners_list TEXT DEFAULT ''`);
  await db.q(`ALTER TABLE giveaways ADD COLUMN IF NOT EXISTS cancelled BOOLEAN DEFAULT FALSE`);
}

async function create(client, guildId, p) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) throw new Error('البوت مش في السيرفر');
  const ch = await client.channels.fetch(String(p.channel_id)).catch(() => null);
  if (!ch || ch.guildId !== guildId || !ch.isTextBased()) throw new Error('الروم غير صالح');
  const prize = String(p.prize || '').slice(0, 200);
  const minutes = Math.max(1, Math.min(30 * 1440, Number(p.minutes) || 0));
  const winners = Math.max(1, Math.min(20, Number(p.winners) || 1));
  const mode = p.mode === 'reaction' ? 'reaction' : 'button';
  if (!prize) throw new Error('الجائزة فاضية');
  const ends = new Date(Date.now() + minutes * 60000);
  const { rows } = await db.q(
    'INSERT INTO giveaways(guild_id,channel_id,prize,winners,ends_at,entry_mode) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
    [guildId, ch.id, prize, winners, ends, mode]);
  const id = rows[0].id;
  const gc = await cfg.get(guildId, 'giveaways');
  const custom = msgs.build(gc.start_msg, { prize, starEmoji: EMOJI, hoster: 'الداشبورد', endsAt: `<t:${Math.floor(ends / 1000)}:R>`, winners });
  const body = custom || {
    embeds: [embed(`🎁 **${prize}**\n⏰ ينتهي: <t:${Math.floor(ends / 1000)}:R>\n🏆 الفائزين: ${winners}\n\n${mode === 'reaction' ? `اضغط ${EMOJI} تحت الرسالة عشان تشارك!` : 'اضغط الزر عشان تشارك!'}`, '🎉 سحب جديد').setFooter({ text: `ID: ${id}` })],
  };
  const payload = { ...body };
  if (mode === 'button') {
    payload.components = [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gw_join:${id}`).setLabel('دخول / انسحاب').setEmoji(EMOJI).setStyle(ButtonStyle.Success))];
  }
  const msg = await ch.send(payload);
  await db.q('UPDATE giveaways SET message_id=$2 WHERE id=$1', [id, msg.id]);
  if (mode === 'reaction') await msg.react(EMOJI).catch(() => {});
  return `تم إنشاء السحب #${id}`;
}

// لو السحب بريأكشن: نجمع اللي ريأكتوا قبل ما نسحب
async function collectReactions(client, g) {
  if (g.entry_mode !== 'reaction') return;
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  const msg = ch && await ch.messages.fetch(g.message_id).catch(() => null);
  const r = msg?.reactions.cache.get(EMOJI);
  if (!r) return;
  const users = await r.users.fetch().catch(() => null);
  if (!users) return;
  for (const [uid, u] of users) {
    if (u.bot) continue;
    await db.q('INSERT INTO giveaway_entries(giveaway_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [g.id, uid]);
  }
}

async function finish(client, g) {
  await collectReactions(client, g);
  const winners = await endGiveaway(client, g);
  await db.q('UPDATE giveaways SET winners_list=$2 WHERE id=$1', [g.id, (winners || []).map((w) => '<@' + w + '>').join(' ').slice(0, 500)]).catch(() => {});
  return winners;
}

const get = async (guildId, id) => (await db.q('SELECT * FROM giveaways WHERE id=$1 AND guild_id=$2', [Number(id), guildId])).rows[0];

module.exports = {
  async init(client, register) {
    await ensure().catch((e) => console.error('[giveawayDash] ensure', e.message));
    register('giveaway_create', async (c, cmd) => create(client, cmd.guild_id, cmd.payload || {}));
    register('giveaway_end', async (c, cmd) => {
      const g = await get(cmd.guild_id, cmd.payload?.id);
      if (!g) throw new Error('السحب مش موجود');
      if (g.ended) throw new Error('السحب انتهى');
      const w = await finish(client, g);
      return `تم الإنهاء، الفايزين: ${w.length}`;
    });
    register('giveaway_cancel', async (c, cmd) => {
      const g = await get(cmd.guild_id, cmd.payload?.id);
      if (!g || g.ended) throw new Error('السحب مش شغال');
      await db.q('UPDATE giveaways SET ended=TRUE, cancelled=TRUE WHERE id=$1', [g.id]);
      const ch = await client.channels.fetch(g.channel_id).catch(() => null);
      const msg = ch && await ch.messages.fetch(g.message_id).catch(() => null);
      if (msg) await msg.edit({ embeds: [embed(`🎁 **${g.prize}**\n🚫 السحب اتلغى`, '🎉 اتلغى').setFooter({ text: `ID: ${g.id}` })], components: [] }).catch(() => {});
      return 'تم الإلغاء';
    });
    register('giveaway_reroll', async (c, cmd) => {
      const g = await get(cmd.guild_id, cmd.payload?.id);
      if (!g || !g.ended || g.cancelled) throw new Error('مينفعش إعادة السحب');
      await collectReactions(client, g);
      const w = await reroll(client, g);
      return w ? `فايز جديد: ${w}` : 'مفيش مشاركين';
    });
    // سحوبات الريأكشن: لوب الإنهاء الأصلي في ready.js مش بيجمع الريأكشن، فبنسبقه ونجمعها قبل الميعاد بثواني
    setInterval(async () => {
      try {
        const { rows } = await db.q("SELECT * FROM giveaways WHERE ended=FALSE AND entry_mode='reaction' AND ends_at<=NOW() + INTERVAL '20 seconds'");
        for (const g of rows) await collectReactions(client, g);
      } catch (e) { console.error('[giveawayDash]', e.message); }
    }, 10000);
    console.log('[giveawayDash] ready');
  },
};
