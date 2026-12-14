const dns = require('dns').promises;
const net = require('net');
const { ChannelType, PermissionsBitField } = require('discord.js');
const db = require('../db');

// قوالب السيرفرات + بروفايل البوت لكل سيرفر (أوامر داشبورد عبر bot_commands):
// - template_apply: دمج فقط — إنشاء الرتب/التصنيفات/الرومات الناقصة، من غير حذف أو
//   تعديل أي حاجة موجودة، ونسخة احتياطية من البنية في جدول backups قبل البدء.
// - bot_profile_apply: PATCH /guilds/{id}/members/@me (nick/avatar/banner/bio) —
//   الصور بتوصل روابط https وبنحوّلها data URI لأن ديسكورد مبيقبلش رابط مباشر.
// في الحالتين لازم منفّذ الأمر يكون Administrator أو مالك السيرفر (تحقق حي هنا،
// لأن جلسة الداشبورد بتميّز «مدير» بس مش «أدمن»).

const F = PermissionsBitField.Flags;
const SAFE_PERMS = new Set([
  'ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AddReactions', 'EmbedLinks',
  'AttachFiles', 'Connect', 'Speak', 'Stream', 'UseVAD', 'ChangeNickname',
  'ManageMessages', 'ModerateMembers', 'KickMembers', 'MoveMembers', 'MentionEveryone',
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

async function audit(guildId, cmd, service, action) {
  await db.q(
    'INSERT INTO audit_log(guild_id,user_id,user_name,service,action) VALUES($1,$2,$3,$4,$5)',
    [guildId, cmd.created_by || null, cmd.created_by_name || null, service, action],
  ).catch(() => {});
}

async function applyTemplate(client, cmd) {
  const p = cmd.payload || {};
  const guild = client.guilds.cache.get(cmd.guild_id);
  if (!guild) throw new Error('البوت مش في السيرفر ده');
  await requireAdmin(guild, cmd.created_by);
  const me = guild.members.me;
  if (!me?.permissions.has([F.ManageChannels, F.ManageRoles])) {
    throw new Error('البوت محتاج صلاحيتي Manage Channels وManage Roles');
  }
  const rolesIn = Array.isArray(p.roles) ? p.roles.slice(0, 25) : [];
  const catsIn = Array.isArray(p.categories) ? p.categories.slice(0, 20) : [];
  if (!catsIn.length) throw new Error('القالب فاضي');

  await guild.channels.fetch();
  await guild.roles.fetch();

  // نسخة أمان من البنية الحالية قبل أي إنشاء (نفس جدول النسخ الاحتياطية بتاع الداشبورد)
  const snapshot = {
    guild: { id: guild.id, name: guild.name },
    roles: [...guild.roles.cache.values()].map((r) => ({ id: r.id, name: r.name, color: r.color, position: r.position })),
    channels: [...guild.channels.cache.values()].map((c) => ({ id: c.id, name: c.name, type: c.type, parentId: c.parentId })),
    template: p.template || null, createdAt: new Date().toISOString(),
  };
  await db.q("INSERT INTO backups(guild_id,kind,data) VALUES($1,'template',$2)",
    [guild.id, JSON.stringify(snapshot)]).catch((e) => {
    throw new Error(`معرفتش آخد نسخة الأمان قبل التطبيق: ${e.message}`);
  });

  const reason = `M̷e̷G̷z̷ template: ${String(p.title || p.template || '').slice(0, 80)}`;
  const made = { roles: 0, categories: 0, channels: 0 };
  const skipped = { roles: 0, channels: 0 };
  const failed = [];

  // الرتب الأول (رومات الإدارة محتاجة رتب الإدارة في الـoverwrites)
  const staffRoleIds = [];
  for (const r of rolesIn) {
    const name = String(r?.name || '').slice(0, 100);
    if (!name) continue;
    let role = guild.roles.cache.find((x) => norm(x.name) === norm(name));
    if (role) skipped.roles += 1;
    else {
      const perms = (Array.isArray(r.perms) ? r.perms : [])
        .filter((x) => SAFE_PERMS.has(x) && F[x] !== undefined).map((x) => F[x]);
      try {
        role = await guild.roles.create({
          name, color: Number(r.color) || 0, hoist: !!r.hoist,
          permissions: perms, reason,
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

  for (const cat of catsIn) {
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
    for (const ch of (Array.isArray(cat.channels) ? cat.channels.slice(0, 30) : [])) {
      const [rawName, rawType, opts] = Array.isArray(ch) ? ch : [ch, 't', null];
      const name = String(rawName || '').slice(0, 100);
      if (!name) continue;
      const type = rawType === 'v' ? ChannelType.GuildVoice : ChannelType.GuildText;
      // موجود بنفس الاسم والنوع في أي حتة في السيرفر = منلمسوش (دمج حقيقي)
      if (guild.channels.cache.some((c) => c.type === type && norm(c.name) === norm(name))) {
        skipped.channels += 1;
        continue;
      }
      try {
        await guild.channels.create({
          name, type, parent: parent.id, reason,
          topic: type === ChannelType.GuildText && opts?.topic ? String(opts.topic).slice(0, 1024) : undefined,
          permissionOverwrites: overwritesFor(opts?.mode),
        });
        made.channels += 1;
      } catch (e) { failed.push(`روم ${name}: ${e.message}`); }
    }
  }

  await db.q(
    `INSERT INTO template_uses(template_key, uses) VALUES($1,1)
     ON CONFLICT (template_key) DO UPDATE SET uses = template_uses.uses + 1, updated_at = NOW()`,
    [String(p.template || '')]).catch(() => {});
  await audit(guild.id, cmd, 'templates',
    `تطبيق قالب «${p.title || p.template}»: +${made.channels} روم، +${made.categories} تصنيف، +${made.roles} رتبة`);
  let out = `اتطبّق بالدمج ✅ أنشأت ${made.channels} روم و${made.categories} تصنيف و${made.roles} رتبة، `
    + `وسيبت ${skipped.channels} روم و${skipped.roles} رتبة موجودين زي ما هما. نسخة أمان من البنية اتحفظت قبل البدء.`;
  if (failed.length) out += ` فشل جزئي (${failed.length}): ${failed.slice(0, 3).join('؛ ')}`;
  return out.slice(0, 900);
}

// --- بروفايل البوت لكل سيرفر ---

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v.startsWith('fe80') || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('::ffff:127.');
}

// تنزيل صورة برابط https مع حماية SSRF: فحص DNS ورفض العناوين الخاصة،
// من غير إعادة توجيه لعناوين داخلية، وحد حجم 8MB ونوع صورة بس.
async function fetchImageDataUri(url) {
  let u = new URL(url);
  for (let hop = 0; hop < 4; hop += 1) {
    if (u.protocol !== 'https:') throw new Error('رابط الصورة لازم https');
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new Error('رابط صورة غير مسموح');
    }
    const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
      throw new Error('رابط صورة غير مسموح (عنوان داخلي)');
    }
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (!loc) throw new Error('رابط الصورة بيحوّل لمكان مجهول');
      u = new URL(loc, u);
      continue;
    }
    if (!r.ok) throw new Error(`معرفتش أنزّل الصورة (HTTP ${r.status})`);
    const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type)) {
      throw new Error('الرابط مش صورة PNG/JPG/GIF/WebP');
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 8 * 1024 * 1024) throw new Error('حجم الصورة لازم يكون أقل من 8MB');
    return `data:${type};base64,${buf.toString('base64')}`;
  }
  throw new Error('رابط الصورة بيحوّل كتير');
}

async function applyBotProfile(client, cmd) {
  const p = cmd.payload || {};
  const guild = client.guilds.cache.get(cmd.guild_id);
  if (!guild) throw new Error('البوت مش في السيرفر ده');
  await requireAdmin(guild, cmd.created_by);
  const body = {};
  const applied = [];
  if ('nick' in p) {
    const nick = String(p.nick || '').trim().slice(0, 32);
    if (nick && !guild.members.me?.permissions.has(F.ChangeNickname)) {
      throw new Error('البوت محتاج صلاحية Change Nickname عشان يغيّر اسمه في السيرفر');
    }
    body.nick = nick || null;
    applied.push(nick ? 'الاسم' : 'مسح الاسم');
  }
  if ('bio' in p) {
    body.bio = String(p.bio || '').trim().slice(0, 190) || null;
    applied.push(body.bio ? 'البايو' : 'مسح البايو');
  }
  if ('avatar_url' in p) {
    body.avatar = p.avatar_url ? await fetchImageDataUri(String(p.avatar_url)) : null;
    applied.push(body.avatar ? 'الصورة' : 'مسح الصورة');
  }
  if ('banner_url' in p) {
    body.banner = p.banner_url ? await fetchImageDataUri(String(p.banner_url)) : null;
    applied.push(body.banner ? 'الغلاف' : 'مسح الغلاف');
  }
  if (!applied.length) throw new Error('مفيش حاجة تتطبّق');
  // discord.js GuildMember.edit مبيغطيش avatar/banner/bio — REST مباشرة على @me
  try {
    await client.rest.patch(`/guilds/${guild.id}/members/@me`, {
      body, reason: 'M̷e̷G̷z̷ per-guild bot profile',
    });
  } catch (e) {
    throw new Error(`ديسكورد رفض التطبيق: ${String(e.message || e).slice(0, 200)}`
      + ' (ممكن يكون حد مرات تغيير الصورة — جرّب بعد شوية)');
  }
  await audit(guild.id, cmd, 'bot_profile', `تحديث بروفايل البوت: ${applied.join('، ')}`);
  return `اتطبّق بروفايل البوت في السيرفر ده ✅ (${applied.join('، ')})`;
}

function init(client, register) {
  register('template_apply', applyTemplate);
  register('bot_profile_apply', applyBotProfile);
}

module.exports = { init };
