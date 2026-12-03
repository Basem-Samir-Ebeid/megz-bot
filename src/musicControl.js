const { useMainPlayer, useQueue, QueueRepeatMode, Track } = require('discord-player');
const db = require('./db');
const cfg = require('./config');
const mg = require('./musicGuard');
const vs = require('./voiceState');

// تحكم الموسيقى من الداشبورد: handlers على جسر bot_commands + نشر حالة التشغيل في music_state.
// وكمان حفظ قوائم الانتظار في music_queues عشان ترجع بعد إعادة تشغيل البوت (تفاصيل الاسترجاع تحت).
const published = new Set();
const savedQ = new Set();    // سيرفرات ليها قائمة محفوظة كتبناها في الجلسة دي
const lastSaved = new Map(); // آخر حالة اتحفظت لكل سيرفر (من غير الموضع) عشان منكتبش في الداتابيز على الفاضي
const lastPos = new Map();   // آخر موضع اتحفظ لكل سيرفر — بنعيد الحفظ لو الموضع اتقدم ٣٠ ثانية أو أكتر
const dormant = new Set();   // سيرفرات ليها قائمة محفوظة من جلسة فاتت ولسه مرجعتش (stay247 مقفول)
const merging = new Set();   // سيرفرات قائمتها المحفوظة بتتدمج دلوقتي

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
    queue: tracks.slice(0, 15).map((x) => ({ title: x.title, duration: x.duration })),
  };
}

async function publish(client, only) {
  const guilds = only ? [only] : [...client.guilds.cache.values()];
  for (const g of guilds) {
    // قائمة محفوظة من جلسة فاتت + قائمة شغالة دلوقتي = ندمج المحفوظة فيها قبل أي حفظ جديد
    const live = useQueue(g.id);
    if (live?.currentTrack && dormant.has(g.id)) await mergeDormant(g, live).catch(() => {});
    const s = snapshot(g);
    if (s) {
      await db.q(`INSERT INTO music_state(guild_id,state,updated_at) VALUES($1,$2,NOW())
                  ON CONFLICT (guild_id) DO UPDATE SET state=EXCLUDED.state, updated_at=NOW()`, [g.id, JSON.stringify(s)]);
      published.add(g.id);
    } else if (published.has(g.id)) {
      await db.q('DELETE FROM music_state WHERE guild_id=$1', [g.id]);
      published.delete(g.id);
    }
    await persistQueue(g).catch((e) => console.error('[music-save]', e.message));
  }
}

// ===== حفظ واسترجاع قوائم الانتظار (music_queues) =====
function serializeQueue(q) {
  const t = q?.currentTrack;
  if (!q || !t) return null;
  let pos = 0;
  try { pos = q.node.getTimestamp()?.current?.value || 0; } catch { /* ignore */ }
  const ser = (x) => { try { return x.serialize(); } catch { return null; } };
  return {
    v: 1,
    voice: q.channel?.id || null,
    text: q.metadata?.channel?.id || null,
    volume: q.node.volume,
    repeat: q.repeatMode,
    paused: q.node.isPaused(),
    position: pos,
    current: ser(t),
    tracks: q.tracks.toArray().map(ser).filter(Boolean),
  };
}

