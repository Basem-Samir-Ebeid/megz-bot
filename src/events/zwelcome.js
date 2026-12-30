// رسالة ترحيب لمالك السيرفر لما البوت يتضاف (خاص، وبديلها رسالة قصيرة في روم النظام). مرة واحدة لكل سيرفر.
const D = require('discord.js');
const db = require('../db');

const BASE = () => (process.env.DASHBOARD_URL || 'https://megz-dashboard.vercel.app').replace(/\/+$/, '');
const SUPPORT = process.env.SUPPORT_URL || 'https://discord.gg/5KD63McWtM';
let ready = null;
const init = () => (ready ||= db.q('CREATE TABLE IF NOT EXISTS bot_joins (guild_id TEXT PRIMARY KEY, at TIMESTAMPTZ DEFAULT now())').catch((e) => { ready = null; throw e; }));

function card(guild, client) {
  const dash = `${BASE()}/dashboard/${guild.id}`;
  const e = new D.EmbedBuilder().setColor(0x7c5cff)
    .setAuthor({ name: 'M̷e̷G̷z̷', iconURL: client.user.displayAvatarURL() })
    .setTitle('أهلًا بيك! شكرًا إنك ضفت M̷e̷G̷z̷ 💜 | Thanks for adding M̷e̷G̷z̷')
    .setDescription([
      `**${guild.name}**`,
      '',
      '**ابدأ في 3 خطوات | Get started in 3 steps**',
      `1️⃣ افتح لوحة التحكم وفعّل اللي تحتاجه | Open the dashboard`,
      `2️⃣ اضبط الترحيب والسجلات والحماية | Set up welcome, logs, protection`,
      `3️⃣ جرّب \`/help\` و \`/docs\` | Try \`/help\` and \`/docs\``,
      '',
      'رتبة البوت لازم تكون أعلى من الرتب اللي هيديرها. | Keep the bot role above the roles it manages.',
    ].join('\n'))
    .setThumbnail(client.user.displayAvatarURL())
    .setFooter({ text: 'M̷e̷G̷z̷ • /privacy • /terms' });
  const row = new D.ActionRowBuilder().addComponents(
    new D.ButtonBuilder().setLabel('لوحة التحكم | Dashboard').setStyle(D.ButtonStyle.Link).setURL(dash),
    new D.ButtonBuilder().setLabel('الدوكس | Docs').setStyle(D.ButtonStyle.Link).setURL(BASE() + '/docs'),
    new D.ButtonBuilder().setLabel('الدعم | Support').setStyle(D.ButtonStyle.Link).setURL(SUPPORT),
  );
  return { embeds: [e], components: [row] };
}

async function onJoin(guild) {
  try {
    if (Date.now() - (guild.joinedTimestamp || 0) > 120000) return; // مش انضمام جديد (إعادة تشغيل)
    await init();
    const r = await db.q('INSERT INTO bot_joins(guild_id) VALUES($1) ON CONFLICT DO NOTHING', [guild.id]);
    if (!r.rowCount) return;
    const payload = card(guild, guild.client);
    try { const owner = await guild.fetchOwner(); await owner.send(payload); return; } catch { /* الخاص مقفول */ }
    const ch = guild.systemChannel;
    if (ch && ch.permissionsFor(guild.members.me)?.has(['SendMessages', 'EmbedLinks'])) await ch.send(payload).catch(() => {});
  } catch (e) { console.error('[welcome]', e.message); }
}

module.exports = [{ name: D.Events.GuildCreate, execute: onJoin }];
module.exports._t = { card, onJoin, init };
