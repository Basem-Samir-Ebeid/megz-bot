// MeGz: جمع آراء أصحاب السيرفرات (شهادات) — ملف مستقل.
// مرة واحدة لكل سيرفر: لما السيرفر يكمل 30 يوم مع البوت (bot_guilds.first_seen) أو اشتراكه
// النشط يكون بدأ من 30+ يوم (تقريبًا: expires_at - مدة الخطة)، البوت بيبعت لمالك السيرفر
// رسالة خاصة: أزرار نجوم 1-5 + زرار تعليق (مودال) + خطوة موافقة صريحة على النشر.
// الصفوف اللي consent=false بتتخزن بحالة no_consent ومش بتتنشر أبدًا.
// النشر نفسه بيتم من لوحة مالك المنصة بعد المراجعة (status: pending → published).
const { Events, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const db = require('../db');

const GOLD = 0xf1c40f;
const pending = new Map(); // userId -> { gid, stars, text, t }

async function ensureTables() {
  await db.q(`CREATE TABLE IF NOT EXISTS testimonials (
    id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, guild_name TEXT, user_id TEXT NOT NULL,
    stars INT NOT NULL, text TEXT DEFAULT '', consent BOOLEAN DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ DEFAULT NOW())`);
  await db.q(`CREATE TABLE IF NOT EXISTS testimonials_asked (
    guild_id TEXT PRIMARY KEY, asked_at TIMESTAMPTZ DEFAULT NOW())`);
}

async function eligibleGuilds() {
  const { rows } = await db.q(
    `SELECT g.guild_id, g.name FROM bot_guilds g
     WHERE NOT EXISTS (SELECT 1 FROM testimonials_asked a WHERE a.guild_id = g.guild_id)
       AND (
         g.first_seen <= NOW() - INTERVAL '30 days'
         OR EXISTS (
           SELECT 1 FROM subscriptions s JOIN plans p ON p.id = s.plan_id
           WHERE s.guild_id = g.guild_id AND s.expires_at > NOW()
             AND s.expires_at - make_interval(days => p.duration_days) <= NOW() - INTERVAL '30 days'
         )
       )
     ORDER BY g.first_seen NULLS LAST LIMIT 5`);
  return rows;
}

async function ask(client, g) {
  const guild = client.guilds.cache.get(g.guild_id);
  if (!guild?.ownerId) return;
  // نسجل السؤال قبل الإرسال عشان ميتكررش لو حصل أي فشل بعده
  const ins = await db.q('INSERT INTO testimonials_asked(guild_id) VALUES($1) ON CONFLICT DO NOTHING', [g.guild_id]);
  if (!ins.rowCount) return;
  const owner = await client.users.fetch(guild.ownerId).catch(() => null);
  if (!owner) return;
  const embed = new EmbedBuilder().setColor(GOLD).setTitle('⭐ رأيك يهمنا!')
    .setDescription(`أهلًا بيك! سيرفر **${guild.name}** مع M̷e̷G̷z̷ بقاله فترة، ويهمنا نسمع رأيك بصراحة عشان نطوّر الخدمة.\nقيّم تجربتك بالنجوم، ولو حابب اكتب تعليق قصير — ومش هيتنشر أي حاجة غير بموافقتك الصريحة.`);
  const row = new ActionRowBuilder().addComponents(
    [1, 2, 3, 4, 5].map((n) => new ButtonBuilder()
      .setCustomId(`tst:star:${g.guild_id}:${n}`)
      .setLabel('⭐'.repeat(n))
      .setStyle(ButtonStyle.Secondary)));
  await owner.send({ embeds: [embed], components: [row] }).catch((e) => console.error('[testimonials] ask DM failed:', e.message));
}

async function runAsks(client) {
  await ensureTables();
  for (const g of await eligibleGuilds()) await ask(client, g).catch((e) => console.error('[testimonials] ask:', e.message));
}

function consentRow(gid) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`tst:yes:${gid}`).setLabel('✅ موافق على النشر باسم سيرفري').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`tst:no:${gid}`).setLabel('🔒 لا تنشر').setStyle(ButtonStyle.Danger));
}