async function persistQueue(guild) {
  // السيرفرات الخاملة/اللي بتتدمج صفوفها بتتدار من مسار الاسترجاع، منلمسهاش هنا
  if (dormant.has(guild.id) || merging.has(guild.id)) return;
  const s = serializeQueue(useQueue(guild.id));
  if (s) {
    // الموضع بيتغير كل ثانية فبنستبعده من مقارنة البنية، وبنعيد الحفظ بس لو البنية اتغيرت
    // أو الموضع اتقدم ٣٠ ثانية أو أكتر — كده الاسترجاع بيكمّل من مكان قريب من غير كتابة كل ٤ ثواني
    const key = JSON.stringify({ ...s, position: 0 });
    const drift = Math.abs((s.position || 0) - (lastPos.get(guild.id) || 0)) >= 30000;
    if (lastSaved.get(guild.id) !== key || drift) {
      await db.q(`INSERT INTO music_queues(guild_id,state,updated_at) VALUES($1,$2,NOW())
                  ON CONFLICT (guild_id) DO UPDATE SET state=EXCLUDED.state, updated_at=NOW()`, [guild.id, JSON.stringify(s)]);
      lastSaved.set(guild.id, key);
      lastPos.set(guild.id, s.position || 0);
    }
    savedQ.add(guild.id);
  } else if (savedQ.has(guild.id)) {
    await db.q('DELETE FROM music_queues WHERE guild_id=$1', [guild.id]);
    savedQ.delete(guild.id);
    lastSaved.delete(guild.id);
    lastPos.delete(guild.id);
  }
}

// بنبني المقطع من بياناته المحفوظة، ولو فشل بنرجع للبحث برابطه؛ اللي يفشل خالص بيعدّي بصمت
async function resolveSavedTrack(player, data) {
  if (!data) return null;
  try { const t = Track.fromSerialized(player, data); if (t) return t; } catch { /* هنرجع للبحث */ }
  if (data.url) {
    const r = await player.search(String(data.url), {}).catch(() => null);
    return r?.tracks?.[0] || null;
  }
  return null;
}

async function resolveSavedQueue(player, state) {
  const all = [];
  const cur = await resolveSavedTrack(player, state?.current);
  if (cur) all.push(cur);
  for (const d of state?.tracks || []) {
    const t = await resolveSavedTrack(player, d);
    if (t) all.push(t);
  }
  return all;
}

// استرجاع كامل عند الإقلاع — بيحصل بس لو stay247 شغّال: بندخل الروم ونكمّل من نفس الموضع تقريبًا
async function restoreGuild(guild, state, mc) {
  vs.setStay247(guild.id, mc.stay247); // تحديث علم طبقة الصوت: بيفرّق بين وقوف stay247 وهيكل قائمة ميت
  const player = useMainPlayer();
  const vc = state.voice ? guild.channels.cache.get(state.voice) : null;
  if (!vc || !vc.isVoiceBased()) return false;
  const perms = vc.permissionsFor(guild.members.me);
  if (!perms?.has(['Connect', 'Speak'])) return false;
  const all = await resolveSavedQueue(player, state);
  const lim = mg.applyLimits(mc, null, all, true);
  if (!lim.tracks.length) return false;
  const [first, ...rest] = lim.tracks;
  const textCh = state.text ? guild.channels.cache.get(state.text) : null;
  // الاسترجاع بيعدّي على طبقة الصوت الموحّدة: لو الاتصال مجهزش فالمحاولة بتفشل
  // والقائمة بتفضل محفوظة للدمج بدل ما ترجع في اتصال ميت وتضيع
  const res = await vs.playViaPlayer(guild, vc, () => player.play(vc, first, {
    nodeOptions: {
      metadata: { channel: textCh || null },
      volume: Number(state.volume) || Number(mc.default_volume) || 50,
      selfDeaf: true,
      leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000,
      leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000,
    },
  }));
  const q = res.queue;
  for (const t of rest) q.addTrack(t);
  if (Number.isInteger(state.repeat)) { try { q.setRepeatMode(state.repeat); } catch { /* ignore */ } }
  if (state.position > 5000 && mg.trackMS(first) > state.position + 5000) await q.node.seek(state.position).catch(() => {});
  if (state.paused) q.node.pause();
  console.log(`[music-restore] ${guild.id}: رجعت قائمة محفوظة (${lim.tracks.length} مقطع)`);
  return true;
}

