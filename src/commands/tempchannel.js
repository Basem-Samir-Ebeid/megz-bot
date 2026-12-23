const { SlashCommandBuilder: B, InteractionContextType, PermissionFlagsBits } = require('discord.js');
const db = require('../db');
const tv = require('../tempvoice');
const cfg = require('../config');
const { embed, ok, err, EPH } = require('../utils');

const category = '🎙️ الرومات المؤقتة';
const user = (o) => o.setName('user').setDescription('العضو').setRequired(true);
const SUBS = [
  ['lock', 'قفل الروم الصوتي المؤقت بتاعك'], ['unlock', 'فتح الروم'], ['hide', 'إخفاء الروم'], ['reveal', 'إظهار الروم'],
  ['kick', 'طرد عضو من رومك', true], ['ban', 'حظر عضو من رومك', true], ['unban', 'فك حظر عضو', true],
  ['trust', 'السماح لعضو بدخول رومك', true], ['untrust', 'إلغاء السماح لعضو', true], ['transfer', 'نقل ملكية الروم', true],
  ['claim', 'استلام ملكية روم مالكه خرج'], ['delete', 'حذف رومك المؤقت'],
];
let b = new B().setName('tempchannel').setDescription('التحكم في الروم الصوتي المؤقت').setContexts(InteractionContextType.Guild);
for (const [n, d, u] of SUBS) b = b.addSubcommand((s) => (u ? s.setName(n).setDescription(d).addUserOption(user) : s.setName(n).setDescription(d)));
b = b.addSubcommand((s) => s.setName('rename').setDescription('تغيير اسم الروم').addStringOption((o) => o.setName('name').setDescription('الاسم').setRequired(true).setMaxLength(100)))
  .addSubcommand((s) => s.setName('limit').setDescription('حد الأعضاء').addIntegerOption((o) => o.setName('count').setDescription('0-99').setMinValue(0).setMaxValue(99).setRequired(true)));

// ---------- /tempvoice: بروفايل محفوظ + اللوحة المركزية (ITEM 6) ----------
const REGIONS = [
  ['automatic', 'تلقائي'], ['brazil', 'البرازيل'], ['hongkong', 'هونج كونج'], ['india', 'الهند'], ['japan', 'اليابان'],
  ['rotterdam', 'روتردام'], ['russia', 'روسيا'], ['singapore', 'سنغافورة'], ['southafrica', 'جنوب أفريقيا'],
  ['sydney', 'سيدني'], ['us-central', 'أمريكا الوسطى'], ['us-east', 'أمريكا الشرقية'], ['us-south', 'أمريكا الجنوبية'], ['us-west', 'أمريكا الغربية'],
];
const profileOpts = (s) => s
  .addStringOption((o) => o.setName('name').setDescription('قالب اسم الروم ({user} = اسمك)').setMaxLength(100))
  .addIntegerOption((o) => o.setName('limit').setDescription('حد الأعضاء 0-99').setMinValue(0).setMaxValue(99))
  .addIntegerOption((o) => o.setName('bitrate').setDescription('جودة الصوت (بت/ثانية: 8000-384000)').setMinValue(8000).setMaxValue(384000))
  .addBooleanOption((o) => o.setName('locked').setDescription('الروم يبدأ مقفول؟'))
  .addStringOption((o) => o.setName('region').setDescription('منطقة الصوت').addChoices(...REGIONS.map(([v, n]) => ({ name: n, value: v }))))
  .addStringOption((o) => o.setName('status').setDescription('نص حالة الروم').setMaxLength(500));

const tvb = new B().setName('tempvoice').setDescription('بروفايل الروم المؤقت واللوحة المركزية').setContexts(InteractionContextType.Guild)
  .addSubcommandGroup((g) => g.setName('profile').setDescription('بروفايلك المحفوظ — بيتطبق تلقائيًا على أي روم تعمله')
    .addSubcommand((s) => profileOpts(s.setName('save').setDescription('حفظ بروفايل (من الخيارات، أو من رومك الحالي لو سيبتها فاضية)')))
    .addSubcommand((s) => s.setName('load').setDescription('تطبيق بروفايلك المحفوظ على رومك الحالي'))
    .addSubcommand((s) => s.setName('show').setDescription('عرض بروفايلك المحفوظ'))
    .addSubcommand((s) => s.setName('clear').setDescription('مسح بروفايلك المحفوظ')))
  .addSubcommand((s) => s.setName('panel').setDescription('نشر اللوحة المركزية في روم اللوحة المضبوط (إدارة)'));

function profileText(p) {
  if (!p) return 'مفيش بروفايل محفوظ ليك لسه. اعمل واحد بـ `/tempvoice profile save`.';
  return [
    `📝 **الاسم:** ${p.name_template || 'افتراضي المركز'}`,
    `👥 **الحد:** ${p.limit == null ? 'افتراضي المركز' : (p.limit === 0 ? 'بدون حد' : p.limit)}`,
    `🎚️ **الجودة:** ${p.bitrate == null ? 'افتراضية' : `${p.bitrate} بت/ث`}`,
    `🔒 **يبدأ مقفول:** ${p.locked ? 'أيوه' : 'لأ'}`,
    `🌍 **المنطقة:** ${p.region || 'تلقائي'}`,
    `💬 **الحالة:** ${p.status || '—'}`,
  ].join('\n');
}

