# نقشهٔ کدبیس Kaya CRM — راهنمای ناوبری برای انسان و AI

> **مالک:** Ersan Jahed Tabrizi — `docs/AUTHOR.md`  
> **استانداردها:** `docs/PROJECT-STANDARDS.md` · **راهنمای AI:** `AGENTS.md`

این سند **اولین مرجع** برای هر تغییر است: قبل از ویرایش کد، بخش «می‌خواهم X را عوض کنم» را پیدا کن و فقط همان لایه را لمس کن.

---

## ۱. نمای کلی معماری

```
┌─────────────────────────────────────────────────────────────────┐
│  مرورگر (کارمند)                                                │
│  /login  → login.html + login.css + login.js                      │
│  /dashboard → dashboard.html + dashboard.css + dashboard.js     │
└───────────────────────────┬─────────────────────────────────────┘
                            │ HTTP + Cookie (crm_token) + Socket.IO
┌───────────────────────────▼─────────────────────────────────────┐
│  backend/  (Express، محلی 3002؛ production کایا 3202)          │
│  routes/ → services/ → models/ (Sequelize)                       │
│  public/  فایل‌های استاتیک داشبورد                               │
└───────────┬─────────────────────────────┬───────────────────────┘
            │ HTTP /api/send-message      │ RabbitMQ (اختیاری)
┌───────────▼───────────┐    ┌────────────▼──────────────────────┐
│  gateway/             │    │  PostgreSQL یا SQLite + MongoDB    │
│  whatsapp-web.js      │    │  (لاگ تحلیلی)                      │
└───────────────────────┘    └────────────────────────────────────┘
```

| لایه | پوشه | مسئولیت |
|------|------|---------|
| **API** | `backend/` | احراز هویت، CRM، مکالمات، تیکت، نرخ، تنظیمات |
| **Gateway** | `gateway/` | نشست WhatsApp Web، ارسال/دریافت پیام، تماس |
| **پنل وب (فعال)** | `backend/public/` | SPA داشبورد + صفحه ورود |
| **پنل مدرن (آینده)** | `frontend/` | Vite → `backend/public/js/app/` |
| **موبایل** | `android-app/`, `ios-app/`, `mobile-shared/` | اپ کارکنان (Compose + SwiftUI، توکن مشترک) — `docs/MOBILE-APP.md` |

---

## ۲. قانون طلایی: منبع ↔ خروجی (داشبورد)

انتقال اختیاری تاریخچه توسط کارمند: `docs/CHAT-HISTORY-TRANSFER.md`؛ دو مجوز پیش‌فرض خاموش در `lib/chatTransferPermissions.js`، پارسر فایل `lib/chatTransferFile.js`، پیش‌نمایش/ثبت تراکنشی/خروجی در `services/chatTransfer.js` و `routes/chatTransfer.js`؛ رابط `public/js/modules/chat-history-transfer.js`. فقط چت تخصیص‌یافتهٔ کارمند با مجوز نمایش شماره؛ بدون Gateway، ارسال، تغییر پیام قبلی یا شمارنده.

انتخاب هویت مکالمهٔ خصوصی ورودی: `backend/lib/incomingConversationIdentity.js`؛ نگاشت دقیق LID و شماره در همان سازمان، فعالیت واقعی کارمند و مکالمهٔ فعال، بدون ادغام یا تغییر تاریخچه. تست `incoming-conversation-identity.test.js`.

مالکیت پردازش ورودی: `backend/lib/inboundMessageLease.js`؛ قفل کوتاه با توکن مالک، تمدید و آزادسازی در همهٔ مسیرها. قفل قدیمی دو روزه مرجع ثبت نیست؛ شناسهٔ یکتای دیتابیس مرجع جلوگیری از پیام تکراری است.

رویداد سیستمی گروه واتساپ: `backend/lib/whatsappGroupEvents.js` و نسخهٔ مستقل Gateway در `gateway/src/whatsappGroupEvents.js`؛ فیلتر پیش از هر اثر جانبی در `services/incomingMessage.js` و مسیرهای native/poll/observer/delivery در Gateway. عضویت گروه فقط کش شناسایی را به‌روز می‌کند؛ نه پیام، نه پیش‌نمایش یا زمان آخرین پیام، نه شمارنده/پاسخ خودکار. کش گروه در همگام‌سازی فهرست قابل کشف است. سوابق قبلی پاک یا اصلاح نمی‌شوند.

یادآوری حضور کارکنان (پیش‌فرض خاموش): `docs/STAFF-ATTENDANCE-REMINDERS.md`؛ سیاست و زمان محلی `backend/lib/staffAttendancePolicy.js`، سرویس/ارسال سیستمی `backend/services/staffAttendanceMonitor.js`، job و route هم‌نام، مدل `backend/models/StaffAttendanceMonitor.js`؛ رابط در تب حضور و غیاب `chunk-06.js` و `html-part-03.html`.

یادآوری **دستی** و راه‌اندازی کارکنان: `docs/STAFF-ONBOARDING-FA.md`، `services/staffManualReminder.js` و `lib/staffOnboarding.js`؛ دکمه و چک‌لیست در تب حساب‌های `#staff-activity`، `chunk-06.js`؛ درخواست‌ها در مدل `StaffManualReminder` و route زیر `attendance-monitor/manual`، بدون ثبت غیبت یا فعال‌کردن خودکار پایش.

مدیریت مخاطبان، شماره‌های متصل و گروه‌ها: `docs/CONTACTS-AND-GROUPS.md`؛ مجوزها `backend/lib/contactGroupPermissions.js`، گروه‌ها `backend/services/whatsappGroups.js` و `gateway/src/groupManagement.js`، رابط `backend/public/js/modules/whatsapp-group-management.js`.