// stay247 مقفول: منقدرش ندخل الروم لوحدنا، فالمحفوظة بتتدمج في أول قائمة تشتغل في السيرفر
async function mergeDormant(guild, q) {
  if (merging.has(guild.id)) return;
  merging.add(guild.id);
  try {
    const { rows } = await db.q('SELECT state FROM music_queues WHERE guild_id=$1', [guild.id]);
    const state = rows[0]?.state;
    if (!state) { dormant.delete(guild.id); return; }
    const mc = await cfg.get(guild.id, 'music').catch(() => ({}));
    const all = await resolveSavedQueue(useMainPlayer(), state);
    const lim = mg.applyLimits(mc, q, all, true);
    for (const t of lim.tracks) q.addTrack(t);
    if (lim.tracks.length) console.log(`[music-restore] ${guild.id}: اتدمج ${lim.tracks.length} مقطع محفوظ في القائمة`);
    await db.q('DELETE FROM music_queues WHERE guild_id=$1', [guild.id]).catch(() => {});
    dormant.delete(guild.id);
  } catch (e) {
    console.error('[music-restore]', e.message);
  } finally {
    merging.delete(guild.id);
  }
}

async function restoreAll(client) {
  try {
    // بنستنى المصادر (YouTube وغيره) تجهز الأول عشان المقاطع المحفوظة تتحل صح.
    // بنستنى إشارة الجاهزية من music.js مش حجم المخزن: المستخرج بيظهر في المخزن
    // قبل ما تفعيله يخلّص، والتشغيل في الفترة دي بيضرب خطأ داخلي في مكتبة يوتيوب.
    // سقف الانتظار ٩٠ ثانية — بعدها بنكمّل، وأي مقطع مصدره مش جاهز هيفشل فشلًا عاديًا ويتخطى.
    await Promise.race([
      require('./music').ready,
      new Promise((r) => setTimeout(r, 90000)),
    ]);
    const { rows } = await db.q('SELECT guild_id, state FROM music_queues');
    for (const row of rows) {
      const guild = client.guilds.cache.get(row.guild_id);
      if (!guild) { await db.q('DELETE FROM music_queues WHERE guild_id=$1', [row.guild_id]).catch(() => {}); continue; }
      const state = row.state || {};
      const mc = await cfg.get(guild.id, 'music').catch(() => ({}));
      if (mc.stay247 && state.voice) {
        const restored = await restoreGuild(guild, state, mc).catch((e) => { console.error('[music-restore]', guild.id, e.message); return false; });
        if (restored) { await db.q('DELETE FROM music_queues WHERE guild_id=$1', [guild.id]).catch(() => {}); continue; }
      }
      dormant.add(guild.id);
    }
  } catch (e) { console.error('[music-restore]', e.message); }
}

