# Aarogyam Role-Based E2E Scenarios & Canary Regression Catalog

This document is the living QA and end-to-end canary specification for **Aarogyam** across **Doctor**, **Receptionist (Front Desk)**, **Assistant**, and **Cross-Role Handoffs**.

Run the entire automated canary suite locally (zero cloud/API spend — uses local Postgres + KMP shared tests) after any feature or flow change:

```sh
scripts/run-canaries.sh
```

Or run each layer directly:
- **Backend real-DB canaries:** `DATABASE_URL=postgres://localhost:5432/postgres cargo test -p aarogyam-api --test phone_bill --test treatment_bill_canaries -- --include-ignored`
- **Mobile KMP role canaries:** `cd mobile && ./gradlew :shared:jvmTest --tests 'com.aarogyam.staff.canaries.*'`
- **Android & iOS UI logic tests:** `cd mobile && ./gradlew :androidApp:testLocalDebugUnitTest` and `mobile/iosApp/scripts/ios-check.sh`

---

## 1. Doctor Scenarios (Treatment → Bill → Finish)

| ID | Scenario | Automated Canary | Key Assertions |
|---|---|---|---|
| **CAN-DOC-01** | **Multi-tooth chart marks (`Select several`), staged procedures without active selection, `setEntryProgress` with `visit_id`, and `bridge` mapping** | `DoctorCanaryTest::can_doc_01_chart_marks_explicit_teeth_progress_visit_id_and_bridge_mapping`, `phone_bill::three_teeth_and_a_stage_in_one_visit_bill_the_consultation_and_each_tooth_once` | Saving a staged procedure marks the explicit tooth even when chart selection is empty, awaits `POST /dental-chart` before closing `ToothSheet`, attaches `visit_id` on `setEntryProgress` (Done chip), and maps `bridge` to `Finding.Bridge`. |
| **CAN-DOC-02** | **Multi-sitting staged RCT + Balance + separate POR** | `treatment_bill_canaries::canary_doctor_multi_sitting_rct_balance_and_por_separate` | Sitting 1 (`rct_access_opening` + `rct_bmp`) bills both stages (neither stage drops the earlier stage in the same sitting); Sitting 2 (`rct_obturation` + `post_obturation_restoration`) computes `Balance = package - Sitting 1 stages` without deducting POR, and bills POR separately. |
| **CAN-DOC-03** | **Uncoded & uppercase-coded procedures + chart/procedure merge** | `treatment_bill_canaries::canary_doctor_uncoded_and_uppercase_procedures_finish_cleanly` | Uncoded procedures with spaces (`"Composite Filling (MOD)"`) and uppercase codes (`"D2391"`) normalize to valid `treatment_code`s so `/finish` succeeds `200` (no 400); matching chart + procedure rows merge into 1 line while keeping `procedure_id` and `recorded_price`. |
| **CAN-DOC-04** | **Chart corrections within a visit never phantom-bill** | `treatment_bill_canaries::canary_doctor_chart_corrections_never_phantom_bill` | Marking a tooth `crown` then clearing to `sound`, moving via `supersedes_id` (26 → 27), or replacing with `elsewhere: true` excludes the superseded mark from `bill-suggestion`. |
| **CAN-DOC-05** | **Planned procedure from Visit 1 completed in Visit 2** | `treatment_bill_canaries::canary_doctor_planned_procedure_from_visit1_completed_in_visit2_bills_in_visit2` | Completing a planned procedure from a closed Visit 1 while Visit 2 is open re-attaches it to Visit 2, auto-prices via explicit `"Bills as"` (`treatment_code`) mapping, and includes it in Visit 2's bill suggestion. |
| **CAN-DOC-06** | **Mobile fallback `VisitBill` parity when `/bill-suggestion` is unavailable** | `DoctorCanaryTest::can_doc_06_fallback_visit_bill_deduplicates_respects_bills_as_and_skips_elsewhere` | Deduplicates chart entry + done procedure per tooth, resolves custom price list items via `PriceItem.treatmentCode`, skips `elsewhere = true`, and leaves unstaged `inProgress` work unpriced (`null`) with `listPricePaise`. |
| **CAN-DOC-07** | **Wrap-up finish guards & offline FIFO outbox ordering** | `DoctorCanaryTest::can_doc_07_finish_blocks_before_bill_loaded_and_queues_behind_unsent_visit_writes` | Refuses `finish()` until `bill.loaded == true` (never drops treatments while loading), blocks on `NoPrice`/`DiscountTooBig`, and queues finish into outbox whenever offline OR `visitHasUnsent(visitId)` (wired with `graph.writes` on both Android and iOS). |
| **CAN-DOC-08** | **Queue-visit resume restores draft SOAP note & Close enforces bill rules** | `DoctorCanaryTest::can_doc_08_queue_visit_restores_draft_note_close_blocks_unpriced_and_waiting_dedups_taps` | Opening an in-progress visit via queue token restores existing draft SOAP bullets (no duplicate drafts); edits are blocked while `sign()` is in flight; `closeWith(withBill = true)` blocks while unpriced/unloaded; `DoctorWaitingHolder.sendIn` deduplicates double taps. |
| **CAN-DOC-09** | **Prescription allergy safety & Quick Rx dirty tracking** | `RxStateHoldersTest`, `V9VisitScreen.swift` (manual/UI canary) | iOS waits for `Patient360` before mounting `V9OpenVisit` so allergies bind into `RxSheetStateHolder`; `quickRx()` marks draft dirty; editing after issue failure or allergy alert remains unlocked. |
| **CAN-DOC-10** | **Wrap-up "Collect now" & decimal currency input (Android & iOS)** | `VisitLogicTest`, `DoctorV10FormatTests` | Android Queue Wrap-up opens `DeskPaymentScreen` without nested-scroll crash; Android Patient-page Wrap-up opens `DeskPaymentForPatientScreen`; decimal rupee inputs (`"149.50"`) parse to `14950` paise (not 100×); balance lines never show `"balance balance"`. |

