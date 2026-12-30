const { useMainPlayer, useQueue, QueueRepeatMode } = require('discord-player');
const db = require('./db');
const cfg = require('./config');
const session = require('./musicSession');
const guardSvc = require('./musicGuard');
const ops = require('./musicOps');
const guildPlaylists = require('./guildPlaylists');
const access = require('./access');
const botRole = require('./botRole');

// تحكم الموسيقى من الداشبورد: handlers على جسر bot_commands + نشر حالة التشغيل في music_state.
const published = new Set();

function snapshot(guild) {
  const q = useQueue(guild.id);
  const t = q?.currentTrack;
  if (!q || !t) return null;
  let ts = null;
  try { ts = q.node.getTimestamp(); } catch { /* ignore */ }
  const tracks = q.tracks.toArray();
  return {
    title: t.title, url: t.url, author: t.author, duration: t.duration, thumbnail: t.thumbnail || null,
    paused: q.node.isPaused(), volume: q.node.volume, repeat: q.repeatMode,
    current: ts?.current?.value || 0, total: ts?.total?.value || 0, progress: ts?.progress || 0,
    channel: q.channel?.name || null, size: tracks.length,
    filters: (() => { try { return q.filters?.ffmpeg?.getFiltersEnabled?.() || []; } catch { return []; } })(),
    queue: tracks.slice(0, 15).map((x) => ({ title: x.title, duration: x.duration })),
  };
}

async function publish(client, only) {
  const guilds = only ? [only] : [...client.guilds.cache.values()];
  for (const g of guilds) {
    const s = snapshot(g);
    if (s) {
      await db.q(`INSERT INTO music_state(guild_id,bot_role,state,updated_at) VALUES($1,$2,$3,NOW())
                  ON CONFLICT (guild_id, bot_role) DO UPDATE SET state=EXCLUDED.state, updated_at=NOW()`, [g.id, botRole.me.id, JSON.stringify(s)]);
      published.add(g.id);
    } else if (published.has(g.id)) {
      await db.q('DELETE FROM music_state WHERE guild_id=$1 AND bot_role=$2', [g.id, botRole.me.id]);
      published.delete(g.id);
    }
  }
}

