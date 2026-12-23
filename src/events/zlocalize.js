// لغات البوت: (1) أوصاف الأوامر بالإنجليزي لمستخدمي ديسكورد الإنجليزي (en-US/en-GB)،
// (2) سيرفر لغته English (من الداشبورد > اللغة): ردود الأوامر والأزرار بتتترجم تلقائيًا (قاموس + ترجمة جوجل مع كاش).
// لو الترجمة فشلت أو اتأخرت الرد بيروح بالعربي زي ما هو. مفيش تعديل على ملفات موجودة.
const D = require('discord.js');
const db = require('../db');
const cfg = require('../config');

const DICT = {
"أوسمة الإنجاز: عرض، الناقص، ولوحة الجامعين | Achievement badges": "Achievement badges: view, missing, collectors",
"الشارات اللي مع عضو (نقاط وندرة)": "A member's badges (points and rarity)",
"الشارات الناقصة وتقدّمك فيها": "Missing badges and your progress",
"لوحة أكتر الأعضاء جمعًا للشارات": "Top badge collectors",
"🎁 ملخص السنة: رسائلك وصوتك وانتصاراتك": "Year recap: messages, voice and wins",
"خمّن المكان من الدليل 🗺️": "Guess the place from the clue",
"دليل واحد — كل دليل إضافي بينقّص الدرجة 💡": "One clue; extra clues lower the score",
"الحرف الناقص من الكلمة 🔤": "The missing letter",
"أسئلة ببجي موبايل 🍗": "PUBG Mobile quiz",
"نوع الكلمة السرية": "Secret word type",
"عادي": "Normal",
"أمثال مصرية": "Egyptian proverbs",
"متجر البطاقة: الثيمات والدابل وسجل العملات": "Card shop: themes, double XP, coin ledger",
"عرض المتجر": "View shop",
"شراء دابل XP (24 ساعة)": "Buy double XP (24h)",
"سجل حركات العملات": "Coin ledger",
"اسم ثيم من المتجر لشرائه وتفعيله (مثال: nebula)": "Theme name to buy and equip",
"شارات تعرضها على بطاقتك: مفاتيح بفواصل (لحد 6) أو none للإلغاء": "Badges on your card: comma keys (max 6) or none",
"خلّي حالتك AFK لحد ما ترجع": "Set yourself AFK until you are back",
"السبب (اختياري)": "Reason (optional)",
"السبب": "Reason",
"إدارة التقديمات": "Manage applications",
"عرض التقديمات قيد الانتظار": "Show pending applications",
"نقاط الإدارة في معالجة التقديمات": "Staff points for handling applications",
"عرض النقاط": "Show points",
"عضو (اختياري)": "Member (optional)",
"تعيين نقاط عضو": "Set a member's points",
"العضو": "Member",
"النقاط": "Points",
"تصفير النقاط": "Reset points",
"عضو (فاضي = السيرفر كله)": "Member (empty = whole server)",
"سجّل عيد ميلادك": "Register your birthday",
"سجّل أو غيّر عيد ميلادك": "Set or change your birthday",
"اليوم": "Day",
"الشهر": "Month",
"امسح عيد ميلادك": "Remove your birthday",
"تحديد الخدمات المسموحة في كل روم": "Choose which services are allowed in each channel",
"عرض أماكن تشغيل كل خدمة": "Show where each service is enabled",
"تفعيل خدمة في روم": "Enable a service in a channel",
"الخدمة": "Service",
"الروم (الافتراضي: الروم الحالي)": "Channel (default: current channel)",
"تعطيل خدمة في روم": "Disable a service in a channel",
"تشغيل الخدمة في الروم ده بس وتعطيلها في الباقي": "Enable the service in this channel only and disable it elsewhere",
"الرومات الجديدة: الخدمات شغالة فيها ولا لأ": "New channels: services on or off by default",
"true = شغالة تلقائيًا": "true = on by default",
"مسح كل القواعد (كل الخدمات شغالة في كل الرومات)": "Clear all rules (every service on in every channel)",
"رصيدك أو رصيد عضو": "Your balance or a member's",
"مكافأتك اليومية": "Your daily reward",
"اشتغل واكسب فلوس (كل ساعة)": "Work and earn money (hourly)",
"حوّل فلوس لعضو": "Send money to a member",
"المبلغ": "Amount",
"قامر بمبلغ (احتمال الكسب 45%)": "Gamble an amount (45% chance to win)",
"مستواك أو مستوى عضو": "Your level or a member's",
"لوحة المتصدرين": "Leaderboard",
"النوع": "Type",
"اسأل الكرة السحرية": "Ask the magic 8-ball",
"سؤالك": "Your question",
"رمي عملة": "Flip a coin",
"رمي نرد": "Roll a die",
"عدد الأوجه (افتراضي 6)": "Number of sides (default 6)",
"حجر ورقة مقص": "Rock paper scissors",
"اختيارك": "Your choice",
"اختار لك من خيارات": "Pick one of your options for you",
"افصل بينهم بفاصلة: بيتزا, برجر, كشري": "Separate with commas: pizza, burger, koshari",
"ألعاب سريعة — أول واحد يجاوب يكسب": "Quick games, first to answer wins",
"اكتب الجملة بسرعة": "Type the sentence fast",
"جمّع الكلمة من حروف متفرقة": "Build the word from scattered letters",
"رتّب الحروف": "Unscramble the letters",
"خمّن العلم": "Guess the flag",
"رتّب الأرقام": "Sort the numbers",
"لاقي الإيموجي المختلف": "Find the different emoji",
"أسرع ضغطة على الزر": "Fastest button click",
"ألعاب جماعية ونقاط الألعاب": "Group games and game points",
"روليت الإقصاء": "Elimination roulette",
"لعبة الكراسي": "Musical chairs",
"إكس أو ضد عضو": "Tic-tac-toe against a member",
"الخصم": "Opponent",
"نقاط الألعاب": "Game points",
"لوحة النقاط": "Points leaderboard",
"تصفير النقاط (عضو أو الكل)": "Reset points (a member or everyone)",
"عضو (فاضي = الكل)": "Member (empty = everyone)",
"حدث ألعاب سريعة تلقائي في الروم الحالي": "Automatic quick-games event in this channel",
"بدء الحدث": "Start the event",
"إيقاف الحدث": "Stop the event",
"إيقاف اللعبة المستمرة في الروم ده": "Stop the continuous game in this channel",
"تشغيل اللعبة المستمرة في الروم ده": "Start the continuous game in this channel",
"اعمل رسالة بشكل تويتة": "Make a message styled as a tweet",
"النص": "Text",
"ألعاب إضافية بجولات متتالية": "Extra games with back-to-back rounds",
"أسئلة معلومات عامة (متتالية)": "General knowledge questions (rounds)",
"احسبها (سباق حساب متتالي)": "Math race (rounds)",
"كمّل المثل": "Complete the proverb",
"من هو المشهور؟": "Who is the famous person?",
"خمّن الفيلم من الإيموجي": "Guess the movie from emojis",
"خمّن العاصمة": "Guess the capital",
"ترجم بسرعة": "Translate fast",
"خمّن الرقم من 1 لـ 100": "Guess the number from 1 to 100",
"الشنق": "Hangman",
"تحدي الذاكرة": "Memory challenge",
"صح ولا خطأ": "True or false",
"أسئلة كروية (⚽ مجموعة كبيرة)": "Football questions (large set)",
"قصة جماعية": "Group story",
"كلمة السر (وردل عربي)": "Word puzzle (Arabic Wordle)",
"حجر ورقة مقص ضد البوت": "Rock paper scissors against the bot",
"لعبة المافيا الجماعية": "Group Mafia game",
"إيقاف الجولات المتتالية في الروم": "Stop the back-to-back rounds in the channel",
"ترتيب نقاط الألعاب هذا الأسبوع": "This week's game points ranking",
"إدارة السحوبات": "Manage giveaways",
"بدء سحب": "Start a giveaway",
"الجائزة": "Prize",
"المدة: 30m أو 2h أو 1d": "Duration: 30m, 2h or 1d",
"عدد الفائزين": "Number of winners",
"إنهاء سحب فورًا": "End a giveaway now",
"رقم السحب": "Giveaway ID",
"اختيار فائز جديد": "Pick a new winner",
"شوف عدد الدعوات بتاعتك أو بتاعة عضو": "See your invite count or a member's",
"العضو (الافتراضي إنت)": "Member (default: you)",
"أكتر ناس جابت أعضاء للسيرفر": "Top inviters of the server",
"ختمة جماعية للقرآن الكريم": "Group Quran khatma",
"ابدأ ختمة جماعية في الروم ده (للإدارة)": "Start a group khatma in this channel (staff)",
"شوف تقدّم الختمة الحالية": "See the current khatma progress",
"اقفل الختمة الحالية (للإدارة)": "Close the current khatma (staff)",
"حظر عضو": "Ban a member",
"حظر مؤقت (بيتفك لوحده)": "Temporary ban (lifts automatically)",
"المدة: 1h أو 3d (من دقيقة لـ 365 يوم)": "Duration: 1h or 3d (1 minute to 365 days)",
"سجل عقوبات عضو (بأرقام الـ cases)": "A member's punishment history (case numbers)",
"فك حظر عضو": "Unban a member",
"ID العضو": "Member ID",
"طرد عضو": "Kick a member",
"كتم عضو لفترة (تايم أوت)": "Timeout a member for a while",
"المدة: 10m أو 2h أو 1d": "Duration: 10m, 2h or 1d",
"إلغاء التايم أوت عن عضو": "Remove a member's timeout",
"تحذير عضو (الإجراء التلقائي من الداشبورد)": "Warn a member (automatic action set in the dashboard)",
"عرض تحذيرات عضو": "Show a member's warnings",
"مسح كل تحذيرات عضو": "Clear all of a member's warnings",
"مسح رسائل من الروم": "Delete messages from the channel",
"العدد (1-100)": "Amount (1-100)",
"قفل الروم الحالي": "Lock this channel",
"فتح الروم الحالي": "Unlock this channel",
"ضبط السلو مود للروم": "Set the channel slowmode",
"بالثواني (0 للإلغاء)": "In seconds (0 to disable)",
"تشغيل أغنية (اسم أو رابط YouTube / SoundCloud / Spotify)": "Play a song (name or YouTube / SoundCloud / Spotify link)",
"اسم الأغنية أو الرابط": "Song name or link",
"إيقاف مؤقت": "Pause",
"استكمال التشغيل": "Resume playback",
"تخطي الأغنية الحالية": "Skip the current song",
"إيقاف الموسيقى ومسح القائمة": "Stop the music and clear the queue",
"عرض قائمة التشغيل": "Show the queue",
"الأغنية الشغالة دلوقتي": "Now playing",
"ضبط مستوى الصوت": "Set the volume",
"من 1 إلى 100": "From 1 to 100",
"تكرار": "Loop",
"النمط": "Mode",
"خلط ترتيب القائمة": "Shuffle the queue",
"إضافة مقطع ليتشغّل بعد الحالي": "Add a track to play after the current one",
"انضمام البوت لرومك الصوتي": "Make the bot join your voice channel",
"مغادرة الروم الصوتي": "Leave the voice channel",
"الانتقال لمقطع معين في القائمة": "Jump to a track in the queue",
"رقمه في القائمة": "Its position in the queue",
"الانتقال لوقت داخل المقطع": "Seek to a time in the track",
"الثانية": "Second",
"إزالة مقطع من القائمة": "Remove a track from the queue",
"رقمه": "Its position",
"إبقاء البوت في الروم الصوتي 24 ساعة (شغّال/مقفول)": "Keep the bot in the voice channel 24/7 (on/off)",
"تفعيل": "Enable",
"البحث عن مقطع واختياره": "Search for a track and pick it",
"قوائم التشغيل الخاصة بيك": "Your playlists",
"إنشاء قائمة": "Create a playlist",
"الاسم": "Name",
"حذف قائمة": "Delete a playlist",
"إضافة مقطع (الحالي أو بحث)": "Add a track (current or search)",
"القائمة": "Playlist",
"اسم/رابط (فاضي = المقطع الحالي)": "Name/link (empty = current track)",
"إزالة مقطع من قائمة": "Remove a track from a playlist",
"عرض قائمة": "Show a playlist",
"تشغيل قائمة": "Play a playlist",
"تغيير اسم قائمة": "Rename a playlist",
"الاسم الحالي": "Current name",
"الاسم الجديد": "New name",
"عرض كل قوائمك": "Show all your playlists",
"اعمل تصويت بأزرار": "Create a poll with buttons",
"سؤال التصويت": "Poll question",
"الاختيار الأول": "First option",
"الاختيار التاني": "Second option",
"اختيار تالت": "Third option",
"اختيار رابع": "Fourth option",
"اختيار خامس": "Fifth option",
"مدة التصويت بالدقايق (الافتراضي من الداشبورد)": "Poll duration in minutes (default from the dashboard)",
"أوامر الحماية": "Protection commands",
"استرجاع رتب الإدارة اللي الحماية شالتها من عضو": "Restore staff roles that protection removed from a member",
"تشغيل أو إيقاف حماية دخول البوتات": "Turn bot-join protection on or off",
"true = طرد أي بوت جديد": "true = kick any new bot",
"ذكّرني بحاجة": "Remind me of something",
"اعمل تذكير": "Create a reminder",
"بعد قد إيه: 30m أو 2h أو 1d": "After how long: 30m, 2h or 1d",
"أفكرك بإيه": "What to remind you of",
"تذكيراتك": "Your reminders",
"الغي تذكير": "Cancel a reminder",
"رقم التذكير": "Reminder number",
"الإبلاغ عن عضو للإدارة": "Report a member to the staff",
"العضو المُبلَّغ عنه": "Reported member",
"اطلب دخول شانل مقفول (الطلب بيروح لمالك السيرفر)": "Request access to a locked channel (goes to the server owner)",
"إعدادات البوت للسيرفر": "Bot settings for the server",
"روم الترحيب": "Welcome channel",
"الروم": "Channel",
"رسالة مخصصة: {user} {server} {count}": "Custom message: {user} {server} {count}",
"روم المغادرة": "Leave channel",
"روم اللوجات": "Logs channel",
"رتبة تلقائية للأعضاء الجدد": "Automatic role for new members",
"الرتبة": "Role",
"الحماية التلقائية": "Automod",
"منع الروابط": "Block links",
"منع السبام": "Block spam",
"كلمات ممنوعة مفصولة بفاصلة (- لمسحها)": "Banned words separated by commas (- to clear)",
"تعطيل ميزة": "Disable a feature",
"الميزة": "Feature",
"عرض الإعدادات الحالية": "Show current settings",
"متجر النقاط": "Points shop",
"عرض العروض": "Show offers",
"شراء عرض": "Buy an offer",
"رقم العرض (من /shop list)": "Offer number (from /shop list)",
"رصيد نقاطك في المتجر": "Your shop points balance",
"رسالة ثابتة تحت آخر شات في الروم": "Sticky message below the latest chat in the channel",
"ثبّت رسالة في الروم ده": "Pin a sticky message in this channel",
"نص الرسالة": "Message text",
"شيل الرسالة الثابتة من الروم ده": "Remove the sticky message from this channel",
"ابعت اقتراح للسيرفر": "Send a suggestion to the server",
"اكتب اقتراحك": "Write your suggestion",
"التحكم في الروم الصوتي المؤقت": "Control your temporary voice channel",
"قفل الروم الصوتي المؤقت بتاعك": "Lock your temporary voice channel",
"فتح الروم": "Unlock the channel",
"إخفاء الروم": "Hide the channel",
"إظهار الروم": "Show the channel",
"طرد عضو من رومك": "Kick a member from your channel",
"حظر عضو من رومك": "Ban a member from your channel",
"السماح لعضو بدخول رومك": "Allow a member into your channel",
"إلغاء السماح لعضو": "Remove a member's access",
"نقل ملكية الروم": "Transfer channel ownership",
"استلام ملكية روم مالكه خرج": "Claim a channel whose owner left",
"حذف رومك المؤقت": "Delete your temporary channel",
"تغيير اسم الروم": "Rename the channel",
"حد الأعضاء": "Member limit",
"0-99": "0-99",
"إرسال لوحة فتح التذاكر في الروم الحالي": "Send the ticket panel in this channel",
"كاتيجوري التذاكر": "Ticket category",
"رتبة الدعم": "Support role",
"إدارة التذكرة الحالية": "Manage the current ticket",
"إغلاق التذكرة": "Close the ticket",
"إعادة فتح التذكرة": "Reopen the ticket",
"إضافة عضو للتذكرة": "Add a member to the ticket",
"إزالة عضو من التذكرة": "Remove a member from the ticket",
"استلام مسؤولية التذكرة": "Claim the ticket",
"ترك مسؤولية التذكرة": "Unclaim the ticket",
"تغيير اسم التذكرة": "Rename the ticket",
"حذف التذكرة": "Delete the ticket",
"إرسال إشعار لصاحب التذكرة": "Notify the ticket owner",
"لعبة أسئلة بتصعب والجايزة عملات (من سيربح)": "Trivia that gets harder, coins as the prize",
"الموضوع": "Topic",
"قائمة كل أوامر البوت": "List of all bot commands",
"سرعة استجابة البوت": "Bot response speed",
"معلومات عن البوت": "Information about the bot",
"معلومات السيرفر": "Server information",
"معلومات عضو": "Member information",
"صورة العضو": "Member avatar",
"عمل تصويت": "Create a poll",
"السؤال": "Question",
"الاختيار 1": "Option 1",
"الاختيار 2": "Option 2",
"الاختيار 3": "Option 3",
"الاختيار 4": "Option 4",
"خلي البوت يكتب رسالة": "Make the bot write a message",
"سجل عقوبات عضو": "A member's punishment record",
"تحذير عضو (إجراء تلقائي من الداشبورد)": "Warn a member (automatic action from the dashboard)",
"League of Legends: بروفايل ورانك ومباريات وروتيشن": "League of Legends: profile, rank, matches, rotation",
"بروفايل لاعب: مستوى ورانك وأعلى أبطال": "Player profile: level, rank, top champions",
"الأبطال المجانيين الأسبوع ده": "This week's free champions",
"آخر مباراة لعبها": "Last match played",
"آخر ٣ مباريات": "Last 3 matches",
"اربط حساب Riot بتاعك عشان الأوامر تستخدمه تلقائيًا": "Link your Riot account for automatic use",
"Riot ID بصيغة Name#TAG (فاضي = حسابك المرتبط)": "Riot ID as Name#TAG (empty = linked account)",
"المنطقة (الافتراضي EUW)": "Region (default EUW)",
"EUW (أوروبا غرب)": "EUW (Europe West)",
"EUNE (أوروبا شمال/شرق)": "EUNE (Europe Nordic/East)",
"TR (تركيا)": "TR (Turkey)",
"NA (أمريكا)": "NA (North America)",
"KR (كوريا)": "KR (Korea)",
"تتبع حسابات Steam و CS2": "Track Steam and CS2 accounts",
"بروفايل Steam وأكتر ألعاب لعبها": "Steam profile and most played games",
"إحصائيات Counter-Strike 2": "Counter-Strike 2 stats",
"اربط حساب Steam بتاعك": "Link your Steam account",
"SteamID64 أو اسم الحساب أو رابط البروفايل (فاضي = المرتبط)": "SteamID64, account name, or profile URL (empty = linked)",
"SteamID64 أو اسم الحساب أو رابط البروفايل": "SteamID64, account name, or profile URL",
"وقت الصوت": "Voice time",
"كلمة البحث": "Search term",
};
const AR = /[\u0600-\u06FF]/g;
const LAT = /[A-Za-z]/g;
const EN = ['en-US', 'en-GB'];

