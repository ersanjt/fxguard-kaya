# Mobile parity audit and candidate 1.2.0 — 2026-12-25

Owner: Ersan Jahed Tabrizi | Scope: Kaya Staff Android (Kotlin/Compose) and iOS (SwiftUI).

Baseline: production repository `ersanjt/fxguard-kaya` main at `3db202a`, subsequently checked against main `7001124` (source review; not an audit of installed store binaries or live deployment). Android source was 1.1.0 (2); iOS source was 1.0.0 (1).

## This candidate
- Session-scoped announcement and rate strips on the dashboard; dismissing content is independent of marking it read. A new announcement ID clears the dismissal. Settings survive app-process recreation for the current login and are cleared on a new login/logout. State is stored with existing secure session mechanisms.
- Announcement cards explicitly acknowledge a single item using POST /api/announcements/:id/read. Refreshing announcements no longer acknowledges everything; unread badges are accurate to the server's for-me response. The header bell opens announcements, so do not count all tickets as unread announcements.
- Rate strip uses the server-provided, configured visible items, updatedAt and stale flag. Initial dashboard access and explicit rate refresh only; no new periodic exchange-rate polling. Retains last successful snapshot on failure.
- A permission-gated appointments list uses GET /api/appointments (server default next seven days). Shows service/customer, local date/time, staff and localized status. Read-only in this candidate.
- Locales: fa/en/tr. Existing native navigation, authentication, pinning, push and chat architecture remain in place.
- Candidate version metadata: Android versionCode 3 / versionName 1.2.0; iOS build 2 / marketing version 1.2.0. Check published store build numbers before signing or uploading.

- Native tickets/tasks: server-side search, create with priority and assignee, detail, status transitions, replies/updates; use the existing authenticated endpoints and permissions. Search returns up to 100 results per query.
- Customer edits: normalize ISO and legacy US calendar dates and reject invalid/future dates; preserve form until server confirms the save.
- Full web workspace accessible from More via the configured server URL in the system browser. The browser uses its own login/cookies; there is no token transfer and no bypass of permissions. Complex modules still require web access where dedicated native views are missing.

## Parity gaps still to implement and verify

| Area | Existing mobile behavior / gap | Next work |
|---|---|---|
| WhatsApp inbox | Native conversation filters, messages, voice, media; latest web notification/audio handling and outbound queue states need contract tests | Delivery/pending/failure UI, voice quality, conversation actions, real-device resilience |
| Customers | Native create/edit/profile + timeline and birthDate fields; latest web responsive editor and field schema are not fully represented | Schema-driven typed custom fields, notes/attachments, records and appointments in profile |
| Tickets/tasks | Native list/search/create/detail/replies/status and initial assignment; dashboard shortcut opens creation | Pagination, edit and reassignment of existing records, attachment support |
| Dynamic modules and records | Web supports custom objects, record schema, industry templates; native clients do not implement them | Permission + hidden-nav aware schema browsing, forms and record CRUD |
| Appointments | New seven-day native read-only list | Filter/calendar, availability, create/edit/status transitions and conflict handling |
| Rates/exchange | Existing rate list and limited history; new dashboard strip | Multi-currency history and permitted exchange/service operations; preserve provider quota |
| Team/admin | Existing team list/chat and mostly read-only dashboard modules | Compact users, role-based action visibility, departments/branches, supervision and system event details |
| Preferences and accessibility | Existing profile/locale and native navigation | Full role and tenant configuration parity, text scaling, safe areas and permission-denied UX |
| Push | Android FCM optional; iOS lacks full remote APNs integration in source | Signed device builds, notification categories, background delivery and deep links |

## Release gates (not run on a physical device yet)
- Android: lintDebug, assembleRelease, assembleDebug on an Android SDK/JDK 17 builder.
- iOS: unsigned Xcode simulator build; then TestFlight build with existing signing identity.
- Verify signed-in account A hides strips, closes app, relaunches, receives new normal/important announcement, and switches to account B; no prior account UI state leaks.
- Verify refresh does not write read receipts, a successful acknowledgement updates only that item, failed requests keep the item unread, offline/403 display an error.
- Verify permission-denied rates/appointments are not offered; rates show server-selected items and stale/time metadata; no extra polling of Navasan.
- Verify appointments next-seven-day list against web for real permitted users, timezone and all six statuses, including empty results and API error.
- Regression: login/TOTP/logout, chat/media/voice, customer editing, tasks/tickets, internal chat, RTL fa, LTR en/tr, small phone and tablet.
- Do not merge or change the live backend/gateway or use a different production signing key before native build/tests and owner verification.

Local environment: lint/quality cannot run without npm dependencies; Gradle wrapper download is blocked by network restrictions; Windows has no Xcode. CI should run on repository builders.

Local verification: PASS — git diff --check, Kotlin PSI syntax parsing for all 8 changed Kotlin/Gradle source files, static cross-platform API/source and 13×3 locale key checks. Native compilation and real-device tests remain pending. Stage 1 committed to draft PR #36; its GitHub Actions Android/iOS builds, dashboard, backend, gateway and engineering gates passed. Stage 2 adds native work and customer edits; rerun all checks on this candidate. No production deployment was attempted.
