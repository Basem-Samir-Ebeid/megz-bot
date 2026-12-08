// /playlist بيضل أمر مستقل زي ما كان (مش فرع جوه /music):
// هو أصلًا أمر مبني بفروع (create/add/play...) وحجمه لوحده ~2400 حرف،
// ودخوله جوه /music كان هيعدّي حد ديسكورد 8000 حرف لحمولة الأمر الواحد.
// تعريفه الأصلي في groups/music_b.js زي ما هو من غير أي تغيير.
module.exports = require('./groups/music_b').filter((c) => c.data.name === 'playlist');
