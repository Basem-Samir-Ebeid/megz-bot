// قيف أواي من الداشبورد: بيستخدم نفس جدول/زر/لوب الإنهاء الموجودين (giveaways + gw_join + ready.js)
const db = require('../db');
const cfg = require('../config');
const msgs = require('../message');
const { embed } = require('../utils');
const { endGiveaway, reroll, refreshCounter, ensureSchema, giveawayEmbed, effectiveSettings, startMessageVars,
  clampWinners, clampMinutes, _pure } = require('../giveaway');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const EMOJI = '🎉';
const idList = (v) => _pure.asIdList(v).slice(0, 25);

async function ensure() {
  await ensureSchema();
}

function joinButton(id, label, emoji) {
  const b = new ButtonBuilder().setCustomId(`gw_join:${id}`).setStyle(ButtonStyle.Success);
  try { b.setLabel(String(label || 'دخول / انسحاب').slice(0, 80)); } catch { b.setLabel('دخول / انسحاب'); }
  try { if (emoji) b.setEmoji(String(emoji).slice(0, 16)); } catch { try { b.setEmoji(EMOJI); } catch { /* ignore */ } }
  return new ActionRowBuilder().addComponents(b);
}

async function create(client, guildId, p) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) throw new Error('البوت مش في السيرفر');
  const ch = await client.channels.fetch(String(p.channel_id)).catch(() => null);
  if (!ch || ch.guildId !== guildId || !ch.isTextBased()) throw new Error('الروم غير صالح');
  const prize = String(p.prize || '').slice(0, 200);
  const minutes = clampMinutes(p.minutes);
  const winners = clampWinners(p.winners);
  const mode = p.mode === 'reaction' ? 'reaction' : 'button';
  if (!prize) throw new Error('الجائزة فاضية');
  // إعدادات خاصة بالسحب ده بس (مش إعدادات الخدمة العامة)
  const per = {
    required_roles: idList(p.required_roles),
    forbidden_roles: idList(p.forbidden_roles),
    min_account_days: Math.max(0, Math.min(3650, Math.floor(Number(p.min_account_days) || 0))),
    button_label: p.button_label ? String(p.button_label).slice(0, 80) : null,
    button_emoji: p.button_emoji ? String(p.button_emoji).slice(0, 16) : null,
  };
  if (per.required_roles.some((r) => per.forbidden_roles.includes(r))) throw new Error('في رتبة مطلوبة وممنوعة في نفس الوقت');
  const ends = new Date(Date.now() + minutes * 60000);
  const { rows } = await db.q(
    `INSERT INTO giveaways(guild_id,channel_id,prize,winners,ends_at,entry_mode,required_roles,forbidden_roles,min_account_days,button_label,button_emoji)
     VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11) RETURNING id`,
    [guildId, ch.id, prize, winners, ends, mode, JSON.stringify(per.required_roles), JSON.stringify(per.forbidden_roles), per.min_account_days, per.button_label, per.button_emoji]);
  const id = rows[0].id;
  const gc = await cfg.get(guildId, 'giveaways');
  const s = effectiveSettings({ id, prize, winners, ends_at: ends, entry_mode: mode, ...per }, gc);
  const _vars = startMessageVars({ prize, winners, hoster: 'الداشبورد', durationMs: minutes * 60000, endsAt: ends, buttonEmoji: s.buttonEmoji, participants: 0 });
  console.log('[GWDBG] file=' + __filename);
  console.log('[GWDBG] vars=' + JSON.stringify(_vars));
  console.log('[GWDBG] start_msg=' + JSON.stringify(gc.start_msg));
  const custom = msgs.build(gc.start_msg, _vars);
  console.log('[GWDBG] built=' + JSON.stringify(custom));
  const body = custom || { embeds: [giveawayEmbed({ id, prize, winners, ends_at: ends, entry_mode: mode }, { count: 0 })] };
  const payload = { ...body };
  if (mode === 'button') payload.components = [joinButton(id, s.buttonLabel, s.buttonEmoji)];
  const msg = await ch.send(payload);
  await db.q('UPDATE giveaways SET message_id=$2, custom_start=$3, shown_count=0 WHERE id=$1', [id, msg.id, !!custom]);
  if (mode === 'reaction') await msg.react(s.buttonEmoji).catch(() => msg.react(EMOJI).catch(() => {}));
  return `تم إنشاء السحب #${id}`;
}

// لو السحب بريأكشن: نجمع اللي ريأكتوا قبل ما نسحب (بإيموجي السحب نفسه)
async function collectReactions(client, g) {
  if (g.entry_mode !== 'reaction') return;
  const gc = await cfg.get(g.guild_id, 'giveaways').catch(() => ({}));
  const emoji = effectiveSettings(g, gc || {}).buttonEmoji || EMOJI;
  const ch = await client.channels.fetch(g.channel_id).catch(() => null);
  const msg = ch && await ch.messages.fetch(g.message_id).catch(() => null);
  const r = msg?.reactions.cache.get(emoji) || msg?.reactions.cache.get(EMOJI);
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
      const count = clampWinners(cmd.payload?.count || 1);
      const w = await reroll(client, g, count);
      if (!w.length) throw new Error('مفيش مشاركين مؤهلين متبقيين لإعادة السحب');
      return `فايزين جداد: ${w.map((x) => '<@' + x + '>').join(' ')}`;
    });
    // سحوبات الريأكشن: لوب الإنهاء الأصلي في ready.js مش بيجمع الريأكشن، فبنسبقه ونجمعها قبل الميعاد بثواني
    setInterval(async () => {
      try {
        const { rows } = await db.q("SELECT * FROM giveaways WHERE ended=FALSE AND entry_mode='reaction' AND ends_at<=NOW() + INTERVAL '20 seconds'");
        for (const g of rows) await collectReactions(client, g);
      } catch (e) { console.error('[giveawayDash]', e.message); }
    }, 10000);
    // عدّاد المشاركين الحي: بنزامن رقم المشاركين في إمبيد كل سحب شغال لو اتغيّر
    setInterval(async () => {
      try {
        const { rows } = await db.q('SELECT * FROM giveaways WHERE ended=FALSE AND cancelled IS NOT TRUE AND message_id IS NOT NULL');
        for (const g of rows) {
          if (g.entry_mode === 'reaction') await collectReactions(client, g);
          await refreshCounter(client, g);
        }
      } catch (e) { console.error('[giveawayDash] counter', e.message); }
    }, 45000);
    console.log('[giveawayDash] ready');
  },
};
