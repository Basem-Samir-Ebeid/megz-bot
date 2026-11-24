// بيبعت الأخطاء المهمة لروم خطأ في ديسكورد عن طريق Webhook (اختياري).
// اضبط ERROR_WEBHOOK_URL في Environment Variables. من غيره الأخطاء بتتطبع في الـ console بس.
const recent = new Map();

function report(where, error) {
  const url = process.env.ERROR_WEBHOOK_URL;
  if (!url) return;
  const msg = String(error?.stack || error?.message || error).slice(0, 1500);
  const key = `${where}:${msg.slice(0, 200)}`;
  const now = Date.now();
  if ((recent.get(key) || 0) > now - 60000) return; // نفس الخطأ مرة في الدقيقة بس
  recent.set(key, now);
  if (recent.size > 100) recent.delete(recent.keys().next().value);
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'MeGz errors', content: `🚨 **${where}**\n\`\`\`\n${msg.replace(/```/g, "'''")}\n\`\`\`` }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => {});
}

module.exports = { report };