function init(client, registerRaw) {
  // بوابة العيلة على أوامر الداشبورد: Rock/Jazz بالاشتراك، Pop مجاني، الأساسي زي ما هو
  const register = (name, fn) => registerRaw(name, async (c, cmd) => {
    if (botRole.me.id !== 'main' && cmd.guild_id) {
      const g = await access.familyGate(botRole.me.id, cmd.guild_id).catch(() => ({ ok: true }));
      if (!g.ok) throw new Error(g.reason === 'service_disabled'
        ? 'خدمة الموسيقى متوقفة حاليًا من لوحة التحكم في السيرفر ده.'
        : g.reason === 'disabled'
          ? '⛔ خدمة الموسيقى معطّلة مؤقتاً من إدارة المنصة.'
          : `👑 ${botRole.me.name} متاح للمشتركين فقط في السيرفر ده — اشترك من الداشبورد وهيشتغل على طول.`);
    }
    return fn(c, cmd);
  });
  // ترحيل جداول الموسيقى لمفتاح (guild_id, bot_role) وبعدين مسح حالة
  // البوت ده بس — بدء أي بوت عيلة ما يمسحش حالة غيره (تدقيق 2026-12-29)
  session.ensureTables()
    .then(() => db.q('DELETE FROM music_state WHERE bot_role=$1', [botRole.me.id]))
    .catch((e) => console.error('[music-control] schema:', e.message));
  let busy = false;
  setInterval(async () => {
    if (busy) return; busy = true;
    try { await publish(client); } catch (e) { console.error('[music-control]', e.message); }
    busy = false;
  }, 4000);

  const need = (cmd) => {
    const q = useQueue(cmd.guild_id);
    if (!q || !q.currentTrack) throw new Error('مفيش حاجة شغالة دلوقتي');
    return q;
  };
  const wrap = (fn, msg) => async (c, cmd) => {
    const out = await fn(need(cmd), cmd.payload || {}, cmd);
    session.scheduleSave(cmd.guild_id);
    await publish(c, c.guilds.cache.get(cmd.guild_id)).catch(() => {});
    return out || msg;
  };

  register('music_pause', wrap((q) => q.node.pause(), 'اتوقفت مؤقتًا'));
  register('music_resume', wrap((q) => q.node.resume(), 'كملنا'));
  register('music_skip', wrap((q) => q.node.skip(), 'تم التخطي'));
  register('music_prev', wrap(async (q) => { await q.history.previous(); }, 'رجعنا للسابق'));
  register('music_shuffle', wrap((q) => q.tracks.shuffle(), 'تم الخلط'));
  register('music_clear', wrap((q) => q.tracks.clear(), 'اتمسحت القائمة'));
  register('music_stop', async (c, cmd) => { need(cmd).delete(); session.clearSession(cmd.guild_id).catch(() => {}); await publish(c, c.guilds.cache.get(cmd.guild_id)).catch(() => {}); return 'اتوقفت'; });
  register('music_volume', wrap((q, p) => { const v = Math.max(1, Math.min(100, Number(p.value) || 50)); q.node.setVolume(v); return `الصوت ${v}%`; }));
  register('music_loop', wrap((q, p) => {
    const m = { off: QueueRepeatMode.OFF, track: QueueRepeatMode.TRACK, queue: QueueRepeatMode.QUEUE }[p.value];
    if (m === undefined) throw new Error('نمط غلط');
    q.setRepeatMode(m); return `التكرار: ${p.value}`;
  }));
  register('music_filter', wrap(async (q, p) => {
    const active = await session.applyFilter(q, String(p.value || 'off'));
    return active.length ? `الفلاتر الشغالة: ${active.join(' + ')}` : 'اتقفلت كل الفلاتر';
  }));
  register('music_remove', wrap((q, p) => {
    const i = Number(p.index);
    if (!Number.isInteger(i) || i < 0 || i >= q.tracks.size) throw new Error('المقطع مش موجود');
    q.removeTrack(i); return 'اتشال من القائمة';
  }));
  register('music_play', async (c, cmd) => {
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const query = String((cmd.payload || {}).query || '').trim();
    if (!query) throw new Error('الطلب فاضي');
    let vc = useQueue(guild.id)?.channel || null;
    if (!vc) {
      const m = await guild.members.fetch(cmd.created_by).catch(() => null);
      vc = m?.voice?.channel || null;
    }
    if (!vc) throw new Error('ادخل روم صوتي على ديسكورد الأول (أو خلّي البوت يكون في روم)');
    const perms = vc.permissionsFor(guild.members.me);
    if (!perms?.has(['Connect', 'Speak'])) throw new Error('معنديش صلاحية دخول أو تكلّم في الروم ده');
    const mc = await cfg.get(guild.id, 'music').catch(() => ({}));
    const res = await guardSvc.playFiltered({
      player: useMainPlayer(), vc, query, requestedBy: { id: cmd.created_by }, mc,
      queue: useQueue(guild.id),
      nodeOptions: {
        metadata: { channel: null },
        volume: Number(mc.default_volume) || 50,
        selfDeaf: true,
        leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000,
        leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000,
      },
    });
    if (res.queue) { session.ensureOwner(res.queue, cmd.created_by); session.scheduleSave(guild.id); }
    await publish(c, guild).catch(() => {});
    const note = res.lim.droppedBlocked ? ` (اتشال ${res.lim.droppedBlocked} محظور)` : '';
    return res.playlist ? `أُضيفت قائمة ${res.playlist.title}${note}` : `أُضيف: ${res.track.title}`;
  });
  register('music_playlist', async (c, cmd) => {
    const guild = c.guilds.cache.get(cmd.guild_id);
    if (!guild) throw new Error('البوت مش في السيرفر ده');
    const payload = cmd.payload || {};
    const playlist = await guildPlaylists.getById(guild.id, payload.playlist_id);
    if (!playlist) throw new Error('البلاي ليست مش موجودة');
    const vc = guild.channels.cache.get(String(payload.channel_id || ''))
      || await guild.channels.fetch(String(payload.channel_id || '')).catch(() => null);
    if (!vc || ![2, 13].includes(vc.type)) throw new Error('اختار روم صوتية صحيحة');
    const perms = vc.permissionsFor(guild.members.me);
    if (!perms?.has(['Connect', 'Speak'])) throw new Error('معنديش صلاحية دخول أو تكلّم في الروم ده');
    const mc = await cfg.get(guild.id, 'music').catch(() => ({}));
    const dj = await guardSvc.djErrorForBridge(guild, cmd.created_by, mc, 'control');
    if (dj) throw new Error(dj);
    const res = await guildPlaylists.play({
      player: useMainPlayer(), vc, playlist, requestedBy: { id: cmd.created_by }, mc,
      queue: useQueue(guild.id),
      nodeOptions: { metadata: { channel: null }, volume: Number(mc.default_volume) || 50, selfDeaf: true,
        leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000, leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000 },
    });
    if (res.queue) { session.ensureOwner(res.queue, cmd.created_by); session.scheduleSave(guild.id); }
    await publish(c, guild).catch(() => {});
    const notes = [res.droppedBlocked && `اتشال ${res.droppedBlocked} محظور`, res.droppedLong && `اتشال ${res.droppedLong} طويل`, res.droppedCap && `اتشال ${res.droppedCap} فوق سعة الطابور`].filter(Boolean);
    return `▶️ تشغيل بلاي ليست ${playlist.name} في ${vc.name} (${res.count} مقطع${res.pending ? ` + ${res.pending} عنصر بيتحل في الخلفية` : ''})${notes.length ? ` — ${notes.join('، ')}` : ''}`;
  });
}

module.exports = { init };