بازیابی بازهٔ تاریخی ورودی واتساپ: `docs/WHATSAPP-HISTORY-RECOVERY.md`؛ خروجی فقط‌خواندنی `gateway/src/historyRecovery.js` پشت همان احراز هویت Gateway؛ برنامه و درج فقط رکورد جدید `backend/services/whatsappHistoryRecovery.js` و CLI `backend/scripts/recover-whatsapp-history.js`؛ مراحل اپراتوری با manifest خصوصی در `backend/scripts/whatsapp-history-operator.py`. اجرای زنده فقط پس از بکاپ و تمرین روی کپی و توقف تأییدشدهٔ نویسنده‌های SQLite؛ بدون پاسخ خودکار، اعلان یا تغییر سوابق قبلی.

| می‌خواهی عوض کنی… | **منبع (ویرایش)** | **خروجی (دست نزن)** | بعد از ویرایش |
|-------------------|-------------------|---------------------|---------------|
| اپ کارکنان iOS/اندروید | `ios-app/` · `android-app/` · `mobile-shared/` | — | `docs/MOBILE-APP.md` |
| منطق JS پنل | `backend/public/js/dashboard/src/chunk-NN.js` | `backend/public/js/dashboard.js` | `cd backend && npm run build:dashboard` |
| HTML پنل | `backend/public/partials/dashboard/html-part-NN.html` | `backend/public/dashboard.html` | همان |
| استایل پنل | `backend/public/css/dashboard.css` | — | bump `?v=` در partial-01 و partial-06 |
| صفحه ورود حرفه‌ای | `backend/public/login.html` + `css/login.css` + `js/login.js` | — | bump `?v=` در login.html |
| ثبت‌نام خودخدمت | `backend/public/signup.html` + `js/signup.js` + `routes/tenants.js` + `lib/selfServeBranding.js` | `/signup` | فقط با `SELF_SERVE_SIGNUP=true` روی **app**؛ لوگوی عمومی FXGuard؛ بعد از ثبت‌نام کوکی نشست + هدایت به داشبورد؛ تا قبل از DNS وایلدکارد ورود `?panel=slug`؛ متن‌ها fa/en/tr داخل `signup.js` (`I18N` + `data-su-i18n`، زبان مشترک `crm_lang`)؛ شناسه پنل تا وقتی کاربر دستی ویرایش نکرده از نام مجموعه یا ایمیل پیشنهاد می‌شود؛ خطاها از روی `code` سرور ترجمه می‌شوند |
| حریم خصوصی / شرایط / حذف حساب | `backend/public/privacy.html` · `terms.html` · `account-deletion.html` + `css/legal.css` + `js/legal.js` | مسیرهای `/privacy` `/terms` `/account-deletion` | بعد از دیپلوی برای ریویو استور |
| تدارکات / خلاصه امنیت | `backend/public/procurement.html` (+ کپی `cpanel-landing/`) | `/procurement` | چاپ PDF برای فاکتور |
| لندینگ **kaya.fxguard.io** | `cpanel-landing/` سپس همگام `backend/public/` | `/` `/pricing` `/whatsapp-crm` `/contact` | `LANDING-SYNC.md` — پنل کارکنان |
| ویترین **fxguard.io** | `fxguard-io-landing/` | cPanel جدا (`public_html`) | آپلود روی fxguard.io؛ `.well-known/` سرور را نگه دارید. `cpanel-landing/` را اینجا نریزید |
| متن‌های حقوقی فروشگاه fxguard.io | `fxguard-io-landing/js/legal-commerce.js` (متن tr/en/fa) · `js/legal.js` · `js/company.js` (مشخصات شرکت) · `css/legal.css` | `/about` `/distance-sales` `/refund-policy` `/privacy` `/cookie-policy` `/kvkk-application` | متن ترکی الزام‌آور است؛ فوتر مشترک در `partials/site-footer.html` → `node scripts/unify-footer.mjs`؛ فونت‌ها محلی (`node scripts/self-host-fonts.mjs --pages`)؛ چک‌لیست: `docs/legal/GO-LIVE-COMPLIANCE-FA.md` |
| چک‌اوت Cloud Start | `backend/lib/cryptoBilling.js` · `billingCheckout.js` · `routes/billing.js` | `/api/billing/*` | **کریپتو اول** (USDT/BNB/BTC + ثبت TXID)؛ Stripe اختیاری |
| درگاه کارت iyzico / Paddle | `lib/iyzicoCheckout.js` · `lib/paddleBilling.js` · `services/billingGateways.js` · `models/BillingPayment.js` | `/api/billing/iyzico/checkout` · `/api/billing/paddle/transaction` · `/api/webhook/iyzico[/callback]` · `/api/webhook/paddle` | iyzico = کارت ترکیه (پرداخت یک‌باره + `billingPaidUntil`)؛ Paddle = بین‌المللی (MoR، اشتراک با webhook)؛ دفتر idempotent؛ UI در paywall `chunk-02.js` |
| ترجمه فارسی/انگلیسی/ترکی | `backend/public/js/i18n-fa.js` و … | — | bump `?v=` در html-part-06 |
| ماژول‌های مشترک JS | `backend/public/js/modules/*.js` | — | bump `?v=` |

---

## ۳. نقشهٔ chunkهای داشبورد (مهم‌ترین بخش فرانت)

فایل‌ها در یک **IIFE** ادغام می‌شوند؛ فقط `chunk-01` و `chunk-02` و `chunk-06` هدر فایل دارند.

