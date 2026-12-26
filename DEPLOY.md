# خطوات رفع التطبيق على GitHub وVercel

المشروع جاهز للرفع. الكود كله محفوظ في Git محليًا (commit أول واحد)، وناقص بس ترفعه على GitHub وتوصله بـ Vercel.

## اللي هتحتاجه

- حساب GitHub (مجاني).
- حساب Vercel (مجاني) — تقدر تدخل بيه بحساب GitHub.
- القيم السرية الموجودة في ملف `.env.local` عندك على الجهاز. الملف ده **مش** هيترفع على GitHub.

## 1) ارفع الكود على GitHub

1. من GitHub اضغط **New repository**.
2. اختار اسم (مثال: `prayer-times`)، خليه Private أو Public، **متعلّمش** على "Add a README"، واضغط **Create repository**.
3. انسخ رابط الريبو (هيكون شكله `https://github.com/<اسم-حسابك>/prayer-times.git`).
4. في فولدر المشروع على جهازك شغّل:

   ```bash
   git remote add origin https://github.com/<اسم-حسابك>/prayer-times.git
   git branch -M main
   git push -u origin main
   ```

   لو طلب تسجيل دخول، استخدم GitHub CLI أو Personal Access Token (من GitHub: Settings ← Developer settings ← Personal access tokens ← Fine-grained tokens، واديله صلاحية الكود على الريبو ده).

> لو ظهر خطأ `remote origin already exists` يبقى الريموت متضاف قبل كده، كمّل على طول بـ `git push -u origin main`.

## 2) انشر على Vercel

1. افتح [vercel.com](https://vercel.com) واضغط **Add New ← Project**.
2. اختار **Import Git Repository** واختار الريبو اللي عملته.
3. الإعدادات هتكون تلقائية: Framework = **Next.js**، Build Command = `next build`. متغيرش حاجة.
4. قبل ما تضغط Deploy، افتح **Environment Variables** وضيف المتغيرات دي (القيم من ملف `.env.local` عندك):

   | الاسم | القيمة |
   | --- | --- |
   | `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | المفتاح العام للإشعارات |
   | `VAPID_PRIVATE_KEY` | المفتاح الخاص للإشعارات |
   | `VAPID_SUBJECT` | القيمة اللي في `.env.local` (بتبدأ بـ `mailto:`) |
   | `CRON_SECRET` | السر بتاع مشغّل الإشعارات |

5. اضغط **Deploy** واستنى دقيقة. هيظهرلك رابط زي `https://prayer-times-xxxx.vercel.app`.

## 3) فعّل تخزين الأجهزة (Vercel Blob) — مهم للإشعارات

التطبيق بيحفظ اشتراكات الأجهزة عشان يبعت الإشعارات. على Vercel لازم تخزين دائم:

1. من صفحة المشروع في Vercel: **Storage ← Create Database ← Blob**.
2. اختار اسم (مثال: `devices`) واضغط Create، وبعدين **Connect to Project** واختار المشروع.
3. Vercel هيضيف متغير `BLOB_READ_WRITE_TOKEN` لوحده.
4. اعمل **Redeploy** من تبويب Deployments (زرار ⋯ ← Redeploy) عشان المتغير الجديد يشتغل.

> من غير الخطوة دي، اشتراكات الإشعارات مش هتتحفظ على Vercel وهيبعتلك خطأ 500 وقت التفعيل.

## 4) خلّي الإشعارات تتبعت لوحدها (GitHub Actions)

ملف التشغيل موجود جاهز في `.github/workflows/notify.yml` وبيشتغل كل 5 دقايق.

1. في GitHub: افتح الريبو ← **Settings ← Secrets and variables ← Actions ← New repository secret**.
2. ضيف سرّين:
   - `APP_URL` = رابط Vercel، من غير `/` في الآخر (مثال: `https://prayer-times-xxxx.vercel.app`).
   - `CRON_SECRET` = نفس القيمة اللي حطيتها في Vercel.
3. للتجربة اليدوية: تبويب **Actions ← Send prayer reminders ← Run workflow**.

> GitHub أحيانًا بيأخر الجدولة دقايق زيادة عن 5 دقايق، وده طبيعي. لو الـ workflow فشل، هتلاقي رسالة الخطأ في تبويب Actions.

## 5) جرّب على الموبايل

- **آيفون:** افتح الرابط من Safari ← زر المشاركة ← **إضافة إلى الشاشة الرئيسية** ← افتح التطبيق من الأيقونة ← الإعدادات: حدد موقعك واضغط حفظ ← **فعّل الإشعارات** ← **ابعت إشعار تجربة**.
- **أندرويد:** افتح الرابط من Chrome ← **فعّل الإشعارات** (وثبّته من قائمة المتصفح: "إضافة إلى الشاشة الرئيسية" أحسن).
- تأكد إن مكتوب "الإشعارات مفعّلة ✓".
- **ودجت الآيفون:** بعد النشر افتح التطبيق من رابط Vercel ← قسم "ودجت الشاشة الرئيسية" ← انسخ الكود (هيكون فيه رابط Vercel تلقائيًا) ← الصقه في Scriptable.

## 6) أي تحديث بعد كده

```bash
git add -A
git commit -m "وصف التعديل"
git push
```

Vercel هيعمل نشر جديد لوحده مع كل push على `main`.

## ملاحظات مهمة

- متحطش قيم `VAPID_PRIVATE_KEY` ولا `CRON_SECRET` في الكود ولا في أي commit ولا في الشات.
- لو غيّرت مفاتيح VAPID، الأجهزة اللي فعّلت الإشعارات قبل كده لازم تضغط "إيقاف الإشعارات" وبعدين "فعّل الإشعارات" تاني.
- `/api/cron/notify` محمي بـ `Authorization: Bearer CRON_SECRET`، و`/api/widget` مفتوح للودجت.
- لو غيّرت اسم أو مكان ملفات أيقونات التطبيق بعد كده، اعمل commit وpush عادي.
