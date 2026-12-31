// فلترة الميمز العربية بس (قرار المالك 2026-12-31): مفيش ميم إنجليزي أو بلا نص عربي واضح
// بيتنشر من البوت، مهما كان المصدر (ريديت/تليجرام/روم إعادة النشر/أمر /game meme).
// الحكم على النص المرافق (عنوان البوست أو كابشن الصورة): لازم حروف عربية واضحة
// وتكون هي الغالبة على أي حروف لاتينية في النص.

const ARABIC_SUBS = ['egyptian_memes', 'ArabMemes', 'arabfunny'];

function arabicStats(text) {
  const s = String(text || '');
  const arabic = (s.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || []).length;
  const latin = (s.match(/[A-Za-z]/g) || []).length;
  return { arabic, latin };
}

// نص عربي واضح: ٣ حروف عربية على الأقل، والعربي ٦٠٪ على الأقل من الحروف
// (بيعدي «POV: لما الشغل يخلص» وبيترفض «funny meme 😂» و«😂😂» و«lol ضحك»).
function isArabicText(text) {
  const { arabic, latin } = arabicStats(text);
  if (arabic < 3) return false;
  return arabic / (arabic + latin) >= 0.6;
}

// مرشحي ريديت: عنوان عربي واضح بس، من غير NSFW/سبويلر
function filterArabicMemes(list) {
  return (Array.isArray(list) ? list : []).filter((m) => m && !m.nsfw && !m.spoiler && isArabicText(m.title));
}

const decodeEntities = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const stripTags = (s) => decodeEntities(String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// قنوات تليجرام العامة: بنقرأ كل رسالة بصورتها وكابشنها، ومبنقبلش غير اللي كابشنها عربي واضح.
// الصور المموّهة (حساسة غالبًا) بتتخطى زي ما كانت.
function parseTelegramArabic(html, channel) {
  const out = [];
  const blocks = String(html || '').split('tgme_widget_message_wrap').slice(1);
  for (const block of blocks) {
    const photo = /<a class="tgme_widget_message_photo_wrap([^"]*)" href="(https:\/\/t\.me\/[A-Za-z0-9_]+\/\d+)" style="[^"]*?background-image:url\('([^']+)'\)/.exec(block);
    if (!photo || /blured/.test(photo[1])) continue;
    const textM = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(block);
    const title = textM ? stripTags(textM[1]) : '';
    if (!isArabicText(title)) continue;
    out.push({ title, url: photo[3].replace(/&amp;/g, '&'), postLink: photo[2], channel });
  }
  return out;
}

module.exports = { ARABIC_SUBS, arabicStats, isArabicText, filterArabicMemes, parseTelegramArabic };
