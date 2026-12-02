const db = require('./db');

const msgs = new Map();   // guild:channel -> n
const memberMsgs = new Map(); // guild:user -> n
const daily = new Map();  // guild -> {joins, leaves, voice}
const bucket = (g) => { if (!daily.has(g)) daily.set(g, { joins: 0, leaves: 0, voice: 0 }); return daily.get(g); };

const stats = {
  msg(gid, cid) { const k = `${gid}:${cid}`; msgs.set(k, (msgs.get(k) || 0) + 1); },
  memberMsg(gid, uid) { const k = `${gid}:${uid}`; memberMsgs.set(k, (memberMsgs.get(k) || 0) + 1); },
  join(gid) { bucket(gid).joins++; },
  leave(gid) { bucket(gid).leaves++; },
  voice(gid, minutes) { if (minutes > 0) bucket(gid).voice += minutes; },
};

async function flush() {
  const m = new Map(msgs); msgs.clear();
  const mm = new Map(memberMsgs); memberMsgs.clear();
  const d = new Map(daily); daily.clear();
  try {
    for (const [k, n] of mm) {
      const [gid, uid] = k.split(':');
      await db.q(`INSERT INTO member_daily_stats(guild_id,user_id,day,messages) VALUES($1,$2,CURRENT_DATE,$3)
                  ON CONFLICT (guild_id,user_id,day) DO UPDATE SET messages=member_daily_stats.messages+EXCLUDED.messages`, [gid, uid, n]);
    }
    const perGuild = new Map();
    for (const [k, n] of m) {
      const [gid, cid] = k.split(':');
      await db.q(`INSERT INTO channel_stats(guild_id,channel_id,day,messages) VALUES($1,$2,CURRENT_DATE,$3)
                  ON CONFLICT (guild_id,channel_id,day) DO UPDATE SET messages=channel_stats.messages+EXCLUDED.messages`, [gid, cid, n]);
      perGuild.set(gid, (perGuild.get(gid) || 0) + n);
    }
    const guilds = new Set([...perGuild.keys(), ...d.keys()]);
    for (const gid of guilds) {
      const b = d.get(gid) || { joins: 0, leaves: 0, voice: 0 };
      await db.q(`INSERT INTO daily_stats(guild_id,day,messages,joins,leaves,voice_minutes) VALUES($1,CURRENT_DATE,$2,$3,$4,$5)
                  ON CONFLICT (guild_id,day) DO UPDATE SET messages=daily_stats.messages+EXCLUDED.messages, joins=daily_stats.joins+EXCLUDED.joins,
                  leaves=daily_stats.leaves+EXCLUDED.leaves, voice_minutes=daily_stats.voice_minutes+EXCLUDED.voice_minutes`,
      [gid, perGuild.get(gid) || 0, b.joins, b.leaves, b.voice]);
    }
  } catch (e) { console.error('[stats]', e.message); }
}
setInterval(flush, 30000).unref();

module.exports = stats;
