# Full Platform Issues Audit Report (2 Dec 2026)

Comprehensive, code-verified audit across all four repositories:
- **Aarogyam** (`aarogyam` — Rust backend, PostgreSQL/RLS, dental specialty pack, 6 web apps + 4 web packages, Cloudflare Workers/Pages, Cloud Run/backup/deploy scripts, Android/iOS KMP staff & patient apps)
- **Sakalya Backend** (`sakalya-backend`)
- **Sakalya Web** (`sakalya-web`)
- **Sakalya Mobile** (`sakalya-mobile`)

Every finding below was verified directly against source files and/or automated test/build runs.

---

## Executive Summary

| Domain | Critical | High | Medium | Low | Total |
|---|---:|---:|---:|---:|---:|
| **Backend, DB & Ops (`aarogyam` + `sakalya-backend`)** | 0 | 7 | 11 | 5 | **23** |
| **Web, Edge Workers & `sakalya-web`** | 0 | 9 | 12 | 2 | **23** |
| **Mobile Apps & `sakalya-mobile`** | 3 | 10 | 8 | 2 | **23** |
| **Total (deduplicating 2 shared edge/script overlaps)** | **3** | **25** | **30** | **9** | **67** |

### Automated Suite Baseline (2 Dec 2026)
- `sakalya-backend`: `cargo fmt`, `clippy -D warnings`, unit & doc tests **PASS**.
- `sakalya-web`: `pnpm check` (typecheck, lint, 256 tests, gallery build) **PASS**.
- `aarogyam` Rust: `cargo fmt`, `clippy -D warnings`, `cargo deny`, `cargo machete`, unit/doc tests, and Postgres `migrations` + `schema_lint` **PASS**.
- `aarogyam` Web:
  - `pnpm typecheck` & `pnpm lint` **FAIL** because `web/e2e` and `eslint.config.js` link `../sakalya-e2e`, which is not cloned locally.
  - Excluding `web/e2e`: typecheck & all builds **PASS** (`shared.html` = `112.8 KB / 120 KB gz`).
  - `vitest run`: **2,202 passed, 13 failed** across 6 files due to Node 26 / newer ICU formatting `en-IN` 12-hour times as `AM`/`PM` instead of `am`/`pm`.

---

## Part A: Backend, Database, Notifications & Ops (`aarogyam` + `sakalya-backend`)

