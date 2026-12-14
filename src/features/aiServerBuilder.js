const { ChannelType, PermissionsBitField } = require('discord.js');
const db = require('../db');

// باني السيرفر بالذكاء الاصطناعي (أمر داشبورد عبر bot_commands):
// - ai_server_apply: دمج فقط — إنشاء الرتب/التصنيفات/الرومات الناقصة من خطة
//   ولّدها Gemini في الداشبورد واتأكدت بالمعاينة، من غير حذف أو تعديل أي حاجة
//   موجودة، ونسخة أمان من البنية في جدول backups قبل البدء.
// الحدود والصلاحيات الآمنة مفروضة هنا تاني حتى لو الداشبورد بعت أكتر —
// مفيش Administrator ولا صلاحيات إدارة سيرفر/رتب/رومات في رتب مولّدة أبدًا.
// (قوالب السيرفرات ليها أمرها template_apply لو اتدمجت؛ ده مسار مستقل بيشتغل
// سواء القوالب اتدمجت أو لا، وبنفس قواعد الدمج الآمن.)

const F = PermissionsBitField.Flags;
const LIMITS = { categories: 12, channelsTotal: 60, channelsPerCat: 15, roles: 15 };
const SAFE_PERMS = new Set([
  'ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AddReactions', 'EmbedLinks',
  'AttachFiles', 'Connect', 'Speak', 'Stream', 'UseVAD', 'ChangeNickname',
  'ManageMessages', 'ModerateMembers', 'MoveMembers',
]);
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, '-');

async function requireAdmin(guild, userId) {
  if (!userId) throw new Error('الأمر من غير منفّذ معروف');
  if (guild.ownerId === String(userId)) return;
  const member = await guild.members.fetch(String(userId)).catch(() => null);
  if (!member) throw new Error('المنفّذ مش عضو في السيرفر');
  if (!member.permissions.has(F.Administrator)) {
    throw new Error('محتاج صلاحية Administrator في السيرفر (أو تكون المالك) لتنفيذ ده');
  }
}

