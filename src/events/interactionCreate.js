const { Events } = require('discord.js');
const { buttons, modals } = require('../buttons');
const { err, EPH } = require('../utils');
const sv = require('../services');
const access = require('../access');
const botRole = require('../botRole');
const { report } = require('../errors');
const guard = require('../interactionGuard');

const cooldowns = new Map();

// أوامر كانت فروع ورجعت مستقلة بأمر المالك (play رجع /play لوحده 2026-12-08):
// التعطيل المحفوظ من الداشبورد بمسارها أيام الدمج يفضل شغال عليها
const LEGACY_PATHS = { play: ['music play', 'music.play'], store: ['eco store', 'eco.store'] };

module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    // تأكيد فوري للأوامر البطيئة قبل أي قراءة قاعدة/جلب عضو،
    // وإلا مهلة Discord (3 ثواني) بتخلص ويطلع Unknown interaction.
    guard.makeInteractionIdempotent(i);
    if (i.isChatInputCommand?.()) {
      const flags = guard.deferFlagsFor(i);
      if (flags !== null) await i.deferReply(flags ? { flags } : undefined).catch(() => {});
    }
    const gateReply = (payload) => (i.deferred || i.replied)
      ? i.editReply({ embeds: payload.embeds, content: payload.content }).catch(() => {})
      : i.reply(payload);
    try {
      // i.member ممكن ييجي كائن خام من Discord (العضو مش في الكاش) من غير
      // .voice/.roles.cache/.permissions.has — بنجيب العضو الحقيقي مرة واحدة
      // هنا عشان كل الأوامر والأزرار تشتغل على GuildMember كامل
      // جلب العضو وقراءة إعدادات المنصة مستقلين: يمشوا بالتوازي بدل جولتين
      const platformP = i.guild ? access.platform().catch(() => null) : Promise.resolve(null);
      if (i.guild && i.member && !i.member.voice) {
        const real = await i.guild.members.fetch(i.user.id).catch(() => null);
        if (real) i.member = real;
      }
      if (i.isChatInputCommand() || i.isContextMenuCommand()) {
        const cmd = i.client.commands.get(i.commandName);
        if (!cmd) return;
        // أوامر مجمّعة (/music play): بنحل الفرع لعنصره الأصلي عشان الفئة والكولداون
        // والتعطيل من الداشبورد يفضلوا شغالين باسم الأمر القديم وفئته زي ما هما
        let eff = cmd; let effPath = null;
        if (cmd.grouped && i.isChatInputCommand()) {
          try { const r = cmd.resolve(i); if (r) { eff = r.item; effPath = r.path; } } catch { /* */ }
        }
        const effName = eff.data?.name || cmd.data.name;
        // /info family أمر تشخيص لصاحب السيرفر/الأدمن (الفحص جوه الأمر نفسه):
        // ما يعديش على بوابات قاعدة البيانات، وإلا أي رفض عابر من Supabase
        // (ضغط اتصالات) يوقّع تقرير العيلة نفسه بخطأ عام وهو premium-exempt أصلًا.
        const diagnosticFamily = cmd.data.name === 'info' && effPath === 'family';
        const allowedAlways = diagnosticFamily || sv.ALWAYS_ALLOWED.has(cmd.data.name) || sv.ALWAYS_ALLOWED.has(effName);
        // وضع الصيانة (من لوحة المالك): الأوامر بتتوقف برسالة الصيانة — ما عدا help/ping ومالك البوت
        if (i.guild && !allowedAlways) {
          const mp = await platformP;
          if (mp?.maintenance_on) {
            const bypass = String(mp.notify_user_id || '') === i.user.id
              || (await access.userOverride(i.user.id, '*').catch(() => null)) === 'allow';
            if (!bypass) return gateReply({ embeds: [err(`🛠️ ${String(mp.maintenance_msg || '').trim() || 'البوت في صيانة حاليًا، هنرجع قريب.'}`)], flags: EPH });
          }
        }

        // بوابة العيلة: Pop مجاني، Rock/Jazz بالاشتراك، Quran/Voice حسب خدمتهم
        if (i.guild && !allowedAlways && botRole.me.id !== 'main') {
          const g = await access.familyGate(botRole.me.id, i.guild.id, i.user.id, effName).catch(() => ({ ok: true }));
          if (!g.ok) {
            const url = access.dashboardUrl(i.guild.id);
            const label = access.LABELS[g.service] || g.service;
            return gateReply({ embeds: [err(g.reason === 'disabled'
              ? '⛔ الخدمة دي معطّلة مؤقتاً من إدارة المنصة، هرجع قريب.'
              : g.reason === 'service_disabled'
                ? `خدمة **${label}** متوقفة حاليًا من لوحة التحكم.`
                : `👑 **${botRole.me.name}** (${label}) متاح للمشتركين فقط في السيرفر ده. اشترك في الخدمة من الداشبورد وهيشتغل على طول.${url ? `\nللاشتراك: ${url}` : ''}`)], flags: EPH });
          }
        }
        // الاشتراك + توقف الخدمة + الأوامر المعطّلة (من الداشبورد)
        // كل أمر مربوط بخدمته (فئة أو ربط صريح في access.COMMAND_FEATURE) —
        // تدقيق 2026-12-29: 18 فئة كانت بره البوابة فتعطيل خدمتها ما كانش
        // بيوقف أمرها. الاستثناءات الموثّقة في access.PREMIUM_EXEMPT_* ومالك
        // البوت: ما يتقفلوش بالاشتراك بس، والتعطيل يفضل شغال عليهم.
        const gatePath = effPath ? `${cmd.data.name} ${effPath}` : effName;
        const gate = access.featureForCommand(effName, eff.category, gatePath, cmd.data.name);
        const feature = gate?.feature;
        if (feature && i.guild && !allowedAlways && !diagnosticFamily) { // Pop مجاني من الاشتراك بس — تعطيل الخدمة/الأمر يسري عليه
          const label = access.LABELS[feature] || feature;
          // قراءات البوابة مستقلة: تبدأ كلها دلوقتي بالتوازي، والقرارات
          // تتطبق بنفس الترتيب والرسائل تحت (kill switch ثم اشتراك ثم تعطيل)
          const stateP = access.state(i.guild.id).catch(() => ({}));
          const chanService = sv.CATEGORY_SERVICE[eff.category];
          const chanP = chanService
            ? sv.isEnabled(i.guild.id, sv.chanId(i.channel, i.channelId), chanService).catch(() => true)
            : Promise.resolve(true);
          void chanP; // تسخين كاش القنوات بالتوازي، والفحص الفعلي تحت من الكاش
          // Kill switch المنصة: الخدمة معطّلة عالميًا من إدارة المنصة (من غير أي استثناء)
          if (await access.isGloballyDisabled(feature)) {
            return gateReply({ embeds: [err('⛔ الخدمة دي معطّلة مؤقتاً من إدارة المنصة، هرجع قريب.')], flags: EPH });
          }
          const sub = i.isChatInputCommand() ? i.options.getSubcommand(false) : null;
          const advanced = access.isAdvancedCommand(effName, sub);
          const premiumExempt = gate.premiumExempt || botRole.me.id === 'pop'
            || (await access.isBotOwner(i.client, i.user.id).catch(() => false));
          if (!premiumExempt && !(await access.hasAccess(i.guild.id, feature, i.user.id, { advanced }))) {
            const url = access.dashboardUrl(i.guild.id);
            const basicNote = access.isBasicFree(feature) ? ' الأساسي من الخدمة دي مجاني (لوحة تذاكر واحدة / حماية أساسية)، والمتقدم بس للمشتركين.' : '';
            return gateReply({ embeds: [err(`👑 ${advanced ? 'الجزء المتقدم من خدمة' : 'خدمة'} **${label}** متاح للمشتركين فقط.${basicNote}${url ? `\nللاشتراك: ${url}` : ''}`)], flags: EPH });
          }
          const st = (await stateP)[feature];
          if (st?.enabled === false) return gateReply({ embeds: [err(`خدمة **${label}** متوقفة حاليًا من لوحة التحكم.`)], flags: EPH });
          const disabled = st?.disabled_commands || [];
          if (disabled.includes(cmd.data.name) || disabled.includes(effName)
            || (effPath && (disabled.includes(`${cmd.data.name} ${effPath}`) || disabled.includes(`${cmd.data.name}.${effPath.replace(/ /g, '.')}`)))
            || (LEGACY_PATHS[cmd.data.name] || []).some((p) => disabled.includes(p))) return gateReply({ embeds: [err('الأمر ده معطّل من لوحة التحكم.')], flags: EPH });
        }
        // الخدمة لازم تكون مفعّلة في الروم ده
        const service = sv.CATEGORY_SERVICE[eff.category];
        if (service && i.guild && !allowedAlways) {
          const cid = sv.chanId(i.channel, i.channelId);
          if (!(await sv.isEnabled(i.guild.id, cid, service))) {
            const where = (await sv.enabledChannels(i.guild, service)).slice(0, 5).map((c) => `<#${c.id}>`).join(' ');
            return gateReply({
              embeds: [err(`خدمة ${sv.LABEL[service]} مش متاحة في الروم ده.${where ? `\nاستخدمها في: ${where}` : ''}`)],
              flags: EPH,
            });
          }
        }
        const key = `${effName}:${i.user.id}`;
        const now = Date.now();
        if ((cooldowns.get(key) || 0) > now)
          return gateReply({ embeds: [err('استنى شوية قبل ما تستخدم الأمر تاني.')], flags: EPH });
        cooldowns.set(key, now + (eff.cooldown ?? cmd.cooldown ?? 2) * 1000);
        setTimeout(() => cooldowns.delete(key), 10000).unref();
        await cmd.execute(i);
      } else if (i.isButton() || i.isStringSelectMenu() || i.isUserSelectMenu()) {
        const handler = buttons[i.customId.split(':')[0]];
        if (handler) await handler(i);
      } else if (i.isModalSubmit()) {
        const handler = modals[i.customId.split(':')[0]];
        if (handler) await handler(i);
      }
    } catch (e) {
      if (guard.isTransientInteractionError(e)) { console.warn('[interaction] transient:', e.code || '', e.message); return; }
      console.error('[interaction]', e);
      report('interactionCreate', e);
      // تقرير العيلة: رد نصي مفهوم بدل خطأ عام لو الكارت/الرد وقع جزئيًا
      let sub = null;
      try { sub = i.options?.getSubcommand?.(false); } catch { /* */ }
      if (i.commandName === 'info' && sub === 'family') {
        const text = '⚠️ تعذّر عمل تقرير العيلة دلوقتي (غالبًا ضغط لحظي على قاعدة البيانات). جرّب تاني بعد شوية، أو شوف حالة العيلة من صفحة الحالة في الداشبورد.';
        if (i.deferred || i.replied) {
          const ok = await i.editReply({ content: text, embeds: [], files: [] }).then(() => true).catch(() => false);
          if (!ok) await i.followUp({ content: text, flags: EPH }).catch(() => {});
        } else await i.reply({ content: text, flags: EPH }).catch(() => {});
        return;
      }
      const payload = { embeds: [err('حصل خطأ غير متوقع.')], flags: EPH };
      if (i.replied || i.deferred) i.followUp(payload).catch(() => {});
      else i.reply(payload).catch(() => {});
    }
  },
};
