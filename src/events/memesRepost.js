// خدمة الميمز (روم إعادة النشر): أي صورة بتتنشر في روم إعادة النشر بتتدخل طابور meme_queue،
// وخدمة الميمز بتنشر أقدم صورة في الطابور في ميعاد النشر قبل ما تلجأ للمصادر الخارجية.
const { Events } = require('discord.js');
const db = require('../db');
const cfg = require('../config');
const access = require('../access');
const { isArabicText } = require('../memeArabic');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await db.q('CREATE TABLE IF NOT EXISTS meme_queue (id SERIAL PRIMARY KEY, guild_id TEXT, message_id TEXT, channel_id TEXT, image_url TEXT, author_id TEXT, queued_at TIMESTAMPTZ DEFAULT NOW(), used_at TIMESTAMPTZ, UNIQUE (guild_id, message_id))');
      await db.q('ALTER TABLE meme_queue ADD COLUMN IF NOT EXISTS caption TEXT');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const IMG_EXT = /\.(jpe?g|png|gif|webp)(\?.*)?$/i;
const IMG_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
function imageOf(msg) {
  for (const a of msg.attachments.values()) {
    const ct = String(a.contentType || '').split(';')[0].trim().toLowerCase();
    if (IMG_TYPES.includes(ct) || IMG_EXT.test(a.url || '')) return a.url;
  }
  for (const e of msg.embeds) {
    const u = (e.image && e.image.url) || (e.type === 'image' ? e.url : null);
    if (u && IMG_EXT.test(u)) return u;
  }
  return null;
}

module.exports = {
  name: Events.MessageCreate,
  async execute(msg) {
    if (!msg.guild || msg.author.bot) return;
    const c = await cfg.get(msg.guild.id, 'memes');
    if (!c.enabled || !c.repost_channel || msg.channelId !== c.repost_channel) return;
    if (!(await access.ok(msg.guild.id, 'memes').catch(() => true))) return;
    const url = imageOf(msg);
    if (!url) return;
    if (!isArabicText(msg.content)) { await msg.react('❌').catch(() => {}); return; } // ميمز عربي بس
    await init();
    const { rows } = await db.q('INSERT INTO meme_queue(guild_id,message_id,channel_id,image_url,author_id,caption) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (guild_id,message_id) DO NOTHING RETURNING 1', [msg.guild.id, msg.id, msg.channelId, url, msg.author.id, String(msg.content).slice(0, 250)]);
    if (rows.length) await msg.react('✅').catch(() => {});
  },
};