async function applyAiPlan(client, cmd) {
  const p = cmd.payload || {};
  const guild = client.guilds.cache.get(cmd.guild_id);
  if (!guild) throw new Error('البوت مش في السيرفر ده');
  await requireAdmin(guild, cmd.created_by);
  const me = guild.members.me;
  if (!me?.permissions.has([F.ManageChannels, F.ManageRoles])) {
    throw new Error('البوت محتاج صلاحيتي Manage Channels وManage Roles');
  }
  const rolesIn = Array.isArray(p.roles) ? p.roles.slice(0, LIMITS.roles) : [];
  const catsIn = Array.isArray(p.categories) ? p.categories.slice(0, LIMITS.categories) : [];
  if (!catsIn.length) throw new Error('الخطة فاضية');

  await guild.channels.fetch();
  await guild.roles.fetch();

  // نسخة أمان من البنية الحالية قبل أي إنشاء
  const snapshot = {
    guild: { id: guild.id, name: guild.name },
    roles: [...guild.roles.cache.values()].map((r) => ({ id: r.id, name: r.name, color: r.color, position: r.position })),
    channels: [...guild.channels.cache.values()].map((c) => ({ id: c.id, name: c.name, type: c.type, parentId: c.parentId })),
    plan: String(p.title || ''), createdAt: new Date().toISOString(),
  };
  await db.q("INSERT INTO backups(guild_id,kind,data) VALUES($1,'ai_builder',$2)",
    [guild.id, JSON.stringify(snapshot)]).catch((e) => {
    throw new Error(`معرفتش آخد نسخة الأمان قبل التطبيق: ${e.message}`);
  });

  const reason = `M̷e̷G̷z̷ AI builder: ${String(p.title || '').slice(0, 80)}`;
  const made = { roles: 0, categories: 0, channels: 0 };
  const skipped = { roles: 0, channels: 0 };
  const failed = [];

  const staffRoleIds = [];
  for (const r of rolesIn) {
    const name = String(r?.name || '').slice(0, 100);
    if (!name) continue;
    let role = guild.roles.cache.find((x) => norm(x.name) === norm(name));
    if (role) skipped.roles += 1;
    else {
      const perms = (Array.isArray(r.perms) ? r.perms : [])
        .filter((x) => SAFE_PERMS.has(x) && F[x] !== undefined).map((x) => F[x]);
      const color = Number(r.color);
      try {
        role = await guild.roles.create({
          name,
          color: Number.isFinite(color) && color >= 0 && color <= 0xffffff ? color : 0,
          hoist: !!r.hoist,
          permissions: perms,
          reason,
        });
        made.roles += 1;
      } catch (e) { failed.push(`رتبة ${name}: ${e.message}`); continue; }
    }
    if (r.staff) staffRoleIds.push(role.id);
  }

  const overwritesFor = (mode) => {
    if (mode === 'staff') {
      return [
        { id: guild.roles.everyone.id, deny: [F.ViewChannel] },
        ...staffRoleIds.map((id) => ({ id, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory] })),
        { id: me.id, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory] },
      ];
    }
    if (mode === 'readonly') {
      return [
        { id: guild.roles.everyone.id, allow: [F.ViewChannel, F.ReadMessageHistory], deny: [F.SendMessages, F.AddReactions] },
        ...staffRoleIds.map((id) => ({ id, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory] })),
      ];
    }
    return undefined;
  };

  let totalCh = 0;
  for (const cat of catsIn) {
    if (totalCh >= LIMITS.channelsTotal) break;
    const catName = String(cat?.name || '').slice(0, 100);
    if (!catName) continue;
    let parent = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildCategory && norm(c.name) === norm(catName));
    if (!parent) {
      try {
        parent = await guild.channels.create({ name: catName, type: ChannelType.GuildCategory, reason });
        made.categories += 1;
      } catch (e) { failed.push(`تصنيف ${catName}: ${e.message}`); continue; }
    }
    for (const ch of (Array.isArray(cat.channels) ? cat.channels.slice(0, LIMITS.channelsPerCat) : [])) {
      if (totalCh >= LIMITS.channelsTotal) break;
      const name = String(ch?.name || '').slice(0, 100);
      if (!name) continue;
      const type = ch?.type === 'v' ? ChannelType.GuildVoice : ChannelType.GuildText;
      // موجود بنفس الاسم والنوع في أي حتة = منلمسوش (دمج حقيقي، مفيش حذف أبدًا)
      if (guild.channels.cache.some((c) => c.type === type && norm(c.name) === norm(name))) {
        skipped.channels += 1;
        continue;
      }
      try {
        await guild.channels.create({
          name, type, parent: parent.id, reason,
          topic: type === ChannelType.GuildText && ch?.topic ? String(ch.topic).slice(0, 1024) : undefined,
          permissionOverwrites: overwritesFor(ch?.mode),
        });
        made.channels += 1;
        totalCh += 1;
      } catch (e) { failed.push(`روم ${name}: ${e.message}`); }
    }
  }

  await db.q(
    'INSERT INTO audit_log(guild_id,user_id,user_name,service,action) VALUES($1,$2,$3,$4,$5)',
    [guild.id, cmd.created_by || null, cmd.created_by_name || null, 'ai_builder',
      `تطبيق خطة ذكاء اصطناعي «${String(p.title || '').slice(0, 80)}»: +${made.channels} روم، +${made.categories} تصنيف، +${made.roles} رتبة`],
  ).catch(() => {});
  let out = `اتبنى بالدمج ✅ أنشأت ${made.channels} روم و${made.categories} تصنيف و${made.roles} رتبة، `
    + `وسيبت ${skipped.channels} روم و${skipped.roles} رتبة موجودين زي ما هما. نسخة أمان من البنية اتحفظت قبل البدء.`;
  if (failed.length) out += ` فشل جزئي (${failed.length}): ${failed.slice(0, 3).join('؛ ')}`;
  return out.slice(0, 900);
}

function init(client, register) {
  register('ai_server_apply', applyAiPlan);
}

module.exports = { init };
