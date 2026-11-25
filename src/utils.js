const { EmbedBuilder, MessageFlags } = require('discord.js');

const COLOR = 0x7c5cff;
const EPH = MessageFlags.Ephemeral;

const embed = (desc, title) => {
  const e = new EmbedBuilder().setColor(COLOR);
  if (desc !== undefined && desc !== null && String(desc) !== '') e.setDescription(String(desc));
  if (title) e.setTitle(title);
  return e;
};
const ok = (d) => new EmbedBuilder().setColor(0x2ecc71).setDescription(`✅ ${d}`);
const err = (d) => new EmbedBuilder().setColor(0xe74c3c).setDescription(`❌ ${d}`);

const UNITS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };
function parseDuration(s) {
  const m = /^(\d+)\s*([smhd])$/i.exec((s || '').trim());
  return m ? Number(m[1]) * UNITS[m[2].toLowerCase()] : null;
}
function fmtMs(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return [h && `${h} ساعة`, m && `${m} دقيقة`, !h && x && `${x} ثانية`].filter(Boolean).join(' و ') || '0 ثانية';
}

module.exports = { COLOR, EPH, embed, ok, err, parseDuration, fmtMs };
