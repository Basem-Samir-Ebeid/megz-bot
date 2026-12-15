// اختبارات محلّلات تنبيهات المنصات بفيكستشرز (من غير شبكة ولا DB ولا Discord).
// تشغيل: node --test test/alerts.test.js
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/alertsParse');
const R = require('../src/rssParse');

test('kickSlug: لينك أو اسم، ويرفض صفحات كيك العامة', () => {
  assert.strictEqual(A.kickSlug('https://kick.com/xQc'), 'xqc');
  assert.strictEqual(A.kickSlug('@Some_Streamer-1'), 'some_streamer-1');
  assert.strictEqual(A.kickSlug('https://kick.com/categories'), null);
  assert.strictEqual(A.kickSlug(''), null);
});

test('parseKickChannel: أوفلاين ولايف', () => {
  const off = A.parseKickChannel({ slug: 'xqc', followers_count: 10, user: { username: 'xQc', profile_pic: 'https://x/y.webp' }, livestream: null });
  assert.strictEqual(off.live, null);
  assert.strictEqual(off.username, 'xQc');
  const on = A.parseKickChannel({
    slug: 'xqc', user: { username: 'xQc' },
    livestream: { id: 12345, session_title: 'رانكد النهاردة', viewer_count: 999, categories: [{ name: 'Just Chatting' }], thumbnail: { src: 'https://x/t.jpg' }, created_at: '2026-12-14T10:00:00Z' },
  });
  assert.strictEqual(on.live.id, '12345');
  assert.strictEqual(on.live.category, 'Just Chatting');
  assert.strictEqual(on.live.viewers, 999);
  assert.ok(on.live.startedAt > 0);
  assert.strictEqual(A.parseKickChannel(null), null);
  assert.strictEqual(A.parseKickChannel({}), null);
});

test('redditTarget: سابريديت ومستخدم', () => {
  const sub = A.redditTarget('r/egyptian_memes');
  assert.strictEqual(sub.kind, 'sub');
  assert.ok(sub.urls[0].includes('/r/egyptian_memes/new.rss'));
  const user = A.redditTarget('https://www.reddit.com/user/spez');
  assert.strictEqual(user.kind, 'user');
  assert.ok(user.urls[0].includes('/submitted.rss'));
  assert.strictEqual(A.redditTarget('مش مصدر'), null);
});

