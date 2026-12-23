// أوامر معلومات: /docs /support /status /privacy /terms و /forgetme (مسح بياناتك الشخصية بعد تأكيد).
const { SlashCommandBuilder: B, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../../db');

const EPH = 64;
const BASE = () => (process.env.DASHBOARD_URL || 'https://megz-dashboard.vercel.app').replace(/\/+$/, '');
const base = (n, d) => new B().setName(n).setDescription(d);
const link = (label, url) => new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url));

// جداول فيها بيانات شخصية للعضو. اللي مش موجود بيتخطّى. سجلات الدفع والاشتراكات بتتحفظ للمحاسبة.
const KEEP = new Set(['payment_requests', 'subscriptions', 'codes', 'user_grants', 'megz_schema']);
const EXTRA = [['reports', 'reporter_id'], ['reports', 'target_id'], ['invite_stats', 'inviter_id'], ['staffdm_msgs', 'author_id'], ['event_log', 'target_id'], ['tickets', 'owner_id'], ['temp_voice', 'owner_id'], ['game_links', 'user_id']];

async function wipe(uid) {
  const { rows } = await db.q("SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='user_id'");
  const jobs = rows.map((r) => [r.table_name, 'user_id']).filter(([t]) => !KEEP.has(t)).concat(EXTRA);
  let total = 0;
  for (const [t, c] of jobs) {
    try { const r = await db.q(`DELETE FROM ${t.replace(/[^a-z_0-9]/gi, '')} WHERE ${c}=$1`, [uid]); total += r.rowCount || 0; } catch { /* الجدول مش موجود */ }
  }
  try { await db.q("DELETE FROM sessions WHERE user_data->>'id'=$1", [uid]); } catch { /* */ }
  return total;
}