### High Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **BE-01** | Security / Reliability | [svix.rs:64-71](../../../crates/aarogyam-notify/src/svix.rs#L64-L71) | Unauthenticated Resend webhook computes `(now - sent).abs()`. Sending `svix-timestamp: i64::MIN` panics in debug builds and wraps in release builds so `abs() == i64::MIN < TOLERANCE_SECONDS`, defeating the replay-window freshness check. Fix: use `now.unix_timestamp().abs_diff(sent) > TOLERANCE_SECONDS.unsigned_abs()`. |
| **BE-02** | Security / Ops | `env_backup.zip`, [.gitignore](../../../.gitignore), [.gcloudignore](../../../.gcloudignore), [.dockerignore](../../../.dockerignore) | `env_backup.zip` in repo root is not ignored by `.gitignore`, `.gcloudignore`, or `.dockerignore`, so `gcloud builds submit .` and `Dockerfile` `COPY . .` sweep it into builds and `git add -A` would commit it. |
| **BE-03** | Security / RBAC | [smart_import.rs:459-488](../../../crates/aarogyam-app/src/smart_import.rs#L459-L488) | `smart_import::file_link` only checks `Permission::PatientsWrite` (unlike `upload`/`preview` which mask phones/emails without `PatientsContact`), leaking raw CSV/XLSX contact PII to staff lacking `patients.contact`. |
| **BE-04** | Security / RBAC | [payments.rs:261-272](../../../crates/aarogyam-app/src/payments.rs#L261-L272) | `payments.collect`-only staff are forbidden from recording unallocated advances, but `collect_only` only checks `!allocations.is_empty()` and never checks `allocated == amount_paise` (submitting ₹1,000 with ₹1 allocated records a ₹999 advance). |
| **BE-05** | Security / Ops | [cloud-run-deploy.sh:65](../../../scripts/cloud-run-deploy.sh#L65) | Defaults `ARO_AUTH__STAFF_MFA=${STAFF_MFA:-false}`, silently disabling AAL2 MFA enforcement for Sakalya Console and clinic Support Grants on Cloud Run deploys. |
| **BE-06** | Ops / Bug | [aarogyam-api.yaml:59-70](../../../deploy/cloud-run/aarogyam-api.yaml#L59-L70), [cloudbuild.yaml:106](../../../cloudbuild.yaml#L106) | Sets `ARO_HOSTS__PORTAL_HOST_TEMPLATE` equal to `ARO_HOSTS__APP` (causing `extract.rs` to 404 every clinic route), stores attachments in ephemeral `/tmp/attachments`, and sets Cloud Build timeout to 1200s (too short for cold Rust builds). |
| **BE-07** | Bug / Correctness | [whatsapp.rs:210-211](../../../crates/aarogyam-notify/src/whatsapp.rs#L210-L211), [whatsapp_step.rs:156,186](../../../crates/aarogyam-notify/src/whatsapp_step.rs#L156), [whatsapp_webhook.rs:329-331](../../../crates/aarogyam-api/src/v1/whatsapp_webhook.rs#L329-L331) | Dedicated clinic `org_settings.whatsapp_phone_number_id` is ignored for outbound messages/replies (always uses global number, breaking Meta 24h window) and ignored on `STOP` opt-outs (can opt patient out of wrong clinic). |

### Medium Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **BE-08** | Security / Reliability (`sakalya-backend`) | `sakalya-backend/crates/sakalya-throttle/src/store.rs:72-81` | `MemoryCounters::make_room` uses strict `tats.retain(|_, tat| *tat > cutoff)`. When ≥90% of keys tie on `tat`, all 100,000 rate-limit counters are wiped simultaneously. |
| **BE-09** | Security (Defense-in-Depth) | [main.rs:266-274](../../../crates/aarogyam-server/src/main.rs#L266-L274) | `aarogyam-server` never calls `db.verify_lockdown(...)` at startup to verify `aarogyam_api` still has zero direct table grants. |
| **BE-10** | Security / Rate Limit | [lib.rs:76-135](../../../crates/aarogyam-api/src/lib.rs#L76-L135) | Public `/api/v1/shared/{token}*` (including DB-writing `POST /plan-response`) and `/api/v1/verify/prescriptions/{token}` lack dedicated per-IP throttle rules; prefix rules `ip-patient-link` and `ip-handoff` also overlap sub-routes. |
| **BE-11** | Clinical Safety | [prescriptions.rs:903-952,981-1023](../../../crates/aarogyam-app/src/prescriptions.rs#L903-L952) | Allergy check skips name-based class resolution whenever all lines have `drug_id.is_some()` — silently missing class allergy alerts if `drug_id` is unknown/stale or `drug_name` was overridden to another drug. |
| **BE-12** | Billing Correctness | [billing.rs:1017-1061](../../../crates/aarogyam-app/src/billing.rs#L1017-L1061) | `billing::edit` does not re-verify treatment-targeted promo codes (`applies_to`) when `encounter_id` is changed or cleared on a draft invoice. |
| **BE-13** | Clinical Integrity | [visits.rs:843-880,978-999](../../../crates/aarogyam-app/src/visits.rs#L843-L880) | `add_addendum` and `mark_note_in_error` do not call `ensure_not_corrected(tx, row.id)`, allowing mutations on superseded (amended) clinical notes. |
| **BE-14** | Ops / Bug | [mobile-local.sh:14,59,67,70](../../../scripts/mobile-local.sh#L57-L70) | Launches old Android/iOS IDs (`com.aarogyam.staff.local`/`.demo` instead of `com.aarogyam.android.local` / `com.aarogyam.ios.demo`), hardcodes `iPhone 18 Pro`, omits local PG PATH and iOS dummy Supabase env, skips `mobile-deps.sh`. |
| **BE-15** | Ops / Backup | [files-sync.sh:15,41-50,86-88](../../../deploy/backup/files-sync.sh#L41-L88) | POSIX `sh` ignores `list_folder` failure on LHS of pipe (exiting 0 with 0 files synced), and `@uri` encodes `/` to `%2F` in Supabase Storage object URLs. |
| **BE-16** | Ops / Restore | [restore-drill.sh:170-187](../../../scripts/restore-drill.sh#L170-L187) | Ignores `$RLS_OFF` in pass/fail assertion (passes even if tables lack RLS), and runs `aarogyam.users` count outside `RESTORE_OK` guard. |
| **BE-17** | Ops / Deploy | [deploy-workers.sh:38-39](../../../scripts/deploy-workers.sh#L38-L39), [deploy-website.sh:32-43](../../../scripts/deploy-website.sh#L32-L43) | Default unset `CLOUDFLARE_WORKERS_SUBDOMAIN` to literal `<subdomain>`, silently baking broken URLs into bundles. |
| **BE-18** | Ops / Deploy | [cloud-run-deploy.sh:49-55,91-119](../../../scripts/cloud-run-deploy.sh#L49-L55) | Never wires `ARO_EMAIL__RESEND_WEBHOOK_SECRET` or `ARO_WHATSAPP__*` secrets from Secret Manager. |

### Low Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **BE-19** | Bug | [promo.rs:205-211](../../../crates/aarogyam-domain/src/promo.rs#L205-L211) | `Refusal::NeedsBillingWrite` returns HTTP 409 Conflict instead of 403 Forbidden. |
| **BE-20** | Bug | [visits.rs:409-413](../../../crates/aarogyam-app/src/visits.rs#L409-L413) | `visits::start` misreports primary-key `encounters_pkey` `IdConflict` as `"that appointment already has a visit"`. |
| **BE-21** | Privacy | [main.rs:1022,1029](../../../crates/aarogyam-server/src/main.rs#L1022-L1029) | CLI `platform grant`/`revoke` logs plaintext email addresses. |
| **BE-22** | Ops (`sakalya-backend`) | `sakalya-backend/crates` | Remaining low items from Oct 5 review: `CallingCode::new` accepts `0` or `>999` (`phone.rs:25-27`), Aarogyam/clinic terms in `sakalya-telemetry` docs, `JwksServer` drops serve errors, `Id::parse` accepts non-v7 UUIDs, `22P02` maps to 500 `Query`. |
| **BE-23** | Schema Docs | [gen_schema_docs.py](../../../scripts/gen_schema_docs.py) | Reports 2 foundation tables pointing outside foundation (`attachments.lab_order_id -> lab_orders`, `prescription_items.drug_id -> drug_catalog`). |

---

## Part B: Web Applications, Edge Workers & `sakalya-web`

### High Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **WEB-01** | Security / XSS | [parts.tsx:80,90-108](../../../web/packages/site-kit/src/parts.tsx#L80-L108), [format.ts:99-105](../../../web/packages/site-kit/src/format.ts#L99-L105), [arrive-page.tsx:228](../../../web/apps/portal/src/pages/public/arrive-page.tsx#L228) | Unvalidated `href` schemes (`social.*`, `map_url`, `notice_url`) permit stored `javascript:` XSS in the authenticated clinic portal Website Settings preview (where JWTs sit in `localStorage`) and on public clinic sites. |
| **WEB-02** | Security / Headers | [deploy/cloudflare](../../../deploy/cloudflare) (`{portal,console,site,website}`) | Missing `_headers` / CSP / `X-Content-Type-Options: nosniff` / `Strict-Transport-Security` / `frame-ancestors` on all 4 main web origins (only `learn` sets them). |
| **WEB-03** | Security / Privacy | [portal/src/app.tsx:50-59](../../../web/apps/portal/src/app.tsx#L50-L59), [console/src/app.tsx:50-58](../../../web/apps/console/src/app.tsx#L50-L58) | `queryClient.clear()` only runs on `status === "signed_out"`. Direct user switching via `/auth/handoff`, `/auth/callback`, or dev-auth serves User A's cached `me`/`session`/patient data to User B. |
| **WEB-04** | Bug / Privacy | [patient-360.tsx:68-72](../../../web/apps/portal/src/pages/patients/v2/patient-360.tsx#L68-L72), [patient-page.tsx:40-67,318-322](../../../web/apps/portal/src/pages/patients/patient-page.tsx#L318-L322) | `<VisitSessionProvider>` and `<Patient360View>` are not keyed by `patient.data.id`, leaking Patient A's fee, follow-up, ended summary, issued Rx, and allergy alerts onto Patient B on SPA navigation. Legacy `<Contact>` leaks unmasked phone/email across patients. |
| **WEB-05** | Clinical Data Loss | [visit-session.tsx:302-321](../../../web/apps/portal/src/pages/patients/v2/visit-session.tsx#L302-L321) | `addItems` saves draft Rx then reads `prescriptions.data` from a stale render closure before appending medicine-set items, silently wiping the doctor's just-typed prescription edits. |
| **WEB-06** | Reliability | [visit-page.tsx:24-27](../../../web/apps/portal/src/visit-page/visit-page.tsx#L24-L27) | Uncaught `decodeURIComponent` throws `URIError` before React mounts on truncated/malformed `%` WhatsApp links, showing a blank white page. |
| **WEB-07** | Billing Bug | [new-invoice-page.tsx:74-95](../../../web/apps/portal/src/pages/billing/new-invoice-page.tsx#L74-L95), [collect-form.tsx:23-27](../../../web/apps/portal/src/pages/billing/collect-form.tsx#L23-L27) | `parseFloat("1,500")` silently bills **₹1.00** (100 paise); free-text lines with price but empty description are silently dropped; trailing junk (`"500+200"`) is silently truncated. |
| **WEB-08** | Clinical Bug | [prescription-page.tsx:495-524](../../../web/apps/portal/src/pages/prescriptions/prescription-page.tsx#L495-L524) | "Save draft" has no `.catch()`, causing unhandled rejection with no user-visible error; allergy override dialog clears `overrideReason` even when `onIssue` fails. |
| **WEB-09** | Build / Test Failure | [package.json:23](../../../package.json#L23), [eslint.config.js](../../../eslint.config.js), [format.ts](../../../web/packages/app-kit/src/format.ts) | (a) Broken link to missing sibling `../sakalya-e2e` breaks `pnpm typecheck` and `eslint web`; (b) Node 26 / ICU uppercase `AM`/`PM` in `Intl.DateTimeFormat("en-IN")` breaks 13 Vitest tests across 6 files. |

### Medium Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **WEB-10** | Security | [portal/sign-in-page.tsx:10-15](../../../web/apps/portal/src/pages/sign-in-page.tsx#L10-L15), [console/sign-in-page.tsx:10-15](../../../web/apps/console/src/pages/sign-in-page.tsx#L10-L15), [visit-page.tsx:108-114](../../../web/apps/portal/src/visit-page/visit-page.tsx#L108-L114) | Protocol-relative open redirect (`//evil.com`) because only `.startsWith("/")` is checked; double-`?` query string bug in `bookingUrl`. |
| **WEB-11** | Security | [DemoSection.jsx:51-89](../../../web/apps/website/src/landing/components/DemoSection.jsx#L51-L89) | Unverified `postMessage` listener (no `e.origin` / `e.source` check, unbounded iframe height) and wildcard `'*'` `targetOrigin`. |
| **WEB-12** | Security / Edge | [api-proxy.ts:28-47](../../../deploy/cloudflare/shared/api-proxy.ts#L28-L47), [functions/api/[[path]].ts:33-36](../../../deploy/cloudflare/website/functions/api/%5B%5Bpath%5D%5D.ts#L33-L36) | `proxyApi` fails open with `"undefined"` when `EDGE_SECRET` is unset; website Pages Function drops `url.search` query strings. |
| **WEB-13** | Security / Reliability | [http-client.ts:255-258](../../../web/packages/api-client/src/http-client.ts#L255-L258), [supabase.ts:167-170](../../../web/packages/auth/src/supabase.ts#L167-L170) | Attaches staff Bearer tokens to public endpoints; uncaught `getToken()` rejections break `ApiClient`'s non-throwing contract. |
| **WEB-14** | Bug | [edit.tsx:66-83](../../../web/packages/site-kit/src/edit.tsx#L66-L83), [website-panel.tsx:90-156](../../../web/apps/portal/src/pages/settings/website/website-panel.tsx#L90-L156), [edit-paths.ts:19-26](../../../web/apps/portal/src/pages/settings/website/edit-paths.ts#L19-L26) | Website builder: `Escape` commits edits instead of cancelling; `changeContent` doesn't bump `version.current` (stale saves overwrite typing); failed uploads still show `"Picture added"` toast; `NaN` index splices item 0. |
| **WEB-15** | Race Condition | [visit-session.tsx:332-350](../../../web/apps/portal/src/pages/patients/v2/visit-session.tsx#L332-L350) | `addVoice` closes over stale `draftNote?.id`, creating duplicate draft notes / 409s on rapid voice clips. |
| **WEB-16** | Reliability | [central.tsx:8-28](../../../web/packages/auth/src/central.tsx#L8-L28), [console-access.tsx:20-35](../../../web/apps/console/src/layout/console-access.tsx#L20-L35) | Module-level `leaving` and `turnedAway` flags are never reset, causing permanent lockout until full page reload. |
| **WEB-17** | Bug | [shared-page.tsx:72-110](../../../web/apps/portal/src/pages/public/shared-page.tsx#L72-L110), [book-page.tsx:28-30,96](../../../web/apps/portal/src/pages/public/book-page.tsx#L28-L30) | `SharedPage` retains stale state across `:token` changes; `BookPage` ignores `?practitioner=` linked from `visit-page.tsx`. |
| **WEB-18** | Reliability | [SignInPage.tsx](../../../web/apps/website/src/aarogyam/SignInPage.tsx#L69-L191), [second-step.tsx](../../../web/apps/portal/src/layout/second-step.tsx#L100-L113), [mfa-gate.tsx](../../../web/apps/console/src/layout/mfa-gate.tsx#L88-L95), [collect-form.tsx](../../../web/apps/portal/src/pages/billing/collect-form.tsx#L71-L84), [book-page.tsx](../../../web/apps/portal/src/pages/public/book-page.tsx#L282-L289) | Missing double-submit/in-flight guards on Enter/submit; `SignInPage` unmount redirect race & stale picker `accessToken`. |
| **WEB-19** | Bug | [patients-page.tsx:88-268](../../../web/apps/portal/src/pages/patients/patients-page.tsx#L88-L268), [handoff-page.tsx](../../../web/apps/portal/src/pages/handoff-page.tsx#L32-L33), [clinic.tsx:52-65](../../../web/apps/portal/src/clinic.tsx#L52-L65), [supabase.ts:121-148](../../../web/packages/auth/src/supabase.ts#L121-L148) | `"Active care"` filter shows wrong count/empty state and hides "Show more"; handoff pages mask 5xx/network errors as "expired link"; `openClinic` drops local dev ports; `oauthProviders` caches transient failures forever. |
| **WEB-20** | Drift | [shared.html:10](../../../web/apps/portal/shared.html#L10), [whatsapp-summary.tsx:423](../../../web/apps/portal/src/pages/patients/v2/whatsapp-summary.tsx#L423), [patient-page.tsx:280-284](../../../web/apps/portal/src/pages/patients/patient-page.tsx#L280-L284), [routes.tsx](../../../web/apps/portal/src/routes.tsx#L31-L45) | Stale "needs a PIN" copy on PIN-less visit links; legacy PatientPage hardcodes empty Lab Work card; public consent signing route missing from portal router. |
| **WEB-21** | Accessibility (`sakalya-web`) | `sakalya-web/packages/tokens/src/theme.ts:215-221`, `sakalya-web/packages/ui/src/components/{mini-month,carousel,week-grid,data-table}.tsx` | Dark mode `primaryText`/`surface` and `onPrimary`/`primaryHover` fail WCAG AA contrast; `MiniMonth` `aria-hidden` misaligns SR weekday columns and ignores controlled `value` month changes; `Carousel` hijacks input arrow keys & mouse text selection; `WeekGrid` doubles SR output & overlaps blocks; `DataTable` double-mounts cell components. |

### Low Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **WEB-22** | DX / A11y | `sakalya-web/packages/tokens/src/presets.ts:18-24`, [RegisterView.jsx](../../../web/apps/website/src/landing/views/RegisterView.jsx#L16-L72), [SignInPage.tsx](../../../web/apps/website/src/aarogyam/SignInPage.tsx#L154-L203) | Healthcare product terms leaked into `@sakalya/tokens` preset descriptions & `@sakalya/ui` JSDoc; website forms lack `htmlFor`/`id`, don't trim email, and use `<a onClick>` / `<span onClick>` without keyboard focus. |
| **WEB-23** | React Hygiene | [present-app.tsx:138-143](../../../web/apps/story-bundle/src/present-app.tsx#L138-L143), [present-page.tsx:124](../../../web/apps/portal/src/pages/visits/present/present-page.tsx#L124) | `preloadArt` side effect in render body; non-functional `setEdited` updater can drop rapid pin edits; unmemoized root context values. |

---

## Part C: Mobile Apps & `sakalya-mobile`

### Critical Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **MOB-01** | Parity / Bug | [AarogyamApp.kt:61-72](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/AarogyamApp.kt#L61-L72) vs [IosApp.kt:90](../../../mobile/shared/src/iosMain/kotlin/com/aarogyam/staff/IosApp.kt#L90) | Android staff app **never calls `registerDeskPayments()`**, so every offline `OutboxKind.Payment` queued on Android retries `"no_sender"` forever and is never delivered. |
| **MOB-02** | Concurrency | [OutboxRunner.kt:42-193](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/outbox/OutboxRunner.kt#L42-L193), [OutboxStore.kt:21-97](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/outbox/OutboxStore.kt#L21-L97) | `enqueue`, `retry`, `discard`, `retryNow`, `all`, `unsentCount` mutate unsynchronized `LinkedHashMap` and race on `outbox.json.tmp` without holding `OutboxRunner.mutex` (risking `ConcurrentModificationException` and lost offline writes). |
| **MOB-03** | Security / Auth (`sakalya-mobile`) | `sakalya-mobile@v0.2.0-dev.7` `SessionManager.kt:102-129,336-384` | Persists `aal1` session before MFA check; `restore()` emits `SignedIn` before `checkSecondFactor` finishes, and network/offline errors fail open into `SignedIn`, bypassing TOTP MFA. |
| **MOB-04** | Build / Drift | [sakalya-mobile.version](../../../mobile/sakalya-mobile.version), [settings.gradle.kts:21-25](../../../mobile/settings.gradle.kts#L21-L25) | `.deps/sakalya-mobile` is 3 dev tags behind (`v0.2.0-dev.4` vs pinned `v0.2.0-dev.7`), and `settings.gradle.kts` never verifies `.deps` HEAD matches the version pin. |

### High Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **MOB-05** | Security (`sakalya-mobile`) | `sakalya-mobile@v0.2.0-dev.7` `SessionManager.kt:305-316` | `signOut()` calls `clearStore()` only *after* a 20s network logout call with no `NonCancellable`, leaving tokens persisted if killed or cancelled. |
| **MOB-06** | Privacy / PHI | [JsonOutboxPersistence.kt:59-92](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/outbox/JsonOutboxPersistence.kt#L59-L92) | A single cold-start read error sets `readFailed = true` permanently, causing `OutboxRunner.clear()` on sign-out to silently no-op and leak User A's PHI outbox to User B. |
| **MOB-07** | Privacy / PHI | [ProtectedOutboxFile.kt:33-68](../../../mobile/shared/src/iosMain/kotlin/com/aarogyam/staff/outbox/ProtectedOutboxFile.kt#L33-L68), [ProtectedOutboxFiles.kt:31-71](../../../mobile/shared/src/iosMain/kotlin/com/aarogyam/staff/outbox/ProtectedOutboxFiles.kt#L31-L71) | iOS outbox PHI files are not excluded from iCloud backup (`NSURLIsExcludedFromBackupKey`); `writeAtomically` deletes `outbox.json` before moving `.tmp` (crash window); `.corrupt-*` PHI files are never deleted on sign-out; missing path traversal guard in `ProtectedOutboxFiles`. |
| **MOB-08** | Security | [StoryWebView.swift:12-85](../../../mobile/iosApp/AarogyamStaff/Support/StoryWebView.swift#L12-L85) | iOS Story WebView has no `WKNavigationDelegate`, does not validate `frameInfo.securityOrigin` in `didReceive` (allowing any navigated page to call authenticated JS bridge mutations), sets wildcard CORS `*`, and checks `hasPrefix(root.path)` without trailing `/`. |
| **MOB-09** | Privacy | [iosApp/PrivacyShield.swift:11,33-35](../../../mobile/iosApp/AarogyamStaff/Support/PrivacyShield.swift#L11), [patientIos/PrivacyShield.swift:11,23-25](../../../mobile/patientIos/AarogyamPatient/Support/PrivacyShield.swift#L11) | Initializes `captured = false` without checking `isCaptured` on appear, missing screen recording / AirPlay started before app launch. |
| **MOB-10** | Concurrency | [OutboxRunner.kt:157-160](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/outbox/OutboxRunner.kt#L157-L160), [AppGraph.kt:175-314,709-730](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/AppGraph.kt#L251-L314), [ClinicDirectory.kt:52-109](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/clinic/ClinicDirectory.kt#L52-L109) | `inFlight` leaks on cancellation; `AppGraph` starts outbox before `SignedIn`, doesn't `cancelAndJoin` on sign-out, and uses unsynchronized `clients`/`senders`; `ClinicDirectory` can restore User A's clinic context after `clear()`. |
| **MOB-11** | Clinical Safety | [RxSheetStateHolder.kt:257-284](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/prescriptions/RxSheetStateHolder.kt#L257-L284) | `issue()` permanently sets `frozen = true` even when draft creation fails or `409 ALLERGY_ALERTS` fires, blocking the doctor from removing/swapping the allergic drug. |
| **MOB-12** | Bug / Parity | [StoryWebView.kt:40-65](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/ui/story/StoryWebView.kt#L40-L65) | Android `StoryWebView.shouldInterceptRequest` returns 403 for all non-`appassets` URLs, breaking all signed X-ray images in "Show patient" mode on Android. |
| **MOB-13** | Bug / Parity | [MainScreen.kt:133-212](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/ui/MainScreen.kt#L133-L212) | (a) `askOnline` state is trapped inside `AnimatedContent`, so "Online bookings to confirm" on Today never filters Schedule; (b) `MainScreen` holders are not keyed by `clinic.slug`, retaining Clinic A's ViewModels/PHI after a direct push clinic switch. |
| **MOB-14** | Bug / Parity | [patientApp/AppRoot.kt](../../../mobile/patientApp/src/main/kotlin/com/aarogyam/patient/android/ui/AppRoot.kt#L101-L164), [patientIos/RootView.swift](../../../mobile/patientIos/AarogyamPatient/Screens/RootView.swift#L58-L67), [PatientDirectory.kt](../../../mobile/patientShared/src/commonMain/kotlin/com/aarogyam/patient/PatientDirectory.kt#L58-L78) | Both patient apps spin forever if `loadClinics()` fails; Android `patientApp` is completely missing Visits, Visit Detail, and pre-selected clinic follow-up Booking (present in `patientShared` and `patientIos`). |

### Medium & Low Severity

| ID | Category | Location | Issue & Impact |
|---|---|---|---|
| **MOB-15** | Privacy / Security | [PatientGraph.kt](../../../mobile/patientShared/src/commonMain/kotlin/com/aarogyam/patient/PatientGraph.kt#L65-L127), [IosFileCache.kt](../../../mobile/patientShared/src/iosMain/kotlin/com/aarogyam/patient/IosFileCache.kt#L19-L46) | Patient downloaded PHI files aren't cleared on sign-out and lack `NSFileProtectionComplete`; `PatientGraph` omits `SessionEndWatch`. |
| **MOB-16** | Privacy | [PhotoPrep.kt:17-21](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/ui/PhotoPrep.kt#L17-L21), [DeskPhoto.kt](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/ui/desk/DeskPhoto.kt#L49-L53), [AarogyamMessagingService.kt](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/push/AarogyamMessagingService.kt#L21-L45) | Raw EXIF/GPS camera captures left in `cacheDir/photos/capture.jpg`; push alerts shown while signed out and not unregistered on local/revoked sign-out. |
| **MOB-17** | Security / Build | [iosApp/project.yml:121-128](../../../mobile/iosApp/project.yml#L121-L128), [patientShared/build.gradle.kts](../../../mobile/patientShared/build.gradle.kts) | iOS Release builds include cleartext `localtest.me` ATS exception & placeholder support email `support@aarogyam.example`; `patientShared` missing `prepareAndroidMainArtProfile` dependency; Android apps lack R8 minification. |
| **MOB-18** | Reliability (`sakalya-mobile`) | `sakalya-mobile` `PlatformSecureStore.android.kt:97-99`, `SignInStateHolder.kt:35-42` | Missing DataStore `corruptionHandler` (permanent `StorageUnavailable` lock-out); `SignInState.toString()` prints plaintext password. |
| **MOB-19** | Concurrency / Lifecycle | [PushRegistration.kt:54-96](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/notifications/PushRegistration.kt#L54-L96), [MainActivity.kt:27-35](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/MainActivity.kt#L27-L35), [SecondFactorScreen.kt:44-45](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/ui/SecondFactorScreen.kt#L44-L45), [SseLiveUpdates.kt:70-101](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/live/SseLiveUpdates.kt#L70-L101) | `PushRegistration` data race across FCM/UI threads; unconsumed Android deep-link `Intent`s on rotation; reactive `NavHost(startDestination)`; `SecondFactorScreen` loses TOTP on rotation; `SseLiveUpdates` ignores `AppForeground.inFront` & unbounded `SseParser` buffer. |
| **MOB-20** | Parity / Bug | [PresentScreen.swift:58-68](../../../mobile/iosApp/AarogyamStaff/Screens/Story/PresentScreen.swift#L58-L68), [AppModel+Push.swift:27-38](../../../mobile/iosApp/AarogyamStaff/Support/AppModel+Push.swift#L27-L38), [PushHandling.kt:56-66](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/ui/PushHandling.kt#L56-L66) | iOS `PresentScreen` drops `AddDepth`; push clinic switch ignores `Outcome.Failure` on iOS & leaks pending tap on Android. |
| **MOB-21** | Concurrency / Bug | [VisitStateHolder.kt:177-362](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/visit/VisitStateHolder.kt#L177-L362), [ChatThread.kt:175-406](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/team/ChatThread.kt#L175-L406), [SelfCheckInHolder.kt:60-74](../../../mobile/shared/src/commonMain/kotlin/com/aarogyam/staff/settings/SelfCheckInHolder.kt#L60-L74) | `VisitStateHolder` concurrent `save`/`sign`/`closeWith` 412 race & mic left active on close; `ChatThread` stale pinned notice on delete & `photos` map memory leak; `SelfCheckInHolder` missing retry loading state; `AvatarSync` not cleared on sign-out. |
| **MOB-22** | Perf / Drift | [PhotoPrep.kt:45-65](../../../mobile/androidApp/src/main/kotlin/com/aarogyam/staff/android/ui/PhotoPrep.kt#L45-L65), [PhotoPrep.swift:24-28](../../../mobile/iosApp/AarogyamStaff/Support/PhotoPrep.swift#L24-L28), `sakalya-mobile` | Android `PhotoPrep` skips EXIF flips & leaks Bitmaps; iOS `kotlinBytes` copies byte-by-byte across FFI; `sakalya-mobile` repo has staged duplicate `0.1.3` changes on `main` while `v0.2.0-dev.*` are unmerged. |
