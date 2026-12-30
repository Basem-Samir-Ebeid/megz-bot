// ============================================================
// تجميع الأوامر في أمر واحد بفروع (Subcommands)
// ------------------------------------------------------------
// ليه؟ ديسكورد سقفه 100 أمر سلاش لكل بوت، وإحنا عدّينا السقف فالنشر
// وقف خالص. الحل: مجموعات كبيرة (موسيقى/إشراف/اقتصاد/معلومات) بقت
// أمر واحد بفروع: /music play بدل /play — من غير ما نخسر أي سلوك:
//   • كل أمر قديم بيتحوّل لفرع بنفس الاسم والخيارات والوصف والهاندلر.
//   • الأمر اللي كان عنده فروع أصلًا (playlist/bank/autopurge...)
//     بيتحوّل لمجموعة فروع (Subcommand Group): /music playlist create.
//   • صلاحية Discord الافتراضية القديمة (default_member_permissions)
//     بتتفرض هنا وقت التنفيذ لأن الفروع مبتدعمهاش رسميًا.
//   • resolve(i) بيرجّع العنصر الأصلي عشان بقية الأنظمة (التفعيل حسب
//     الفئة، الكولداون، تعطيل الأوامر من الداشبورد، إحصائيات الاستخدام)
//     تفضل شايفة الأمر باسمه وفئته القدام زي ما هما.
// ============================================================
'use strict';

const {
  SlashCommandBuilder,
  SlashCommandSubcommandBuilder,
  SlashCommandSubcommandGroupBuilder,
  SlashCommandStringOption,
  SlashCommandIntegerOption,
  SlashCommandBooleanOption,
  SlashCommandUserOption,
  SlashCommandChannelOption,
  SlashCommandRoleOption,
  SlashCommandNumberOption,
} = require('discord.js');
const { err, EPH } = require('./utils');

// أسماء الصلاحيات بالعربي + الإنجليزي عشان رسالة الرفض تبقى واضحة لأي حد
const PERM_LABELS = {
  Administrator: 'المسؤول (Administrator)', ManageGuild: 'إدارة السيرفر (Manage Server)',
  ManageRoles: 'إدارة الرتب (Manage Roles)', ManageChannels: 'إدارة الرومات (Manage Channels)',
  ManageMessages: 'إدارة الرسائل (Manage Messages)', KickMembers: 'طرد الأعضاء (Kick Members)',
  BanMembers: 'حظر الأعضاء (Ban Members)', ModerateMembers: 'إشراف الأعضاء (Timeout Members)',
  ManageNicknames: 'إدارة الألقاب (Manage Nicknames)', ManageEmojisAndStickers: 'إدارة الإيموجي (Manage Expressions)',
  ManageWebhooks: 'إدارة الويب هوك (Manage Webhooks)', ManageEvents: 'إدارة الفعاليات (Manage Events)',
  ViewAuditLog: 'عرض سجل التدقيق (View Audit Log)', MuteMembers: 'كتم الأعضاء (Mute Members)',
  DeafenMembers: 'إصمات الأعضاء (Deafen Members)', MoveMembers: 'نقل الأعضاء (Move Members)',
  MentionEveryone: 'منشن الكل (Mention Everyone)', ManageThreads: 'إدارة الثريدات (Manage Threads)',
};

