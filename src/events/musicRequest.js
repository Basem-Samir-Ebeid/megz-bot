const { Events } = require('discord.js');
const { useMainPlayer, useQueue } = require('discord-player');
const cfg = require('../config');
const session = require('../musicSession');
const panel = require('../musicPanel');
const guardSvc = require('../musicGuard');
const { embed, err } = require('../utils');

// وضع روم الطلبات: أي رسالة في الروم المُعدّ (music.request_channel_id) بتتفسّر
// كطلب تشغيل. اللوحة منشورة ومثبتة في الروم من /requestchannel set،
// ولو اتمسحت بنعيد نشرها مرة واحدة.
module.exports = {
  name: Events.MessageCreate,
  async execute(msg) {
    if (!msg.guild || msg.author.bot || !msg.member || !msg.content?.trim()) return;
    const mc = await cfg.get(msg.guild.id, 'music').catch(() => null);
    if (!mc?.request_channel_id || msg.channelId !== mc.request_channel_id) return;

    // التأكد إن اللوحة لسه موجودة — لو اتمسحت نعيد نشرها وتثبيتها
    const row = await session.getPanelRow(msg.guild.id).catch(() => null);
    if (row?.message_id) {
      const exists = await msg.channel.messages.fetch(row.message_id).catch(() => null);
      if (!exists) {
        const m = await msg.channel.send({
          embeds: [embed('اكتب اسم أي أغنية أو رابط هنا وهيتضاف لقائمة التشغيل تلقائيًا 🎶', '🎵 روم طلبات الأغاني')],
          components: panel.rows(),
        }).catch(() => null);
        if (m) { await m.pin().catch(() => {}); await session.setPanelRow(msg.guild.id, msg.channelId, m.id).catch(() => {}); }
      }
    }
    if (row && msg.id === row.message_id) return; // دي رسالة اللوحة نفسها

    const vc = msg.member.voice?.channel;
    if (!vc) {
      const r = await msg.reply({ embeds: [err('لازم تدخل روم صوتي الأول عشان أقدر أشغّل طلبك 🎧')], allowedMentions: { parse: [] } }).catch(() => null);
      if (r) setTimeout(() => r.delete().catch(() => {}), 6000).unref?.();
      return;
    }
    const perms = vc.permissionsFor(msg.guild.members.me);
    if (!perms?.has(['Connect', 'Speak'])) return;

    try {
      const res = await guardSvc.playFiltered({
        player: useMainPlayer(), vc, query: msg.content.trim().slice(0, 300), requestedBy: msg.author, mc,
        queue: useQueue(msg.guild.id),
        nodeOptions: {
          metadata: { channel: msg.channel },
          volume: Number(mc.default_volume) || 50,
          selfDeaf: true,
          leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000,
          leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000,
        },
      });
      const q = res.queue || useQueue(msg.guild.id);
      if (q) { session.ensureOwner(q, msg.author.id); session.scheduleSave(msg.guild.id); }
      await msg.react(res.playlist ? '📃' : '🎶').catch(() => {});
      if (res.lim.droppedBlocked) await msg.reply({ embeds: [err(`🚫 ${res.lim.droppedBlocked} مقطع اتشال من الطلب لأنه في قائمة الحظر.`)], allowedMentions: { parse: [] } }).catch(() => {});
      if (mc.request_delete !== false) await msg.delete().catch(() => {});
    } catch (e) {
      console.error('[music-request]', e.message);
      await msg.react('❌').catch(() => {});
      const r = await msg.reply({ embeds: [err(e.message || 'معرفتش أشغّل الطلب ده.')], allowedMentions: { parse: [] } }).catch(() => null);
      if (r) setTimeout(() => r.delete().catch(() => {}), 8000).unref?.();
    }
  },
};
