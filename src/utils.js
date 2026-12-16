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

// اسم مضمون الظهور لأي عضو: المنشن <@id> لوحده بيظهر رقم عند اللي مش شايف العضو،
// فبنعرض اسم العرض كنص جنب المنشن، ولو العضو خرج نجيب اسم حسابه، وآخر fallback رقم المعرف.
const escMd = (t) => String(t || '').replace(/([\\`*_~|])/g, '\\$1').slice(0, 64);
async function memberLabel(guild, userId) {
  const id = String(userId);
  let name = null;
  const member = guild?.members?.cache?.get(id) || await guild?.members?.fetch?.(id).catch(() => null);
  if (member) name = member.displayName || member.user?.globalName || member.user?.username;
  if (!name && guild?.client?.users) {
    const user = guild.client.users.cache?.get(id) || await guild.client.users.fetch(id).catch(() => null);
    if (user) name = user.globalName || user.username;
  }
  return name ? `**${escMd(name)}** (<@${id}>)` : `<@${id}>`;
}
async function memberLabels(guild, ids) {
  const out = new Map();
  await Promise.all([...new Set(ids.map(String))].map(async (id) => out.set(id, await memberLabel(guild, id))));
  return out;
}

module.exports = { COLOR, EPH, embed, ok, err, parseDuration, fmtMs, memberLabel, memberLabels };
