// ستايل موحّد لكل رسائل البوت (Embeds): لون وفوتر موحّد لأي إيمبد مفيهوش فوتر، و/botinfo بكارت احترافي بأزرار.
// بيتقفل من الداشبورد (خدمة «ستايل الرسائل»). مفيش تعديل في ملفات الأوامر الموجودة: بنلفّ الردود وقت التشغيل.
const D = require('discord.js');
const cfg = require('../config');

const BASE = () => (process.env.DASHBOARD_URL || 'https://megz-dashboard.vercel.app').replace(/\/+$/, '');
const SUPPORT = process.env.SUPPORT_URL || 'https://discord.gg/5KD63McWtM';
const COLOR = 0x7c5cff;

// ---------- الستايل العام ----------
const cache = new Map();
async function on(gid) {
  if (!gid) return true;
  const c = cache.get(gid); if (c && c.t > Date.now()) return c.v;
  let v = true; try { v = (await cfg.get(gid, 'style'))?.enabled !== false; } catch { /* */ }
  cache.set(gid, { t: Date.now() + 30000, v });
  return v;
}

function restyle(o, client) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.embeds) || !o.embeds.length) return o;
  const icon = client?.user?.displayAvatarURL?.() || undefined;
  return {
    ...o,
    embeds: o.embeds.map((x) => {
      let e; try { e = x && typeof x.toJSON === 'function' ? x.toJSON() : { ...x }; } catch { return x; }
      if (!e.footer) e.footer = { text: 'M̷e̷G̷z̷ • premium bot', ...(icon ? { icon_url: icon } : {}) };
      if (e.color === undefined || e.color === null) e.color = COLOR;
      return e;
    }),
  };
}

let patched = false;
function patch() {
  if (patched) return; patched = true;
  for (const cls of [D.CommandInteraction, D.MessageComponentInteraction, D.ModalSubmitInteraction]) {
    for (const m of ['reply', 'editReply', 'followUp', 'update']) {
      const orig = cls.prototype[m]; if (!Object.prototype.hasOwnProperty.call(cls.prototype, m) || typeof orig !== 'function') continue;
      cls.prototype[m] = async function (opts, ...rest) {
        let o = opts;
        try { if (await on(this.guildId)) o = restyle(opts, this.client); } catch { o = opts; }
        return orig.call(this, o, ...rest);
      };
    }
  }
}

// ---------- /botinfo (كارت الحالة) ----------
function dur(ms) {
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = [];
  if (d) p.push(`${d} يوم`); if (h) p.push(`${h} ساعة`); if (m) p.push(`${m} دقيقة`); if (!d && !h) p.push(`${x} ثانية`);
  return p.join(' و ');
}
function infoCard(client) {
  const ping = Math.max(0, Math.round(client.ws.ping));
  const ram = Math.round(process.memoryUsage().rss / 1048576);
  const dot = ping < 150 ? '🟢' : ping < 400 ? '🟡' : '🔴';
  const e = new D.EmbedBuilder().setColor(0x06b6d4)
    .setImage(BASE() + '/banner.jpg')
    .setTitle(`${dot} M̷e̷G̷z̷ شغّال`)
    .setDescription(ping < 400 ? 'كل الأنظمة تعمل بشكل طبيعي' : 'الاتصال بطيء حاليًا')
    .addFields(
      { name: '🌐 السيرفرات', value: String(client.guilds.cache.size), inline: true },
      { name: '⚡ الأوامر', value: String(client.commands?.size ?? 0), inline: true },
      { name: '📶 البنج', value: `${ping}ms`, inline: true },
      { name: '🧠 الرام', value: `${ram} MB`, inline: true },
      { name: '⏱️ مدة التشغيل', value: dur(client.uptime || 0), inline: true },
    )
    .setFooter({ text: 'M̷e̷G̷z̷ • premium bot', iconURL: client.user.displayAvatarURL() })
    .setTimestamp();
  const link = (l, u) => new D.ButtonBuilder().setLabel(l).setStyle(D.ButtonStyle.Link).setURL(u);
  const row = new D.ActionRowBuilder().addComponents(
    new D.ButtonBuilder().setCustomId('zs:refresh').setLabel('🔄 تحديث').setStyle(D.ButtonStyle.Primary),
    link('🎛️ لوحة التحكم', BASE() + '/dashboard'), link('📚 الدوكس', BASE() + '/docs'), link('💬 الدعم', SUPPORT),
  );
  const rows = [row];
  if (client.commands?.has('vote')) rows.push(new D.ActionRowBuilder().addComponents(link('🗳️ صوّت', `https://top.gg/bot/${client.user.id}/vote`), link('📈 الحالة', BASE() + '/status')));
  return { embeds: [e], components: rows };
}

async function onInteraction(i) {
  if (!i.isButton?.() || i.customId !== 'zs:refresh') return;
  try { await i.update(infoCard(i.client)); } catch (e) { console.error('[zstyle]', e.message); }
}

module.exports = [
  {
    name: D.Events.ClientReady, once: true,
    execute: (client) => {
      patch();
      const bi = client.commands.get('botinfo');
      if (bi) bi.execute = async (i) => i.reply(infoCard(i.client)); // لازم قبل أول استخدام
      console.log('[style] ready');
    },
  },
  { name: D.Events.InteractionCreate, execute: onInteraction },
];
module.exports._t = { restyle, infoCard, dur, patch, on };
