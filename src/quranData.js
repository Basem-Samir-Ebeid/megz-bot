// بيانات إذاعة القرآن: القرّاء (بث mp3quran.net — تم التحقق من روابطهم) + أسماء السور الـ114.
// رابط السورة = server + رقم السورة بـ3 خانات + .mp3 (مثال: .../r1/001.mp3)
const RECITERS = {
  alafasy: { name: 'مشاري راشد العفاسي', server: 'https://cdn.mp3quran.net/audio/mishary-alafasy/r1/' },
  abdulbasit: { name: 'عبد الباسط عبد الصمد', server: 'https://cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r3/' },
  husary: { name: 'محمود خليل الحصري', server: 'https://cdn.mp3quran.net/audio/mahmoud-husary/r1/' },
  minshawi: { name: 'محمد صديق المنشاوي', server: 'https://cdn.mp3quran.net/audio/muhammad-minshawi/r1/' },
  maher: { name: 'ماهر المعيقلي', server: 'https://cdn.mp3quran.net/audio/maher-muaiqly/r1/' },
  ghamdi: { name: 'سعد الغامدي', server: 'https://cdn.mp3quran.net/audio/saad-ghamdi/r1/' },
  faresabbad: { name: 'فارس عباد', server: 'https://cdn.mp3quran.net/audio/fares-abbad/r1/' },
  qatami: { name: 'ناصر القطامي', server: 'https://cdn.mp3quran.net/audio/nasser-qatami/r1/' },
  dosari: { name: 'ياسر الدوسري', server: 'https://cdn.mp3quran.net/audio/yasser-dosari/r1/' },
  sudais: { name: 'عبد الرحمن السديس', server: 'https://cdn.mp3quran.net/audio/abdulrahman-sudais/r1/' },
  shuraim: { name: 'سعود الشريم', server: 'https://cdn.mp3quran.net/audio/saud-shuraim/r1/' },
  ajmi: { name: 'أحمد بن علي العجمي', server: 'https://cdn.mp3quran.net/audio/ahmad-ajmi/r1/' },
  jalil: { name: 'خالد الجليل', server: 'https://cdn.mp3quran.net/audio/khalid-jalil/r1/' },
  abkar: { name: 'إدريس أبكر', server: 'https://cdn.mp3quran.net/audio/idrees-abkar/r1/' },
  sobhi: { name: 'إسلام صبحي', server: 'https://cdn.mp3quran.net/audio/islam-sobhi/r1/' },
};

const SURAHS = [
  'الفاتحة', 'البقرة', 'آل عمران', 'النساء', 'المائدة', 'الأنعام', 'الأعراف', 'الأنفال', 'التوبة', 'يونس',
  'هود', 'يوسف', 'الرعد', 'إبراهيم', 'الحجر', 'النحل', 'الإسراء', 'الكهف', 'مريم', 'طه',
  'الأنبياء', 'الحج', 'المؤمنون', 'النور', 'الفرقان', 'الشعراء', 'النمل', 'القصص', 'العنكبوت', 'الروم',
  'لقمان', 'السجدة', 'الأحزاب', 'سبأ', 'فاطر', 'يس', 'الصافات', 'ص', 'الزمر', 'غافر',
  'فصلت', 'الشورى', 'الزخرف', 'الدخان', 'الجاثية', 'الأحقاف', 'محمد', 'الفتح', 'الحجرات', 'ق',
  'الذاريات', 'الطور', 'النجم', 'القمر', 'الرحمن', 'الواقعة', 'الحديد', 'المجادلة', 'الحشر', 'الممتحنة',
  'الصف', 'الجمعة', 'المنافقون', 'التغابن', 'الطلاق', 'التحريم', 'الملك', 'القلم', 'الحاقة', 'المعارج',
  'نوح', 'الجن', 'المزمل', 'المدثر', 'القيامة', 'الإنسان', 'المرسلات', 'النبأ', 'النازعات', 'عبس',
  'التكوير', 'الانفطار', 'المطففين', 'الانشقاق', 'البروج', 'الطارق', 'الأعلى', 'الغاشية', 'الفجر', 'البلد',
  'الشمس', 'الليل', 'الضحى', 'الشرح', 'التين', 'العلق', 'القدر', 'البينة', 'الزلزلة', 'العاديات',
  'القارعة', 'التكاثر', 'العصر', 'الهمزة', 'الفيل', 'قريش', 'الماعون', 'الكوثر', 'الكافرون', 'النصر',
  'المسد', 'الإخلاص', 'الفلق', 'الناس',
];

const reciterOf = (id) => RECITERS[id] || RECITERS.alafasy;
const urlFor = (reciterId, surah) => `${reciterOf(reciterId).server}${String(surah).padStart(3, '0')}.mp3`;
const surahName = (n) => SURAHS[n - 1] || '';

module.exports = { RECITERS, SURAHS, reciterOf, urlFor, surahName };