// ---------- 1) أوصاف الأوامر ----------
function enOf(s) {
  if (!s) return null;
  if (DICT[s]) return DICT[s];
  const m = / \| (.+)$/.exec(s); // أوامر جديدة مكتوبة "عربي | English"
  return m ? m[1] : null;
}
function loc(b) {
  const e = enOf(b.description);
  // en-US بس: en-GB كانت نسخة مطابقة وبتضاعف حجم حمولة الأوامر (وديسكورد بيرجع
  // لـ en-US تلقائيًا لو en-GB مش موجودة) — مهم خصوصًا بعد تجميع الأوامر في
  // مجموعات كبيرة (/music و /mod) عشان تفضل تحت حد الـ 8000 حرف للأمر الواحد.
  if (e && e.length <= 100) b.description_localizations = { ...(b.description_localizations || {}), 'en-US': e.slice(0, 100) };
  for (const c of b.choices || []) { const n = enOf(c.name); if (n && n.length <= 100 && !c.name_localizations) c.name_localizations = { 'en-US': n }; }
  for (const o of b.options || []) loc(o);
}
function localizeCommands(client) {
  let n = 0;
  for (const c of client.commands.values()) { try { if (c.data?.description !== undefined) { loc(c.data); n++; } } catch { /* */ } }
  return n;
}

