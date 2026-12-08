const { SlashCommandBuilder: B, PermissionFlagsBits: P, InteractionContextType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const { ok, err, EPH, parseDuration } = require('../utils');
const { endGiveaway, reroll, ensureSchema, giveawayEmbed, effectiveSettings, startMessageVars,
  MAX_WINNERS, MAX_DURATION_MS, DEFAULT_BUTTON_LABEL, DEFAULT_EMOJI } = require('../giveaway');
const cfg = require('../config');
const msgs = require('../message');

const idOpt = (o) => o.setName('id').setDescription('رقم السحب').setRequired(true);

function joinButton(id, label, emoji) {
  const b = new ButtonBuilder().setCustomId(`gw_join:${id}`).setStyle(ButtonStyle.Success);
  try { b.setLabel(String(label || DEFAULT_BUTTON_LABEL).slice(0, 80)); } catch { b.setLabel(DEFAULT_BUTTON_LABEL); }
  try { if (emoji) b.setEmoji(String(emoji).slice(0, 16)); } catch { try { b.setEmoji(DEFAULT_EMOJI); } catch { /* ignore */ } }
  return new ActionRowBuilder().addComponents(b);
}

module.exports = [
  {
    category: '🎁 السحوبات',
    data: new B().setName('giveaway').setDescription('إدارة السحوبات')
      .setDefaultMemberPermissions(P.ManageGuild).setContexts(InteractionContextType.Guild)
      .addSubcommand((s) => s.setName('start').setDescription('بدء سحب')
        .addStringOption((o) => o.setName('prize').setDescription('الجائزة').setRequired(true))
        .addStringOption((o) => o.setName('duration').setDescription('المدة: 30m أو 2h أو 1d').setRequired(true))
        .addIntegerOption((o) => o.setName('winners').setDescription('عدد الفائزين').setMinValue(1).setMaxValue(MAX_WINNERS))
        .addRoleOption((o) => o.setName('required_role').setDescription('رتبة مطلوبة للمشاركة في السحب ده بس'))
        .addRoleOption((o) => o.setName('forbidden_role').setDescription('رتبة ممنوعة من السحب ده بس'))
        .addIntegerOption((o) => o.setName('min_account_days').setDescription('الحد الأدنى لعمر الحساب بالأيام').setMinValue(0).setMaxValue(3650))
        .addStringOption((o) => o.setName('button_label').setDescription('نص زر المشاركة').setMaxLength(80))
        .addStringOption((o) => o.setName('button_emoji').setDescription('إيموجي زر المشاركة').setMaxLength(16)))
      .addSubcommand((s) => s.setName('end').setDescription('إنهاء سحب فورًا').addIntegerOption(idOpt))
      .addSubcommand((s) => s.setName('reroll').setDescription('اختيار فائزين جداد (السابقين مستبعدين)')
        .addIntegerOption(idOpt)
        .addIntegerOption((o) => o.setName('count').setDescription('عدد الفائزين الجداد').setMinValue(1).setMaxValue(MAX_WINNERS))),
    async execute(i) {
      const sub = i.options.getSubcommand();
      if (sub === 'start') {
        const ms = parseDuration(i.options.getString('duration'));
        if (!ms || ms < 10000 || ms > MAX_DURATION_MS) return i.reply({ embeds: [err('المدة غلط (من 10s لحد 365d). مثال: 2h')], flags: EPH });
        const prize = i.options.getString('prize');
        const winners = i.options.getInteger('winners') || 1;
        const reqRole = i.options.getRole('required_role');
        const forbidRole = i.options.getRole('forbidden_role');
        if (reqRole && forbidRole && reqRole.id === forbidRole.id) return i.reply({ embeds: [err('الرتبة المطلوبة والممنوعة مينفعش تكون نفس الرتبة.')], flags: EPH });
        const per = {
          required_roles: reqRole ? [reqRole.id] : [],
          forbidden_roles: forbidRole ? [forbidRole.id] : [],
          min_account_days: i.options.getInteger('min_account_days') || 0,
          button_label: i.options.getString('button_label') || null,
          button_emoji: i.options.getString('button_emoji') || null,
        };
        await ensureSchema();
        const ends = new Date(Date.now() + ms);
        const { rows } = await db.q(
          `INSERT INTO giveaways(guild_id,channel_id,prize,winners,ends_at,required_roles,forbidden_roles,min_account_days,button_label,button_emoji)
           VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10) RETURNING id`,
          [i.guild.id, i.channel.id, prize, winners, ends, JSON.stringify(per.required_roles), JSON.stringify(per.forbidden_roles), per.min_account_days, per.button_label, per.button_emoji]);
        const id = rows[0].id;
        const gc = await cfg.get(i.guild.id, 'giveaways');
        const s = effectiveSettings({ id, prize, winners, ends_at: ends, ...per }, gc);
        const custom = msgs.build(gc.start_msg, startMessageVars({ prize, winners, hoster: `<@${i.user.id}>`, durationMs: ms, endsAt: ends, buttonEmoji: s.buttonEmoji, participants: 0 }));
        const gRow = { id, prize, winners, ends_at: ends };
        const msg = await i.channel.send({
          ...(custom || { embeds: [giveawayEmbed(gRow, { count: 0 })] }),
          components: [joinButton(id, s.buttonLabel, s.buttonEmoji)],
        });
        await db.q('UPDATE giveaways SET message_id=$2, custom_start=$3, shown_count=0 WHERE id=$1', [id, msg.id, !!custom]);
        return i.reply({ embeds: [ok(`تم بدء السحب (ID: ${id})`)], flags: EPH });
      }
      const id = i.options.getInteger('id');
      const { rows } = await db.q('SELECT * FROM giveaways WHERE id=$1 AND guild_id=$2', [id, i.guild.id]);
      const g = rows[0];
      if (!g) return i.reply({ embeds: [err('مفيش سحب بالرقم ده.')], flags: EPH });
      if (sub === 'end') {
        if (g.ended) return i.reply({ embeds: [err('السحب ده انتهى بالفعل.')], flags: EPH });
        const winners = await endGiveaway(i.client, g);
        return i.reply({ embeds: [ok(winners.length ? `تم إنهاء السحب. الفائزين: ${winners.map((w) => `<@${w}>`).join('، ')}` : 'تم إنهاء السحب — مفيش فائزين مؤهلين.')], flags: EPH });
      }
      if (!g.ended) return i.reply({ embeds: [err('السحب لسه شغال، استخدم end الأول.')], flags: EPH });
      if (g.cancelled) return i.reply({ embeds: [err('السحب ده اتلغى، مينفعش إعادة سحب عليه.')], flags: EPH });
      const fresh = await reroll(i.client, g, i.options.getInteger('count') || 1);
      if (!fresh.length) return i.reply({ embeds: [err('مفيش مشاركين مؤهلين متبقيين لإعادة السحب — كل المؤهلين كسبوا قبل كده أو مش مستوفين الشروط.')], flags: EPH });
      return i.reply({ embeds: [ok(`تم اختيار فائزين جداد: ${fresh.map((w) => `<@${w}>`).join('، ')}`)], flags: EPH });
    },
  },
];