| Chunk | تقریباً | بخش‌های UI / منطق | توابع کلیدی |
|-------|---------|-------------------|-------------|
| **chunk-01** | ابتدا | state سراسری، نرخ ارز، تیکر پایین، صرافی/خدمات، سوکت پایه | `token`, `apiFetch` init, `fetchRates`, `connectSocket` |
| **chunk-02** | | **ورود/خروج/TOTP**، `apiFetch`، اعلان‌ها، **هندلرهای کلیک سراسری** | `login`, `logout`, `setupGlobalDelegatedHandlers`, `setupLoginEventHandlers` |
| **chunk-03** | | **مکالمات واتساپ**، مشتریان (شروع)، رویدادهای سراسری UI | `loadConversations`, `openChat`, `sendMsg`, `setupGlobalEventHandlers` |
| **chunk-04** | | مشتریان (رندر)، تسک، فرایند، **مسیریابی صفحات**، تنظیمات پنل | `showPage`, `applyHashRoute`, `loadPanelSettings`, `loadTickets` (شروع) |
| **chunk-05** | | تیکت، کاربران، دپارتمان، شعب | `renderUserList`, تسک‌ها، فرایندها |
| **chunk-06** | انتها | واتساپ، قالب پیام، نظارت، expose به `window`, **`runAfterAuthReady`** | `restoreSessionFromServer`, `loadWhatsappWelcomeConfig`, `runAfterAuthReady` |
| **chunk-07** | بعد از 06 | **موتور عمومی**: رکوردهای داینامیک (`#records/<key>`), منوی پویا، نوبت‌ها (`#appointments`), ماژول‌ساز و قالب صنعت (`#modules`), فیلدهای schema مشتری در مودال مشتری، واژگان سازمان | `initRecordsPage`, `initAppointmentsPage`, `initModulesPage`, `engineBootstrapNav`, `openAppointmentForm`, `openAppointmentFromChat`, `applyIndustryTemplate`, `engineRenderCustomerSchemaFields` |

ترجمه‌های موتور عمومی (`eng_*`, `mb_*`, `bk_*`, `nav_records/appointments/modules`) در `backend/public/js/i18n-engine.js` هستند و روی پک‌های `__I18N_*` merge می‌شوند؛ **واژگان سازمان** (`labelOverrides` در تنظیمات پنل) با `window.applyLabelOverrides` در `modules/dashboard-i18n.js` روی همان پک‌ها اعمال می‌شود.

### جدول سریع: «چه چیزی کجاست؟»

| نیاز | فایل | نکته |
|------|------|------|
| دکمه‌ها کار نمی‌کنند | `chunk-02.js` → `setupGlobalDelegatedHandlers` | باید `runAfterAuthReady` در `chunk-06` اجرا شود |
| لاگین / رفرش / نشست | `chunk-02.js` + `chunk-06.js` | کوکی `crm_token` + `restoreSessionFromServer` |
| بارگذاری اولیهٔ بدون پرش | `html-part-01.html` (`dashboardBoot`) · `chunk-06.js` · `dashboard.css` | نمایش پنل پس از تأیید نشست، تنظیمات سازمان و مسیریابی؛ خطای موقت با دکمهٔ تلاش مجدد، بدون نمایش وضعیت اتصال پیش‌فرض |
| دریافت جایگزین واتساپ | `gateway/src/index.js` (`ensureInboundReception`, `hookIncomingMessageObserver`, `pollUnreadIncomingMessages`) | پس از بازیابی CONNECTED ناظر دریافت هم برقرار می‌شود؛ callbackهای Puppeteer به توابع Node دسترسی ندارند؛ تست در محیط جدا `inbound-browser-context.test.js`. وضعیت `inbound` فقط سلامت اجرای poll را نشان می‌دهد؛ تأیید دریافت واقعی نیازمند تطبیق پیام ورودی با CRM است. |
| استایل صفحه مکالمات | `css/dashboard.css` (بلاک `#conversations`) | additive CSS، specificity |
| لیست چت / حباب پیام | `chunk-03.js` + `html-part-02/03` | `#conversations`, `#chatMessages` |
| آواتار مخاطب واتساپ | `chunk-02.js` (`customerAvatarDisplaySrc`) + `routes/customerAvatar.js` + gateway `GET /api/contacts/profile-pic` | Store `eurl`؛ placeholder یعنی واکشی شکست |
| ارسال ویس/فایل | `chunk-03.js` + `backend/lib/conversationOutbound.js` + `lib/audioConverter.js` | |
| چت داخلی (صفحه) | `chunk-05.js` + `html-part-02/03` + `html-part-06` + `routes/internal.js` | `#internal-chat`, `#internalChatPane`, مودال گفتگوی جدید / مدیریت اعضا |
| پیوست چت داخلی | `chunk-02.js` → `renderInternalAttachment` | تصویر/ویدیو اینلاین؛ ذخیره فقط با `allowDownload` |
| پیام خودکار «کارشناس X» | `backend/services/autoMessages.js` + `routes/conversations.js` | |
| زبان پیام خودکار تخصیص، معرفی و پایان | `backend/lib/automaticMessageLanguage.js` + `services/autoMessages.js`؛ Gateway `src/verifiedPhoneIdentity.js` | زبان انتخابی `customFields.preferredLanguage` اولویت دارد؛ سپس شمارهٔ واقعی مشتری (۹۰ ترکی، ۹۸ فارسی، پیش‌شماره‌های عربی، سایر شماره‌های معتبر انگلیسی). LID حتی بدون پسوند شماره نیست؛ نگاشت LID به PN فقط از پاسخ همان شناسه در نشست واتساپ همان سازمان تأیید می‌شود، بدون تغییر مشتری یا مقصد ارسال. اگر هویت/زبان مشخص نشود اعلان خودکار ارسال نمی‌شود. گروه بدون زبان صریح پیش‌فرض فارسی را حفظ می‌کند. قالب سفارشی و نگاشت `fa/tr/ar/en` حفظ می‌شود؛ سوابق هیچ‌کدام از زبان‌ها بازنویسی یا بازپخش نمی‌شوند. |
| کاربران / کارت کاربر | `chunk-05.js` + `html-part-04` | `#users`, `renderUserList` |
| تنظیمات ظاهر پنل | `chunk-04.js` + `routes/panelSettings.js` | `#panel-settings` |
| اتصال واتساپ QR | `chunk-06.js` + `gateway/src/index.js` | |
| هدر / منو / سایدبار | `html-part-01/02` + `chunk-04.js` (`showPage`) | |
| مرکز اعلان‌ها و خوانده‌نشده‌ها | `chunk-01.js` (شمارنده و حذف اعلان تکراری) · `chunk-06.js` (`loadNotifyInbox`) · `html-part-01.html` | فهرست فقط‌خواندنی از API مجاز مکالمات؛ بازکردن مرکز اعلان پیام را خوانده‌شده نمی‌کند |
| حفظ فیلتر مکالمات | `chunk-03.js` (`saveConvFilterSelection` / `restoreConvFilterSelection`) · `chunk-04.js` | کلید جدا برای کاربر و سازمان؛ بازگردانی گزینه‌ها پس از بارگذاری؛ تست `inbox-notifications.test.js` |
| ماژول داینامیک / رکوردها | `chunk-07.js` + `html-part-05` (`#pageRecords`, `#recordModal`) + `routes/records.js` | لینک‌های پویا در `#navDynamicModules` (html-part-01)؛ تب‌ها با کلاس `engine-view-tabs` (نه `task-quick-tabs`) |
| نوبت‌دهی / رزرو | `chunk-07.js` + `html-part-05` (`#pageAppointments`, `#apptModal`, `#serviceModal`) + `routes/appointments.js` | دکمهٔ «ثبت نوبت» در هدر چت: `#waChatBookBtn` (html-part-01) |
| ماژول‌ساز / قالب صنعت / واژگان | `chunk-07.js` + `html-part-05` (`#pageModules`, `#moduleModal`, `#fieldModal`) | فقط owner/admin/manager؛ زیرمنوی «ماژول‌ساز» زیر تنظیمات |
| فیلدهای سفارشی مشتری (schema) | `chunk-04.js` (`renderCustomerModalCustomFields`) + `chunk-07.js` (`engineRenderCustomerSchemaFields`) + `lib/customerFields.js` | فیلدهای تعریف‌شده تایپ‌دار رندر می‌شوند؛ کلیدهای آزاد همان ردیف کلید/مقدار |

