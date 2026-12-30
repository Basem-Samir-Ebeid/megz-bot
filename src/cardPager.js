// ============================================================
// Card Pager — جلسات تنقّل كروت Wrapped والشارات بالأزرار
// الجلسة في الذاكرة بتوكن قصير وانتهاء 15 دقيقة، وصاحب الأمر بس
// اللي يقدر يتنقّل أو يشارك. الرد الأصلي ephemeral (خاص).
// ============================================================
const crypto = require('crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const { err, EPH } = require('./utils');
const wrappedCards = require('./wrappedCards');
const badgeCards = require('./badgeCards');
const wrapped = require('./wrapped');

const TTL_MS = 15 * 60 * 1000;
const sessions = new Map();

function createSession(kind, ownerId, data) {
  const token = crypto.randomBytes(6).toString('hex');
  sessions.set(token, { kind, ownerId: String(ownerId), data, page: 0, expires: Date.now() + TTL_MS });
  // تنضيف انتهاءات قديمة من غير تايمر دائم
  for (const [k, s] of sessions) if (s.expires < Date.now()) sessions.delete(k);
  return token;
}

const totalOf = (s) => (s.kind === 'wrp' ? wrappedCards.TOTAL : badgeCards.totalPages(s.data));
const clamp = (s, p) => (s.kind === 'wrp'
  ? wrappedCards.clampPage(p)
  : badgeCards.clampPage(s.data, p));

function buttonsRow(kind, token, page, total) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${kind}:${token}:prev`)
      .setLabel('السابق | Previous').setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
    new ButtonBuilder().setCustomId(`${kind}:${token}:next`)
      .setLabel('التالي | Next').setStyle(ButtonStyle.Primary).setDisabled(page >= total - 1),
  );
  if (kind === 'wrp') {
    row.addComponents(
      new ButtonBuilder().setCustomId(`${kind}:${token}:share`)
        .setLabel('شارك ملخصي | Share my recap').setStyle(ButtonStyle.Success),
    );
  }
  return row;
}

async function payloadFor(kind, token, session) {
  const buf = kind === 'wrp'
    ? await wrappedCards.renderWrappedPage(session.data, session.page)
    : await badgeCards.renderBadgePage(session.data, session.page);
  const name = `${kind === 'wrp' ? 'wrapped' : 'badges'}-${session.page + 1}.png`;
  return {
    content: '',
    embeds: [],
    files: [new AttachmentBuilder(buf, { name })],
    components: [buttonsRow(kind, token, session.page, totalOf(session))],
  };
}

// إنشاء جلسة + payload الصفحة الأولى (أو صفحة بداية) للرد على الأمر
async function start(kind, ownerId, data, startPage = 0) {
  const token = createSession(kind, ownerId, data);
  const session = sessions.get(token);
  session.page = clamp(session, startPage);
  return payloadFor(kind, token, session);
}

async function onButton(i) {
  const [kind, token, action] = String(i.customId || '').split(':');
  const session = sessions.get(token);
  if (!session || session.kind !== kind || session.expires < Date.now()) {
    sessions.delete(token);
    return i.reply({ embeds: [err('الكروت دي انتهت صلاحيتها — شغّل الأمر تاني.')], flags: EPH });
  }
  if (String(i.user.id) !== session.ownerId) {
    return i.reply({ embeds: [err('الكروت دي خاصة بصاحب الأمر بس.')], flags: EPH });
  }
  session.expires = Date.now() + TTL_MS;
  if (action === 'share') {
    await i.deferReply({ flags: EPH });
    try {
      const d = session.data;
      const r = d.recap || {};
      const buf = await wrappedCards.renderWrappedPage(d, 0);
      await i.channel.send({
        content: `🎁 **ملخص ${d.year} — ${d.username} | ${d.year} Wrapped**\n`
          + `${wrapped.titleFor(r)}\n`
          + `💬 ${r.messages?.toLocaleString?.('en-US') ?? r.messages} رسالة · `
          + `🎙️ ${wrapped.fmtDuration(r.voiceSeconds)} صوت · 🏆 ${r.gameWins} فوز`,
        files: [new AttachmentBuilder(buf, { name: `wrapped-${d.year}.png` })],
      });
      return i.editReply({ content: '✅ اتنشر ملخصك في الروم.' });
    } catch (e) {
      console.error('[cardPager:share]', e.message);
      return i.editReply({ embeds: [err('معرفتش أنشر الملخص هنا — اتأكد إن البوت يقدر يكتب ويرفق ملفات في الروم.')] });
    }
  }
  if (action === 'prev') session.page = clamp(session, session.page - 1);
  else if (action === 'next') session.page = clamp(session, session.page + 1);
  else return;
  await i.deferUpdate();
  try {
    return await i.editReply(await payloadFor(kind, token, session));
  } catch (e) {
    console.error('[cardPager:render]', e.message);
    return i.editReply({ content: 'حصلت مشكلة في رسم الكارت — جرّب تاني.', embeds: [], files: [], components: [] });
  }
}

module.exports = { start, onButton, _sessions: sessions, TTL_MS };
