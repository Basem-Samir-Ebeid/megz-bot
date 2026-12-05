const db = require('./db');

// إعدادات الخدمات (بتتعدّل من الداشبورد) + القيم الافتراضية
const DEFAULTS = {
  logs: { message_delete: true, message_edit: true, member_join: true, member_leave: true, bans: true, moderation: true, events: {} },
  moderation: { warn_threshold: 3, warn_action: 'timeout', timeout_minutes: 60 },
  protection: { block_bots: false, allowed_bots: '', min_account_days: 0, raid_enabled: false, raid_joins: 8, raid_seconds: 15, raid_minutes: 5, whitelist: '', reset_hours: 24, roles_limit: 0, roles_action: 'remove_admin', timeouts_limit: 0, timeouts_action: 'remove_admin', noadmin_roles: [], noadmin_action: 'remove_admin', rejoin_limit: 0, rejoin_minutes: 10, log_channel: null, log_color: '#ff5c7a', channels_limit: 0, channels_action: 'remove_admin', bans_limit: 0, bans_action: 'remove_admin', emojis_limit: 0, emojis_action: 'remove_admin', owner_dm_alerts: true, econ_alert_amount: 100000 },
  occasions: { enabled: false, channel: null, hour: 8, seasonal_mode: false, seasonal_welcome_text: '', seasonal_quiz: false },
  levels: { card_bg: '', card_color: '#7c5cff', xp_min: 15, xp_max: 25, announce: true, announce_channel: null, levelup_channel: null, levelup_msg: null, voice_levelup_msg: null, reward_msg: null, voice_xp: 10, ignore_channels: [], ignore_roles: [], multipliers: [], rewards: [], voice_rewards: [] },
  economy: { daily_min: 200, daily_max: 300, work_min: 50, work_max: 150 },
  music: { default_volume: 50, vol_step: 10, seek_step: 10, auto_panel: true, stay247: false, dj_mode: false, dj_role_id: null, max_queue: 200, max_track_minutes: 60 },
  fun: { win_bg: '', show_username: true, points_per_win: 1, tweet_name: '', event_minutes: 30 },
  adhkar: { channel: null, interval_minutes: 30, mention_role: null, color: '#17b7ad', webhook_name: '', webhook_avatar: '' },
  duas: { channel: null, interval_minutes: 30, mention_role: null, color: '#17b7ad', webhook_name: '', webhook_avatar: '' },
  quran: { channel: null, interval_minutes: 30, mention_role: null, color: '#17b7ad', webhook_name: '', webhook_avatar: '' },
  quranradio: { channel: null, reciter: 'alafasy', autoplay: true, loop: true, volume: 80 },
  learnverse: { channel: null, interval_minutes: 30, mention_role: null, color: '#17b7ad', webhook_name: '', webhook_avatar: '' },
  prayer: { schedules: [] },
  welcome: { dm_enabled: false, dm_message: '', dm_msg: null, welcome_msg: null, leave_msg: null, autorole_bots: null, image_enabled: false, image_bg: '', image_title: 'أهلاً بك في {serverName}', image_subtitle: 'أنت العضو رقم {memberCount}', image_text_color: '#ffffff', image_accent: '#7c5cff', image_avatar: true, image_shape: 'circle' },
  autoreply: { rules: [] },
  customcmds: { prefix: '!', commands: [] },
  tempvoice: { hubs: [], hub_channel: null, name_template: '🔊 {user}', user_limit: 0 },
  tickets: { panels: [], log_channel: null, log_color: '#8b43f9', transcript_channel: null },
  stats: { members_channel: null, bots_channel: null, voice_channel: null },
  backup: { auto: false, interval_hours: 24, keep: 5 },
  applications: { apps: [], review_channel: null, accept_role: null, title: 'طلب تقديم', questions: [] },
  automod: { action: 'delete', timeout_minutes: 5, repeat_on: false, repeat_count: 3, mentions_on: false, mentions_limit: 5, emoji_on: false, emoji_limit: 10, caps_on: false, caps_percent: 70, exempt_channels: [], exempt_roles: [] },
  autoactions: { rules: [] },
  reports: { review_channel: null, status_channel: null, mention_role: null, cooldown_minutes: 3, accept_role: null, reject_role: null, hide_reporter: false, reject_reason: true, type_message: true, type_member: true, blocked_roles: [], questions: [], accept_dm: null, reject_dm: null, accept_action: 'none', timeout_minutes: 60 },
  boosts: { channel: null, message: null, role: null, dm_enabled: false, dm_msg: null, log_channel: null, log_color: '#8b43f9' },
  voiceonline: { hubs: [], channel: null, template: '🔊 متواجدين: {count}' },
  giveaways: { start_msg: null, end_msg: null, winner_msg: null, dm_winners: false, required_roles: [], win_chances: [], emoji: '🎉' },
  embeds: { messages: [] },
  components: { messages: [] },
  reactionroles: { panels: [], rr_require_approval: false, rr_approval_channel: null, rr_approver_role: null },
  colors: { panels: [] },
};

const cache = new Map();
async function get(gid, service) {
  const key = `${gid}:${service}`;
  const c = cache.get(key);
  if (c && Date.now() - c.t < 30000) return c.v;
  const { rows } = await db.q('SELECT config FROM service_config WHERE guild_id=$1 AND service=$2', [gid, service]);
  const v = { ...(DEFAULTS[service] || {}), ...(rows[0]?.config || {}) };
  cache.set(key, { v, t: Date.now() });
  return v;
}

async function set(gid, service, patch) {
  await db.q(
    `INSERT INTO service_config(guild_id,service,config) VALUES($1,$2,$3)
     ON CONFLICT (guild_id,service) DO UPDATE SET config = service_config.config || EXCLUDED.config`, [gid, service, JSON.stringify(patch)]);
  cache.delete(`${gid}:${service}`);
}

module.exports = { get, set, DEFAULTS };
