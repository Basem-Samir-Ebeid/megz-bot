// 🛡️ فلتر كلمات عربي ذكي (Saqr-style): بيكشف التهرب بالتشكيل والتطويل وتكرار الحروف
// والفرانكو (3=ع 7=ح 5=خ 8=ق 9=ص 6=ط) والليت سبيك (k41b) وفصل الحروف (ك ل ب / k.l.b).
// الفكرة: نحوّل الكلمة المحظورة ونص الرسالة لـ«هيكل صوتي» (skeleton) واحد:
// حروف عربية وفرانكو بيقعوا على نفس الرموز، والحروف المتحركة بتتشال من الطرفين،
// فـ«كلب» و«kalb» و«k4lb» و«كلـــب» و«كَلْب» كلهم هيكلهم klb.
// المطابقة على حدود كلمات (tokens) بس — مفيش substring واسع عشان «أكل بالهنا» متتلقطش غلط.

const DIACRITICS = /[ً-ٰٟـ​-‏‪-‮⁦-⁩]/g;
const UNIFY = { أ: 'ا', إ: 'ا', آ: 'ا', ٱ: 'ا', ة: 'ه', ى: 'ي', ؤ: 'و', ئ: 'ي', ء: '' };

function normalizeArabic(s) {
  return String(s || '').normalize('NFKC').replace(DIACRITICS, '')
    .replace(/[أإآٱةىؤئء]/g, (c) => UNIFY[c] ?? c).toLowerCase();
}

// خريطة الهيكل: عربي وفرانكو/ليت على رموز موحدة. المتحركات (a e i o u ا و ي) بتتشال.
const SKEL = {
  ب: 'b', ت: 't', ث: 's', ج: 'j', ح: '7', خ: '5', د: 'd', ذ: 'z', ر: 'r', ز: 'z',
  س: 's', ش: 'x', ص: '9', ض: 'd', ط: '6', ظ: 'z', ع: '3', غ: 'g', ف: 'f', ق: '8',
  ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h',
  // فرانكو/ليت: الأرقام اللي ليها معنى صوتي بتفضل، والباقي بيتحول لحرف
  3: '3', 7: '7', 5: '5', 8: '8', 9: '9', 6: '6',
  2: '', 4: '', 0: '', 1: 'l', '@': '', $: 's', '€': 'e',
};
const VOWELS = new Set('aeiouywا وي'.replace(' ', ''));

function skeletonToken(token, leetAlt = false) {
  let t = normalizeArabic(token);
  // ش/خ/غ/ث/ذ مكتوبة فرانكو بحرفين: sh kh gh th dh
  t = t.replace(/sh/g, 'x').replace(/kh/g, '5').replace(/gh/g, 'g').replace(/th/g, 's').replace(/dh/g, 'z').replace(/ph/g, 'f');
  let out = '';
  for (const ch of t) {
    if (VOWELS.has(ch)) continue;
    out += (leetAlt && ch === '1') ? '' : (leetAlt && ch === '3') ? '' : (leetAlt && ch === '5') ? 's' : (SKEL[ch] ?? (/[a-z]/.test(ch) ? ch : ''));
  }
  // تكرار الحروف للتهرب (كلللب / kalllb) بيتلخص لحرف واحد — من الطرفين بنفس القاعدة
  out = out.replace(/(.)\1+/g, '$1');
  // هاء/تاء مربوطة أخيرة (كلبه/حبيبه) مش جزء من الجذر
  if (out.length >= 4 && out.endsWith('h')) out = out.slice(0, -1);
  return out;
}

const tokensOf = (text) => normalizeArabic(text).split(/[^\p{L}\p{N}@$]+/u).filter(Boolean);

// هل النص فيه أي كلمة محظورة؟ بيرجع الكلمة المحظورة اللي اتلقطت أو null.
function findBanned(text, bannedList) {
  const tokens = tokensOf(text);
  if (!tokens.length) return null;
  const skels = tokens.map(skeletonToken);
  // بديل ليت: 3=e و5=s جوه كلمة لاتينية (fr33) — الفرانكو بيستخدمهم ع/خ فبنطابق أي نسخة
  const alt = tokens.map((t, idx) => (/[a-z]/.test(t) ? skeletonToken(t, true) : skels[idx]));
  // نسخة من غير «ال» التعريف/واو العطف الملزوقة (الكلب/وكلب)
  const bare = skels.map((s, idx) => {
    const t = tokens[idx];
    if (/^(ال|وال|و)/.test(t) && s.startsWith('l')) return s.slice(1);
    if (t.startsWith('و') && s.length > 2) return s;
    return s;
  });
  for (const banned of bannedList || []) {
    const bTokens = tokensOf(banned);
    if (!bTokens.length) continue;
    const bSkel = bTokens.map(skeletonToken).filter(Boolean);
    if (!bSkel.length || bSkel.join('').length < 2) continue;
    // مطابقة كلمة/عبارة على حدود tokens
    for (let i = 0; i + bSkel.length <= skels.length; i++) {
      let hit = true;
      for (let j = 0; j < bSkel.length; j++) {
        if (skels[i + j] !== bSkel[j] && bare[i + j] !== bSkel[j] && alt[i + j] !== bSkel[j]) { hit = false; break; }
      }
      if (hit) return banned;
    }
    // تقسيم/دمج النسخ الصوتي: «كس أمك» قصاد «كسمك» و«يابنالمتناكه» قصاد عبارة —
    // هيكل كلمات متتالية مجمّع = هيكل المحظورة مجمّع (مطابقة تامة، مش substring).
    const bConcat = bSkel.join('');
    if (bConcat.length >= 3) {
      for (let i = 0; i < skels.length; i++) {
        let acc = '';
        for (let j = i; j < skels.length && j < i + 4 && acc.length < bConcat.length; j++) {
          acc += bare[j] || skels[j];
          if (acc === bConcat && j - i + 1 !== bSkel.length) return banned;
        }
      }
    }
    // فصل الحروف: ك ل ب / k.l.b — tokens قصيرة متتالية هيكلها مجمّع = المحظورة
    if (bSkel.length === 1 && bSkel[0].length >= 3) {
      for (let i = 0; i < skels.length; i++) {
        let acc = '';
        for (let j = i; j < skels.length && acc.length < bSkel[0].length; j++) {
          if (tokens[j].length > 2) break;
          acc += skels[j];
          if (acc === bSkel[0]) return banned;
        }
      }
    }
  }
  return null;
}

module.exports = { normalizeArabic, skeletonToken, tokensOf, findBanned };