module.exports = [
  { data: base('docs', 'شرح خدمات البوت وأوامره | Bot documentation'), async execute(i) { return i.reply({ content: '📚 الدوكس | Documentation', components: [link('فتح الدوكس | Open docs', BASE() + '/docs')], flags: EPH }); } },
  { data: base('status', 'حالة البوت | Bot status'), async execute(i) { return i.reply({ content: `🟢 شغال | Online · ${Math.round(i.client.ws.ping)}ms · ${i.client.guilds.cache.size} سيرفر / servers`, components: [link('صفحة الحالة | Status page', BASE() + '/status')], flags: EPH }); } },
  { data: base('privacy', 'سياسة الخصوصية | Privacy policy'), async execute(i) { return i.reply({ content: '🔒 سياسة الخصوصية | Privacy policy', components: [link('فتح | Open', BASE() + '/privacy')], flags: EPH }); } },
  { data: base('terms', 'شروط الاستخدام | Terms of service'), async execute(i) { return i.reply({ content: '📄 شروط الاستخدام | Terms of service', components: [link('فتح | Open', BASE() + '/terms')], flags: EPH }); } },
  {
    data: base('support', 'سيرفر الدعم والمساعدة | Get support'),
    async execute(i) {
      await i.deferReply({ flags: EPH });
      let url = null;
      try { const r = await fetch(BASE() + '/api/links', { signal: AbortSignal.timeout(4000) }); url = (await r.json()).support; } catch { /* */ }
      if (!url || !/^https:\/\//.test(url)) return i.editReply({ content: 'ابعت رسالة لإدارة البوت، أو شوف الدوكس. | Check the docs.', components: [link('الدوكس | Docs', BASE() + '/docs')] });
      return i.editReply({ content: '🆘 سيرفر الدعم | Support server', components: [link('انضم | Join', url)] });
    },
  },
  {
    data: base('forgetme', 'امسح بياناتك الشخصية من كل السيرفرات | Delete your personal data'),
    async execute(i) {
      const ok = new ButtonBuilder().setCustomId('fgm:' + i.user.id).setLabel('أيوه، امسح بياناتي | Yes, delete my data').setStyle(ButtonStyle.Danger);
      const no = new ButtonBuilder().setCustomId('fgmx:' + i.user.id).setLabel('إلغاء | Cancel').setStyle(ButtonStyle.Secondary);
      return i.reply({
        embeds: [{ title: 'مسح البيانات | Delete my data', color: 0xed4245, description: 'هتتمسح بياناتك من كل السيرفرات اللي فيها البوت: المستويات والنقاط والكوينز والتحذيرات وأعياد الميلاد والتذكيرات وغيرها. مفيش رجوع. سجلات الدفع بتتحفظ للمحاسبة.\nThis deletes your levels, points, coins, warnings, birthday, reminders and other stored data in every server. It cannot be undone. Payment records are kept for accounting.' }],
        components: [new ActionRowBuilder().addComponents(ok, no)], flags: EPH,
      }).then(async () => {
        const msg = await i.fetchReply();
        let b;
        try { b = await msg.awaitMessageComponent({ filter: (x) => x.user.id === i.user.id, time: 120000 }); } catch { return i.editReply({ content: 'انتهى الوقت. | Timed out.', embeds: [], components: [] }).catch(() => {}); }
        if (b.customId.startsWith('fgmx')) return b.update({ content: 'اتلغى. | Cancelled.', embeds: [], components: [] }).catch(() => {});
        await b.deferUpdate().catch(() => {});
        let n = 0; let done = true;
        try { n = await wipe(i.user.id); } catch (e) { done = false; console.error('[forgetme]', e.message); }
        return b.editReply({ content: done ? `✅ اتمسح ${n} سجل. | Deleted ${n} records.` : '⚠️ حصل خطأ، جرّب تاني. | Something went wrong.', embeds: [], components: [] }).catch(() => {});
      });
    },
  },
  {
    data: base('family', 'فحص بوتات عيلة MeGz | Family bots status'),
    async execute(i) {
      const isOwner = i.guild && i.guild.ownerId === i.user.id;
      const isAdmin = i.member?.permissions?.has?.('Administrator');
      if (!isOwner && !isAdmin) return i.reply({ content: '❌ الأمر ده لصاحب السيرفر والأدمن بس.', flags: EPH });
      await i.deferReply({ flags: EPH });
      const botRole = require('../../botRole');
      const { fmtAgo } = require('../../familyWatch');
      const { rows } = await db.q('SELECT bot_id,name,guild_count,ping,last_heartbeat FROM bot_family_status').catch(() => ({ rows: [] }));
      const errs = await db.q("SELECT DISTINCT ON (source) source,where_at,message,created_at FROM error_log WHERE source LIKE 'bot:%' ORDER BY source,id DESC").catch(() => ({ rows: [] }));
      const byId = Object.fromEntries(rows.map((r) => [r.bot_id, r]));
      const errBy = Object.fromEntries(errs.rows.map((r) => [String(r.source).slice(4), r]));
      const now = Date.now();
      const lines = botRole.IDS.map((id) => {
        const r = byId[id];
        const online = id === 'main' ? true : (!!r?.last_heartbeat && now - new Date(r.last_heartbeat).getTime() < 180000);
        const guilds = id === 'main' ? i.client.guilds.cache.size : (r?.guild_count ?? '—');
        const ping = id === 'main' ? Math.round(i.client.ws.ping) : (r?.ping ?? '—');
        const hb = id === 'main' ? 'دلوقتي' : fmtAgo(r?.last_heartbeat, now);
        const e = errBy[id];
        const err = e ? `\n   ⚠️ آخر خطأ (${e.where_at || '?'}، ${fmtAgo(e.created_at, now)}): ${String(e.message || '').slice(0, 140)}` : '';
        return `${online ? '🟢' : '🔴'} **${r?.name || botRole.NAMES[id]}** — ${online ? 'أونلاين' : 'أوفلاين'} · ${guilds} سيرفر · ping ${ping}ms · آخر نبضة: ${hb}${err}`;
      });
      return i.editReply({ content: `👨‍👩‍👧 **حالة عيلة MeGz**\n${lines.join('\n')}`.slice(0, 1900) });
    },
  },
  {
    data: base('wiki', 'ابحث في ويكيبيديا | Wikipedia lookup')
      .addStringOption((o) => o.setName('query').setDescription('كلمة البحث').setRequired(true)),
    async execute(i) {
      await i.deferReply();
      try {
        const r = await require('../../gamesApi').wikiLookup(i.options.getString('query'));
        const { EmbedBuilder } = require('discord.js');
        const e = new EmbedBuilder().setColor(0x7c5cff).setTitle(`📚 ${r.title}`)
          .setDescription(r.extract).setURL(r.url)
          .setFooter({ text: r.lang === 'ar' ? 'ويكيبيديا العربية' : 'Wikipedia (English)' });
        if (r.thumb) e.setThumbnail(r.thumb);
        return i.editReply({ embeds: [e] });
      } catch (e) {
        console.warn('[wiki]', e.code || '', e.message);
        return i.editReply({ content: e.code === 'notfound' ? '❌ مش لاقي مقالة بالاسم ده في ويكيبيديا، جرّب كلمة تانية.' : '❌ ويكيبيديا مش بترد دلوقتي، جرّب بعد شوية.' });
      }
    },
  },
];