---

## 2. Receptionist / Front Desk Scenarios

| ID | Scenario | Automated Canary | Key Assertions |
|---|---|---|---|
| **CAN-REC-01** | **Booking filters out inactive doctors and inactive chairs** | `ReceptionistCanaryTest::can_rec_01_booking_excludes_inactive_doctors_and_chairs` | Only `active == true` practitioners and chairs appear in booking choices. |
| **CAN-REC-02** | **Queue token move failure + reload failure unlocks row** | `ReceptionistCanaryTest::can_rec_02_queue_clears_busy_when_move_and_reload_both_fail` | Failed `call`/`seat` followed by failed `GET /queue` clears `busy = false` so the row is never permanently stuck. |
| **CAN-REC-03** | **Self check-in arrivals permission gating** | `ReceptionistCanaryTest::can_rec_03_arrivals_dismiss_requires_write_permission` | Read-only staff cannot see or execute Accept or Dismiss on QR arrivals. |
| **CAN-REC-04** | **Desk payment 409 already-paid handling & full-outbox safety** | `ReceptionistCanaryTest::can_rec_04_desk_payment_treats_collect_summary_409_as_settled` | Backend `409` on `collect-summary` maps cleanly to empty dues / `AlreadyPaid` and closes the To-pay card; full outbox surfaces `Failed` instead of crashing; `BalanceChanged` updates the amount field on Android & iOS. |
| **CAN-REC-05** | **Patient edit DOB → approximate age conversion** | `ReceptionistCanaryTest::can_rec_05_patient_edit_preserves_age_when_clearing_existing_dob` | Clearing an existing `dateOfBirth` and entering `age` sends both `date_of_birth: ""` and `age_years: 42`. |
| **CAN-REC-06** | **Backdated prior-month expense isolation** | `ReceptionistCanaryTest::can_rec_06_backdated_expense_does_not_inflate_current_month_total` | Recording an expense from a previous month does not prepend it into the current month's list or inflate the current month's total. |
| **CAN-REC-07** | **Desk check-in board refresh, Recalls & Lookup collect access** | Manual/UI canary (`DeskHome.kt`, `DeskLookupScreen`, `PatientPage.kt`, `Patient360Screen.swift`) | Checking in from Android Desk Home refreshes the waiting-room board immediately; `payments.collect` roles see Collect in Desk Lookup; Receptionist (`patients.read`) sees Recalls on Patient 360 and does not see Share without clinical/billing read. |

