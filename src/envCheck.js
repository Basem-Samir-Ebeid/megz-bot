// فحص إعدادات الإقلاع: متغيرات مطلوبة لكل دور + تحذيرات اختيارية.
// الرسائل بتسمّي المتغيرات الناقصة بس — عمرها ما تطبع أي قيمة سرية.
const { IDS } = require('./botRole');

const REQUIRED_ALL = ['DISCORD_TOKEN', 'DATABASE_URL'];
// اختياري حسب الدور: غيابه بيوقف خدمة واحدة برسالة واضحة، مش الإقلاع كله.
const OPTIONAL_BY_ROLE = {
  main: ['DASHBOARD_URL', 'ERROR_WEBHOOK_URL', 'RIOT_API_KEY', 'STEAM_API_KEY', 'REDDIT_CLIENT_ID', 'REDDIT_CLIENT_SECRET'],
  music: ['ERROR_WEBHOOK_URL'],
  quran: ['ERROR_WEBHOOK_URL'],
  voice: ['ERROR_WEBHOOK_URL'],
};

function validateEnv(env = process.env, identity = {}) {
  const missing = REQUIRED_ALL.filter((k) => !String(env[k] || '').trim());
  const warnings = [];
  const botId = String(env.BOT_ID || '').trim().toLowerCase();
  if (botId && !IDS.includes(botId)) warnings.push(`BOT_ID غير معروف (${botId}) — هيتعامل كـ main. القيم: ${IDS.join(' | ')}`);
  const role = identity.role || 'main';
  for (const k of OPTIONAL_BY_ROLE[role] || []) {
    if (!String(env[k] || '').trim()) warnings.push(`${k} مش مضبوط (اختياري — الخدمة المرتبطة بيه هترد برسالة إعداد بدل ما تشتغل)`);
  }
  if (env.DATABASE_URL && !/^postgres(ql)?:\/\//.test(String(env.DATABASE_URL).trim())) {
    warnings.push('DATABASE_URL مش بيبدأ بـ postgres:// أو postgresql:// — راجع الرابط من Supabase');
  }
  return { ok: missing.length === 0, missing, warnings };
}

function formatEnvFailure(result, identity = {}) {
  const name = identity.name || 'MeGz';
  return [
    `❌ [${name}] إعدادات ناقصة — البوت مش هيبدأ / Missing required env vars: ${result.missing.join(', ')}`,
    'حطّهم في ملف .env بتاع البوت ده (كل بوت عيلة له .env لوحده بنفس DATABASE_URL وتوكنه هو)، وبعدين اعمل restart.',
    'القيم نفسها عمرها ما بتتطبع في اللوج. / Values are never logged.',
    'البوت هيخرج بعد 60 ثانية عشان الـ watchdog ما يدخلش في crash-loop سريع — صلّح .env الأول.',
  ].join('\n');
}

module.exports = { validateEnv, formatEnvFailure, REQUIRED_ALL, OPTIONAL_BY_ROLE };
