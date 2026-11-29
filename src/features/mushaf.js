const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder, EmbedBuilder, PermissionsBitField } = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { EPH } = require('../utils');

// خدمة «المصحف»: بوست ثابت في روم القرآن، والضغط على «افتح المصحف» بيفتح المصحف كامل (604 صفحة)
// بتصفّح بالأزرار + فهرس السور + الانتقال لرقم صفحة. الصفحات: مصحف المدينة (برواية حفص) من quran.com.
const SERVICE = 'mushaf';
const TOTAL = 604;
const SURAH_NAMES = ["الفاتحة", "البقرة", "آل عمران", "النساء", "المائدة", "الأنعام", "الأعراف", "الأنفال", "التوبة", "يونس", "هود", "يوسف", "الرعد", "إبراهيم", "الحجر", "النحل", "الإسراء", "الكهف", "مريم", "طه", "الأنبياء", "الحج", "المؤمنون", "النور", "الفرقان", "الشعراء", "النمل", "القصص", "العنكبوت", "الروم", "لقمان", "السجدة", "الأحزاب", "سبإ", "فاطر", "يسٓ", "الصافات", "صٓ", "الزمر", "غافر", "فصلت", "الشورى", "الزخرف", "الدخان", "الجاثية", "الأحقاف", "محمد", "الفتح", "الحجرات", "قٓ", "الذاريات", "الطور", "النجم", "القمر", "الرحمن", "الواقعة", "الحديد", "المجادلة", "الحشر", "الممتحنة", "الصف", "الجمعة", "المنافقون", "التغابن", "الطلاق", "التحريم", "الملك", "القلم", "الحاقة", "المعارج", "نوح", "الجن", "المزمل", "المدثر", "القيامة", "الإنسان", "المرسلات", "النبإ", "النازعات", "عبس", "التكوير", "الانفطار", "المطففين", "الانشقاق", "البروج", "الطارق", "الأعلى", "الغاشية", "الفجر", "البلد", "الشمس", "الليل", "الضحى", "الشرح", "التين", "العلق", "القدر", "البينة", "الزلزلة", "العاديات", "القارعة", "التكاثر", "العصر", "الهمزة", "الفيل", "قريش", "الماعون", "الكوثر", "الكافرون", "النصر", "المسد", "الإخلاص", "الفلق", "الناس"];
const SURAH_PAGES = [1, 2, 50, 77, 106, 128, 151, 177, 187, 208, 221, 235, 249, 255, 262, 267, 282, 293, 305, 312, 322, 332, 342, 350, 359, 367, 377, 385, 396, 404, 411, 415, 418, 428, 434, 440, 446, 453, 458, 467, 477, 483, 489, 496, 499, 502, 507, 511, 515, 518, 520, 523, 526, 528, 531, 534, 537, 542, 545, 549, 551, 553, 554, 556, 558, 560, 562, 564, 566, 568, 570, 572, 574, 575, 577, 578, 580, 582, 583, 585, 586, 587, 587, 589, 590, 591, 591, 592, 593, 594, 595, 595, 596, 596, 597, 597, 598, 598, 599, 599, 600, 600, 601, 601, 601, 602, 602, 602, 603, 603, 603, 604, 604, 604];

const pageUrl = (p) => `https://files.quran.app/hafs/madani/width_1024/page${String(p).padStart(3, '0')}.png`;
const clamp = (p) => Math.min(TOTAL, Math.max(1, Math.floor(Number(p)) || 1));
const surahOf = (p) => { let s = 0; for (let i = 0; i < SURAH_PAGES.length; i++) if (SURAH_PAGES[i] <= p) s = i; return s; };

// الصفحات PNG شفافة (حبر أسود): بنركّبها على خلفية كريمي عشان تظهر في الوضع الداكن
const buf = new Map();
async function render(p) {
  if (buf.has(p)) { const b = buf.get(p); buf.delete(p); buf.set(p, b); return b; }
  const r = await fetch(pageUrl(p), { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`quran page ${p}: ${r.status}`);
  const img = await loadImage(Buffer.from(await r.arrayBuffer()));
  const pad = 24;
  const c = createCanvas(img.width + pad * 2, img.height + pad * 2);
  const x = c.getContext('2d');
  x.fillStyle = '#fbf6e9'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, pad, pad);
  const b = c.toBuffer('image/png');
  buf.set(p, b);
  if (buf.size > 60) buf.delete(buf.keys().next().value);
  return b;
}

