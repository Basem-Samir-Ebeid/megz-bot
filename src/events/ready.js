const crypto = require('node:crypto');
const { Events, ActivityType, REST, Routes } = require('discord.js');
const db = require('../db');
const { endGiveaway } = require('../giveaway');
const { startHeartbeat } = require('../heartbeat');
const { startJobs } = require('../jobs');
const { startPaymentNotify } = require('../paymentNotify');
const botRole = require('../botRole');

// فحص محلي لحمولة الأوامر قبل النشر: بيكشف مخالفات حدود ديسكورد بدقة (أوصاف/أسماء/اختيارات/عدد الأوامر)
// بدل رسالة الـ API المبهمة «0[BASE_TYPE_MAX_LENGTH]: Must be 130 or fewer» — ودي كانت بتظهر لأن عدد
// الأوامر الكلي (135) عدّى سقف ديسكورد: 100 سلاش + 15 مستخدم + 15 رسالة = 130 أمر لكل نطاق.
// بيرجع قايمة مشاكل (فاضية = الحمولة سليمة وقابلة للنشر).
const CMD_CAPS = { 1: 100, 2: 15, 3: 15 }; // CHAT_INPUT / USER / MESSAGE لكل نطاق

// حذف الحقول الافتراضية من حمولة النشر قبل الفحص والإرسال: ديسكورد بيعتبر
// "required":false و "options":[] قيم افتراضية، ووجودهم بيضخّم حجم الأمر
// (حد 8000 حرف للأمر الواحد) من غير أي معنى — خصوصًا في الأوامر المجمّعة
// الكبيرة (/eco و /mod و /music). الحذف شكلي بس: بنية الفروع والخيارات
// والاختيارات زي ما هي، وديسكورد بيرجع نفس الكتالوج.
function stripDefaults(v) {
  if (Array.isArray(v)) return v.map(stripDefaults);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (k === 'required' && val === false) continue;
      if (k === 'options' && Array.isArray(val) && val.length === 0) continue;
      out[k] = stripDefaults(val);
    }
    return out;
  }
  return v;
}
function validateCommandBody(body) {
  const problems = [];
  const counts = { 1: 0, 2: 0, 3: 0 };
  const checkText = (label, s, max) => {
    if (typeof s === 'string' && [...s].length > max) problems.push(`${label}: ${[...s].length} حرف (الحد ${max})`);
  };
  const walkLocalizations = (label, locs) => {
    for (const [lang, v] of Object.entries(locs || {})) checkText(`${label} [${lang}]`, v, 100);
  };
  const walkOption = (cmdLabel, o) => {
    const label = `${cmdLabel}/${o.name}`;
    checkText(`${label} (اسم الخيار)`, o.name, 32);
    checkText(`${label} (الوصف)`, o.description, 100);
    walkLocalizations(`${label} (الوصف)`, o.description_localizations);
    if ((o.choices || []).length > 25) problems.push(`${label}: اختيارات أكتر من 25`);
    for (const ch of o.choices || []) {
      checkText(`${label} (اسم اختيار)`, ch.name, 100);
      if (typeof ch.value === 'string') checkText(`${label} (قيمة اختيار)`, ch.value, 100);
      walkLocalizations(`${label} (اسم اختيار)`, ch.name_localizations);
    }
    if ((o.options || []).length > 25) problems.push(`${label}: خيارات فرعية أكتر من 25`);
    for (const sub of o.options || []) walkOption(cmdLabel, sub);
  };
  for (const c of body) {
    counts[c.type || 1] = (counts[c.type || 1] || 0) + 1;
    checkText(`/${c.name} (الاسم)`, c.name, 32);
    checkText(`/${c.name} (الوصف)`, c.description, 100);
    walkLocalizations(`/${c.name} (الوصف)`, c.description_localizations);
    if ((c.options || []).length > 25) problems.push(`/${c.name}: خيارات أكتر من 25`);
    for (const o of c.options || []) walkOption(`/${c.name}`, o);
    const size = JSON.stringify(c).length;
    if (size > 8000) problems.push(`/${c.name}: حجم الأمر الكلي ${size} (الحد 8000)`);
  }
  for (const [t, cap] of Object.entries(CMD_CAPS)) {
    if ((counts[t] || 0) > cap) problems.push(`عدد أوامر النوع ${t} = ${counts[t]} (حد ديسكورد ${cap} لكل نطاق)`);
  }
  const total = body.length;
  if (total > 130) problems.push(`إجمالي الأوامر ${total} (حد ديسكورد الكلي 130 = 100 سلاش + 15 مستخدم + 15 رسالة)`);
  return problems;
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  _validateCommandBody: validateCommandBody,
  _stripDefaults: stripDefaults,
  async execute(client) {
    // المؤقّت ما يعتمدش على قاعدة البيانات (إعداداته ليها مهلة وافتراضي شغال)،
    // فلازم يبدأ قبل db.init: لو القاعدة واقعة لحظة البدء (EMAXCONNSESSION مثلًا)
    // كان execute بيقع هنا والمؤقّت ما يبدأش خالص لحد الريستارت الجاي.
    try { require('../voiceTimer').startVoiceTimer(client); } catch (e) { console.error('[voice-timer]', e.message); }
    try { await db.init(); } catch (e) { console.error('[db] init failed, continuing:', e.message); }
    console.log(`✅ M̷e̷G̷z̷ شغال كـ ${client.user.tag} | ${client.guilds.cache.size} سيرفر`);

    const isMain = botRole.me.id === 'main';
    if (isMain) require('../invites').init(client);
    startHeartbeat(client);
    if (isMain) { try { require('../familyWatch').startFamilyWatch(client); } catch (e) { console.error('[family-watch]', e.message); } }
    if (isMain) startPaymentNotify(client);
    startJobs(client);
    if (isMain) { try { require('../commands/games').startContinuous(client); } catch (e) { console.error('[contgame]', e.message); } }

    const presence = { main: '/help | M̷e̷G̷z̷', music: '🎧 موسيقى | /play', quran: '📻 إذاعة القرآن الكريم', voice: '🎙️ حارس الصوت' }[botRole.me.role];
    client.user.setPresence({ activities: [{ name: presence, type: ActivityType.Playing }], status: 'online' });

    // نشر الأوامر — بس عند تغيّرها: بنقارن هاش sha256 للبيانات بالمحفوظ في bot_meta وبنتخطى الـ REST PUT لو متطابق.
    // FORCE_COMMAND_DEPLOY=1 بيفرض إعادة النشر. بعد كل نشر ناجح بنحفظ الهاش + ميتاداتا الأوامر كاملة (الداشبورد بيقراها من bot_meta).
    try {
      const body = stripDefaults([...client.commands.values()].map((c) => c.data.toJSON()));
      const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
      await db.q('CREATE TABLE IF NOT EXISTS bot_meta (key TEXT PRIMARY KEY, value JSONB, updated_at TIMESTAMPTZ DEFAULT now())');
      let storedHash = null;
      try {
        const { rows } = await db.q('SELECT value FROM bot_meta WHERE key=$1', [`commands_hash:${botRole.me.id}`]);
        const v = rows[0]?.value;
        storedHash = typeof v === 'string' ? v : (v?.hash || null);
      } catch { storedHash = null; } // فشل القراءة مش سبب لتعطيل النشر
      const skippedCmds = client.loadReport?.commands?.skipped || [];
      if (skippedCmds.length && process.env.FORCE_COMMAND_DEPLOY !== '1') {
        // فيه ملفات أوامر اتخطّت وقت التحميل: المجموعة الحالية ناقصة، ونشرها هيستبدل
        // الكتالوج المنشور السليم بمجموعة ناقصة ويتسجل هاشها كأنه الطبيعي. بنحتفظ
        // بالكتالوج الحالي والهاش زي ما هما لحد ما الملفات تتصلّح ويتعمل restart.
        // FORCE_COMMAND_DEPLOY=1 بيفرض النشر رغم النقص (قرار مقصود من المالك).
        console.error(`❌ نشر الأوامر متوقف: ملفات أوامر اتخطّت وقت التحميل (${skippedCmds.join(', ')}) — الكتالوج المنشور الحالي بيفضل زي ما هو لحد الإصلاح والـ restart`);
      } else if (storedHash === hash && process.env.FORCE_COMMAND_DEPLOY !== '1') {
        console.log(`⏭️ الأوامر لم تتغير (hash مطابق) — تخطي النشر (${body.length} أمر)`);
      } else if (validateCommandBody(body).length) {
        // الحمولة مخالفة لحدود ديسكورد: النشر هيفشل أصلًا برسالة API مبهمة — بنطبع التشخيص الدقيق وبنتخطى
        // المحاولة (الأوامر المنشورة حاليًا بتفضل شغالة زي ما هي، والهاش مبيتحدثش فالمحاولة بتتكرر بعد الإصلاح)
        const problems = validateCommandBody(body);
        console.error(`❌ نشر الأوامر متوقف: ${problems.length} مخالفة لحدود ديسكورد — الأوامر الحالية المنشورة بتفضل شغالة، والأوامر الجديدة مش هتظهر لحد ما تتظبط:`);
        for (const p of problems.slice(0, 10)) console.error(`   • ${p}`);
        if (problems.length > 10) console.error(`   • …و${problems.length - 10} مخالفة تانية`);
      } else {
        const rest = new REST().setToken(process.env.DISCORD_TOKEN);
        const route = process.env.GUILD_ID
          ? Routes.applicationGuildCommands(client.user.id, process.env.GUILD_ID)
          : Routes.applicationCommands(client.user.id);
        await rest.put(route, { body });
        console.log(`✅ تم نشر ${body.length} أمر`);
        const meta = body.map((c) => ({
          name: c.name,
          description: c.description || '',
          options: (c.options || []).map((o) => ({ name: o.name, description: o.description || '', type: o.type, required: !!o.required })),
        }));
        await db.q("INSERT INTO bot_meta(key,value) VALUES($1,$2::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [`commands_hash:${botRole.me.id}`, JSON.stringify(hash)]);
        if (isMain) await db.q("INSERT INTO bot_meta(key,value) VALUES('commands',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [JSON.stringify(meta)]);
      }
    } catch (e) {
      console.error('❌ فشل نشر الأوامر:', e.message);
    }

    // فحص السحوبات المنتهية (الأساسي بس)
    if (!isMain) return;
    setInterval(async () => {
      try {
        const { rows } = await db.q('SELECT * FROM giveaways WHERE ended=FALSE AND ends_at<=NOW()');
        for (const g of rows) await endGiveaway(client, g);
      } catch (e) { console.error('[giveaway-loop]', e.message); }
    }, 60000); // تخفيض Neon: إنهاء السحوبات كل دقيقة بدل 15 ثانية
  },
};
