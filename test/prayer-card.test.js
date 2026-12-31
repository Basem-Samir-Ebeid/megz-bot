// كارت مواقيت اليوم + بانر الأذان + أزرار (عرض فاذكروني بهوية MeGz)
const test = require('node:test');
const assert = require('node:assert');
const p = require('../src/prayerPlus');
const isPng = (b) => Buffer.isBuffer(b) && b.length > 1000 && b[0] === 0x89 && b[1] === 0x50;
const day = { tz: 'Africa/Cairo', t: { Fajr: '05:18', Sunrise: '06:51', Dhuhr: '11:59', Asr: '14:47', Maghrib: '17:05', Isha: '18:28' },
  date: { hijri: { day: '22', month: { ar: 'رجب' }, year: '1448' }, gregorian: { day: '31', month: { en: 'December' }, year: '2026' } } };
const schedule = { city: 'Cairo', country: 'Egypt' };

test('fmt12/nextPrayer/placeLabel', () => {
  assert.equal(p._t.fmt12('05:18'), '٥:١٨ ص');
  assert.equal(p._t.fmt12('17:05'), '٥:٠٥ م');
  assert.equal(p._t.fmt12('12:00'), '١٢:٠٠ م');
  assert.equal(p._t.nextPrayer('Dhuhr'), 'Asr');
  assert.equal(p._t.nextPrayer('Isha'), 'Fajr');
  assert.equal(p._t.placeLabel(schedule), 'القاهرة - مصر');
  assert.match(p._t.hijriLabel(day), /رجب/);
});

test('epochInTz: 15:00 Cairo = 13:00Z', () => {
  const ts = p._t.epochInTz('Africa/Cairo', '15:00', 0, new Date('2026-12-31T10:00:00Z'));
  assert.equal(new Date(ts * 1000).toISOString(), '2026-12-31T13:00:00.000Z');
  const ts2 = p._t.epochInTz('Africa/Cairo', '05:18', 1, new Date('2026-12-31T16:28:00Z'));
  assert.equal(new Date(ts2 * 1000).toISOString(), '2027-01-01T03:18:00.000Z');
});

test('day card + banner render PNG (Egypt flag + 6 times)', () => {
  assert.ok(isPng(p.renderDayCard({ schedule, day })));
  assert.ok(isPng(p.renderDayCard({ schedule: { city: 'Riyadh', country: 'Saudi Arabia' }, day })));
  assert.ok(isPng(p.renderAdhanBanner({ schedule, prayer: 'Dhuhr' })));
});

test('adhanMessage: card+banner embeds, next-prayer relative ts, 3 buttons', () => {
  const m = p.adhanMessage({ schedule, prayer: 'Dhuhr', day, now: new Date('2026-12-31T09:59:00Z') });
  assert.equal(m.embeds.length, 2);
  assert.equal(m.files.length, 2);
  assert.match(m.embeds[0].data.title, /مواقيت الصلاة في القاهرة - مصر اليوم/);
  assert.match(m.embeds[1].data.description, /حان الآن موعد أذان الظهر بتوقيت القاهرة - مصر/);
  assert.match(m.embeds[1].data.description, /وقت الصلاة التالية \*\*العصر\*\* بعد: <t:\d+:R>/);
  assert.deepEqual(m.components[0].components.map((c) => c.data.label),
    ['أذكار وأدعية', 'معلومات عن صلاة الظهر', 'مشاركة']);
  assert.deepEqual(m.components[0].components.map((c) => c.data.custom_id),
    ['pry:adhkar:Dhuhr', 'pry:info:Dhuhr', 'pry:share:Dhuhr']);
  const night = p.adhanMessage({ schedule, prayer: 'Isha', day, now: new Date('2026-12-31T16:28:00Z') });
  assert.match(night.embeds[1].data.description, /الصلاة التالية \*\*الفجر\*\*/);
});

test('buttons handler registered + info content for all prayers', () => {
  const { buttons } = require('../src/buttons');
  assert.equal(typeof buttons.pry, 'function');
  for (const k of p._t.ORDER) assert.ok(p._t.PRAYER_INFO[k].length > 40, k);
});
