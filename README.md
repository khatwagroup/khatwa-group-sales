# نظام السيلز — خطوة جروب

أبلكيشن ويب (PWA) على Firebase (مشروع `khatwa-group-sales`) ومرفوع على GitHub Pages:
https://khatwagroup.github.io/khatwa-group-sales/

النظام ده منفصل تماماً عن نظام إدارة المالية (مشروع Firebase «khatwa group» وريبو khatwagroup.github.io).

## الملفات
- `index.html` و`css/style.css` و`js/app.js`: الأبلكيشن.
- `js/config.js`: عنوان مشروع Firebase، وإيميل المدير، ومفتاح التنبيهات `VAPID_KEY`.
- `firestore.rules`: قواعد الحماية. تتنسخ في Firebase ← Firestore ← Rules ← Publish.
- `sw.js`: بيخلي الأبلكيشن يتثبت على الموبايل، وبيستقبل التنبيهات.
- `guide.html` و`guide/`: الشرح بالصور لكل دور.
- `.github/workflows/reminders.yml` و`tools/reminders.mjs`: بيبعتوا التنبيهات (10 الصبح، و6 بالليل، والتاسكات الجديدة). بيشتغلوا على GitHub كل ربع ساعة ومجاناً.

## البيانات (Firestore)
- `users`: الحسابات والصلاحيات.
- `visits`: الزيارات.
- `daily`: التقارير اليومية (الصبح وآخر اليوم).
- `tasks`: التاسكات.
- `leads`: عملاء مستنيين عرض.
- `kpiRatings`: تقييمات البنود الإضافية.
- `settings/main`: الإعدادات.
- `pushTokens`: أجهزة التنبيهات.

## تشغيل التنبيهات (مرة واحدة بس)
1. Firebase ← ⚙️ Project settings ← Cloud Messaging ← Web Push certificates ← Generate key pair. انسخ المفتاح وحطه في `VAPID_KEY` في `js/config.js`.
2. Firebase ← ⚙️ Project settings ← Service accounts ← Generate new private key. هينزل ملف JSON. **ماتبعتهوش لحد.**
3. GitHub ← الريبو ← Settings ← Secrets and variables ← Actions ← New repository secret. الاسم `FIREBASE_SERVICE_ACCOUNT`، والقيمة كل اللي جوه ملف الـ JSON.
4. GitHub ← Actions ← «تنبيهات السيلز» ← Run workflow، عشان تتأكد إنه شغال.

الآيفون بيستقبل التنبيهات بس لو الأبلكيشن متثبت على الشاشة الرئيسية (iOS 16.4 أو أحدث).
