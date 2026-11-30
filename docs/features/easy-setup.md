# نصب آسان (از ۲.۱۸۲.۰)

راه‌اندازی پنل از صفر، مرحله‌به‌مرحله و با راهنما — برای کسی که هیچ آشنایی با سیستم ندارد.
در سایدبار پایین ریل، بالای «تنظیمات» (ماژول `setup` با `direct: true` در `components/admin/modules.ts`:
کلیک ریل مستقیم به `/admin/setup` می‌رود، منوی شناور ندارد).

## فایل‌ها

| فایل | نقش |
|---|---|
| `lib/setup/steps.ts` | تعریف مرحله‌ها (بی Prisma): فاز، چرا، قدم‌ها، نکته، دکمه‌ها، `inline`، `optional`، `when(profile)`، دقیقه |
| `lib/setup/status.ts` | وضعیت ذخیره‌شده (`StoreSettings.setupWizard`) و سنجش خودکار «انجام شد» هر مرحله از داده‌ها؛ `setupOverview` با فیلتر دسترسی و بسته |
| `app/api/admin/setup/route.ts` | GET (مرحله‌ها + فرم مشخصات؛ `?summary=1` برای کارت پیشخوان)، PATCH (profile، skip/unskip، done/undone، dismissed، current، store) |
| `components/admin/setup/EasySetup.tsx` | صفحه: سربرگ با حلقه‌ی پیشرفت، فهرست مرحله‌ها به تفکیک فاز، کارت مرحله، ناوبری |
| `components/admin/setup/SetupReturnPill.tsx` | دکمه‌ی شناور «بازگشت به نصب آسان» (localStorage `easySetup.return`، ۶ ساعت) و کارت پیشخوان `SetupNudge` |

دسترسی: بخش `settings` در `lib/admin-sections.ts` (مجوز `PANEL_SETTINGS`). مرحله‌ای که هیچ دکمه‌اش برای کاربر
باز نمی‌شود (دسترسی یا بسته) نمی‌آید؛ فرم حسابداری مسیر `/api/admin/accounting/setup` را صدا می‌زند که مجوز خودش را دارد.

## مرحله‌ها

نوع کسب‌وکار (`profile`): کانال‌ها `online` / `shop` / `market` و حسابداری `internal` / `none` — فقط مرحله‌های مربوط دیده می‌شوند.
حسابداری بیرونی (حسابان) عمداً در نصب آسان نیست.

| فاز | مرحله‌ها | «انجام شد» خودکار |
|---|---|---|
| شروع | profile (فرم)، store (فرم) | profile ذخیره شده؛ `storeName` و `sitePhone` |
| حسابداری | accounting (فرم سال مالی)، treasury، items، opening، pos (حضوری) | حالت INTERNAL؛ حساب BANK؛ `AccItem`؛ حرکت OPENING یا سند OPENING؛ صندوق فعال |
| فروشگاه اینترنتی | categories، products، payment، shipping، sms، appearance (اختیاری) | دسته؛ محصول فعال؛ درگاه روشن با مرچنت یا شماره کارت؛ روش ارسال + آدرس فرستنده؛ کلید + الگوی OTP + روشن؛ اسلاید و ویجت |
| بازارگاه | integSettings، connections، mapping، priceRules (اختیاری) | `IntegSettings.profile`؛ اتصال برقرار بازارگاه؛ نگاشت با لینک بازارگاه؛ قانون قیمت |
| تیم و مشتری | team، club (هر دو اختیاری) | نقش یا بیش از یک مدیر؛ `clubEnabled` |

پیامک بی شرط است (ورود مشتری و کارمند پیامکی است). «انجام دادم» تأیید دستی است (`done`)؛ «بعداً / لازم ندارم» = `skipped`.
`complete` = همه‌ی مرحله‌های غیراختیاری انجام یا رد شده.

## کارت پیشخوان

روی `/admin` فقط اگر نصب کامل نیست، «دیگر نشان نده» نخورده و سایت تازه است (کمتر از ۱۰ سفارش) یا نوع کسب‌وکار
در نصب آسان انتخاب شده — سایت جاافتاده آزار نمی‌بیند. «بستن» فقط برای همین نشست.

## مرحله‌ی تازه

ردیف در `SETUP_STEPS` + سنجش با همان کلید در `detectSteps` + اگر صفحه‌ی مقصد زبانه دارد، پشتیبانی `?tab=`
(مثل `site-settings`).