جزئیات chunk: `backend/public/js/dashboard/README.md`  
جزئیات HTML: `backend/public/partials/dashboard/README.md`

---

## ۴. backend — لایه‌ها و مسیر فایل

```
backend/
├── server.js              ← ورود سرور
├── app/configureExpress.js ← مسیرها، static، /login و /dashboard
├── routes/                ← HTTP endpoints (نازک — فقط routing)
├── services/              ← منطق کسب‌وکار
├── lib/                   ← توابع کمکی مشترک
├── models/                ← Sequelize (جدول DB)
├── middleware/            ← auth, webhook, socket
├── jobs/                  ← cron (نرخ، مکالمات بی‌پاسخ، انقضای حضور)
├── socket/                ← Socket.IO handlers
├── public/                ← داشبورد استاتیک
└── tests/                 ← تست‌ها
```

### ۴.۱ API — از URL به فایل

پیشوند همه: `/api/...` — تعریف تجمیعی: `backend/routes/api.js`

| مسیر API | فایل route | سرویس/منطق اصلی |
|----------|------------|------------------|
| `/api/auth/*` | `routes/auth.js` | ورود، me، TOTP، کوکی `crm_token` |
| `/api/devices/push-token` | `routes/devices.js` | ثبت/حذف توکن FCM اپ کارکنان |
| `/api/conversations/*` | `routes/conversations.js` | `lib/conversationOutbound.js`, `services/autoMessages.js` |
| `/api/customers/*` | `routes/customers.js` | مدل `Customer` |
| جستجوی شمارهٔ مشتری/مکالمه | `lib/customerSearch.js` · gateway `src/phoneIdentity.js` | نرمال‌سازی ارقام و شماره؛ نگاشت LID فقط از کش Gateway همان پنل با `GET /api/chats/phone-identity`، بدون ارسال/واکشی واتساپ یا تغییر مشتری؛ دسترسی‌های موجود همچنان روی query اعمال می‌شوند |
| `/api/customers/:id/avatar` | `routes/customerAvatar.js` | `lib/customerAvatar.js` — محلی یا Store واتساپ |
| `/api/tickets/*` | `routes/tickets.js` | |
| `/api/internal/*` | `routes/internal.js` | چت داخلی: ترد، پیام، کاربران، حضور زنده |
| `/api/tasks/*` | `routes/tasks.js` | |
| `/api/users/*` | `routes/users.js` | `lib/permissions.js` |
| `/api/departments/*` | `routes/departments.js` | |
| `/api/whatsapp/*` | `routes/whatsapp.js` | `models/WhatsappConfig.js` · آزمایش ۷روزه QR |
| `/api/panel-settings/*` | `routes/panelSettings.js` | `services/config/panelSettingsLoader.js` · سقف پلن `lib/planLimits.js` |
| `/api/rates/*` | `routes/rates.js` | `lib/ratesSnapshot.js` · نوسان + الان‌چند (`lib/alanChandApi.js`) · قفل پلن شروع |
| `/api/analytics/*` | `routes/analytics.js` | KPI داشبورد + `product-fit` + قیف فرم تماس |
| `/api/billing/*` | `routes/billing.js` | کریپتو Cloud Start (`lib/cryptoBilling.js`) + Stripe اختیاری (`lib/billingCheckout.js`) |
| `/api/tenants/*` | `routes/tenants.js` | ثبت‌نام خودخدمت، ساب‌دامین، دامنهٔ اختصاصی · `services/tenantProvision.js` |
| `/api/gateway/*` | `routes/gateway.js` | پروکسی به gateway |
| `/api/supervision/*` | `routes/supervision.js` | آنلاین زنده: `lib/staffPresence.js` |
| `/api/objects/*` | `routes/customObjects.js` | تعریف ماژول (شیء) سازمان — مدل `CustomObject` |
| `/api/fields/*` | `routes/fieldDefinitions.js` | تعریف فیلد برای `record` / `customer` / `appointment` — `lib/fieldSchema.js` (اعتبارسنجی طبق نوع) |
| `/api/records/*` | `routes/records.js` | رکوردهای داینامیک هر ماژول (`/:objectKey`, `/by-customer/:id`) |
| `/api/industry-templates/*` | `routes/industryTemplates.js` | `lib/industryTemplates.js` + JSON در `backend/data/industry-templates/` (`beauty_clinic`, `hospital`, `tourism`, `health_tourism`, `retail`, `exchange`) — اعمال قالب idempotent است |
| `/api/appointments/*` | `routes/appointments.js` | `services/booking.js` (تداخل → `409 APPOINTMENT_CONFLICT`، `force` فقط مدیر، ماشین وضعیت) · یادآوری واتساپ: `jobs/appointmentReminders.js` |
| `/api/bookable-services/*` | `routes/bookableServices.js` | خدمات قابل رزرو (مدت، بافر، قیمت) |
| Webhook واتساپ (Gateway/Cloud) | `routes/api.js` | `lib/inboundTenant.js` سازمان را از `x-tenant-slug` / `tenantSlug` / env تعیین می‌کند، بعد `services/incomingMessage.js` داخل زمینهٔ همان سازمان اجرا می‌شود |
| صف خروجی RabbitMQ | `lib/outgoingQueue.js` | `publishOutgoingMessage` با HMAC `x-kaya-signature` (کلید `GATEWAY_API_SECRET`)؛ gateway پیام بی‌امضا را به DLQ می‌فرستد |
| Webhook Stripe | `routes/billing.js` | `POST /api/webhook/stripe` — سرنخ paid + فعال‌سازی tenant اگر `metadata.tenantId` باشد |
| Webhook iyzico / Paddle | `routes/billing.js` | `POST /api/webhook/iyzico/callback` (بازگشت مرورگر، retrieve سرور) · `POST /api/webhook/iyzico` · `POST /api/webhook/paddle` (امضای `Paddle-Signature`) |
| کریپتو claim/confirm | `routes/billing.js` | `POST /api/billing/crypto/claim` (مالک پنل) · `GET/POST .../confirm` (ادمین اصلی / لینک توکن) |

