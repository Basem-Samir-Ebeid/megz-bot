// استرجاع نسخة احتياطية (JSON بنفس صيغة تصدير الأدمن / كرون النسخ):
//   node scripts/restore-backup.js <backup.json> [--dry-run]
// --dry-run بيتحقق من بنية الملف بس من غير ما يلمس قاعدة البيانات.
// الاسترجاع بيتم جوه transaction واحدة، والجداول بتتملى بترتيب آمن
// (المرجعية أولًا: الخطط والإعدادات قبل الاشتراكات والعمليات)، والصفوف
// الموجودة بنفس المفتاح الأساسي بتتخطى (ON CONFLICT DO NOTHING) — الاسترجاع
// بيكمّل الناقص ومش بيستبدل بيانات أحدث. بيرفض يشتغل من غير DATABASE_URL.
const fs = require('fs');
const path = require('path');

// ترتيب آمن: جداول مرجعية/أساسية الأول، وبعدين اللي بيعتمد عليها
const ORDER = [
  'plans', 'platform_settings', 'bot_guilds', 'dashboard_users', 'guild_settings',
  'service_config', 'service_state', 'subscriptions', 'users', 'coin_wallets',
  'coin_ledger', 'codes', 'coupons', 'payment_requests', 'bot_commands',
];
const orderOf = (name) => { const i = ORDER.indexOf(name); return i === -1 ? ORDER.length : i; };

function loadBackup(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  if (!data || typeof data !== 'object' || !data.tables || typeof data.tables !== 'object') {
    throw new Error('بنية غير صالحة: الملف لازم يكون فيه كائن "tables" (تصدير M̷e̷G̷z̷).');
  }
  for (const [name, rows] of Object.entries(data.tables)) {
    if (!Array.isArray(rows)) throw new Error(`بنية غير صالحة: الجدول ${name} مش مصفوفة صفوف.`);
    for (const r of rows) if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error(`بنية غير صالحة: صف غير صالح في ${name}.`);
  }
  return data;
}

// القيم اللي اتصدّرت بـ {__base64} (BYTEA) بترجع Buffer، والباقي زي ما هو
function revive(v) {
  if (v && typeof v === 'object' && typeof v.__base64 === 'string' && Object.keys(v).length === 1) {
    return Buffer.from(v.__base64, 'base64');
  }
  return v;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { console.error('الاستخدام: node scripts/restore-backup.js <backup.json> [--dry-run]'); process.exit(2); }
  const data = loadBackup(path.resolve(file));
  const names = Object.keys(data.tables).sort((a, b) => orderOf(a) - orderOf(b));
  console.log(`النسخة: ${data.exported_at || 'بدون تاريخ'} — ${names.length} جدول`);
  for (const n of names) console.log(`  ${n}: ${data.tables[n].length} صف`);
  if (dryRun) { console.log('✅ --dry-run: البنية سليمة، مفيش حاجة اتكتبت.'); return; }

  try { require('dotenv').config(); } catch { /* dotenv اختياري هنا */ }
  if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL مش متظبط — رفض التشغيل. حطه في البيئة أو في .env جنب البوت وشغّل من جذر المشروع.');
    process.exit(2);
  }

  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const name of names) {
      const rows = data.tables[name];
      if (!rows.length) { console.log(`  ${name}: 0 (اتخطى)`); continue; }
      // الأعمدة = اتحاد مفاتيح كل الصفوف (التصدير متجانس عادةً)
      const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
      const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
      let inserted = 0;
      for (const r of rows) {
        const present = cols.filter((c) => r[c] !== undefined);
        const vals = present.map((c) => revive(r[c]));
        const { rowCount } = await client.query(
          `INSERT INTO ${ident(name)}(${present.map(ident).join(',')}) VALUES(${present.map((_, i) => `$${i + 1}`).join(',')}) ON CONFLICT DO NOTHING`,
          vals);
        inserted += rowCount;
      }
      console.log(`  ${name}: اتكتب ${inserted} من ${rows.length} صف (الباقي موجود بالفعل)`);
    }
    await client.query('COMMIT');
    console.log('✅ الاسترجاع خلص بنجاح.');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ الاسترجاع فشل واتعمل ROLLBACK:', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
