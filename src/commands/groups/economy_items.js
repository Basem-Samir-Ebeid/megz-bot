const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const db = require('../../db');
const cfg = require('../../config');
const { embed, ok, err, EPH, fmtMs } = require('../../utils');
const rt = require('../../rankThemes');

// نظام الشارات (src/badgeSystem.js) — تحميل كسول محروس عشان غيابه ميوقعش أمر الرانك
function badgeSystem() { try { return require('../../badgeSystem'); } catch { return null; } }
const badgeIcon = (b) => (b && (b.icon || b.emoji)) || '🏅';
const badgeName = (b, key) => (b && (b.nameAr || b.name)) || key;
// مفاتيح الشارات المملوكة — userBadges ممكن ترجع مفاتيح أو كائنات، بنطبّع الاتنين
async function ownedBadgeKeys(gid, uid) {
  const bs = badgeSystem();
  if (!bs || typeof bs.userBadges !== 'function') return null;
  const list = await bs.userBadges(gid, uid);
  return (Array.isArray(list) ? list : []).map((x) => String(typeof x === 'string' ? x : (x && (x.key || x.badge_key || x.id)) || '').toLowerCase()).filter(Boolean);
}
// مفتاح الأسبوع ISO بتوقيت القاهرة — نفس حساب src/events/weeklygames.js (لقطات game_week_snap)
function weekKeyCairo(d = new Date()) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(d);
  const t = new Date(`${day}T00:00:00Z`);
  const dow = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dow + 3);
  const y = t.getUTCFullYear();
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const wk = 1 + Math.round(((t - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${y}-W${String(wk).padStart(2, '0')}`;
}
// نقاط الألعاب المكسوبة الأسبوع ده = الحالي − لقطة أول الأسبوع (0 لو مفيش لقطة/جدول)
async function weeklyGamePoints(gid, uid) {
  try {
    const { rows } = await db.q(
      `SELECT GREATEST(0, p.points - COALESCE(s.points, 0))::int AS gained FROM game_points p
       LEFT JOIN game_week_snap s ON s.guild_id=p.guild_id AND s.week=$3 AND s.user_id=p.user_id
       WHERE p.guild_id=$1 AND p.user_id=$2`, [gid, String(uid), weekKeyCairo()]);
    return rows[0]?.gained || 0;
  } catch { return 0; }
}
const LEDGER_REASON_AR = {
  daily: 'مكافأة يومية', work: 'شغل', pay_out: 'تحويل صادر', pay_in: 'تحويل وارد',
  theme_shop: 'متجر البطاقة', roleshop_buy: 'شراء رتبة', roleshop_refund: 'استرجاع رتبة',
};

const eco = '💰 الاقتصاد';
const lvl = '⭐ المستويات';
const guildOnly = (b) => b.setContexts(InteractionContextType.Guild);
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const needXp = (l) => 5 * l * l + 50 * l + 100;
async function ledger(gid, uid, delta, reason, ref, client) {
  // inside a transaction a failed insert must propagate (PG would abort the txn anyway); outside, warn only
  if (client) return client.query('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]);
  try { await db.q('INSERT INTO guild_coin_ledger(guild_id,user_id,delta,reason,ref) VALUES($1,$2,$3,$4,$5)', [gid, uid, delta, reason, ref || null]); }
  catch (e) { console.warn('[economy] ledger failed:', e.message); }
}

module.exports = [
  {
    category: eco,
    data: guildOnly(new B().setName('balance').setDescription('رصيدك أو رصيد عضو')
      .addUserOption((o) => o.setName('user').setDescription('العضو'))),
    async execute(i) {
      const u = i.options.getUser('user') || i.user;
      const row = await db.getUser(i.guild.id, u.id);
      return i.reply({ embeds: [embed(`💰 رصيد ${u}: **${Number(row.balance).toLocaleString()}** عملة`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('daily').setDescription('مكافأتك اليومية')),
    async execute(i) {
      await db.getUser(i.guild.id, i.user.id);
      const ec = await cfg.get(i.guild.id, 'economy');
      const amt = rand(ec.daily_min, Math.max(ec.daily_min, ec.daily_max));
      const r = await db.q(`UPDATE users SET balance=balance+$3, last_daily=NOW() WHERE guild_id=$1 AND user_id=$2 AND (last_daily IS NULL OR last_daily <= NOW() - INTERVAL '24 hours') RETURNING balance`, [i.guild.id, i.user.id, amt]);
      if (!r.rowCount) {
        const u = await db.getUser(i.guild.id, i.user.id);
        const wait = 864e5 - (Date.now() - (u.last_daily ? new Date(u.last_daily).getTime() : 0));
        return i.reply({ embeds: [err(`ارجع بعد ${fmtMs(Math.max(wait, 0))}`)], flags: EPH });
      }
      await ledger(i.guild.id, i.user.id, amt, 'daily', null);
      return i.reply({ embeds: [ok(`استلمت **${amt}** عملة 🎁`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('work').setDescription('اشتغل واكسب فلوس (كل ساعة)')),
    async execute(i) {
      await db.getUser(i.guild.id, i.user.id);
      const jobs = ['اشتغلت مبرمج', 'وصّلت أوردرات', 'صلّحت كام جهاز', 'صممت لوجو', 'اشتغلت في كافيه'];
      const ec = await cfg.get(i.guild.id, 'economy');
      const amt = rand(ec.work_min, Math.max(ec.work_min, ec.work_max));
      const r = await db.q(`UPDATE users SET balance=balance+$3, last_work=NOW() WHERE guild_id=$1 AND user_id=$2 AND (last_work IS NULL OR last_work <= NOW() - INTERVAL '1 hour') RETURNING balance`, [i.guild.id, i.user.id, amt]);
      if (!r.rowCount) {
        const u = await db.getUser(i.guild.id, i.user.id);
        const wait = 36e5 - (Date.now() - (u.last_work ? new Date(u.last_work).getTime() : 0));
        return i.reply({ embeds: [err(`تعبان! ارجع بعد ${fmtMs(Math.max(wait, 0))}`)], flags: EPH });
      }
      await ledger(i.guild.id, i.user.id, amt, 'work', null);
      return i.reply({ embeds: [ok(`${jobs[rand(0, jobs.length - 1)]} وكسبت **${amt}** عملة 💼`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('pay').setDescription('حوّل فلوس لعضو')
      .addUserOption((o) => o.setName('user').setDescription('العضو').setRequired(true))
      .addIntegerOption((o) => o.setName('amount').setDescription('المبلغ').setMinValue(1).setRequired(true))),
    async execute(i) {
      const to = i.options.getUser('user'), amt = i.options.getInteger('amount');
      if (to.bot || to.id === i.user.id) return i.reply({ embeds: [err('مينفعش تحوّل للعضو ده.')], flags: EPH });
      await db.getUser(i.guild.id, i.user.id);
      await db.getUser(i.guild.id, to.id);
      let paid = false;
      await db.withTransaction(async (client) => {
        const r = await client.query('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3', [i.guild.id, i.user.id, amt]);
        if (!r.rowCount) return;
        await client.query('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [i.guild.id, to.id, amt]);
        await ledger(i.guild.id, i.user.id, -amt, 'pay_out', to.id, client);
        await ledger(i.guild.id, to.id, amt, 'pay_in', i.user.id, client);
        paid = true;
      });
      if (!paid) return i.reply({ embeds: [err('رصيدك مش كفاية.')], flags: EPH });
      return i.reply({ embeds: [ok(`حوّلت **${amt}** عملة لـ ${to}`)] });
    },
  },
  {
    category: eco,
    data: guildOnly(new B().setName('gamble').setDescription('قامر بمبلغ (احتمال الكسب 45%)')
      .addIntegerOption((o) => o.setName('amount').setDescription('المبلغ').setMinValue(1).setMaxValue(100000).setRequired(true))),
    async execute(i) {
      const amt = i.options.getInteger('amount');
      await db.getUser(i.guild.id, i.user.id);
      const r = await db.q('UPDATE users SET balance=balance-$3 WHERE guild_id=$1 AND user_id=$2 AND balance>=$3',
        [i.guild.id, i.user.id, amt]);
      if (!r.rowCount) return i.reply({ embeds: [err('رصيدك مش كفاية.')], flags: EPH });
      if (Math.random() < 0.45) {
        await db.q('UPDATE users SET balance=balance+$3 WHERE guild_id=$1 AND user_id=$2', [i.guild.id, i.user.id, amt * 2]);
        return i.reply({ embeds: [ok(`كسبت! ربحت **${amt}** عملة 🎰`)] });
      }
      return i.reply({ embeds: [err(`خسرت **${amt}** عملة 😢`)] });
    },
  },
  {
    category: lvl,
    data: guildOnly(new B().setName('rank').setDescription('مستواك أو مستوى عضو (وخصّص بطاقتك)')
      .addUserOption((o) => o.setName('user').setDescription('العضو'))
      .addStringOption((o) => o.setName('preset').setDescription('بريسيت خلفية بطاقتك').addChoices(
        { name: 'بنفسجي', value: 'violet' }, { name: 'أوبسيديان ذهبي', value: 'obsidian' },
        { name: 'محيط', value: 'ocean' }, { name: 'غروب', value: 'sunset' },
        { name: 'غابة', value: 'forest' }, { name: 'وردي', value: 'rose' },
        { name: 'منتصف الليل', value: 'midnight' }, { name: 'جمر', value: 'ember' },
        { name: 'موف MeGz', value: 'megz_purple' }, { name: 'موف مداري', value: 'megz_orbital' },
        { name: 'موف متوهج', value: 'megz_glow' }, { name: 'موف عميق', value: 'megz_deep' }))
      .addStringOption((o) => o.setName('bg').setDescription('رابط صورة خلفية بطاقتك (https — اكتب none للإلغاء)').setMaxLength(500))
      .addStringOption((o) => o.setName('color').setDescription('لون بطاقتك بصيغة #RRGGBB (اكتب none للإلغاء)').setMaxLength(7))
      .addBooleanOption((o) => o.setName('reset').setDescription('ارجع لشكل بطاقة السيرفر الافتراضي'))
      .addStringOption((o) => o.setName('shop').setDescription('متجر البطاقة: الثيمات والدابل وسجل العملات').addChoices(
        { name: 'عرض المتجر', value: 'list' }, { name: 'شراء دابل XP (24 ساعة)', value: 'doublexp' },
        { name: 'سجل حركات العملات', value: 'ledger' }))
      .addStringOption((o) => o.setName('buy').setDescription('اسم ثيم من المتجر لشرائه وتفعيله (مثال: nebula)').setMaxLength(32))
      .addStringOption((o) => o.setName('badges').setDescription('شارات تعرضها على بطاقتك: مفاتيح بفواصل (لحد 6) أو none للإلغاء').setMaxLength(200))),
    async execute(i) {
      const u = i.options.getUser('user') || i.user;
      const levels = require('../../levels');
      const wantPreset = i.options.getString('preset');
      const wantBg = i.options.getString('bg');
      const wantColor = i.options.getString('color');
      const wantReset = i.options.getBoolean('reset');
      const shop = i.options.getString('shop');
      const buy = i.options.getString('buy');
      const badgesOpt = i.options.getString('badges');
      // متجر البطاقة (ثيمات/دابل/سجل/شارات) — لبطاقتك انت بس
      if (shop || buy || badgesOpt) {
        if (u.id !== i.user.id) return i.reply({ embeds: [err('المتجر والشارات لبطاقتك انت بس.')], flags: EPH });
        try {
          if (buy) {
            const r = await rt.buyTheme(i.guild, i.user.id, buy);
            return i.reply({ embeds: [ok(r.alreadyOwned
              ? `فعّلت ثيم «${r.theme.nameAr}» على بطاقتك 🎨`
              : `اشتريت وفعّلت ثيم «${r.theme.nameAr}» بـ **${r.theme.price.toLocaleString()}** عملة 🎨\nرصيدك: **${r.balance.toLocaleString()}** عملة`)], flags: EPH });
          }
          if (badgesOpt) {
            if (badgesOpt.trim().toLowerCase() === 'none') {
              await rt.setSelectedBadges(i.guild.id, i.user.id, []);
              return i.reply({ embeds: [ok('شلت الشارات من بطاقتك.')], flags: EPH });
            }
            const keys = rt.parseList(badgesOpt);
            if (!keys.length) return i.reply({ embeds: [err('اكتب مفاتيح الشارات مفصولة بفواصل، أو none للإلغاء.')], flags: EPH });
            if (keys.length > rt.MAX_SELECTED_BADGES) return i.reply({ embeds: [err(`تقدر تعرض لحد ${rt.MAX_SELECTED_BADGES} شارات بس على البطاقة.`)], flags: EPH });
            const bs = badgeSystem();
            const owned = await ownedBadgeKeys(i.guild.id, i.user.id).catch(() => null);
            if (!bs || !owned) return i.reply({ embeds: [err('نظام الشارات لسه مش متاح دلوقتي.')], flags: EPH });
            const missing = keys.filter((k) => !owned.includes(k) || (typeof bs.byKey === 'function' && !bs.byKey(k)));
            if (missing.length) return i.reply({ embeds: [err(`الشارات دي مش عندك: ${missing.map((k) => `\`${k}\``).join('، ')}`)], flags: EPH });
            await rt.setSelectedBadges(i.guild.id, i.user.id, keys);
            const shown = keys.map((k) => `${badgeIcon(bs.byKey && bs.byKey(k))} ${badgeName(bs.byKey && bs.byKey(k), k)}`).join(' · ');
            return i.reply({ embeds: [ok(`شارات بطاقتك دلوقتي: ${shown}`)], flags: EPH });
          }
          if (shop === 'doublexp') {
            const r = await rt.buyDoubleXp(i.guild.id, i.user.id);
            const until = Math.floor(new Date(r.xpBoostUntil).getTime() / 1000);
            return i.reply({ embeds: [ok(`فعّلت **دابل XP ×2** لمدة ${r.item.hours} ساعة ⚡\nبينتهي <t:${until}:R> — رصيدك: **${r.balance.toLocaleString()}** عملة`)], flags: EPH });
          }
          if (shop === 'ledger') {
            const rows = await rt.recentLedger(i.guild.id, i.user.id, 10);
            if (!rows.length) return i.reply({ embeds: [embed('لسه مفيش حركات عملات مسجلة.')], flags: EPH });
            const lines = rows.map((r) => `${r.delta >= 0 ? '🟢 +' : '🔴 '}${r.delta.toLocaleString()} — ${LEDGER_REASON_AR[r.reason] || r.reason}${r.ref && rt.themeByKey(r.ref) ? ` (${rt.themeByKey(r.ref).nameAr})` : ''} · <t:${Math.floor(new Date(r.createdAt).getTime() / 1000)}:R>`);
            return i.reply({ embeds: [embed(lines.join('\n'), '🧾 آخر حركات العملات')], flags: EPH });
          }
          // shop === 'list'
          const [prefs, me] = await Promise.all([
            rt.getPrefsExt(i.guild.id, i.user.id).catch(() => null),
            db.getUser(i.guild.id, i.user.id),
          ]);
          const owned = new Set(prefs?.ownedThemes || []);
          const isOwner = String(i.guild.ownerId) === i.user.id;
          const lines = rt.THEMES.map((t) => {
            const state = owned.has(t.key) ? '✅ مملوك' : t.rewardOnly ? '🎁 هدية Wrapped' : t.ownerOnly ? (isOwner ? '👑 حصري ليك — مجاني' : '👑 حصري لصاحب السيرفر') : `**${t.price.toLocaleString()}** عملة`;
            return `${owned.has(t.key) ? '✅' : t.rewardOnly ? '🎁' : t.ownerOnly ? '👑' : '🎨'} **${t.nameAr}** (\`${t.key}\`) — ${state}`;
          });
          const boostUntil = prefs?.xpBoostUntil && new Date(prefs.xpBoostUntil) > new Date()
            ? ` — شغال لحد <t:${Math.floor(new Date(prefs.xpBoostUntil).getTime() / 1000)}:R>` : '';
          lines.push(`⚡ **دابل XP ×2** (${rt.DOUBLE_XP.hours} ساعة) — **${rt.DOUBLE_XP.price.toLocaleString()}** عملة${boostUntil}`);
          lines.push('', `رصيدك: **${Number(me.balance).toLocaleString()}** عملة`, 'للشراء والتفعيل: خيار `buy` باسم الثيم — والدابل من خيار `shop`.');
          return i.reply({ embeds: [embed(lines.join('\n'), '🛍️ متجر بطاقة الرانك')], flags: EPH });
        } catch (e) {
          if (e.code && ['UNKNOWN_THEME', 'OWNER_ONLY', 'REWARD_ONLY', 'INSUFFICIENT'].includes(e.code)) {
            return i.reply({ embeds: [err(e.message)], flags: EPH });
          }
          console.error('[rank:shop]', e.message);
          return i.reply({ embeds: [err('حصلت مشكلة في المتجر، جرّب تاني.')], flags: EPH });
        }
      }
      if (wantPreset || wantBg || wantColor || wantReset) {
        if (u.id !== i.user.id) return i.reply({ embeds: [err('تقدر تخصّص بطاقتك انت بس.')], flags: EPH });
        if (wantReset) {
          try { await levels.clearRankPrefs(i.guild.id, i.user.id); }
          catch (e) { console.error('[rank:prefs]', e.message); return i.reply({ embeds: [err('معرفتش أحفظ تخصيص البطاقة، جرّب تاني.')], flags: EPH }); }
        }
        else {
          const patch = {};
          if (wantPreset) patch.preset = wantPreset;
          if (wantBg) {
            if (wantBg.toLowerCase() === 'none') patch.bg = '';
            else if (/^https:\/\/\S+$/.test(wantBg)) patch.bg = wantBg;
            else return i.reply({ embeds: [err('رابط الخلفية لازم يبدأ بـ https:// أو اكتب none للإلغاء.')], flags: EPH });
          }
          if (wantColor) {
            if (wantColor.toLowerCase() === 'none') patch.color = '';
            else if (/^#[0-9a-f]{6}$/i.test(wantColor)) patch.color = wantColor;
            else return i.reply({ embeds: [err('اللون لازم يكون بصيغة #RRGGBB أو اكتب none للإلغاء.')], flags: EPH });
          }
          try { await levels.setRankPrefs(i.guild.id, i.user.id, patch); }
          catch (e) { console.error('[rank:prefs]', e.message); return i.reply({ embeds: [err('معرفتش أحفظ تخصيص البطاقة، جرّب تاني.')], flags: EPH }); }
        }
      }
      const row = await db.getUser(i.guild.id, u.id);
      const need = needXp(row.level);
      const { rows } = await db.q(
        'SELECT COUNT(*)::int+1 AS r FROM users WHERE guild_id=$1 AND (level>$2 OR (level=$2 AND xp>$3))',
        [i.guild.id, row.level, row.xp]);
      const lv = await cfg.get(i.guild.id, 'levels');
      let weeklyPoints = 0;
      try {
        await i.deferReply();
        const prefs = await levels.getRankPrefs(i.guild.id, u.id).catch(() => null);
        weeklyPoints = await weeklyGamePoints(i.guild.id, u.id);
        // الشارات المختارة: أيقونات + مجموع نقاطها (نظام الشارات اختياري — غيابه مش بيوقع البطاقة)
        const selKeys = rt.parseList(prefs?.selected_badges).slice(0, rt.MAX_SELECTED_BADGES);
        const bs = selKeys.length ? badgeSystem() : null;
        const badgeIcons = bs && typeof bs.byKey === 'function'
          ? selKeys.map((k) => bs.byKey(k)).filter(Boolean).map(badgeIcon) : [];
        const badgePts = bs && typeof bs.badgePoints === 'function'
          ? Number(bs.badgePoints(selKeys)) || 0 : undefined;
        // تفضيل العضو بيكسب على إعداد السيرفر؛ bg فاضي صراحةً (none) معناه بريسيت من غير صورة
        // اختيار بريسيت شخصي من غير صورة شخصية = البريسيت يظهر (مش صورة السيرفر)
        const bg = prefs && prefs.bg_url != null ? prefs.bg_url : (prefs && prefs.preset ? '' : lv.card_bg);
        const color = prefs && prefs.color ? prefs.color : (prefs && prefs.preset ? '' : lv.card_color);
        const preset = (prefs && prefs.preset) || lv.card_preset || 'violet';
        const buf = await require('../../rankCard').rankCard({ username: u.username, avatarUrl: u.displayAvatarURL({ extension: 'png', size: 256 }), level: row.level, xp: row.xp, need, rank: rows[0].r, vlevel: row.vlevel, bg, color, preset, prestige: row.prestige || 0, coins: Number(row.balance) || 0, weeklyPoints, badges: badgeIcons, badgePoints: badgeIcons.length ? badgePts : undefined });
        return i.editReply({ files: [{ attachment: buf, name: 'rank.png' }] });
      } catch (e) {
        const filled = Math.min(10, Math.floor((row.xp / need) * 10));
        const payload = { embeds: [embed(`المستوى: **${row.level}**\nXP: **${row.xp}/${need}**\n${'🟪'.repeat(filled)}${'⬜'.repeat(10 - filled)}\nالترتيب: **#${rows[0].r}**\n🎙️ المستوى الصوتي: **${row.vlevel || 0}**\n💰 العملات: **${(Number(row.balance) || 0).toLocaleString()}** · 📅 نقاط الأسبوع: **${weeklyPoints}**`, `⭐ ${u.username}`).setThumbnail(u.displayAvatarURL())] };
        return i.deferred ? i.editReply(payload) : i.reply(payload);
      }
    },
  },
  {
    category: lvl,
    data: guildOnly(new B().setName('top').setDescription('لوحة المتصدرين')
      .addStringOption((o) => o.setName('type').setDescription('النوع').setRequired(true)
        .addChoices({ name: 'المستويات', value: 'levels' }, { name: 'العملات', value: 'coins' }, { name: 'الصوت', value: 'voice' }))),
    async execute(i) {
      const type = i.options.getString('type');
      const order = type === 'levels' ? 'level DESC, xp DESC' : type === 'voice' ? 'vlevel DESC, vxp DESC' : 'balance DESC';
      const { rows } = await db.q(`SELECT * FROM users WHERE guild_id=$1 ORDER BY ${order} LIMIT 10`, [i.guild.id]);
      if (!rows.length) return i.reply({ embeds: [embed('لسه مفيش بيانات.')], flags: EPH });
      const medals = ['🥇', '🥈', '🥉'];
      const lines = rows.map((r, n) => `${medals[n] || `**${n + 1}.**`} <@${r.user_id}> — ${type === 'levels' ? `لفل ${r.level}` : type === 'voice' ? `لفل صوتي ${r.vlevel || 0}` : `${Number(r.balance).toLocaleString()} 💰`}`);
      return i.reply({ embeds: [embed(lines.join('\n'), type === 'levels' ? '🏆 أعلى المستويات' : type === 'voice' ? '🏆 أعلى مستويات الصوت' : '🏆 أغنى الأعضاء')], allowedMentions: { parse: [] } });
    },
  },
];
