// One-time cleanup: removes OLD guild-scoped slash commands for ONE server only.
// Global commands are not touched. Reads DISCORD_TOKEN from .env in this folder. Does not modify .env.
const fs = require('fs');
const path = require('path');
const GUILD_ID = '1560809762466172989';

function readToken() {
  const dirs = [process.cwd(), __dirname, path.join(__dirname, '..'), path.join(__dirname, '..', '..')];
  for (const d of dirs) {
    const f = path.join(d, '.env');
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*DISCORD_TOKEN\s*=\s*(.*)\s*$/);
      if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return null;
}

(async () => {
  const token = readToken();
  if (!token) { console.log('ERROR: .env with DISCORD_TOKEN not found. Run this from the bot folder.'); process.exit(1); }
  const appId = Buffer.from(token.split('.')[0], 'base64').toString();
  const base = `https://discord.com/api/v10/applications/${appId}`;
  const h = { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' };
  const count = async (u) => { const r = await fetch(base + u, { headers: h }); if (!r.ok) throw new Error(u + ' -> ' + r.status + ' ' + await r.text()); return (await r.json()).length; };

  const g0 = await count('/commands');
  const s0 = await count(`/guilds/${GUILD_ID}/commands`);
  console.log(`Before: global=${g0}, server-specific=${s0}`);
  if (s0 === 0) { console.log('Nothing to remove.'); return; }
  const r = await fetch(`${base}/guilds/${GUILD_ID}/commands`, { method: 'PUT', headers: h, body: '[]' });
  if (!r.ok) throw new Error('clear failed ' + r.status + ' ' + await r.text());
  const g1 = await count('/commands');
  const s1 = await count(`/guilds/${GUILD_ID}/commands`);
  console.log(`After:  global=${g1}, server-specific=${s1}`);
  console.log(g1 === g0 && s1 === 0 ? 'DONE: duplicates removed, global commands untouched.' : 'WARNING: unexpected counts, tell Basem.');
})().catch(e => { console.log('ERROR:', e.message); process.exit(1); });
