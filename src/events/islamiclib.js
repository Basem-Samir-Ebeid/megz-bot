// متعامل تفاعلات المكتبة الإسلامية (بادئة il:) — نفس نمط events/khatma.js: مستمع InteractionCreate مستقل.
const { Events } = require('discord.js');
const ui = require('../islamicLibUi');
const core = require('../islamicLibCore');
const { err, EPH } = require('../utils');

const dead = (i) => i.reply({ embeds: [err('الجلسة دي انتهت — شغّل الأمر من جديد.')], flags: EPH });

module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    if (!i.guild || typeof i.customId !== 'string' || !i.customId.startsWith('il:')) return;
    try {
      // ===== السبحة =====
      if (i.isButton() && i.customId.startsWith('il:ts:')) {
        const act = i.customId.split(':')[2];
        let st = await ui.tasbeehState(i.user.id);
        if (act === 'tap') {
          const r = core.applyTap({ count: st.count, total: Number(st.total), cycles: st.cycles }, st.target);
          const db = require('../db');
          await db.q('UPDATE islamic_tasbeeh SET count=$2,total=$3,cycles=$4,updated_at=NOW() WHERE user_id=$1', [i.user.id, r.state.count, r.state.total, r.state.cycles]);
          st = { ...st, ...r.state };
          return i.update(ui.tasbeehPayload(st, r.completedCycle ? '🎉 أكملت دورة كاملة — تقبّل الله!' : undefined));
        }
        if (act === 'target') {
          const db = require('../db');
          const nt = st.target === 33 ? 100 : 33;
          await db.q('UPDATE islamic_tasbeeh SET target=$2,count=0 WHERE user_id=$1', [i.user.id, nt]);
          return i.update(ui.tasbeehPayload({ ...st, target: nt, count: 0 }));
        }
        if (act === 'reset') {
          const db = require('../db');
          await db.q('UPDATE islamic_tasbeeh SET count=0 WHERE user_id=$1', [i.user.id]);
          return i.update(ui.tasbeehPayload({ ...st, count: 0 }));
        }
        return;
      }
      if (i.isStringSelectMenu() && i.customId === 'il:ts:dhikr') {
        const db = require('../db');
        const st = await ui.tasbeehState(i.user.id);
        await db.q('UPDATE islamic_tasbeeh SET dhikr=$2,count=0 WHERE user_id=$1', [i.user.id, i.values[0]]);
        return i.update(ui.tasbeehPayload({ ...st, dhikr: i.values[0], count: 0 }));
      }

      // ===== مهام اليوم =====
      if (i.isButton() && i.customId.startsWith('il:task:')) {
        const st = await ui.toggleTask(i.user.id, i.customId.split(':')[2]);
        return i.update(ui.tasksPayload(st));
      }

      // ===== أسماء الله الحسنى (الصفحة في الـ customId — من غير جلسة) =====
      if (i.isButton() && i.customId.startsWith('il:asma:')) {
        const [, , act, p] = i.customId.split(':');
        return i.update(ui.asmaPayload(Number(p) + (act === 'next' ? 1 : -1)));
      }

      // ===== تصفح الأذكار/الأدعية =====
      if ((i.isButton() || i.isStringSelectMenu()) && i.customId.startsWith('il:br:')) {
        const parts = i.customId.split(':');
        const s = ui.sessions.getSession(parts[3], i.user.id);
        if (!s) return dead(i);
        const act = parts[2];
        if (i.isStringSelectMenu()) { s.cat = Number(i.values[0]); s.page = 0; }
        else if (act === 'next') s.page += 1;
        else if (act === 'prev') s.page -= 1;
        else if (act === 'cats') { s.cat = null; }
        else if (act === 'catnext') s.catPage = (s.catPage || 0) + 1;
        else if (act === 'catprev') s.catPage = Math.max(0, (s.catPage || 0) - 1);
        return i.update(ui.browsePayload(s));
      }

      // ===== نتائج بحث الحديث =====
      if (i.isButton() && i.customId.startsWith('il:hd:')) {
        const parts = i.customId.split(':');
        const s = ui.sessions.getSession(parts[3], i.user.id);
        if (!s) return dead(i);
        s.page = Math.min(Math.max(0, (s.page || 0) + (parts[2] === 'next' ? 1 : -1)), s.results.length - 1);
        return i.update(ui.hadithPayload(s));
      }

      // ===== الزكاة (مودال) =====
      if (i.isModalSubmit() && i.customId === 'il:zakat:submit') {
        const amount = Number(i.fields.getTextInputValue('amount'));
        const debts = Number(i.fields.getTextInputValue('debts') || 0);
        const gold = Number(i.fields.getTextInputValue('gold') || 0);
        if (!(amount > 0)) return i.reply({ embeds: [err('اكتب مبلغ صحيح أكبر من صفر.')], flags: EPH });
        const nisab = gold > 0 ? core.nisabFromGoldPrice(gold) : await ui.guildNisab(i.guild.id);
        return i.reply({ embeds: [ui.zakatResultEmbed(amount, debts, nisab)], flags: EPH });
      }
    } catch (e) {
      console.error('[islamiclib]', e.message);
      if (!i.replied && !i.deferred) return i.reply({ embeds: [err('حصل خطأ — جرّب تاني.')], flags: EPH }).catch(() => {});
    }
  },
};
