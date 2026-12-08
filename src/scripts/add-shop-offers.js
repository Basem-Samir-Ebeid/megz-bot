// One-time script: (1) prints the server's real roles and existing shop offers (read only),
// (2) adds 4 ready-made "perk" offers to the points shop. Skips any offer whose name already exists.
// Also adds 3 role offers (Bronze/Silver/Gold) only if the role exists by exact name, is not managed, has no admin-type permissions and is below the bot's top role. Reads DATABASE_URL and DISCORD_TOKEN from .env here (never prints them, never edits .env).
const fs = require('fs');
const path = require('path');
const GUILD_ID = '1560809762466172989';

const OFFERS = [
  { name: 'تغيير النيك نيم', description: 'غيّر اسمك في السيرفر. الإدارة بتنفذه بعد الشراء.', price: 150, stock: -1, max: 0 },
  { name: 'لون اسم مخصص', description: 'اختار لون لاسمك والإدارة بتضبطه ليك.', price: 300, stock: -1, max: 0 },
  { name: 'روم صوتي خاص', description: 'روم صوتي باسمك ليك ولأصحابك.', price: 800, stock: 5, max: 0 },
  { name: 'إعلان في روم الإعلانات', description: 'إعلان صغير عن سيرفرك أو قناتك، بعد موافقة الإدارة.', price: 250, stock: -1, max: 1 },
];

const ROLE_OFFERS = [
  { name: 'MeGz Bronze - أسبوع', role: 'MeGz • Bronze', days: 7, description: 'رتبة Bronze لمدة 7 أيام، بتتدّي أوتوماتيك.', price: 200, stock: -1, max: 0 },
  { name: 'MeGz Silver - شهر', role: 'MeGz • Silver', days: 30, description: 'رتبة Silver لمدة 30 يوم، بتتدّي أوتوماتيك.', price: 600, stock: -1, max: 0 },
  { name: 'MeGz Gold - دائمة', role: 'MeGz • Gold', days: 0, description: 'رتبة Gold دائمة، كمية محدودة.', price: 1500, stock: 20, max: 0 },
];
const RISKY = [0x8n, 0x20n, 0x10000000n, 0x10n, 0x4n, 0x2n, 0x2000n, 0x20000n, 0x10000000000n];
const risky = (r) => RISKY.some((b) => (BigInt(r.permissions || 0) & b) === b);

function env() {
  const out = {};
  for (const d of [process.cwd(), __dirname]) {
    const f = path.join(d, '.env');
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
    break;
  }
  return out;
}

(async () => {
  const e = env();
  if (!e.DATABASE_URL || !e.DISCORD_TOKEN) { console.log('ERROR: .env not found here or missing values. Run from the bot folder.'); process.exit(1); }
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: e.DATABASE_URL, ssl: e.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: e.DATABASE_SSL_INSECURE !== '1' }, max: 1 });

  // 1) roles (read only)
  const r = await fetch(`https://discord.com/api/v10/guilds/${GUILD_ID}/roles`, { headers: { Authorization: `Bot ${e.DISCORD_TOKEN}` } });
  let roles = [];
  if (r.ok) {
    roles = (await r.json()).sort((a, b) => b.position - a.position);
    console.log(`\n== Roles (${roles.length}) ==`);
    for (const x of roles) console.log(`${x.name}  |  ${x.id}${x.managed ? '  (bot role)' : ''}`);
  } else console.log('Could not read roles:', r.status);

  // 2) existing offers (read only)
  const { rows: items } = await pool.query('SELECT id,name,price,kind,role_id,duration_days,stock,max_per_user,active FROM shop_items WHERE guild_id=$1 ORDER BY sort,id', [GUILD_ID]);
  console.log(`\n== Existing offers (${items.length}) ==`);
  for (const i of items) console.log(`#${i.id} ${i.name} | ${i.price} XP | ${i.kind}${i.role_id ? ' role=' + i.role_id : ''} | days=${i.duration_days} | stock=${i.stock} | max=${i.max_per_user} | ${i.active ? 'on' : 'off'}`);

  // 3) add perk offers
  const have = new Set(items.map((i) => (i.name || '').trim()));
  let room = 25 - items.length, added = 0;
  console.log('\n== Adding perk offers ==');
  for (const o of OFFERS) {
    if (have.has(o.name)) { console.log(`skip (exists): ${o.name}`); continue; }
    if (room <= 0) { console.log(`skip (25 offer limit): ${o.name}`); continue; }
    await pool.query(
      "INSERT INTO shop_items(guild_id,name,description,price,kind,role_id,duration_days,stock,max_per_user,active) VALUES($1,$2,$3,$4,'perk',NULL,0,$5,$6,TRUE)",
      [GUILD_ID, o.name, o.description, o.price, o.stock, o.max]);
    room--; added++;
    console.log(`added: ${o.name} (${o.price} XP)`);
  }
  // 4) role offers (checked against the real roles)
  let botTop = null;
  try {
    const appId = Buffer.from(e.DISCORD_TOKEN.split('.')[0], 'base64').toString();
    const mr = await fetch(`https://discord.com/api/v10/guilds/${GUILD_ID}/members/${appId}`, { headers: { Authorization: `Bot ${e.DISCORD_TOKEN}` } });
    if (mr.ok) { const me = await mr.json(); botTop = Math.max(0, ...roles.filter((x) => (me.roles || []).includes(x.id)).map((x) => x.position)); }
  } catch { /* handled below */ }
  console.log('\n== Adding role offers ==');
  for (const o of ROLE_OFFERS) {
    if (have.has(o.name)) { console.log(`skip (exists): ${o.name}`); continue; }
    const found = roles.filter((x) => x.name === o.role);
    let why = null;
    if (found.length !== 1) why = found.length ? 'more than one role with this name' : `role "${o.role}" not found`;
    else if (found[0].managed) why = 'role is managed by an integration';
    else if (risky(found[0])) why = 'role has admin-type permissions';
    else if (botTop == null) why = 'could not read the bot role position';
    else if (found[0].position >= botTop) why = 'role is not below the bot top role (bot cannot give it)';
    else if (room <= 0) why = '25 offer limit';
    if (why) { console.log(`skip: ${o.name} -> ${why}`); continue; }
    await pool.query(
      "INSERT INTO shop_items(guild_id,name,description,price,kind,role_id,duration_days,stock,max_per_user,active) VALUES($1,$2,$3,$4,'role',$5,$6,$7,$8,TRUE)",
      [GUILD_ID, o.name, o.description, o.price, found[0].id, o.days, o.stock, o.max]);
    room--; added++;
    console.log(`added: ${o.name} (${o.price} XP, role ${o.role}, ${o.days || 'permanent'}${o.days ? ' days' : ''})`);
  }
  console.log(`\nDONE: ${added} offer(s) added.`);
  await pool.end();
})().catch((x) => { console.log('ERROR:', x.message); process.exit(1); });