### ۴.۲ مدل‌های دادهٔ مهم

| موجودیت | فایل مدل | فیلدهای کلیدی |
|---------|----------|----------------|
| مکالمه | `models/Conversation.js` | `assignedTo`, `departmentId`, `status` |
| پیام | همان فایل (Message) | `userId`, `direction`, `isAutoReply` |
| کاربر | `models/User.js` | `role`, `departmentId`, `permissions`, `status`, `lastSeenAt` |
| تنظیمات واتساپ | `models/WhatsappConfig.js` | پیام‌های خودکار، AI، `trialStatus` |
| تنظیمات پنل | `models/PanelSetting.js` | برندینگ، SMTP، زبان، `planTier` |
| سازمان خودخدمت | `models/Tenant.js` | `slug`, `customDomain`, `status` (trial/active/past_due/suspended), `trialEndsAt`, `panelKey` — هر شرکت از `slug.app.fxguard.io` پنل جدا دارد؛ داده با `tenantId` + هوک `lib/tenantScope` جدا می‌شود (یک DB، مرز سخت). فایل‌ها در `uploads/tenants/<panelKey>/` (رسانه، قالب، اسناد/آواتار مشتری، ایمپورت) با `lib/tenantUploads` + بررسی مالکیت در `middleware/protectedUploads` |
| توکن پوش دستگاه | `models/DevicePushToken.js` | FCM برای اپ کارکنان |
| نظرسنجی تناسب | `models/ProductFitSurvey.js` | Sean Ellis: very / somewhat / not |
| سرنخ لندینگ | `models/ContactLead.js` | purpose فرم تماس |
| ماژول سازمان (موتور عمومی) | `models/CustomObject.js` | `key`, `labels{fa,en,tr}`, `statuses[]`, `linkToCustomer`, `hasAssignee`, `allowedRoles`, `showInMenu`, `isActive`, `templateKey` |
| تعریف فیلد | `models/FieldDefinition.js` | `entity` (record/customer/appointment), `objectId`, `key`, `type`, `options`, `validation`, `required`, `showInList`, `isTitle` |
| رکورد داینامیک | `models/CustomRecord.js` | `objectId`, `customerId`, `assignedTo`, `status`, `title`, `data` (JSON طبق schema) |
| خدمت قابل رزرو | `models/BookableService.js` | `durationMin`, `bufferMin`, `price`, `currency`, `color`, `branchId` |
| نوبت | `models/Appointment.js` | `customerId`, `serviceId`, `staffId`, `branchId`, `conversationId`, `startAt`, `endAt`, `status` (scheduled/confirmed/arrived/completed/cancelled/no_show), `source`, `cancelReason`, `reminderSentAt`, `data` |
| تنظیمات پنل (موتور) | `models/PanelSetting.js` | `industryKey`, `labelOverrides`, `bookingReminderHours`, `bookingReminderTemplate` |

### ۴.۳ جریان پیام واتساپ

```
مشتری → gateway (whatsapp-web.js)  [GATEWAY_TENANT_SLUG → هدر x-tenant-slug / فیلد tenantSlug]
      → RabbitMQ یا webhook → lib/inboundTenant.js (تعیین سازمان)
      → backend/services/incomingMessage.js (داخل runWithTenant)
      → DB + Socket.IO → dashboard (chunk-03)

کارمند ارسال → POST /api/conversations/:id/send
      → lib/conversationOutbound.js
      → lib/gatewayClient.js → gateway POST /api/send-message
      → client.sendMessage()
```