const row = (...c) => new ActionRowBuilder().addComponents(...c);
const btn = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

async function pageView(p, color) {
  p = clamp(p);
  const file = new AttachmentBuilder(await render(p), { name: `mushaf-${p}.png` });
  const e = new EmbedBuilder().setColor(color || 0x17b7ad)
    .setTitle(`📖 سورة ${SURAH_NAMES[surahOf(p)]}`).setFooter({ text: `صفحة ${p} من ${TOTAL}` })
    .setImage(`attachment://mushaf-${p}.png`);
  const nav = row(
    btn(`mushaf:go:${clamp(p + 10)}:a`, '⏪ 10', ButtonStyle.Secondary, p >= TOTAL),
    btn(`mushaf:go:${clamp(p + 1)}:b`, '◀ التالية', ButtonStyle.Primary, p >= TOTAL),
    btn(`mushaf:go:${clamp(p - 1)}:c`, 'السابقة ▶', ButtonStyle.Primary, p <= 1),
    btn(`mushaf:go:${clamp(p - 10)}:d`, '10 ⏩', ButtonStyle.Secondary, p <= 1),
  );
  const tools = row(
    btn('mushaf:index', '📚 الفهرس'),
    btn(`mushaf:jump:${p}`, '🔢 اذهب لصفحة'),
    btn(`mushaf:go:1:e`, '🕋 الفاتحة'),
  );
  return { embeds: [e], files: [file], attachments: [], components: [nav, tools] };
}

function indexView() {
  const rows = [];
  const per = 23;
  for (let k = 0; k < 5; k++) {
    const from = k * per, to = Math.min(114, from + per);
    rows.push(row(new StringSelectMenuBuilder().setCustomId(`mushaf:surah:${k}`).setPlaceholder(`السور ${from + 1} - ${to}`)
      .addOptions(SURAH_NAMES.slice(from, to).map((n, i) => ({ label: `${from + i + 1}. ${n}`.slice(0, 100), description: `صفحة ${SURAH_PAGES[from + i]}`, value: String(SURAH_PAGES[from + i]) })))));
  }
  const e = new EmbedBuilder().setColor(0x17b7ad).setTitle('📚 فهرس السور').setDescription('اختار السورة من القوائم وهتتفتح على صفحتها.');
  return { embeds: [e], files: [], attachments: [], components: rows };
}

async function color(gid) {
  const c = await cfg.get(gid, SERVICE).catch(() => ({}));
  const n = parseInt(String(c.color || '#17b7ad').replace('#', ''), 16);
  return Number.isFinite(n) ? n : 0x17b7ad;
}