// ---------- تحويل خيار ورقي (من JSON أمر قديم) لـ builder ----------
function leafOption(o) {
  let b;
  switch (o.type) {
    case 3: b = new SlashCommandStringOption(); break;
    case 4: b = new SlashCommandIntegerOption(); break;
    case 5: b = new SlashCommandBooleanOption(); break;
    case 6: b = new SlashCommandUserOption(); break;
    case 7: b = new SlashCommandChannelOption(); break;
    case 8: b = new SlashCommandRoleOption(); break;
    case 10: b = new SlashCommandNumberOption(); break;
    default: throw new Error(`نوع خيار مش مدعوم في التجميع: ${o.type} (${o.name})`);
  }
  b.setName(o.name).setDescription(o.description).setRequired(!!o.required);
  if (o.name_localizations) b.setNameLocalizations(o.name_localizations);
  if (o.description_localizations) b.setDescriptionLocalizations(o.description_localizations);
  if (o.type === 3 || o.type === 4) {
    if (o.autocomplete) b.setAutocomplete(true);
    if (Array.isArray(o.choices) && o.choices.length) {
      b.addChoices(...o.choices.map((c) => {
        const ch = { name: c.name, value: c.value };
        if (c.name_localizations) ch.name_localizations = c.name_localizations;
        return ch;
      }));
    }
  }
  if (o.type === 3) {
    if (o.min_length != null) b.setMinLength(o.min_length);
    if (o.max_length != null) b.setMaxLength(o.max_length);
  }
  if (o.type === 4 || o.type === 10) {
    if (o.min_value != null) b.setMinValue(o.min_value);
    if (o.max_value != null) b.setMaxValue(o.max_value);
  }
  if (o.type === 7 && Array.isArray(o.channel_types) && o.channel_types.length) {
    b.addChannelTypes(...o.channel_types);
  }
  return b;
}

function addLeaf(sub, o) {
  const b = leafOption(o);
  switch (o.type) {
    case 3: sub.addStringOption(b); break;
    case 4: sub.addIntegerOption(b); break;
    case 5: sub.addBooleanOption(b); break;
    case 6: sub.addUserOption(b); break;
    case 7: sub.addChannelOption(b); break;
    case 8: sub.addRoleOption(b); break;
    case 10: sub.addNumberOption(b); break;
  }
}

// بيبني فرع (subcommand) من JSON خيار type-1 أو من JSON أمر كامل
function subcommandFrom(json) {
  const s = new SlashCommandSubcommandBuilder().setName(json.name).setDescription(json.description);
  if (json.name_localizations) s.setNameLocalizations(json.name_localizations);
  if (json.description_localizations) s.setDescriptionLocalizations(json.description_localizations);
  for (const o of json.options || []) addLeaf(s, o);
  return s;
}