function init(client, register) {
  db.q(`CREATE TABLE IF NOT EXISTS music_state (guild_id TEXT PRIMARY KEY, state JSONB, updated_at TIMESTAMPTZ DEFAULT NOW())`)
    .then(() => db.q('DELETE FROM music_state')) // دي حالة اللايف بس فبتنضف عند الإقلاع — القوائم المحفوظة في music_queues وبتترجع من restoreAll
    .catch((e) => console.error('[music-control] schema:', e.message));
  db.q(`CREATE TABLE IF NOT EXISTS music_queues (guild_id TEXT PRIMARY KEY, state JSONB, updated_at TIMESTAMPTZ DEFAULT NOW())`)
    .then(() => restoreAll(client))
    .catch((e) => console.error('[music-restore] schema:', e.message));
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
    await publish(c, c.guilds.cache.get(cmd.guild_id)).catch(() => {});
    return out || msg;
  };
  // أوامر التحكم من الداشبورد بتخضع لنفس قاعدة DJ بتاعة السلاش كوماندز (صاحب الأمر هو cmd.created_by)
  const djGate = async (cmd, q, kind) => {
    const mc = await cfg.get(cmd.guild_id, 'music').catch(() => ({}));
    const e = await mg.djErrorForBridge(q.guild, cmd.created_by, mc, kind, q.currentTrack?.requestedBy?.id);
    if (e) throw new Error(e);
  };
  const wrapDj = (kind, fn, msg) => async (c, cmd) => {
    const q = need(cmd);
    await djGate(cmd, q, kind);
    const out = await fn(q, cmd.payload || {}, cmd);
    await publish(c, c.guilds.cache.get(cmd.guild_id)).catch(() => {});
    return out || msg;
  };

  register('music_pause', wrap((q) => q.node.pause(), 'اتوقفت مؤقتًا'));
  register('music_resume', wrap((q) => q.node.resume(), 'كملنا'));
  register('music_skip', wrapDj('skip', (q) => q.node.skip(), 'تم التخطي'));
  register('music_prev', wrap(async (q) => { await q.history.previous(); }, 'رجعنا للسابق'));
  register('music_shuffle', wrap((q) => q.tracks.shuffle(), 'تم الخلط'));
  register('music_clear', wrapDj('control', (q) => q.tracks.clear(), 'اتمسحت القائمة'));
  register('music_stop', async (c, cmd) => { const q = need(cmd); await djGate(cmd, q, 'control'); q.delete(); await publish(c, c.guilds.cache.get(cmd.guild_id)).catch(() => {}); return 'اتوقفت'; });
  register('music_volume', wrap((q, p) => { const v = Math.max(1, Math.min(100, Number(p.value) || 50)); q.node.setVolume(v); return `الصوت ${v}%`; }));
  register('music_loop', wrap((q, p) => {
    const m = { off: QueueRepeatMode.OFF, track: QueueRepeatMode.TRACK, queue: QueueRepeatMode.QUEUE, autoplay: QueueRepeatMode.AUTOPLAY }[p.value];
    if (m === undefined) throw new Error('نمط غلط');
    q.setRepeatMode(m); return `التكرار: ${p.value}`;
  }));
  register('music_remove', wrapDj('control', (q, p) => {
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
    vs.setStay247(guild.id, mc.stay247); // تحديث علم طبقة الصوت: بيفرّق بين وقوف stay247 وهيكل قائمة ميت
    // بوابة جاهزية يوتيوب زي /play بالظبط: البحث أثناء تفعيل المستخرج بيضرب خطأ داخلي في المكتبة
    const music = require('./music');
    if (music.queryNeedsYoutube(query) && !(await music.awaitYoutubeReady())) {
      console.error(`[music] YouTube extractor unavailable — music_play rejected early (state: ${music.youtubeState()})`);
      throw new Error(music.YT_UNAVAILABLE_MSG);
    }
    // بندوّر الأول عشان نطبّق حدود الحماية (مدة المقطع + سعة القائمة) زي /play بالظبط
    const player = useMainPlayer();
    const result = await player.search(query, {}).catch(() => null);
    if (!result?.tracks?.length) throw new Error('معرفتش ألاقي الطلب ده');
    const isPl = !!result.playlist;
    const lim = mg.applyLimits(mc, useQueue(guild.id), result.tracks, isPl);
    if (!lim.tracks.length) throw new Error(lim.droppedLong ? `المقطع أطول من حد ${mg.limits(mc).maxMinutes} دقيقة المسموح في السيرفر` : 'القائمة مليانة (وصلت للحد الأقصى)');
    if (isPl) result.setTracks(lim.tracks);
    const res = await vs.playViaPlayer(guild, vc, () => player.play(vc, isPl ? result : lim.tracks[0], {
      nodeOptions: {
        metadata: { channel: null },
        volume: Number(mc.default_volume) || 50,
        selfDeaf: true,
        leaveOnEmpty: !mc.stay247, leaveOnEmptyCooldown: 60000,
        leaveOnEnd: !mc.stay247, leaveOnEndCooldown: 60000,
      },
    }));
    await publish(c, guild).catch(() => {});
    const pl = res.searchResult?.playlist;
    const note = mg.trimNote(lim, mc).replace(/^\n/, ' ');
    return (pl ? `أُضيفت قائمة ${pl.title}` : `أُضيف: ${res.track.title}`) + note;
  });
}

module.exports = { init };
