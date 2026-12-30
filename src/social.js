// 💘 أوامر اجتماعية مصرية (Loritta-style): ship/توافق بنتيجة ثابتة لنفس الثنائي
// (هاش من الـ IDs بترتيب مستقل) + كابشنات ميمز مصرية كاحتياطي لو مصدر الصور وقع.

function hashPair(a, b, salt = '') {
  const [x, y] = [String(a), String(b)].sort();
  const s = `${salt}:${x}:${y}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}

const SHIP_VERDICTS = [
  [90, 'ده مش حب، ده قدر مكتوب 💍🔥'], [75, 'كيمياء مولّعة، ربنا يخليكم لبعض 😍'],
  [60, 'فيه شرارة واضحة، كمّلوا كلام 👀'], [45, 'ممكن يمشي لو حد فيكم اتنازل شوية 😅'],
  [30, 'صداقة أحسن، بلاش نبوّظها 🤝'], [15, 'ده هيبقى مسلسل دراما 30 حلقة 📺'],
  [0, 'مستحيل، حتى النجوم رفضت 💀'],
];

function ship(a, b) {
  if (String(a) === String(b)) return { percent: 100, verdict: 'حب الذات أهم حب 😎💯' };
  const percent = Math.floor(hashPair(a, b, 'ship') * 101);
  return { percent, verdict: SHIP_VERDICTS.find(([min]) => percent >= min)[1] };
}

function compat(a, b) {
  const cats = [['💬 الكلام والهزار', 'talk'], ['🍕 الأكل والخروجات', 'food'],
    ['🎮 اللعب والاهتمامات', 'fun'], ['😤 العصبية والغيرة', 'mood'], ['💸 الفلوس والمصاريف', 'money']];
  const rows = cats.map(([label, salt]) => ({ label, percent: Math.floor(hashPair(a, b, salt) * 101) }));
  const avg = Math.round(rows.reduce((s, r) => s + r.percent, 0) / rows.length);
  return { rows, avg };
}

const MEME_CAPTIONS = [
  'لما تقول «خمس دقايق وأنام» وتصحى تاني يوم الضهر 😴',
  'أنا: هذاكر من بدري. أنا برضه الساعة 3 الفجر: 📱',
  'لما المرتب ينزل وأنت أصلًا مديون لنفسك 💸',
  'وشك لما النت يقطع في آخر ثانية من الجيم 🎮💀',
  '«أنا مش جعان» — وبعدين أكلت نص أكل اللي جنبي 🍕',
  'لما تقول لصاحبك «أنا تحت البيت» وأنت لسه بتلبس 👟',
  'يوم الجمعة: نوم. السبت: نوم. الأحد: ليه الويك إند خلص؟ 😭',
  'لما حد يقولك «عندي خبر حلو» وانت عارف إنه هيطلب فلوس 😅',
];
const memeCaption = (rng = Math.random) => MEME_CAPTIONS[Math.floor(rng() * MEME_CAPTIONS.length)];

module.exports = { hashPair, ship, compat, memeCaption, MEME_CAPTIONS };
