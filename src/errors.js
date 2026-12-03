// بيبعت الأخطاء المهمة لروم خطأ في ديسكورد عن طريق Webhook (اختياري).
// اضبط ERROR_WEBHOOK_URL في Environment Variables. من غيره الأخطاء بتتطبع في الـ console بس.
const recent = new Map();

function report(where, error) {
  const url = process.env.ERROR_WEBHOOK_URL;
  if (!url) return Promise.resolve();
  const msg = String(error?.stack || error?.message || error).slice(0, 1500);
  const key = `${where}:${msg.slice(0, 200)}`;
  const now = Date.now();
  if ((recent.get(key) || 0) > now - 60000) return Promise.resolve(); // نفس الخطأ مرة في الدقيقة بس
  recent.set(key, now);
  if (recent.size > 100) recent.delete(recent.keys().next().value);
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'MeGz errors', content: `🚨 **${where}**\n\`\`\`\n${msg.replace(/```/g, "'''")}\n\`\`\`` }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => {});
}

// زي report بس بيستنى الإرسال يخلص (بحد أقصى timeoutMs) — مفيد قبل الخروج من العملية زي uncaughtException.
async function reportAndWait(where, error, timeoutMs = 3000) {
  let timer;
  try {
    await Promise.race([
      report(where, error),
      new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); timer.unref?.(); }),
    ]);
  } catch { /* الإبلاغ اختياري — منوقفش الخروج عشانه */ } finally { clearTimeout(timer); }
}

module.exports = { report, reportAndWait };
