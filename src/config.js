const db = require('./db');

// إعدادات الخدمات (بتتعدّل من الداشبورد) + القيم الافتراضية
const DEFAULTS = {
  logs: { message_delete: true, message_edit: true, member_join: true, member_leave: true, bans: true, moderation: true, events: {} },
  moderation: { warn_threshold: 3, warn_action: 'timeout', timeout_minutes: 60, purge_scan_limit: 500, purge_old_individual_cap: 20, autopurge_enabled: true, autopurge_max_per_run: 200, massban_max: 25, undelete_enabled: true, undelete_cache_size: 200, undelete_ttl_minutes: 30, undelete_persist: false, deleted_retention_hours: 24, persist_roles_enabled: false, persist_skip_admin_roles: true, persist_restore_mute: true },
  protection: { quarantine_role_id: null, quarantine_role_name: '🔒 حجر MeGz', channels_create_limit: 0, channels_create_action: 'remove_admin', roles_create_limit: 0, roles_create_action: 'remove_admin', webhook_create_limit: 0, webhook_create_action: 'remove_admin', webhook_delete_limit: 0, webhook_delete_action: 'remove_admin', prune_limit: 0, prune_action: 'remove_admin', antinuke_timeout_minutes: 60, escalation_decay_hours: 24, escalation_max_multiplier: 5, panic_restore_backup: false, panic_incident_minutes: 10, joingate_enabled: false, joingate_no_avatar: false, joingate_patterns: '', joingate_action: 'flag', raid_action: 'kick', block_bots: false, allowed_bots: '', min_account_days: 0, raid_enabled: false, raid_joins: 8, raid_seconds: 15, raid_minutes: 5, whitelist: '', reset_hours: 24, roles_limit: 0, roles_action: 'remove_admin', timeouts_limit: 0, timeouts_action: 'remove_admin', noadmin_roles: [], noadmin_action: 'remove_admin', rejoin_limit: 0, rejoin_minutes: 10, log_channel: null, log_color: '#ff5c7a', channels_limit: 0, channels_action: 'remove_admin', bans_limit: 0, bans_action: 'remove_admin', emojis_limit: 0, emojis_action: 'remove_admin', owner_dm_alerts: true, econ_alert_amount: 100000, whitelist_roles: [], antinuke_undo: true, kicks_limit: 0, kicks_action: 'remove_admin', unbans_limit: 0, unbans_action: 'remove_admin', emojis_create_limit: 0, emojis_create_action: 'remove_admin', stickers_limit: 0, stickers_action: 'remove_admin', stickers_create_limit: 0, stickers_create_action: 'remove_admin', channels_update_limit: 0, channels_update_action: 'remove_admin', roles_update_limit: 0, roles_update_action: 'remove_admin', member_roles_limit: 0, member_roles_action: 'remove_admin', guild_update_limit: 0, guild_update_action: 'remove_admin', invites_delete_limit: 0, invites_delete_action: 'remove_admin', bot_add_limit: 0, bot_add_action: 'remove_admin', roles_window_minutes: 0, channels_window_minutes: 0, channels_create_window_minutes: 0, roles_create_window_minutes: 0, webhook_create_window_minutes: 0, webhook_delete_window_minutes: 0, prune_window_minutes: 0, bans_window_minutes: 0, emojis_window_minutes: 0, timeouts_window_minutes: 0, noadmin_window_minutes: 0, kicks_window_minutes: 0, unbans_window_minutes: 0, emojis_create_window_minutes: 0, stickers_window_minutes: 0, stickers_create_window_minutes: 0, channels_update_window_minutes: 0, roles_update_window_minutes: 0, member_roles_window_minutes: 0, guild_update_window_minutes: 0, invites_delete_window_minutes: 0, bot_add_window_minutes: 0, },
  occasions: { enabled: false, channel: null, hour: 8, seasonal_mode: false, seasonal_welcome_text: '', seasonal_quiz: false },
  levels: { reaction_enabled: false, reaction_give_xp: 5, reaction_receive_xp: 5, reaction_cooldown_seconds: 60, xp_curve: 'default', xp_curve_mult: 1, level_cap: 0, voice_min_members: 0, voice_exclude_muted: true, voice_exclude_deafened: true, top_role: null, highlights_enabled: false, highlights_channel: null, card_bg: '', card_color: '#7c5cff', card_preset: 'violet', effort_enabled: true, effort_long_chars: 200, effort_long_bonus: 5, effort_image_bonus: 5, effort_bonus_cap: 10, multiplier_mode: 'stack', multiplier_cap: 5, vote_boost_enabled: true, vote_boost_percent: 10, xp_min: 15, xp_max: 25, announce: true, levelup_card: true, announce_channel: null, levelup_channel: null, levelup_msg: null, voice_levelup_msg: null, reward_msg: null, voice_xp: 10, ignore_channels: [], ignore_roles: [], multipliers: [], rewards: [], voice_rewards: [], prestige_enabled: false, prestige_min_level: 50, prestige_xp_mult_step: 0.1, prestige_max_count: 10 },
  economy: { daily_min: 200, daily_max: 300, work_min: 50, work_max: 150, weekly_min: 400, weekly_max: 700, monthly_min: 2000, monthly_max: 3500, streak_bonus_7: 500, streak_bonus_30: 2500, sellback_enabled: true, sellback_fraction: 0.5, mystery_min: 50, mystery_max: 900, mystery_item_chance: 0.25, bank_interest_enabled: false, bank_interest_daily_percent: 0.1, bank_interest_cap_percent: 5, bank_enabled: true, rob_enabled: false, rob_shield_hours: 12, rob_cooldown_minutes: 60, rob_success_chance: 0.4, rob_min_percent: 5, rob_max_percent: 15, rob_max_steal: 5000, rob_min_target: 200, rob_fine_min: 100, rob_fine_max: 300, search_min: 30, search_max: 120, search_cooldown_minutes: 10, crime_min: 200, crime_max: 600, crime_fail_chance: 0.4, crime_fine_min: 150, crime_fine_max: 400, crime_cooldown_minutes: 60, fish_min: 40, fish_max: 160, fish_cooldown_minutes: 15, hunt_min: 60, hunt_max: 220, hunt_fail_chance: 0.25, hunt_cooldown_minutes: 20 },
  music: { default_volume: 50, vol_step: 10, seek_step: 10, auto_panel: true, stay247: false, dj_mode: false, dj_role_id: null, max_queue: 200, max_track_minutes: 60, autoplay: false, resume_auto: false, request_channel_id: null, request_delete: true, blocked_songs: '', blocked_artists: '', blocked_words: '', voice_timer: true, sources_off: [] },
  fun: { win_bg: '', show_username: true, points_per_win: 1, tweet_name: '', event_minutes: 30, joinroles: [], vote: { vote_coins: 50, vote_weekend_mult: 2, vote_claim_ttl_days: 30 }, musicquiz: { rounds: 5, seconds: 30, coins_per_point: 0.1, xp_per_win: 0 } },
  soundboard: { cooldown_seconds: 15, max_seconds: 30, clips: [] },
  adhkar: { channel: null, interval_minutes: 30, mention_role: null, color: '#17b7ad', webhook_name: '', webhook_avatar: '' },
  duas: { channel: null, interval_minutes: 30, mention_role: null, color: '#17b7ad', webhook_name: '', webhook_avatar: '' },
  quran: { channel: null, interval_minutes: 30, mention_role: null, color: '#17b7ad', webhook_name: '', webhook_avatar: '' },
  voiceguard: { enabled: false, channel: null, log_channel: null, mode: 'single', exempt_channels: [], min_dwell_seconds: 120, warn_first: true, strikes_to_kick: 2, severe_kick: false, punishment: 'kick', timeout_minutes: 60, fallback_to_kick: false, exempt_admins: true, exempt_roles: [], extra_words: '', notice: true, voice_timer: true },
  quranradio: { channel: null, reciter: 'alafasy', autoplay: true, loop: true, volume: 80, source: 'online', local_dir: 'quran', schedule_enabled: false, schedule_start: '08:00', schedule_end: '20:00', voice_timer: true },
  learnverse: { channel: null, interval_minutes: 30, mention_role: null, color: '#17b7ad', webhook_name: '', webhook_avatar: '' },
  prayer: { schedules: [], prealert_minutes: 0, card_color: '#c9a227' },
  welcome: { dm_enabled: false, dm_message: '', dm_msg: null, welcome_msg: null, leave_msg: null, autorole_bots: null, image_enabled: false, image_bg: '', image_title: 'أهلاً بك في {serverName}', image_subtitle: 'أنت العضو رقم {memberCount}', image_text_color: '#ffffff', image_accent: '#7c5cff', image_avatar: true, image_shape: 'circle', auto_delete_minutes: 0, leave_auto_delete_minutes: 0, card_free_enabled: false, card_bg_mode: 'gradient', card_bg_color: '#12082e', card_bg_color2: '#2a1470', card_title: 'أهلاً بك في {serverName}', card_subtitle: 'أنت العضو رقم {memberNumber}', card_avatar_shape: 'circle', card_accent_color: '#7c5cff', card_text_color: '#ffffff', card_border: true, card_text_position: 'center', card_show_avatar: true },
  autoreply: { rules: [] },
  customcmds: { prefix: '!', commands: [] },
  tempvoice: { hubs: [], hub_channel: null, name_template: '🔊 {user}', user_limit: 0, panel_channel: null },
  chatgames: { enabled: false, counting_channel: null, counting_mode: 'decimal', counting_modes: {}, counting_channels: [], counting_reset: true, counting_points_per: 1, counting_milestones: [], counting_progress_every: 50, counting_champion_role: null, counting_champion_announce: true, wordchain_channel: null },
  tickets: { panels: [], log_channel: null, log_color: '#8b43f9', transcript_channel: null, transcript_format: 'both', dm_open: true, dm_open_msg: null, dm_close: true, dm_transcript_on_close: true, auto_close_hours: 0, auto_close_warn_minutes: 60, processing_category: null, support_hours: { enabled: false, start: '09:00', end: '17:00', timezone: 'Africa/Cairo', days: [], mode: 'notice', closed_message: '' }, public_transcripts_enabled: false, transcript_expire_days: 30 },
  stats: { members_channel: null, bots_channel: null, voice_channel: null, counters: [], hubs: [], min_interval_minutes: 5, max_renames_per_sweep: 10, timezone: 'Africa/Cairo' },
  backup: { auto: false, interval_hours: 24, keep: 5, schedule_time: '', schedule_tz: 'Africa/Cairo', safety_copy: true, require_typed_confirm: false, restore_preset: 'safe', include_bans: true, include_members: true, include_emojis: true, member_cap: 2000, message_export_max: 1000, restore_pace_ms: 300, restore_max_ops: 300 },
  applications: { apps: [], review_channel: null, accept_role: null, title: 'طلب تقديم', questions: [] },
  automod: { action: 'delete', timeout_minutes: 5, repeat_on: false, repeat_count: 3, mentions_on: false, mentions_limit: 5, emoji_on: false, emoji_limit: 10, caps_on: false, caps_percent: 70, exempt_channels: [], exempt_roles: [], phishing_on: true, phishing_action: 'delete', phishing_allow_domains: [], phishing_deny_domains: [], invites_on: null, invites_action: 'delete', invites_allow_own: false, links_action: 'delete', words_action: 'delete', spam_limit: 6, spam_window_ms: 5000, spam_action: null, mentions_action: 'delete', emoji_action: 'delete', caps_action: 'delete', repeat_action: 'delete', regex_on: false, regex_patterns: [], regex_action: 'delete', attach_on: false, attach_blocked_extensions: [], attach_blocked_mimes: [], attach_max_size_mb: 0, attach_spam_limit: 5, attach_spam_window_ms: 10000, attach_action: 'delete', ai_on: false, ai_action: 'delete', ai_threshold: 0.8, ai_min_length: 12, ai_cooldown_seconds: 20, ai_max_per_hour: 10, ai_guild_max_per_hour: 30 },
  autoactions: { rules: [] },
  reports: { review_channel: null, status_channel: null, mention_role: null, cooldown_minutes: 3, accept_role: null, reject_role: null, hide_reporter: false, reject_reason: true, type_message: true, type_member: true, blocked_roles: [], questions: [], accept_dm: null, reject_dm: null, accept_action: 'none', timeout_minutes: 60 },
  boosts: { channel: null, message: null, role: null, dm_enabled: false, dm_msg: null, log_channel: null, log_color: '#8b43f9' },
  voiceonline: { hubs: [], channel: null, template: '🔊 متواجدين: {count}' },
  giveaways: { start_msg: null, end_msg: null, winner_msg: null, dm_winners: false, required_roles: [], forbidden_roles: [], min_account_days: 0, win_chances: [], emoji: '🎉', button_label: 'دخول / انسحاب', button_emoji: '🎉' },
  embeds: { messages: [] },
  components: { messages: [] },
  reactionroles: { panels: [], rr_require_approval: false, rr_approval_channel: null, rr_approver_role: null, rr_max_panels: 25 },
  colors: { panels: [] },
  verify: { enabled: false, channel: null, verified_role: null, verified_roles: [], unverified_role: null, log_channel: null, title: 'التحقق من العضوية', text: 'اضغط على الزرار تحت عشان تتحقق وتدخل السيرفر.', button_label: 'تحقق', success_msg: 'تم التحقق ✅ أهلاً بيك!', min_account_days: 0, mode: null, verify_mode: null, captcha_mode: 'image', captcha_length: 5, captcha_ttl_seconds: 120, audio_captcha_enabled: false, deadline_enabled: false, deadline_minutes: 1440, deadline_action: 'kick', reminder_minutes_before: 60, final_reminder_minutes_before: 10, deadline_exempt_roles: [], gate_mode: false, web_enabled: false, web_score_threshold: 50, web_token_ttl_minutes: 15, web_review_channel: null },
  imagine: { enabled: false, channel: null, daily_limit: 5, cooldown_seconds: 60, model: 'gemini-2.5-flash-image', default_aspect: '1:1', allowed_roles: [] },
  islamiclib: { nisab_egp: 0, gold_price_egp: 0 },
  rss: { enabled: false, poll_minutes: 15, channel: null, color: '#f26522', message: '', feeds: [], x_users: [], x_mirrors: ['https://hub.slarker.me', 'https://rsshub.woodland.cafe'] },
  platformalerts: { enabled: false, kick: [], reddit: [], steam: [], podcast: [] },
  roleshop: { enabled: true, instapay_address: '', instapay_name: '', review_channel: null, staff_role_id: null, log_channel: null, max_pending_orders: 3, instructions: '' },
  cards: { free_roll_hours: 6, paid_roll_cost: 150, claim_window_seconds: 120, rarity_weight_common: 70, rarity_weight_rare: 25, rarity_weight_legendary: 5, burn_refund_common: 10, burn_refund_rare: 35, burn_refund_legendary: 120, wishlist_ping: true, trade_enabled: true, burn_enabled: true, milestone_announce: true },
  activity: { enabled: true, count_deaf: false, count_afk: false, ignore_channels: [], ignore_roles: [], retention_days: 90, sweep_seconds: 60, flush_seconds: 60, statroles_enabled: true, statrole_sweep_minutes: 15, statroles: [] },
  quiz: { enabled: false, channel: null, hour: 18, reward: 30, close_hours: 12, mention_role: null, color: '#17b7ad', contest_enabled: false, contest_channel: null, contest_rounds: 5, contest_seconds: 30, contest_min_players: 2, contest_verse_every: 3, contest_lobby_seconds: 60 },
  aichat: { enabled: false, channel: null, model: null, system_prompt: '', base_url: '', cooldown_seconds: 10, max_per_hour: 20, memory_messages: 30, memory_char_budget: 12000, summary_keep_recent: 10, allowed_models: null, model_costs: null, credits_enabled: true, cost_flat: 5, cost_per_1k_chars: 0, free_daily_calls: 3, dm_enabled: true, dm_daily_limit: 20 },
  events: { enabled: false, default_reminder_minutes: 30, announcement_channel: null, host_roles: [], default_capacity: 0 },
  reminders: { enabled: false, allow_remind_others: false, default_tz: 'Africa/Cairo', max_per_user: 10 },
  highlights: { enabled: false, blocklist: [], max_keywords: 10, min_account_days: 0, rate_limit_minutes: 10, dm_fallback_channel: true },
  reputation: { enabled: true, cooldown_hours: 12, thanks_detection: true, thanks_cooldown_hours: 12, daily_cap: 3, points_per_rep: 1, log_channel: null, global_card_enabled: true },
  settings: { dialect: 'masri' },
  achievements: { announce_channel: null, card_enabled: true, announce_enabled: true, membership_enabled: true, membership_channel: null, wrapped_enabled: true },
  quests: { enabled: true, daily_count: 3, weekly_count: 3, streak_enabled: true, streak_bonus_coins: 100, announce_channel: null },
};