---

## ۵. gateway — واتساپ

```
gateway/
├── src/index.js     ← Express + WhatsApp Client + RabbitMQ consumer
├── src/waCalls.js   ← تماس صوتی/تصویری (کلیک UI)
└── .env.example
```

| نیاز | فایل |
|------|------|
| ارسال پیام/مدیا | `src/index.js` → `POST /api/send-message` |
| QR / وضعیت اتصال | `src/index.js` |
| لیست چت/گروه از Store | `src/index.js` → `GET /api/chats` (نه `getChats()` / `getChat`) |
| عکس پروفایل مخاطب | `src/index.js` → `GET /api/contacts/profile-pic` (Store `eurl`، نه `getProfilePicUrl`) |
| تماس | `src/waCalls.js` |
| فرمت Prettier | `npm run format` در `gateway/` |

---

## ۶. امنیت (خلاصه)

| موضوع | محل |
|-------|-----|
| JWT + کوکی httpOnly | `backend/lib/authCookie.js`, `middleware/auth.js` |
| CORS + محافظ Origin کوکی | `backend/config/cors.js`, `backend/lib/cookieOriginGuard.js` |
| JWT فقط برای اپ موبایل | `backend/lib/staffAppClient.js` + `X-Kaya-Client: staff-app` |
| محدودهٔ شعبهٔ صرافی | `backend/lib/exchangeBranchScope.js` + `routes/exchange.js` |
| Idempotency-Key مالی | `backend/middleware/idempotency.js` + `models/IdempotencyKey.js` — روی `POST /api/exchange/transactions` و `.../approve` `.../reject`؛ replay با هدر `Idempotent-Replayed: true`، بدنهٔ متفاوت → 422، هم‌زمان → 409. کلاینت: `chunk-01.js` (`txModalIdempotencyKey`) |
| دسترسی نقش/بخش | `backend/lib/permissions.js` |
| دسترسی مکالمه | `backend/lib/conversationAccess.js` |
| CSP / هدرها | `backend/app/configureExpress.js` |
| Rate limit کارکنان | `backend/lib/apiRateLimit.js` + `app/configureExpress.js` |
| escape HTML در UI | `CRM.Utils.escapeHtml` در `js/modules/utils.js` |

---

## ۷. استقرار و CI

| Workflow | فایل | شاخه |
|----------|------|------|
| Lint + Test + Build + APK | `.github/workflows/ci.yml` | `main` |
| Deploy SSH + کپی APK پروفایل | `.github/workflows/deploy.yml` | `main` → سرور (`/uploads/releases/kaya-staff.apk`) |

بعد از تغییر chunk یا partial: **حتماً** `npm run build:dashboard` و commit خروجی‌ها.

### ۷.۱ ثبت‌نام خودخدمت (SaaS)

پرچم `SELF_SERVE_SIGNUP=true` فقط روی پروسهٔ **app.fxguard.io** (دمو/فروش). روی **kaya.fxguard.io** خاموش بماند — حتی اگر env اشتباه ست شود، Host کایا ثبت‌نام را قطع می‌کند.

