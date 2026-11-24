const { SlashCommandBuilder: B } = require('discord.js');
const { embed } = require('../utils');

const category = '🎮 ترفيه';
const rnd = (a) => a[Math.floor(Math.random() * a.length)];

module.exports = [
  {
    category,
    data: new B().setName('8ball').setDescription('اسأل الكرة السحرية')
      .addStringOption((o) => o.setName('question').setDescription('سؤالك').setRequired(true)),
    async execute(i) {
      const a = ['أكيد ✅', 'أيوه طبعًا', 'غالبًا آه', 'مش واضح، اسأل تاني', 'مش هقولك 🤐', 'لأ', 'مستحيل ❌', 'شكله مش هيحصل'];
      return i.reply({ embeds: [embed(`**سؤالك:** ${i.options.getString('question')}\n**الإجابة:** ${rnd(a)}`, '🎱')] });
    },
  },
  {
    category,
    data: new B().setName('coinflip').setDescription('رمي عملة'),
    async execute(i) { return i.reply({ embeds: [embed(`🪙 ${rnd(['صورة', 'كتابة'])}`)] }); },
  },
  {
    category,
    data: new B().setName('dice').setDescription('رمي نرد')
      .addIntegerOption((o) => o.setName('sides').setDescription('عدد الأوجه (افتراضي 6)').setMinValue(2).setMaxValue(1000)),
    async execute(i) {
      const s = i.options.getInteger('sides') || 6;
      return i.reply({ embeds: [embed(`🎲 طلع **${1 + Math.floor(Math.random() * s)}** (من ${s})`)] });
    },
  },
  {
    category,
    data: new B().setName('rps').setDescription('حجر ورقة مقص')
      .addStringOption((o) => o.setName('choice').setDescription('اختيارك').setRequired(true)
        .addChoices({ name: 'حجر 🪨', value: 'rock' }, { name: 'ورقة 📄', value: 'paper' }, { name: 'مقص ✂️', value: 'scissors' })),
    async execute(i) {
      const names = { rock: 'حجر 🪨', paper: 'ورقة 📄', scissors: 'مقص ✂️' };
      const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
      const me = i.options.getString('choice');
      const bot = rnd(Object.keys(names));
      const res = me === bot ? 'تعادل 🤝' : beats[me] === bot ? 'كسبت 🎉' : 'خسرت 😅';
      return i.reply({ embeds: [embed(`إنت: ${names[me]}\nأنا: ${names[bot]}\n\n**${res}**`)] });
    },
  },
  {
    category,
    data: new B().setName('choose').setDescription('اختار لك من خيارات')
      .addStringOption((o) => o.setName('options').setDescription('افصل بينهم بفاصلة: بيتزا, برجر, كشري').setRequired(true)),
    async execute(i) {
      const list = i.options.getString('options').split(/[,،]/).map((x) => x.trim()).filter(Boolean);
      if (list.length < 2) return i.reply({ content: 'اكتب خيارين على الأقل مفصولين بفاصلة.', flags: 64 });
      return i.reply({ embeds: [embed(`🤔 أنا اخترت: **${rnd(list)}**`)] });
    },
  },
];