const cache = new Map();
async function get(gid, service, maxAgeMs = 300000) {
  const key = `${gid}:${service}`;
  const c = cache.get(key);
  if (c && Date.now() - c.t < maxAgeMs) return c.v; // تخفيض Neon: كاش 5 دقايق افتراضيًا (حارس الصوت بيطلب 60 ثانية عشان ألفاظه الإضافية توصل بسرعة)
  try {
    const { rows } = await db.q('SELECT config FROM service_config WHERE guild_id=$1 AND service=$2', [gid, service]);
    const v = { ...(DEFAULTS[service] || {}), ...(rows[0]?.config || {}) };
    cache.set(key, { v, t: Date.now() });
    return v;
  } catch (e) {
    // قطعة اتصال لحظية (Supabase pooler) مينفعش توقّع الخدمة: آخر نسخة معروفة
    // أو الافتراضي، مع إعادة محاولة بعد 30 ثانية. لوج محلي بس — مفيش تنبيه.
    console.warn(`[config] ${service} fallback:`, e.message);
    const v = c?.v || { ...(DEFAULTS[service] || {}) };
    cache.set(key, { v, t: Date.now() - maxAgeMs + 30000 });
    return v;
  }
}

async function set(gid, service, patch) {
  await db.q(
    `INSERT INTO service_config(guild_id,service,config) VALUES($1,$2,$3)
     ON CONFLICT (guild_id,service) DO UPDATE SET config = service_config.config || EXCLUDED.config`, [gid, service, JSON.stringify(patch)]);
  cache.delete(`${gid}:${service}`);
  // إبطال فوري عند باقي بوتات العيلة (نفس قناة الداشبورد megz_config)
  db.q("SELECT pg_notify('megz_config', $1)", [JSON.stringify({ guild_id: String(gid), service })]).catch(() => {});
}

// إبطال الكاش عند وصول pg_notify('megz_config') من الداشبورد (حفظ إعدادات/
// اشتراك/حالة خدمة): gid+service معروفين = مفتاح واحد، gid بس = كل خدمات
// السيرفر، ولا حاجة = الكاش كله. الكاش نفسه (5 دقايق) يفضل احتياط لو
// الـLISTEN وقع.
function invalidate(gid, service) {
  if (gid && service) cache.delete(`${gid}:${service}`);
  else if (gid) { for (const k of [...cache.keys()]) if (k.startsWith(`${gid}:`)) cache.delete(k); }
  else cache.clear();
}

module.exports = { get, set, DEFAULTS, invalidate };