// ---------- بناء أمر مجمّع من عناصر الأوامر القديمة ----------
// items: عناصر الأوامر الأصلية زي ما هي ({data, execute, category, cooldown})
// extraGroups: {اسم_مجموعة: {description, members:[أسماء أوامر]}} — ديسكورد سقفه
// 25 خيار للأمر الواحد، فلو الفروع عدّت السقف بنعشّش شوية أوامر ورقية تحت
// مجموعة اصطناعية (زي edit/dj في /music). الأمر الأصلي بيبقى هو «الاسم القديم»
// في resolve عشان الإحصائيات والصلاحيات والتعطيل يفضلوا باسمه الأصلي.
// بيرجع عنصر أمر واحد: {grouped:true, data, execute, resolve, listing, subcommands}
function makeGroup({ name, description, items, extraGroups = {} }) {
  const builder = new SlashCommandBuilder().setName(name).setDescription(description);
  const subs = new Map(); // اسم الفرع/المجموعة -> {kind:'leaf'|'group'|'synthetic', ...}
  const synthOf = new Map(); // اسم أمر قديم -> اسم مجموعته الاصطناعية
  for (const [gName, g] of Object.entries(extraGroups)) for (const m of g.members) synthOf.set(m, gName);
  const synthChildren = new Map(); // اسم المجموعة الاصطناعية -> Map(اسم الفرع -> {item, perms})

  // السياقات: لو كل الأوامر القديمة مقصورة على السيرفر، المجموعة كمان
  const ctxSets = items.map((it) => it.data.toJSON().contexts || null);
  if (ctxSets.every((c) => Array.isArray(c) && c.length === 1 && c[0] === 0)) {
    builder.setContexts(0); // InteractionContextType.Guild
  }

  for (const item of items) {
    const j = item.data.toJSON();
    const perms = j.default_member_permissions != null ? String(j.default_member_permissions) : null;
    const opts = j.options || [];
    const hasSubs = opts.some((o) => o.type === 1 || o.type === 2);
    if (hasSubs) {
      // أمر كان عنده فروع: بيبقى مجموعة فروع جوه الأمر المجمّع
      const g = new SlashCommandSubcommandGroupBuilder().setName(j.name).setDescription(j.description);
      if (j.name_localizations) g.setNameLocalizations(j.name_localizations);
      if (j.description_localizations) g.setDescriptionLocalizations(j.description_localizations);
      const children = new Map();
      for (const o of opts) {
        if (o.type !== 1) throw new Error(`${j.name}: خيار type ${o.type} جنب فروع — مش مدعوم`);
        g.addSubcommand(subcommandFrom(o));
        children.set(o.name, { item, perms });
      }
      builder.addSubcommandGroup(g);
      subs.set(j.name, { kind: 'group', item, perms, children });
    } else if (synthOf.has(j.name)) {
      if (!synthChildren.has(synthOf.get(j.name))) synthChildren.set(synthOf.get(j.name), new Map());
      synthChildren.get(synthOf.get(j.name)).set(j.name, { item, perms, json: j });
    } else {
      builder.addSubcommand(subcommandFrom(j));
      subs.set(j.name, { kind: 'leaf', item, perms });
    }
  }
  // المجموعات الاصطناعية بتتضاف في الآخر
  for (const [gName, children] of synthChildren) {
    const g = new SlashCommandSubcommandGroupBuilder().setName(gName).setDescription(extraGroups[gName].description);
    for (const child of children.values()) g.addSubcommand(subcommandFrom(child.json));
    builder.addSubcommandGroup(g);
    subs.set(gName, { kind: 'synthetic', children });
  }

  const group = {
    grouped: true,
    category: items.find((it) => it.category)?.category,
    data: builder,
    subcommands: subs,

    // بيحل التفاعل للعنصر الأصلي: {item, oldName, path, perms} أو null
    resolve(i) {
      let groupName = null; let subName = null;
      try { groupName = i.options.getSubcommandGroup(false); } catch { /* */ }
      try { subName = i.options.getSubcommand(false); } catch { /* */ }
      if (!subName) return null;
      if (groupName) {
        const g = subs.get(groupName);
        const child = g && (g.kind === 'group' || g.kind === 'synthetic') ? g.children.get(subName) : null;
        if (!child) return null;
        // مجموعة اصطناعية: الأمر الأصلي هو الفرع نفسه. مجموعة حقيقية: الأمر الأصلي هو المجموعة
        if (g.kind === 'synthetic') return { item: child.item, oldName: subName, path: `${groupName} ${subName}`, perms: child.perms };
        return { item: child.item, oldName: groupName, path: `${groupName} ${subName}`, perms: child.perms };
      }
      const s = subs.get(subName);
      if (!s || s.kind !== 'leaf') return null;
      return { item: s.item, oldName: subName, path: subName, perms: s.perms };
    },

    async execute(i) {
      const r = group.resolve(i);
      if (!r) return i.reply({ embeds: [err('الفرع ده مش موجود.')], flags: EPH }).catch(() => {});
      // فرض صلاحية Discord الافتراضية بتاعة الأمر الأصلي (الفروع مبتدعمهاش)
      if (r.perms && i.guild && i.memberPermissions && !i.memberPermissions.has(BigInt(r.perms))) {
        const missing = typeof i.memberPermissions.missing === 'function' ? i.memberPermissions.missing(BigInt(r.perms)).map((n) => PERM_LABELS[n] || n) : [];
        return i.reply({ embeds: [err(missing.length ? `الأمر ده محتاج صلاحية: ${missing.join('، ')}.` : 'الأمر ده محتاج صلاحية إدارية مش معاك.')], flags: EPH }).catch(() => {});
      }
      return r.item.execute(i);
    },

    // قايمة المسارات للهيلب: [{path:'music play', category}, ...]
    listing() {
      const out = [];
      for (const item of items) {
        const j = item.data.toJSON();
        const opts = j.options || [];
        if (opts.some((o) => o.type === 1 || o.type === 2)) {
          for (const o of opts) if (o.type === 1) out.push({ path: `${name} ${j.name} ${o.name}`, category: item.category });
        } else if (synthOf.has(j.name)) {
          out.push({ path: `${name} ${synthOf.get(j.name)} ${j.name}`, category: item.category });
        } else {
          out.push({ path: `${name} ${j.name}`, category: item.category });
        }
      }
      return out;
    },
  };
  return group;
}

module.exports = { makeGroup };