---

## 3. Assistant Scenarios

| ID | Scenario | Automated Canary | Key Assertions |
|---|---|---|---|
| **CAN-AST-01** | **Sterilisation cycle logging & strict RBAC boundaries** | `treatment_bill_canaries::canary_cross_role_walkin_treatment_payment_and_assistant_rbac` | Assistant records sterilisation cycle (`201`), is strictly denied clinical visit creation (`403`) and price-list/billing writes (`403`). |
| **CAN-AST-02** | **My Tasks completion optimistic `doneCount` & refresh** | `AssistantCanaryTest::can_ast_02_completing_task_updates_done_count_immediately` | Completing a task immediately removes it from open rows, increments `doneCount`, and decrements `openCount`. |
| **CAN-AST-03** | **Time Off per-action permission boundaries** | `AssistantCanaryTest::can_ast_03_time_off_enforces_request_vs_manage_permissions` | `time_off.request`-only staff cannot approve/decline; `time_off.manage`-only staff cannot submit requests. |
| **CAN-AST-04** | **Notification badges for lab/finance/clinical roles** | `AssistantCanaryTest::can_ast_04_badges_loads_for_labs_only_assistant` | `BadgesStateHolder` loads unread counts for `labs.read`, `finance.view`, `billing.write`, `clinical.write`, `chat.use`, and `appointments.read`. |
| **CAN-AST-05** | **Team Chat access without `staff.manage` + replies, Markdown & edits** | `AssistantCanaryTest::can_ast_05_staff_chat_reply_markdown_edit_and_archived_guard` | `More -> Team` exposes Team Chat for non-owners with `chat.use`; replies send `reply_to_id`; unsafe Markdown is blocked pre-send; inline edits patch & mark `edited`; archived/failed delete guards hold. |
| **CAN-AST-06** | **iOS tab selection when `Today` tab is absent** | Manual/UI canary (`MainTabs.swift`) | Roles without `appointments.read`/`finance.view` land on the first permitted tab instead of an empty `.today` selection. |

---

## 4. Cross-Role End-to-End Handoffs

| ID | Scenario | Automated Canary | Key Assertions |
|---|---|---|---|
| **CAN-XROLE-01** | **Walk-in → Queue → Treatment (2 veneers, "Bills as") → Finish → Partial Cash + Final UPI → Settled** | `treatment_bill_canaries::canary_cross_role_walkin_treatment_payment_and_assistant_rbac` | Receptionist registers & checks in walk-in → Doctor starts visit from token, charts 2 veneers mapped via `treatment_code`, finishes (`ready_to_bill`) → Receptionist issues draft, collects partial cash + final UPI → `collect-summary` returns `409` (settled). |

---

## 5. Future End-to-End Canary Automation Roadmap

To run these scenarios automatically as scheduled/post-deploy canaries in CI or against a dedicated staging clinic:
1. **CI PR gate (zero cost, runs on every PR):** Execute `scripts/run-canaries.sh` against ephemeral Postgres + KMP JVM tests.
2. **Staging synthetic canary (post-deploy):** Point a dedicated test clinic (e.g. `ketantest-aarogyam`) at the same scenario IDs (`CAN-DOC-01`..`CAN-XROLE-01`) via a headless API runner + Android UI Automator / iOS XCUITest smoke driver using synthetic patient records cleaned up after each run.
3. **Rule for every new feature or flow change:** Add or update at least one `CAN-*` row in this file and wire a corresponding automated test in `treatment_bill_canaries.rs` and/or `mobile/shared/.../canaries/`.
