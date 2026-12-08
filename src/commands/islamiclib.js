// المكتبة الإسلامية عند الطلب: /islamiclib — حديث، فتوى، أذكار/أدعية بالفئات، زكاة، سبحة، مهام يومية، محتوى محلي.
// التفاعلات (أزرار/قوائم/مودال) بتتعالج في events/islamiclib.js ببادئة il:
const { SlashCommandBuilder: B, InteractionContextType } = require('discord.js');
const access = require('../access');
const cfg = require('../config');
const data = require('../islamicLibData');
const ui = require('../islamicLibUi');
const { embed, ok, err, EPH } = require('../utils');

const { LIB, BOOKS } = data;
const cut = (t, n = 3900) => (String(t).length > n ? String(t).slice(0, n) + '…' : String(t));
const bookChoices = Object.entries(BOOKS).map(([v, b]) => ({ name: b.ar, value: v }));

module.exports = [{
  category: '🕌 الإسلامي',
  data: new B().setName('islamiclib').setDescription('المكتبة الإسلامية: حديث وفتوى وأذكار وزكاة وسبحة ومهام يومية')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('hadith').setDescription('ابحث في الحديث الشريف أو هات حديث برقمه')
      .addStringOption((o) => o.setName('query').setDescription('كلمة أو عبارة للبحث (اختياري)').setMaxLength(100))
      .addIntegerOption((o) => o.setName('number').setDescription('رقم الحديث (اختياري — مع اختيار الكتاب)').setMinValue(1))
      .addStringOption((o) => o.setName('book').setDescription('الكتاب (افتراضي: البخاري ومسلم للبحث)').addChoices(...bookChoices)))
    .addSubcommand((s) => s.setName('fatwa').setDescription('أسئلة فقهية شائعة + روابط بحث الفتاوى الموثوقة')
      .addStringOption((o) => o.setName('query').setDescription('موضوع الفتوى (اختياري)').setMaxLength(100)))
    .addSubcommand((s) => s.setName('adhkar').setDescription('تصفح الأذكار مصنفة (حصن المسلم + السنة)'))
    .addSubcommand((s) => s.setName('duas').setDescription('تصفح الأدعية مصنفة حسب المناسبة'))
    .addSubcommand((s) => s.setName('zakat').setDescription('احسب زكاة مالك (نموذج تفاعلي)'))
    .addSubcommand((s) => s.setName('tasbeeh').setDescription('السبحة الإلكترونية — عدّاد محفوظ ليك'))
    .addSubcommand((s) => s.setName('tasks').setDescription('مهامك الإسلامية اليومية وسلسلة إنجازك'))
    .addSubcommand((s) => s.setName('asma').setDescription('أسماء الله الحسنى الـ99 مع معانيها'))
    .addSubcommand((s) => s.setName('ruqyah').setDescription('الرقية الشرعية من القرآن والسنة'))
    .addSubcommand((s) => s.setName('sunan').setDescription('السنن الرواتب والسنن اليومية'))
    .addSubcommand((s) => s.setName('hajj').setDescription('دليل خطوات الحج أو العمرة')
      .addStringOption((o) => o.setName('type').setDescription('حج ولا عمرة؟').setRequired(true)
        .addChoices({ name: '🕋 العمرة', value: 'umrah' }, { name: '🕋 الحج', value: 'hajj' }))),

  async execute(i) {
    if (!(await access.ok(i.guild.id, 'islamiclib', i.user.id)))
      return i.reply({ embeds: [err('خدمة المكتبة الإسلامية مش متاحة حاليًا في السيرفر ده.')], flags: EPH });
    const sub = i.options.getSubcommand();
    const c = await cfg.get(i.guild.id, 'islamiclib').catch(() => ({}));

    if (sub === 'hadith') {
      const query = i.options.getString('query');
      const number = i.options.getInteger('number');
      const book = i.options.getString('book');
      await i.deferReply({ flags: EPH });
      try {
        if (number) {
          const b = book || 'bukhari';
          const h = await data.hadithByNumber(b, number);
          if (!h) return i.editReply({ embeds: [err(`ملقتش حديث رقم ${number} في ${BOOKS[b].ar}. تأكد من الرقم والكتاب.`)] });
          return i.editReply({ embeds: [embed(cut(h.text), `📜 ${BOOKS[b].ar} — حديث رقم ${h.number}`)] });
        }
        if (query) {
          const results = await data.searchHadith(query, book ? [book] : ['bukhari', 'muslim']);
          if (!results.length) return i.editReply({ embeds: [err(`لا توجد نتائج عن «${query}» في ${book ? BOOKS[book].ar : 'البخاري ومسلم'}. جرّب كلمة أبسط أو كتاب تاني.`)] });
          const sid = ui.sessions.newSession({ userId: i.user.id, kind: 'hadith', results, page: 0 });
          const s = ui.sessions.getSession(sid, i.user.id); s.sid = sid;
          return i.editReply(ui.hadithPayload(s));
        }
        // من غير بحث ولا رقم: حديث عشوائي من البخاري
        const n = 1 + Math.floor(Math.random() * BOOKS.bukhari.max);
        const h = await data.hadithByNumber('bukhari', n);
        if (!h) return i.editReply({ embeds: [err('تعذّر جلب الحديث دلوقتي — جرّب تاني بعد شوية.')] });
        return i.editReply({ embeds: [embed(cut(h.text), `📜 حديث من ${BOOKS.bukhari.ar} — رقم ${h.number}`)] });
      } catch {
        return i.editReply({ embeds: [err('⚠️ مصدر الحديث مش بيرد دلوقتي (النت أو الخدمة). جرّب تاني بعد شوية — بقية المكتبة المحلية شغالة عادي.') ] });
      }
    }

    if (sub === 'fatwa') {
      const q = (i.options.getString('query') || '').trim();
      const faq = LIB.fatwaFaq;
      const hit = q ? faq.find((f) => f.q.includes(q) || q.split(/\s+/).some((w) => w.length > 2 && f.q.includes(w))) : null;
      const list = (hit ? [hit] : faq.slice(0, 4)).map((f) => `**❓ ${f.q}**\n${f.a}\n*${f.s}*`).join('\n\n');
      const searchLinks = q ? `\n\n🔎 **ابحث عن «${q}» في مصادر موثوقة:**\n• [الإسلام سؤال وجواب](https://islamqa.info/ar/search?query=${encodeURIComponent(q)})\n• [إسلام ويب — الفتاوى](https://www.islamweb.net/ar/fatwa/search?q=${encodeURIComponent(q)})` : '';
      const links = LIB.fatwaLinks.map((l) => `• [${l.name}](${l.url})`).join('\n');
      return i.reply({ embeds: [embed(cut(`${list}${searchLinks}\n\n📚 **مصادر الفتوى:**\n${links}\n\n⚠️ البوت بيجمع أسئلة شائعة وروابط — للفتوى الملزمة لحالتك اسأل أهل العلم أو دار الإفتاء.`), '⚖️ الفتاوى')], flags: EPH });
    }

    if (sub === 'adhkar' || sub === 'duas') {
      const sid = ui.sessions.newSession({ userId: i.user.id, kind: sub, cat: null, catPage: 0, page: 0 });
      const s = ui.sessions.getSession(sid, i.user.id); s.sid = sid;
      return i.reply({ ...ui.browsePayload(s), flags: EPH });
    }

    if (sub === 'zakat') return i.showModal(ui.zakatModal());

    if (sub === 'tasbeeh') {
      const st = await ui.tasbeehState(i.user.id);
      return i.reply({ ...ui.tasbeehPayload(st), flags: EPH });
    }

    if (sub === 'tasks') {
      const st = await ui.dailyState(i.user.id);
      return i.reply({ ...ui.tasksPayload(st), flags: EPH });
    }

    if (sub === 'asma') return i.reply({ ...ui.asmaPayload(0), flags: EPH });

    if (sub === 'ruqyah') {
      const lines = LIB.ruqyah.map((r) => `**${r.t}**\n${r.x}\n*${r.s}*`).join('\n\n');
      return i.reply({ embeds: [embed(cut(lines), '🛡️ الرقية الشرعية')], flags: EPH });
    }

    if (sub === 'sunan') {
      const txt = `**السنن الرواتب (12 ركعة):**\n${LIB.sunan.rawatib.map((x) => `• ${x}`).join('\n')}\n\n**سنن يومية:**\n${LIB.sunan.daily.map((x) => `• ${x}`).join('\n')}`;
      return i.reply({ embeds: [embed(cut(txt), '🌿 السنن النبوية')], flags: EPH });
    }

    if (sub === 'hajj') {
      const type = i.options.getString('type');
      const steps = type === 'hajj' ? LIB.hajj : LIB.umrah;
      const txt = steps.map((s) => `**${s.t}**\n${s.d}`).join('\n\n');
      return i.reply({ embeds: [embed(cut(txt), type === 'hajj' ? '🕋 دليل الحج خطوة بخطوة' : '🕋 دليل العمرة خطوة بخطوة')], flags: EPH });
    }

    return i.reply({ embeds: [err('اختيار غير معروف.')], flags: EPH });
  },
}];