| بخش | مسیر |
|-----|------|
| تشخیص Host / slug | `lib/tenantHost.js` · `middleware/tenantContext.js` |
| جداسازی داده | `lib/tenantScope.js`: هوک‌های خودکار where/stamp روی `tenantId`. کوئری سکو = `tenantId` سکو **یا** `null` (legacy)؛ شرکت خودخدمت فقط ردیف خودش. `TENANT_SCOPED_MODELS` / `TENANT_OWNED_MODELS` + مایگریشن `services/tenantPlatform.js`. نام تگ یکتا `(tenantId, name)`. فایل‌ها: `uploads/tenants/<panelKey>/`. وب‌هوک Cloud: `lib/inboundTenant` + `matchesCloudVerifyToken`. مرز سوکت: `sameTenant` / `tenantRoom` / `departmentRoom(tenantId, departmentId)`. صفحهٔ ورود نقش: `defaultHomePage` در `lib/permissions.js` (agent/supervisor→مکالمات). نوبت کلینیک و رزرو عمومی دامنه‌های جدا؛ در UI اولویت با کلینیک (`chatBookingMode`). رویداد `appointment:changed` فقط به room سازمان؛ کش نرخ فقط برای همان سازمان باطل می‌شود. تست: `tests/tenant-isolation.test.js` · `tests/conversation-tenant-isolation.test.js` · `tests/tenant-shared-modules.test.js` · `tests/tenant-uploads.test.js` · `tests/tenant-inbound-cloud.test.js` |
| آزمایش ۷روزه | `lib/tenantTrial.js` · `middleware/tenantTrialGate.js` — بعد از انقضا API به‌جز auth/billing قفل `402`؛ خرید با کریپتو در paywall داشبورد |
| ساخت پنل | `POST /api/tenants/signup` · صفحه `/signup` (انتخاب زمینهٔ فعالیت الزامی) |
| فروش با دمو و پیش‌فاکتور | `SALES_MODE=quote` فقط در env سرور **app** · `lib/salesMode.js` و `routes/billing.js` — شروع پرداخت جدید مسدود، callbackهای پرداخت قبلی برقرار؛ `fxguard-io-landing/` مسیر عمومی دمو/پیش‌فاکتور و هدایت موقت `/pay` به تماس |
| صندوق درخواست‌های فروش | صفحه `/tenants-admin` · `GET /api/tenants/admin/leads?page=1` در `routes/tenants.js` فقط مدیر سکو؛ `routes/contact.js` ابتدا `ContactLead` را ذخیره می‌کند، سپس `202` می‌دهد و اعلان ایمیل را جدا اجرا می‌کند. خطای ذخیره‌سازی `503` است؛ خرابی SMTP درخواست ذخیره‌شده را حذف نمی‌کند. `services/contactNotificationMail.js` با `CONTACT_SMTP_*` فرستندهٔ جدا، TLS معتبر و بدون fallback میزبان دارد؛ گیرنده `CONTACT_EMAIL` و Reply-To متقاضی است. تست `tests/contact-notification-mail.test.js` بدون شبکه است. |
| زمینهٔ فعالیت و اسکیل‌ها | کاتالوگ حوزه‌ها/اسکیل‌ها و واژگان: `lib/tenantSkills.js` · ستون‌های `tenants.industry` / `enabledSkills` · قفل API اسکیل خاموش `middleware/tenantSkillGate.js` (`403 SKILL_DISABLED`) · `GET /api/tenants/catalog` · `GET/PUT /api/tenants/skills` · UI بخش «اسکیل‌ها» در تب پلن ظاهر پنل (`chunk-04.js`). سه لایه: `tier: general` (همهٔ پنل‌ها، همیشه روشن) · `tier: industry` + `industries` (اختصاصی حوزه، برای بقیه به‌عنوان افزونه) · `tier: addon` (افزونهٔ اختیاری). صفحات ماژول خاموش در `navHiddenSections` ادغام می‌شوند؛ `enabledSkills=null` (پنل‌های قبلی و کایا) یعنی `LEGACY_SKILLS` (فرایند، شعب، نرخ و خدمات صرافی) — ماژول‌های صنعتی جدید برای آن‌ها خودکار روشن نمی‌شوند. `requires` پیش‌نیاز را خودکار اضافه می‌کند (سرور و UI). ماژول جدید = ردیف در `SKILLS` با `tier` + `pages` + `apiPrefixes` |
| ماژول کلینیک (صنعت سلامت) | مدل‌ها: `models/ClinicDoctor.js` · `ClinicPatient.js` · `ClinicTreatmentPackage.js` · `ClinicAppointment.js` (همه در `TENANT_SCOPED_MODELS`) · ثابت‌ها و ماشین وضعیت نوبت: `lib/clinicConstants.js` · سرویس‌ها: `services/clinic/` (`validators.js` خالص، `patientService` شماره پرونده `P-000001` یکتا در هر سازمان، `appointmentService` جلوگیری از تداخل پزشک/بیمار + قفل ردیف پزشک + `nextStatuses`) · کنترلر `controllers/clinic.controller.js` · مسیر `routes/clinic.js` روی `/api/clinic/{patients,doctors,appointments,packages}` با `requireSection('clinic')`؛ پزشک/پکیج فقط owner/admin/manager. حذف فیزیکی ندارد (غیرفعال‌سازی/لغو). UI: `public/js/modules/clinic-ui.js` (`CRM.Clinic.show`) · صفحات `pageClinic*` در `html-part-03.html` · مودال `#clinicModal` در `html-part-06.html` · بخش سایدبار `data-section="clinic"` در `html-part-01.html` · استایل `.clinic-*` در `dashboard.css`. تست: `tests/clinic-validators.test.js` · `tests/clinic-api.test.js` |
| دامنهٔ اختصاصی | `POST /api/tenants/custom-domain` · `GET /api/tenants/me` · UI تب پلن ظاهر پنل — DNS/HTTPS: nginx `*.app.fxguard.io` |
| پرداخت / قفل آزمایش | Stripe webhook با `metadata.tenantId`؛ داشبورد بنر + overlay روی HTTP `402`. هرگز `SELF_SERVE_SIGNUP` روی کایا |
| کنسول مدیر سکو | `/tenants-admin` (`public/tenants-admin.html` + `js/tenants-admin.js` + `css/tenants-admin.css`) ← `GET /api/tenants/admin/list` (وضعیت دسترسی `access`، پرداخت کریپتو `payment`، لینک ورود، Gateway). تأیید پرداخت از همین صفحه با `POST /api/billing/crypto/confirm` (فقط ادمین اصلی)؛ رمز موقت مالک `POST /api/tenants/admin/:id/owner-password`؛ تمدید آزمایش رایگان (پنل‌های غیر active) `POST /api/tenants/admin/:id/extend-trial` `{days}` (پیش‌فرض `TENANT_TRIAL_DAYS`، ۱۴ روز). ویرایش وضعیت/پلن/نام/حوزه/ماژول‌ها `PATCH /api/tenants/admin/:id`؛ پاک کردن نشست QR `POST /api/tenants/admin/:id/gateway/wipe`. آمار استفادهٔ هر سازمان (`usage`: کاربر، مشتری، گفتگو، پیام، آخرین فعالیت) در همان list؛ پنجرهٔ «جزئیات / مدیریت / کاربران» ← `GET /api/tenants/admin/:id/details` (+ `catalog`)؛ ساخت کاربر `POST /api/tenants/admin/:id/users` و ویرایش `PATCH .../users/:userId` (منطق در `services/tenancy/tenantAdminConsole.js`؛ آخرین مالک فعال قابل حذف نقش یا غیرفعال‌سازی نیست). kaya.fxguard.io سرور و دیتابیس جداست و در این کنسول دیده نمی‌شود. دکمهٔ «خروج از حساب» روی پنجرهٔ پرداخت داشبورد (`#btnTenantPaywallLogout`). لینک منوی پروفایل داشبورد فقط با `canManageTenants` از `GET /api/auth/me` (app + پنل platform + owner/admin). بازنشانی رمز مدیر سکو: `backend/scripts/reset-platform-admin-password.js`. `CRYPTO_PAY_AUTO_ACTIVATE` خالی = تأیید خودکار؛ برای تأیید دستی `false` |
| لینک فروش | `fxguard-io-landing/` → `https://app.fxguard.io/signup` — لندینگ کایا (`cpanel-landing`) را برای ثبت‌نام عمومی عوض نکن |
| Embedded Signup (Meta Tech Provider) | برنامه: `docs/META-TECH-PROVIDER-PLAN-FA.md`. سرویس `lib/metaEmbeddedSignup.js` · API `GET/POST /api/whatsapp/embedded-signup/{config,complete}` در `routes/whatsapp.js` · ستون‌های `cloudWabaId` / `embeddedSignupAt` روی `WhatsappConnection` (+ اسکریپت `scripts/add-embedded-signup-columns.js`) · UI دکمهٔ Connect در `html-part-03.html` + منطق FB SDK در `chunk-06.js` · i18n کلیدهای `whatsapp_es_*`. env سکو: `META_APP_ID` · `META_APP_SECRET` · `META_EMBEDDED_SIGNUP_CONFIG_ID`. تست: `tests/meta-embedded-signup.test.js`. فعال‌سازی واقعی بعد از Business Verification + App Review روی **app** |
| Gateway واتساپ اختصاصی (QR) | هر سازمان پروسهٔ Gateway جدا دارد که **فقط مدیر سکو** روشن می‌کند: صفحهٔ `/tenants-admin` (`public/tenants-admin.html` + `js/tenants-admin.js`) ← `GET /api/tenants/admin/list` · `POST /api/tenants/admin/:id/gateway` `{enabled}` · `POST .../gateway/restart` · `POST .../gateway/wipe` (فقط روی app، پنل سکو، نقش owner/admin؛ بقیه `404`). اجرای پروسه‌ها: `services/tenantGatewaySupervisor.js` (spawn از `gateway/src/index.js` با env محدود، پورت از `TENANT_GATEWAY_PORT_BASE` (۳۴۰۰)، سقف `TENANT_GATEWAY_MAX` (۲۰)، نشست در `TENANT_GATEWAY_DATA_DIR` (پیش‌فرض `~/.fxguard-tenant-gateways/<tenantId>`)، واچ‌داگ ۶۰ ثانیه از `server.js`؛ `TENANT_GATEWAY_SPAWN=false` خاموش). آدرس و secret را سرور می‌سازد (`lib/tenantGateway.js`: HMAC از `TENANT_GATEWAY_SECRET` یا `JWT_SECRET`) و سازمان نمی‌تواند `gatewayUrl` بدهد. وب‌هوک Gateway با هدر `x-gateway-tenant` + secret مشتق‌شده (`middleware/webhookAuth.js`) و سازمان از همان هدر در `middleware/tenantContext.js` تعیین می‌شود. `lib/whatsappConnectionLoader.js` / `lib/gatewayClient.js` برای سازمان هرگز به Gateway پیش‌فرض `.env` برنمی‌گردند. شماره‌های واتساپ (`WhatsappNumber`) هم per-tenant است. سازمانی که QR ندارد فقط Cloud API می‌بیند (`body.self-serve-cloud-only` در `chunk-06.js`). تست: `tests/tenant-gateway.test.js` |

