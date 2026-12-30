const test = require('node:test');
const assert = require('node:assert');
const { parseRequest } = require('../src/orchestrator');

test('music routing picks specialist', () => {
  assert.deepEqual(parseRequest('شغل أغنية عمرو دياب على روك'), { target: 'rock', kind: 'music_play', payload: { query: 'أغنية عمرو دياب' }, label: 'تشغيل «أغنية عمرو دياب»' });
  assert.equal(parseRequest('شغل اغنيه حلوه').target, 'pop');
  assert.equal(parseRequest('وقف الأغنية على جاز').kind, 'music_stop');
  assert.equal(parseRequest('تخطي الأغنية').kind, 'music_skip');
});
test('quran and voice routing', () => {
  assert.equal(parseRequest('شغل القرآن').target, 'quran');
  assert.equal(parseRequest('وقف إذاعة القرآن').kind, 'quran_stop');
  assert.equal(parseRequest('حالة حارس الصوت').kind, 'voice_status');
});
test('ordinary chat not routed', () => {
  assert.equal(parseRequest('ازيك عامل ايه'), null);
  assert.equal(parseRequest('وقف الكلام ده'), null);
});