// ---------- 2) ترجمة الردود ----------
let ready = null;
function init() {
  if (!ready) ready = db.q('CREATE TABLE IF NOT EXISTS i18n_cache (h TEXT PRIMARY KEY, src TEXT, en TEXT, at TIMESTAMPTZ DEFAULT now())').catch((e) => { ready = null; throw e; });
  return ready;
}
const mem = new Map();
const hash = (s) => require('crypto').createHash('sha1').update(s).digest('hex');
let warnAt = 0;

function mask(s) {
  const toks = [];
  const t = s.replace(/<[^>\s]+>|https?:\/\/\S+|`[^`]*`|\{[A-Za-z_]+\}|\d+(?:[.,:]\d+)*/g, (m) => { toks.push(m); return `[${toks.length - 1}]`; });
  return { t, toks };
}
const unmask = (s, toks) => { let ok = true; const out = s.replace(/\[\s*(\d+)\s*\]/g, (m, i) => (toks[i] === undefined ? ((ok = false), m) : toks[i])); return ok && toks.every((_, i) => out.includes(toks[i])) ? out : null; };

async function mt(text) {
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=ar&dt=t&tl=en&q=' + encodeURIComponent(text);
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  if (!Array.isArray(j) || !Array.isArray(j[0])) throw new Error('unexpected response');
  return j[0].map((x) => (x && x[0]) || '').join('').trim();
}

const inflight = new Map();
async function trText(s) {
  const ar = (s.match(AR) || []).length; if (!ar) return s;
  if ((s.match(LAT) || []).length >= 0.6 * ar) return s; // مكتوبة بلغتين أصلًا
  if (DICT[s]) return DICT[s];
  const { t, toks } = mask(s);
  const key = hash(t);
  let en = mem.get(key);
  if (!en) {
    try { await init(); const r = await db.q('SELECT en FROM i18n_cache WHERE h=$1', [key]); en = r.rows[0]?.en; } catch { /* */ }
    if (en) mem.set(key, en);
  }
  if (!en) {
    let p = inflight.get(key);
    if (!p) {
      p = (async () => {
        const out = await mt(t);
        if (out) { mem.set(key, out); db.q('INSERT INTO i18n_cache(h,src,en) VALUES($1,$2,$3) ON CONFLICT (h) DO NOTHING', [key, t.slice(0, 1000), out]).catch(() => {}); }
        return out;
      })().finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    try { en = await p; } catch (e) { if (Date.now() - warnAt > 3600000) { warnAt = Date.now(); console.error('[i18n] translation failed:', e.message); } return s; }
  }
  return unmask(en, toks) || s;
}

async function trPayload(o) {
  if (typeof o === 'string') return trText(o);
  if (!o || typeof o !== 'object') return o;
  const out = { ...o };
  const jobs = [];
  if (typeof out.content === 'string') jobs.push(trText(out.content).then((v) => { out.content = v; }));
  if (Array.isArray(out.embeds)) {
    out.embeds = out.embeds.map((x) => {
      const e = x && typeof x.toJSON === 'function' ? x.toJSON() : { ...x };
      const f = (obj, k) => { if (obj && typeof obj[k] === 'string') jobs.push(trText(obj[k]).then((v) => { obj[k] = v; })); };
      f(e, 'title'); f(e, 'description');
      if (e.footer) { e.footer = { ...e.footer }; f(e.footer, 'text'); }
      if (e.author) { e.author = { ...e.author }; f(e.author, 'name'); }
      if (Array.isArray(e.fields)) e.fields = e.fields.map((fl) => { const n = { ...fl }; f(n, 'name'); f(n, 'value'); return n; });
      return e;
    });
  }
  await Promise.race([Promise.allSettled(jobs), new Promise((r) => setTimeout(r, 1500))]);
  return out;
}

const langCache = new Map();
async function isEn(gid) {
  if (!gid) return false;
  const c = langCache.get(gid); if (c && c.t > Date.now()) return c.v;
  let v = false; try { v = (await cfg.get(gid, 'language'))?.language === 'en'; } catch { /* */ }
  langCache.set(gid, { v, t: Date.now() + 30000 });
  return v;
}

let patched = false;
function patch() {
  if (patched) return; patched = true;
  for (const cls of [D.CommandInteraction, D.MessageComponentInteraction, D.ModalSubmitInteraction]) {
    for (const m of ['reply', 'editReply', 'followUp', 'update']) {
      const orig = cls.prototype[m]; if (!Object.prototype.hasOwnProperty.call(cls.prototype, m) || typeof orig !== 'function') continue;
      cls.prototype[m] = async function (opts, ...rest) {
        let o = opts;
        try { if (await isEn(this.guildId)) o = await trPayload(opts); } catch { o = opts; }
        return orig.call(this, o, ...rest);
      };
    }
  }
}

module.exports = [{
  name: D.Events.ClientReady, once: true,
  execute: (client) => {
    const n = localizeCommands(client); // لازم قبل نشر الأوامر
    patch();
    console.log(`[i18n] localized ${n} commands (en)`);
  },
}];
module.exports._t = { trText, trPayload, localizeCommands, DICT, mask, unmask, setMT: (f) => { module.exports._mt = f; } };
