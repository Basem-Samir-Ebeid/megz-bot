// MeGz: تقييم الدعم بالنجوم. بعد ما التذكرة تتقفل، البوت يبعت لصاحبها في الخاص أزرار 1 إلى 5 نجوم (وتعليق اختياري).
// ملف مستقل (مفيش تعديل على أي ملف تاني). التقييمات بتظهر في الداشبورد (الإشراف والتذاكر). شغّل/أوقف من خدمة «تقييم التذاكر».
const { Events, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const { buttons, modals } = require('../buttons');

let ready = false;
async function ensure() {
  if (ready) return;
  await db.q(`CREATE TABLE IF NOT EXISTS ticket_ratings (
    ticket_id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, claimed_by TEXT, number INTEGER,
    stars INTEGER, comment TEXT, asked_at TIMESTAMPTZ DEFAULT now(), rated_at TIMESTAMPTZ)`);
  ready = true;
}

const starsRow = (id) => new ActionRowBuilder().addComponents([1, 2, 3, 4, 5].map((n) => new ButtonBuilder()
  .setCustomId(`trate:${id}:${n}`).setLabel(`${n}`).setEmoji('⭐').setStyle(ButtonStyle.Secondary)));

async function ask(client, t) {
  const guild = client.guilds.cache.get(t.guild_id);
  if (!guild) return;
  const c = await cfg.get(t.guild_id, 'ticketrating').catch(() => ({}));
  if (c && c.enabled === false) return;
  const { rowCount } = await db.q('INSERT INTO ticket_ratings(ticket_id,guild_id,user_id,claimed_by,number) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [t.id, t.guild_id, t.owner_id, t.claimed_by, t.number]);
  if (!rowCount) return;
  const user = await client.users.fetch(t.owner_id).catch(() => null);
  if (!user) return;
  const e = new EmbedBuilder().setColor(0xf1c40f).setTitle('⭐ قيّم الدعم')
    .setDescription(`تذكرتك رقم #${t.number} في **${guild.name}** اتقفلت.\nإيه رأيك في الدعم؟ اختار من 1 إلى 5 نجوم.\n\nHow was our support? Pick 1 to 5 stars.`);
  await user.send({ embeds: [e], components: [starsRow(t.id)] }).catch(() => {});
}

buttons.trate = async (i) => {
  const [, id, n] = i.customId.split(':');
  const stars = Math.max(1, Math.min(5, Number(n) || 0));
  await ensure();
  const { rows: [r] } = await db.q('SELECT * FROM ticket_ratings WHERE ticket_id=$1', [Number(id)]);
  if (!r || r.user_id !== i.user.id) return i.reply({ content: 'التقييم ده مش ليك.', flags: 64 });
  if (r.stars) return i.update({ embeds: [new EmbedBuilder().setColor(0x2ecc71).setDescription(`✅ سبق وقيّمت ${r.stars} ⭐. شكرًا لك!`)], components: [] });
  await db.q('UPDATE ticket_ratings SET stars=$2, rated_at=now() WHERE ticket_id=$1', [Number(id), stars]);
  // مراية لبوابة الحذف الجديدة: تقييم من رسالة قديمة يفتح الحذف برضه + يتحسب للمستلم
  await db.q('UPDATE tickets SET rating=$2, rated_at=now() WHERE id=$1 AND rating IS NULL', [Number(id), stars]).catch(() => {});
  if (r.claimed_by) await require('../ticketStaff').onRate({ guild_id: r.guild_id, claimed_by: r.claimed_by, rating: stars }).catch(() => {});
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`tratec:${id}`).setLabel('أضف تعليق (اختياري)').setStyle(ButtonStyle.Primary));
  return i.update({ embeds: [new EmbedBuilder().setColor(0x2ecc71).setDescription(`✅ شكرًا لتقييمك: ${'⭐'.repeat(stars)}\nThanks for your feedback!`)], components: [row] });
};
buttons.tratec = async (i) => {
  const id = i.customId.split(':')[1];
  const m = new ModalBuilder().setCustomId(`tratec:${id}`).setTitle('تعليقك على الدعم');
  m.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('c').setLabel('تعليقك').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500)));
  return i.showModal(m);
};
modals.tratec = async (i) => {
  await ensure();
  const id = Number(i.customId.split(':')[1]);
  const text = String(i.fields.getTextInputValue('c') || '').trim().slice(0, 500);
  const { rowCount } = await db.q('UPDATE ticket_ratings SET comment=$2 WHERE ticket_id=$1 AND user_id=$3 AND stars IS NOT NULL', [id, text, i.user.id]);
  if (!rowCount) return i.reply({ content: 'مقدرتش أحفظ التعليق.', flags: 64 });
  return i.update({ embeds: [new EmbedBuilder().setColor(0x2ecc71).setDescription('✅ وصل تعليقك. شكرًا لك!')], components: [] }).catch(() => i.reply({ content: 'وصل تعليقك. شكرًا!', flags: 64 }));
};

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    try { await ensure(); } catch (e) { console.error('[ticketrate]', e.message); return; }
    // اتوقف بطلب المالك (توحيد نظام التقييم): طلب التقييم بقى بيتبعت من tickets.js عند القفل،
    // والنتايج بتنزل هنا في ticket_ratings من نفس الهاندلر — فالبولر ده ما عادش يبعت طلبات قديمة مكررة.
    // الهاندلرز (trate/tratec) لسه شغالة لأي رسايل قديمة اتبعتت قبل التوحيد.
    return;
    const since = new Date(Date.now() - 10 * 60000); // تذاكر اتقفلت قبل التشغيل بأكتر من 10 دقايق مش هتتسأل
    let busy = false;
    setInterval(async () => {
      if (busy) return; busy = true;
      try {
        const { rows } = await db.q(`SELECT t.id, t.guild_id, t.owner_id, t.claimed_by, t.number FROM tickets t
          LEFT JOIN ticket_ratings r ON r.ticket_id=t.id WHERE t.status='closed' AND t.closed_at >= $1 AND r.ticket_id IS NULL ORDER BY t.id LIMIT 10`, [since]);
        for (const t of rows) await ask(client, t).catch((e) => console.error('[ticketrate]', e.message));
      } catch (e) { console.error('[ticketrate]', e.message); }
      busy = false;
    }, 20000).unref?.();
  },
};
