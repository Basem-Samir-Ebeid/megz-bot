// MeGz Wave2/STAFF — أحداث «إلغاء الحذف»: بنعبّي كاش الرسائل من الإنشاء/التعديل،
// وعند الحذف بننشر المحتوى المحذوف في سجل الإشراف.
// ملحوظة تكامل: logs.js الحالي بيغطي الحذف/التعديل بس لما رسالة ديسكورد نفسها
// مش partial وفيها محتوى. الملف ده بيتدخل في الحالة اللي logs.js بيسكت فيها
// (partial / مفيش محتوى) وبيستخدم الكاش — فمفيش تسجيل مزدوج.
const { Events } = require('discord.js');
const cfg = require('../config');
const { embed } = require('../utils');
const { log } = require('../log');
const ev = require('../modEvidence');
const persist = require('../rolePersist');

async function modCfg(guildId) {
  const mc = await cfg.get(guildId, 'moderation').catch(() => ({}));
  return mc || {};
}

module.exports = [
  {
    name: Events.MessageCreate,
    async execute(m) {
      if (!m.guild || m.author?.bot) return;
      const mc = await modCfg(m.guild.id);
      if (mc.undelete_enabled === false) return;
      const e = ev.entryOf(m);
      if (e) ev.cacheFor(mc).put(e);
    },
  },
  {
    name: Events.MessageUpdate,
    async execute(o, n) {
      if (!n.guild || n.author?.bot) return;
      const mc = await modCfg(n.guild.id);
      if (mc.undelete_enabled === false) return;
      const cache = ev.cacheFor(mc);
      // تعديل برسالة قديمة partial: logs.js هيسكت — بنسجّل من الكاش لو عندنا النسخة القديمة
      if ((!o.content || o.partial) && n.content && o.content !== n.content) {
        const old = cache.get(n.channelId, n.id);
        if (old?.content && old.content !== n.content) {
          log(n.guild, embed(`**الكاتب:** ${n.author}\n**الروم:** ${n.channel}\n**قبل:** ${ev.clip(old.content)}\n**بعد:** ${ev.clip(n.content)}`, '✏️ رسالة اتعدلت'), 'message_edit', { actor: n.author?.id, summary: `تعديل رسالة في #${n.channel?.name} (من الكاش)` });
        }
      }
      const e = ev.entryOf(n);
      if (e) cache.put(e);
    },
  },
  {
    name: Events.MessageDelete,
    async execute(m) {
      if (!m.guild) return;
      // logs.js بيغطي الحالة دي لما المحتوى موجود في الرسالة نفسها — إحنا للـ partial بس
      if (m.content && !m.partial) return;
      const mc = await modCfg(m.guild.id);
      if (mc.undelete_enabled === false) return;
      const e = ev.cacheFor(mc).get(m.channelId, m.id);
      if (!e || !e.content) return;
      if (mc.undelete_persist === true) await ev.persistDeleted(e, mc.deleted_retention_hours).catch(() => {});
      log(m.guild, embed(ev.deleteLogText(e), '🗑️ رسالة اتمسحت (من الكاش)'), 'message_delete', { actor: e.authorId, summary: `حذف رسالة في #${m.channel?.name || e.channelId}: ${ev.clip(e.content, 120)}` });
    },
  },
  {
    name: Events.MessageBulkDelete,
    async execute(messages, channel) {
      if (!channel?.guild) return;
      const mc = await modCfg(channel.guild.id);
      if (mc.undelete_enabled === false) return;
      const found = ev.cacheFor(mc).takeMany(channel.id, [...messages.keys()]);
      const withText = found.filter((e) => e.content);
      if (!withText.length) return;
      if (mc.undelete_persist === true) for (const e of withText.slice(0, 50)) await ev.persistDeleted(e, mc.deleted_retention_hours).catch(() => {});
      const lines = withText.slice(0, 10).map((e) => `• <@${e.authorId}>: ${ev.clip(e.content, 200)}`);
      log(channel.guild, embed(`**الروم:** ${channel}\n**العدد من الكاش:** ${withText.length}\n${lines.join('\n')}${withText.length > 10 ? '\n…' : ''}`, '🗑️ حذف جماعي (من الكاش)'), 'message_delete', { summary: `حذف جماعي ${withText.length} رسالة في #${channel.name}` });
    },
  },
  // ===== ثبات الرتب: التقاط عند الخروج/الكتم + استرجاع عند الرجوع =====
  {
    name: Events.GuildMemberRemove,
    async execute(m) {
      const mc = await modCfg(m.guild.id);
      if (mc.persist_roles_enabled !== true) return;
      await persist.capture(m).catch((e) => console.error('[persist:capture]', e.message));
    },
  },
  {
    name: Events.GuildMemberUpdate,
    async execute(o, n) {
      if (o.partial) return;
      const started = n.communicationDisabledUntilTimestamp && n.communicationDisabledUntilTimestamp !== o.communicationDisabledUntilTimestamp;
      if (!started) return;
      const mc = await modCfg(n.guild.id);
      if (mc.persist_roles_enabled !== true) return;
      await persist.capture(n, { mutedUntil: new Date(n.communicationDisabledUntilTimestamp) }).catch(() => {});
    },
  },
  {
    name: Events.GuildMemberAdd,
    async execute(m) {
      if (m.user.bot) return;
      const mc = await modCfg(m.guild.id);
      if (mc.persist_roles_enabled !== true) return;
      const report = await persist.restore(m, mc).catch((e) => { console.error('[persist:restore]', e.message); return null; });
      if (report && (report.added.length || report.nickname || report.muteMs)) {
        log(m.guild, embed(`**العضو:** ${m}\n**رتب اترجعت:** ${report.added.length}${report.nickname ? '\n**الاسم المستعار:** اترجع' : ''}${report.muteMs ? `\n**كتم متبقي:** ${Math.ceil(report.muteMs / 60000)} دقيقة` : ''}${report.skipped.length ? `\n**اتخطّى:** ${report.skipped.length} رتبة` : ''}`, '🎭 استرجاع رتب (Persist)'), 'roles_update', { target: m.id, summary: `استرجاع رتب ${m.user.tag}: ${report.added.length} رتبة` });
      }
    },
  },
];