const REDDIT_ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>egyptian_memes</title>
<entry>
<author><name>/u/ahmed</name><uri>https://www.reddit.com/user/ahmed</uri></author>
<category term="egyptian_memes" label="r/egyptian_memes"/>
<content type="html">&lt;table&gt;&lt;tr&gt;&lt;td&gt;&lt;a href="https://www.reddit.com/r/egyptian_memes/comments/abc123/title/"&gt;&lt;img src="https://preview.redd.it/xyz.jpg" /&gt;&lt;/a&gt;&lt;/td&gt;&lt;/tr&gt;&lt;/table&gt;</content>
<id>t3_abc123</id>
<link href="https://www.reddit.com/r/egyptian_memes/comments/abc123/title/" />
<published>2026-12-14T09:00:00+00:00</published>
<title>ميم جديد &amp; حلو</title>
<updated>2026-12-14T09:00:00+00:00</updated>
</entry>
</feed>`;

test('parseRedditFeed: Atom حقيقي الشكل', () => {
  const f = A.parseRedditFeed(REDDIT_ATOM);
  assert.strictEqual(f.items.length, 1);
  assert.strictEqual(f.items[0].id, 't3_abc123');
  assert.strictEqual(f.items[0].author, 'ahmed');
  assert.strictEqual(f.items[0].title, 'ميم جديد & حلو');
  assert.ok(f.items[0].link.includes('/comments/abc123/'));
  assert.ok(f.items[0].published > 0);
  assert.strictEqual(A.parseRedditFeed('<html>blocked</html>'), null);
});

test('steamAppId + parseSteamFeed', () => {
  assert.strictEqual(A.steamAppId('730'), '730');
  assert.strictEqual(A.steamAppId('https://store.steampowered.com/app/730/CounterStrike_2/'), '730');
  assert.strictEqual(A.steamAppId('cs2'), null);
  const xml = `<rss version="2.0"><channel><title>730 RSS Feed</title>
  <item><title>Update &amp; Patch</title>
  <description>&lt;img src="https://clan.akamai.steamstatic.com/x.png"&gt;&lt;br&gt;نص الخبر هنا</description>
  <link><![CDATA[https://store.steampowered.com/news/app/730/view/111]]></link>
  <pubDate>Sat, 12 Dec 2026 19:02:20 +0000</pubDate>
  <guid isPermaLink="true">https://store.steampowered.com/news/app/730/view/111</guid>
  <enclosure url="https://clan.akamai.steamstatic.com/y.png" length="0" type="image/png" /></item>
  </channel></rss>`;
  const f = A.parseSteamFeed(xml);
  assert.strictEqual(f.items.length, 1);
  assert.strictEqual(f.items[0].title, 'Update & Patch');
  assert.ok(f.items[0].description.includes('نص الخبر'));
  assert.ok(f.items[0].image.startsWith('https://'));
});

const PODCAST_RSS = `<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" version="2.0"><channel>
<title>بودكاست تجريبي</title><link>https://example.com</link>
<itunes:image href="https://example.com/cover.jpg"/>
<item><title>الحلقة الأولى</title><description>وصف الحلقة</description>
<pubDate>Sun, 13 Dec 2026 10:00:00 +0000</pubDate>
<guid isPermaLink="false">ep-1</guid>
<enclosure length="100" type="audio/mpeg" url="https://example.com/ep1.mp3"/>
<itunes:duration>1584</itunes:duration></item>
<item><title>الحلقة التانية</title><description>وصف تاني</description>
<pubDate>Sun, 14 Dec 2026 10:00:00 +0000</pubDate>
<guid isPermaLink="false">ep-2</guid>
<link>https://example.com/ep2</link>
<enclosure length="100" type="audio/mpeg" url="https://example.com/ep2.mp3"/>
<itunes:duration>1:02:03</itunes:duration>
<itunes:image href="https://example.com/ep2.jpg"/></item>
</channel></rss>`;

test('parsePodcastFeed: مدة وصورة وصوت', () => {
  const f = A.parsePodcastFeed(PODCAST_RSS);
  assert.strictEqual(f.title, 'بودكاست تجريبي');
  assert.strictEqual(f.items.length, 2);
  assert.strictEqual(f.items[0].duration, '26:24');
  assert.strictEqual(f.items[0].image, 'https://example.com/cover.jpg'); // صورة القناة بديل
  assert.strictEqual(f.items[0].link, 'https://example.com/ep1.mp3'); // مفيش link: الصوت بديل
  assert.strictEqual(f.items[1].duration, '1:02:03');
  assert.strictEqual(f.items[1].image, 'https://example.com/ep2.jpg');
  assert.strictEqual(A.fmtDuration(''), '');
  assert.strictEqual(A.fmtDuration('61'), '1:01');
});

test('renderAlert + isFresh + حدود الخطة', () => {
  const t = A.renderAlert('', 'kick', { channel: 'xQc', title: 'لايف', url: 'https://kick.com/xqc' });
  assert.ok(t.includes('xQc') && t.includes('https://kick.com/xqc'));
  const now = Date.now();
  assert.ok(A.isFresh(now - 3600e3, now, 2 * 864e5));
  assert.ok(!A.isFresh(now - 3 * 864e5, now, 2 * 864e5));
  assert.ok(A.isFresh(0, now, 2 * 864e5));
  for (const p of Object.values(A.PLATFORMS)) assert.strictEqual(p.cap, 10);
  assert.strictEqual(A.PLATFORMS.kick.pollMinutes, 5);
});

test('parsePodcastFeed: enclosure بعلامات مفردة + خلاصة فاضية صالحة', () => {
  const xml = `<rss version="2.0"><channel><title>بود</title>
  <item><title>حلقة</title><guid>ep-x</guid>
  <enclosure length='100' type='audio/mpeg' url='https://example.com/x.mp3'/></item>
  </channel></rss>`;
  const f = A.parsePodcastFeed(xml);
  assert.strictEqual(f.items[0].audio, 'https://example.com/x.mp3');
  assert.strictEqual(f.items[0].link, 'https://example.com/x.mp3');
  const empty = A.parsePodcastFeed('<rss version="2.0"><channel><title>فاضي</title></channel></rss>');
  assert.deepStrictEqual(empty.items, []); // صالحة وفاضية: مش فشل
});

test('isSafeFeedUrl: يرفض IPv6 loopback/خاص', () => {
  assert.strictEqual(R.isSafeFeedUrl('http://[::1]:8080/feed'), false);
  assert.strictEqual(R.isSafeFeedUrl('http://[fe80::1]/feed'), false);
  assert.strictEqual(R.isSafeFeedUrl('http://[fd00::1]/feed'), false);
  assert.strictEqual(R.isSafeFeedUrl('https://example.com/feed.xml'), true);
});

test('parseRedditJson: عناصر OAuth + رد غير صالح', () => {
  const f = A.parseRedditJson({ data: { children: [{ data: { id: 'a1', name: 't3_a1', title: 'منشور', permalink: '/r/x/comments/a1/t/', author: 'u1', created_utc: 1700000000, thumbnail: 'self' } }] } });
  assert.strictEqual(f.items[0].link, 'https://www.reddit.com/r/x/comments/a1/t/');
  assert.strictEqual(f.items[0].image, '');
  assert.strictEqual(A.parseRedditJson({}), null);
  assert.ok(A.redditTarget('r/PUBGMobile').oauthPath.includes('/r/PUBGMobile/new'));
});

test('parsePodcastFeed: بيقتصر على أحدث 25 حلقة', () => {
  const items = Array.from({ length: 40 }, (_, i) => `<item><title>ح${i}</title><guid>g${i}</guid></item>`).join('');
  const f = A.parsePodcastFeed(`<rss version="2.0"><channel><title>بود</title>${items}</channel></rss>`);
  assert.strictEqual(f.items.length, 25);
  assert.strictEqual(f.items[0].title, 'ح0');
});