async function profileSave(i) {
  const patch = {};
  const name = i.options.getString('name'); if (name != null) patch.name_template = name;
  const limit = i.options.getInteger('limit'); if (limit != null) patch.limit = limit;
  const bitrate = i.options.getInteger('bitrate'); if (bitrate != null) patch.bitrate = bitrate;
  const locked = i.options.getBoolean('locked'); if (locked != null) patch.locked = locked;
  const region = i.options.getString('region'); if (region != null) patch.region = region === 'automatic' ? null : region;
  const status = i.options.getString('status'); if (status != null) patch.status = status;
  if (!Object.keys(patch).length) {
    // من غير خيارات: بنسحب إعدادات رومه الحالي
    const vc = i.member?.voice?.channel;
    const row = vc && (await tv.rowOf(vc.id));
    if (!row || row.owner_id !== i.user.id) return i.reply({ embeds: [err('ادخل خيارات للحفظ، أو اقف في رومك المؤقت عشان أحفظ إعداداته.')], flags: EPH });
    Object.assign(patch, tv.profileFromChannel(vc, i.member.displayName || i.user.username));
  }
  const saved = await tv.saveProfile(i.guild.id, i.user.id, patch);
  return i.reply({ embeds: [ok('اتحفظ بروفايلك — هيتطبق تلقائيًا على أي روم مؤقت تعمله.')], flags: EPH }).then(() =>
    i.followUp({ embeds: [embed(profileText(saved), '🎙️ بروفايلك')], flags: EPH }).catch(() => {}));
}

async function profileLoad(i) {
  const p = await tv.getProfile(i.guild.id, i.user.id);
  if (!p) return i.reply({ embeds: [err('مفيش بروفايل محفوظ ليك.')], flags: EPH });
  const vc = i.member?.voice?.channel;
  const row = vc && (await tv.rowOf(vc.id));
  if (!row || row.owner_id !== i.user.id) return i.reply({ embeds: [err('اقف في رومك المؤقت الأول عشان أطبّق عليه البروفايل.')], flags: EPH });
  const done = await tv.applyProfileToChannel(vc, p, i.user.id).catch((e) => { throw e; });
  return i.reply({ embeds: [ok(`اتطبّق بروفايلك على رومك${done.length ? ` (${done.join('، ')})` : ''}.`)], flags: EPH });
}

module.exports = [{
  category, data: b,
  async execute(i) {
    const sub = i.options.getSubcommand();
    const vc = i.member?.voice?.channel;
    let row = vc && (await tv.rowOf(vc.id));
    if (!row) { const r = await db.q('SELECT * FROM temp_voice WHERE guild_id=$1 AND owner_id=$2 LIMIT 1', [i.guild.id, i.user.id]); row = r.rows[0]; }
    if (!row) return i.reply({ embeds: [err('مفيش روم مؤقت ليك. ادخل روم الإنشاء الأول.')], flags: EPH });
    const channel = i.guild.channels.cache.get(row.channel_id);
    if (!channel) return i.reply({ embeds: [err('الروم اتحذف.')], flags: EPH });
    if (row.owner_id !== i.user.id && sub !== 'claim') return i.reply({ embeds: [err('للمالك بس.')], flags: EPH });
    const target = i.options.getUser('user')?.id;
    const value = i.options.getString('name') ?? i.options.getInteger('count');
    const msg = await tv.apply(sub, channel, row, i.user.id, target, value).catch((e) => `❌ ${e.message}`);
    return i.reply({ embeds: [embed(msg)], flags: EPH });
  },
}, {
  category, data: tvb,
  async execute(i) {
    const group = i.options.getSubcommandGroup(false);
    const sub = i.options.getSubcommand();
    if (group === 'profile') {
      if (sub === 'save') return profileSave(i);
      if (sub === 'load') return profileLoad(i).catch((e) => i.reply({ embeds: [err(e.message)], flags: EPH }));
      if (sub === 'show') {
        const p = await tv.getProfile(i.guild.id, i.user.id);
        return i.reply({ embeds: [embed(profileText(p), '🎙️ بروفايلك المحفوظ')], flags: EPH });
      }
      if (sub === 'clear') {
        await tv.deleteProfile(i.guild.id, i.user.id);
        return i.reply({ embeds: [ok('اتمسح بروفايلك المحفوظ.')], flags: EPH });
      }
    }
    if (sub === 'panel') {
      if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return i.reply({ embeds: [err('الأمر ده للإدارة بس (صلاحية إدارة السيرفر).')], flags: EPH });
      const c = await cfg.get(i.guild.id, 'tempvoice');
      const channelId = c.panel_channel || i.channelId;
      const sent = await tv.postPanel(i.guild, channelId);
      if (!sent) return i.reply({ embeds: [err('معرفتش أنشر اللوحة — اتأكد إن روم اللوحة مضبوط في إعدادات الرومات المؤقتة.')], flags: EPH });
      return i.reply({ embeds: [ok(`اتنشرت اللوحة المركزية في <#${channelId}>.`)], flags: EPH });
    }
    return i.reply({ embeds: [err('أمر غير معروف.')], flags: EPH });
  },
}];