async function handleInteraction(client, interaction) {
  const cid = interaction.customId || '';
  if (!cid.startsWith('tst:')) return;
  const parts = cid.split(':');
  const kind = parts[1];
  const gid = parts[2];
  const uid = interaction.user.id;
  const guild = client.guilds.cache.get(gid);
  // خطوات الإكمال لمالك السيرفر نفسه بس
  if (guild && guild.ownerId !== uid) return;

  if (interaction.isButton() && kind === 'star') {
    const stars = Math.min(5, Math.max(1, Number(parts[3]) || 0));
    if (!stars) return;
    pending.set(uid, { gid, stars, text: '', t: Date.now() });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`tst:comment:${gid}`).setLabel('✍️ اكتب تعليق قصير').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`tst:skip:${gid}`).setLabel('⏭️ من غير تعليق').setStyle(ButtonStyle.Secondary));
    await interaction.reply({ content: `شكرًا! تقييمك: ${'⭐'.repeat(stars)}\nحابب تضيف تعليق قصير مع التقييم؟`, components: [row] }).catch(() => {});
    return;
  }

  if (interaction.isButton() && kind === 'comment') {
    const modal = new ModalBuilder().setCustomId(`tst:modal:${gid}`).setTitle('تعليقك على M̷e̷G̷z̷');
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('text').setLabel('اكتب تعليقك القصير (اختياري)')
        .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300)
        .setPlaceholder('مثال: التذاكر والمستويات غيّروا شكل السيرفر عندنا')));
    await interaction.showModal(modal).catch(() => {});
    return;
  }

  if (interaction.isModalSubmit() && kind === 'modal') {
    const p = pending.get(uid);
    if (!p || p.gid !== gid) { await interaction.reply({ content: 'انتهت الجلسة — لو جالك سؤال التقييم تاني ابدأ من النجوم.' }).catch(() => {}); return; }
    p.text = (interaction.fields.getTextInputValue('text') || '').trim().slice(0, 300);
    await interaction.reply({ content: 'تمام، استلمت تعليقك. آخر خطوة: موافق إننا ننشر تقييمك وتعليقك في صفحة M̷e̷G̷z̷ باسم سيرفرك؟', components: [consentRow(gid)] }).catch(() => {});
    return;
  }

  if (interaction.isButton() && kind === 'skip') {
    const p = pending.get(uid);
    if (!p || p.gid !== gid) { await interaction.reply({ content: 'انتهت الجلسة — لو جالك سؤال التقييم تاني ابدأ من النجوم.' }).catch(() => {}); return; }
    await interaction.reply({ content: 'آخر خطوة: موافق إننا ننشر تقييمك في صفحة M̷e̷G̷z̷ باسم سيرفرك؟', components: [consentRow(gid)] }).catch(() => {});
    return;
  }

  if (interaction.isButton() && (kind === 'yes' || kind === 'no')) {
    const p = pending.get(uid);
    if (!p || p.gid !== gid) { await interaction.reply({ content: 'انتهت الجلسة — شكرًا ليك على أي حال 💛' }).catch(() => {}); return; }
    const consent = kind === 'yes';
    await ensureTables();
    await db.q(
      'INSERT INTO testimonials(guild_id, guild_name, user_id, stars, text, consent, status) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [gid, guild?.name || gid, uid, p.stars, p.text || '', consent, consent ? 'pending' : 'no_consent']);
    pending.delete(uid);
    await interaction.reply({
      content: consent
        ? '🎉 شكرًا ليك! رأيك وصلنا، وبعد مراجعته هيظهر في صفحة M̷e̷G̷z̷ باسم سيرفرك.'
        : 'تمام، اتسجل تقييمك عندنا للتحسين الداخلي ومش هيتنشر. شكرًا على صراحتك 💛',
    }).catch(() => {});
  }
}

module.exports = [
  {
    name: Events.ClientReady,
    once: true,
    async execute(client) {
      try { await ensureTables(); } catch (e) { console.error('[testimonials] schema:', e.message); }
      const run = () => runAsks(client).catch((e) => console.error('[testimonials]', e.message));
      setTimeout(run, 90000).unref();
      setInterval(run, 6 * 60 * 60 * 1000).unref();
      // تنضيف جلسات التقييم القديمة من الذاكرة
      setInterval(() => { const now = Date.now(); for (const [k, v] of pending) if (now - v.t > 3600e3) pending.delete(k); }, 600e3).unref();
    },
  },
  {
    name: Events.InteractionCreate,
    async execute(interaction) {
      await handleInteraction(interaction.client, interaction);
    },
  },
];