وقتی مدیر سکو QR را برای سازمانی روشن نکرده، آن سازمان فقط Cloud API دارد؛ Gateway اصلی سرور (`crm-gateway-kaya` / `.env`) فقط مال پنل سکوست.

فعال‌سازی روی **app** (نه کایا): `scripts/enable-self-serve-app.sh` و workflow `.github/workflows/deploy-app.yml`. نمونهٔ nginx: `deploy/nginx-app-wildcard.conf.example`.

---

## ۸. چک‌لیست قبل از PR (خلاصه)

1. `docs/CODEBASE-MAP.md` — آیا فایل درست را ویرایش کردی؟
2. منبع را ویرایش کردی نه `dashboard.js` / `dashboard.html` خام؟
3. `npm run quality` از ریشه
4. bump `?v=` برای CSS/JS تغییر‌یافته
5. امضای مالک در فایل جدید (`docs/AUTHOR.md`)

---

## ۹. اسناد مرتبط

| سند | محتوا |
|-----|--------|
| `docs/AUTHOR.md` | امضا و مالکیت |
| `docs/PROJECT-STANDARDS.md` | استاندارد مهندسی |
| `backend/docs/FRONTEND-ARCHITECTURE.md` | معماری هدف فرانت |
| `backend/public/STRUCTURE.md` | تفکیک HTML/CSS/JS |
| `backend/services/README.md` | پوشه‌های services |
| `AGENTS.md` | راهنمای Cursor / AI |
| `docs/MOBILE-APP.md` | اپ کارکنان iOS + Android |
| `docs/STORE-RELEASE.md` | انتشار Google Play + App Store |

---

*آخرین به‌روزرسانی ساختار: ۲۰۲۶ — Ersan Jahed Tabrizi*

## هویت ایمیل چندسازمانی

`services/mailIdentity.js` هویت، فرستنده و لینک‌های همان سازمان را تعیین می‌کند؛ `services/platformMail.js` پیام راه‌اندازی FXGuard را فقط به مالک/مدیر واقعی همان پنل می‌فرستد. SMTP مشتری به سکو fallback نمی‌شود. راهنما: `docs/MAIL-IDENTITY-POLICY-FA.md`؛ تست: `tests/mail-identity.test.js`.

## اصلاح پیام واتساپ و دسترسی مستقل

`backend/services/whatsappMessageActions.js` و `backend/routes/whatsappMessageActions.js`: کنترل مجوز، سازمان، نویسنده، زمان، ثبت امن و پیگیری نتیجه. `backend/lib/messageActionPermissions.js` و `backend/routes/messageActionPermissions.js`: مجوزهای صریح و قابل لغو توسط مدیر سیستم. `gateway/src/messageActions.js`: اجرای QR با رسید پایدار و بدون fallback حذف محلی. رابط: `backend/public/js/modules/whatsapp-message-actions.js` با اتصال در chunk-03 و chunk-05. راهنما: `docs/WHATSAPP-MESSAGE-ACTIONS-FA.md`.
