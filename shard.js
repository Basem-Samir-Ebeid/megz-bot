// تشغيل بالشاردات (اختياري ومقفول افتراضيًا). المطلوب بس لما البوت يقرّب من 2500 سيرفر.
// العادي: node index.js (زي دلوقتي). بالشاردات: SHARDING=1 node index.js أو node shard.js
// (ولازم تستبدل src/heartbeat.js بنسخة sharding/heartbeat.sharded.js).
require('dotenv').config();
const path = require('path');
const { ShardingManager } = require('discord.js');
if (!process.env.DISCORD_TOKEN) { console.error('DISCORD_TOKEN missing'); process.exit(1); }
// العمليات الفرعية (الشاردات) بتشغّل index.js نفسه: بنشيل SHARDING من البيئة قبل الـ spawn
// عشان الشارد ميفوّضش نفسه لـ ShardingManager تاني (تكرار لا نهائي)، وبيكمل إقلاع عادي.
delete process.env.SHARDING;
const total = process.env.SHARD_COUNT && process.env.SHARD_COUNT !== 'auto' ? Number(process.env.SHARD_COUNT) : 'auto';
const m = new ShardingManager(path.join(__dirname, 'index.js'), { token: process.env.DISCORD_TOKEN, totalShards: total, respawn: true });
m.on('shardCreate', (s) => { console.log(`[shard ${s.id}] launched`); s.on('death', () => console.error(`[shard ${s.id}] died, respawning`)); });
m.spawn({ timeout: 120000 }).catch((e) => { console.error('[shards]', e); process.exit(1); });