async function onInteraction(i) {
  try {
    const id = i.customId || '';
    if (!id.startsWith('mushaf:')) return;
    if (i.isModalSubmit()) {
      const n = parseInt(i.fields.getTextInputValue('page'), 10);
      if (!(n >= 1 && n <= TOTAL)) return i.reply({ content: `اكتب رقم من 1 إلى ${TOTAL}.`, flags: EPH });
      return i.reply({ ...(await pageView(n, await color(i.guildId))), flags: EPH });
    }
    if (!i.isButton() && !i.isStringSelectMenu()) return;
    if (i.guildId && !(await access.ok(i.guildId, SERVICE, i.user.id))) return i.reply({ content: 'خدمة المصحف متوقفة حاليًا.', flags: EPH });
    const [, action, arg] = id.split(':');
    const col = await color(i.guildId);
    if (action === 'open') { await i.deferReply({ flags: EPH }); return i.editReply(await pageView(1, col)); }
    if (action === 'go') { await i.deferUpdate(); return i.editReply(await pageView(arg, col)); }
    if (action === 'index') return i.update(indexView());
    if (action === 'surah') { await i.deferUpdate(); return i.editReply(await pageView(i.values[0], col)); }
    if (action === 'jump') {
      const m = new ModalBuilder().setCustomId('mushaf:page').setTitle('الانتقال لصفحة').addComponents(
        row(new TextInputBuilder().setCustomId('page').setLabel(`رقم الصفحة (1 - ${TOTAL})`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(3)));
      return i.showModal(m);
    }
  } catch (e) {
    console.error('[mushaf]', e.message);
    const p = { content: 'معرفتش أحمّل الصفحة دلوقتي، جرّب تاني بعد شوية.', flags: EPH };
    if (i.deferred || i.replied) i.followUp(p).catch(() => {}); else i.reply(p).catch(() => {});
  }
}

// ===== البوست الثابت في الروم =====
function postPayload(c) {
  const col = parseInt(String(c.color || '#17b7ad').replace('#', ''), 16) || 0x17b7ad;
  const e = new EmbedBuilder().setColor(col).setTitle('📖 المصحف الشريف')
    .setDescription('﴿ إِنَّ هَٰذَا ٱلْقُرْآنَ يَهْدِي لِلَّتِي هِيَ أَقْوَمُ ﴾\n\nاضغط **📖 افتح المصحف** لقراءة المصحف كامل (604 صفحة) بتصفّح بالأزرار وفهرس السور.\nالقراءة ليك إنت بس ومش بتزعج الشات.');
  const r = row(btn('mushaf:open', '📖 افتح المصحف', ButtonStyle.Success),
    new ButtonBuilder().setLabel('🌐 على الويب').setStyle(ButtonStyle.Link).setURL('https://quran.com/page/1'));
  return { embeds: [e], components: [r], allowedMentions: { parse: [] } };
}

let busy = false;
async function sync(client) {
  if (busy) return; busy = true;
  try {
    for (const g of client.guilds.cache.values()) {
      const c = await cfg.get(g.id, SERVICE);
      const { rows: [prev] } = await db.q('SELECT * FROM mushaf_posts WHERE guild_id=$1', [g.id]);
      const on = c.channel && (await access.ok(g.id, SERVICE));
      if (!on) continue;
      const sig = JSON.stringify([c.channel, c.color || '']);
      if (prev && prev.channel_id === c.channel) {
        const ch0 = g.channels.cache.get(c.channel);
        if (prev.sig === sig) {
          // اتأكد إن الرسالة لسه موجودة (كل 10 دقايق)
          if (Date.now() - (checked.get(g.id) || 0) < 600000) continue;
          checked.set(g.id, Date.now());
          if (ch0 && (await ch0.messages.fetch(prev.message_id).catch(() => null))) continue;
        } else {
          const m0 = ch0 && (await ch0.messages.fetch(prev.message_id).catch(() => null));
          if (m0) { await m0.edit(postPayload(c)).catch(() => {}); await db.q('UPDATE mushaf_posts SET sig=$2 WHERE guild_id=$1', [g.id, sig]); continue; }
        }
      }
      const ch = g.channels.cache.get(c.channel);
      if (!ch || !ch.isTextBased()) continue;
      if (!ch.permissionsFor(g.members.me)?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) { console.error(`[mushaf] ${g.id}: مفيش صلاحية في الروم`); continue; }
      // لو الروم اتغيّر: شيل البوست القديم
      if (prev && prev.channel_id !== c.channel) {
        const old = g.channels.cache.get(prev.channel_id);
        const om = old && (await old.messages.fetch(prev.message_id).catch(() => null));
        if (om) await om.delete().catch(() => {});
      }
      const m = await ch.send(postPayload(c));
      await db.q(`INSERT INTO mushaf_posts(guild_id,channel_id,message_id,sig) VALUES($1,$2,$3,$4)
        ON CONFLICT (guild_id) DO UPDATE SET channel_id=$2, message_id=$3, sig=$4`, [g.id, c.channel, m.id, sig]);
    }
  } catch (e) { console.error('[mushaf] sync:', e.message); }
  busy = false;
}
const checked = new Map();

function init(client, register) {
  db.q(`CREATE TABLE IF NOT EXISTS mushaf_posts (guild_id TEXT PRIMARY KEY, channel_id TEXT, message_id TEXT, sig TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`)
    .catch((e) => console.error('[mushaf] schema:', e.message));
  client.on('interactionCreate', onInteraction);
  const run = () => sync(client);
  setTimeout(run, 20000).unref?.();
  setInterval(run, 45000).unref?.();
  // الداشبورد بيقدر يطلب إعادة نشر البوست فورًا
  register('mushaf_repost', async (c, cmd) => {
    await db.q('DELETE FROM mushaf_posts WHERE guild_id=$1', [cmd.guild_id]);
    await sync(c);
    return 'اتنشر المصحف في الروم';
  });
}

module.exports = { init, _test: { pageView, indexView, postPayload } };
