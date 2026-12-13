# M̷e̷G̷z̷ Bot ✦

بوت ديسكورد شامل (discord.js v14 + Neon PostgreSQL).

## الميزات
- 🛡️ إدارة: ban / unban / kick / timeout / untimeout / warn / warnings / clearwarns / clear / lock / unlock / slowmode
- 🤖 حماية تلقائية: منع روابط، سبام، كلمات ممنوعة
- 👋 ترحيب ومغادرة + رتبة تلقائية + لوجات كاملة
- 🎫 نظام تذاكر بزراير
- 🎁 سحوبات (giveaway) بزر دخول
- 💰 اقتصاد: balance / daily / work / pay / gamble
- ⭐ مستويات XP + rank + لوحة متصدرين
- 🎵 موسيقى: play / pause / resume / skip / stop / queue / nowplaying / volume / loop / shuffle
- 📡 تحكم بالخدمات لكل روم: `/channels view|enable|disable|only|default|reset` (أو من الداشبورد)
- 🧰 أدوات: help / ping / botinfo / serverinfo / userinfo / avatar / poll / say
- 🎮 ترفيه: 8ball / coinflip / dice / rps / choose

## التشغيل
1. من Discord Developer Portal → Bot: فعّل **Server Members Intent** و **Message Content Intent**.
2. ضيف المتغيرات (Environment Variables): `DISCORD_TOKEN` و `DATABASE_URL` (من Neon). و `GUILD_ID` اختياري.
3. على Wispbyte: ارفع الملفات، Startup Command = `npm start` (أو `node index.js`).
4. دعوة البوت: Scopes = `bot` + `applications.commands`، وصلاحيات: Manage Roles, Manage Channels, Kick, Ban, Moderate Members, Manage Messages, View Channels, Send Messages, Embed Links, Add Reactions, Read Message History, Connect, Speak.
5. رتبة البوت لازم تكون **أعلى** من الرتب اللي هيديرها.
6. بعد التشغيل: `/setup view` ثم `/setup welcome` و `/setup logs` و `/ticketpanel`.

الجداول بتتعمل تلقائيًا أول تشغيل، والأوامر بتتنشر تلقائيًا.

## أي سيرفر + خدمات لكل روم
- البوت شغال على أي عدد سيرفرات، وكل سيرفر له إعداداته وبياناته المنفصلة.
- **سيب `GUILD_ID` فاضي** عشان الأوامر تظهر في كل السيرفرات (لو متحدد، الأوامر بتظهر في سيرفر واحد بس).
- الخدمات اللي ينفع تتحدد لكل روم: الموسيقى، الاقتصاد، المستويات (XP)، الترفيه، الأدوات، الحماية التلقائية.
- مثال: `/channels only service:الموسيقى` في روم #music يخلي الموسيقى شغالة هناك بس.
- أوامر الإدارة والإعدادات والتذاكر والسحوبات مش بتتقفل بالقواعد دي.

## الخدمات الجديدة (بتتضبط من الداشبورد)
الرد التلقائي · ريأكشن رولز · الألوان · الرومات المؤقتة · التقديمات · الإحصائيات (رومات صوتية بتتحدّث) ·
الحماية المتقدمة (بوتات، عمر الحساب، هجوم جماعي) · النسخ الاحتياطية · رتب المستويات · أنواع اللوجات.
- الرومات المؤقتة محتاجة صلاحية **Move Members** و **Manage Channels** للبوت.
- رابط الدعوة بالصلاحيات الكاملة: `https://discord.com/oauth2/authorize?client_id=CLIENT_ID&permissions=1100337245430&scope=bot%20applications.commands`

- حماية السيرفر (منع حذف الرتب والرومات) محتاجة صلاحية **View Audit Log**.
- صورة الترحيب بتتولّد بالبوت (مكتبة @napi-rs/canvas) — شغّل `npm install` بعد التحديث.

## كل الخدمات (الإصدار الموسّع)
- **السجلات**: روم ولون وتفعيل لكل حدث (عضو/رتب/رومات/رسائل/صوت/إيموجي/سيرفر) + جدول أحداث في الداشبورد.
- **التذاكر**: لوحات متعددة بأسباب، كاتيجوري مفتوحة ومغلقة، استلام، رتب دعم، سجلات ونص حوار، وأوامر `/ticket`.
- **الرومات المؤقتة**: مراكز متعددة، لوحة أزرار للمالك، وأوامر `/tempchannel`.
- **التقديمات** المتعددة + نقاط الإدارة، **البلاغات** (أمر + قوائم التطبيقات)، **الحماية** (حدود حذف/حظر/تايم أوت، مانع دخول متكرر، حماية رتب)، **الرقابة التلقائية**.
- **المستويات** (كتابة + صوت، مضاعفات، بطاقة رانك صورة)، **البوستات**، **فويس أونلاين** (مراكز)، **القيف أواي** (احتمالات ورتب مطلوبة).
- **الموسيقى**: لوحة أزرار + `/playnext /join /leave /skipto /seek /remove /search /24h /playlist`.
- **الألعاب**: `/minigame` (6 ألعاب + ضغطة سريعة) و`/game` (روليت، كراسي، إكس أو، نقاط) و`/game-event`.
- **الإسلامية**: الأذكار، الأدعية، آيات قرآنية، علمني آية وتفسير، مواقيت الصلاة والأذان (حتى 5 مدن).
- **صلاحيات إضافية مطلوبة**: Manage Webhooks (الأسماء المخصصة)، Manage Server (اختياري — لتتبع الدعوات).
