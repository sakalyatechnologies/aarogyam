package com.aarogyam.staff.canaries

import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUNRISE
import com.aarogyam.staff.apiError
import com.aarogyam.staff.booking.BookingStateHolder
import com.aarogyam.staff.desk.DeskPayOutcome
import com.aarogyam.staff.desk.DeskPayState
import com.aarogyam.staff.desk.DeskPaymentStateHolder
import com.aarogyam.staff.expenses.ExpensesStateHolder
import com.aarogyam.staff.json
import com.aarogyam.staff.openClinic
import com.aarogyam.staff.patients.FlagsView
import com.aarogyam.staff.patients.PatientEditStateHolder
import com.aarogyam.staff.patients.PatientView
import com.aarogyam.staff.patients.Sex
import com.aarogyam.staff.queue.ArrivalsHolder
import com.aarogyam.staff.queue.ArrivalsState
import com.aarogyam.staff.queue.QueueState
import com.aarogyam.staff.queue.QueueStateHolder
import com.aarogyam.staff.testGraph
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds

/**
 * Receptionist / front-desk end-to-end canary tests (`docs/qa/mobile-role-scenarios.md` CAN-REC-*).
 */
class ReceptionistCanaryTest {
    /** CAN-REC-01: Booking choices exclude deactivated doctors and inactive chairs. */
    @Test
    fun can_rec_01_booking_excludes_inactive_doctors_and_chairs() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/practitioners", {
                json(
                    """{"items":[
                       {"id":"d1","display_name":"Dr. Active","calendar_color":"#112233","active":true},
                       {"id":"d2","display_name":"Dr. Left","calendar_color":"#445566","active":false}
                    ]}""",
                )
            })
            backend.on("$SUNRISE/api/v1/rooms", {
                json(
                    """{"items":[
                       {"id":"r1","branch_id":"b1","name":"Chair 1","kind":"chair","sort_order":1,"active":true},
                       {"id":"r2","branch_id":"b1","name":"Chair Broken","kind":"chair","sort_order":2,"active":false}
                    ]}""",
                )
            })
            backend.on("$SUNRISE/api/v1/availability", { json("""{"slots":[]}""") })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("appointments.read", "appointments.write"))
            val booking = BookingStateHolder(clinic, "p1", LocalDate(2026, 12, 4), backgroundScope)
            val s = booking.state.first { it.doctors.isNotEmpty() }
            assertEquals(listOf("Dr. Active"), s.doctors.map { it.label })
            assertEquals(listOf("Chair 1"), s.chairs.map { it.label })
        }

    /** CAN-REC-02: Queue row unlocks (`busy = false`) even if both the move and fallback reload fail. */
    @Test
    fun can_rec_02_queue_clears_busy_when_move_and_reload_both_fail() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            var queueCalls = 0
            backend.on("$SUNRISE/api/v1/queue", {
                queueCalls++
                if (queueCalls == 1) {
                    json(
                        """{"date":"2026-12-04","items":[{"id":"t1","branch_id":"b1","day":"2026-12-04","token_number":1,
                           "status":"waiting","issued_at":"2026-12-04T09:00:00Z","wait_minutes":3,
                           "patient":{"id":"p1","number":"SD-1","full_name":"Meera","sex":"female","registration_incomplete":false}}]}""",
                    )
                } else {
                    apiError(HttpStatusCode.ServiceUnavailable, "unavailable")
                }
            })
            backend.on("$SUNRISE/api/v1/rooms", { json("""{"items":[]}""") })
            backend.on("$SUNRISE/api/v1/queue/t1/status", { apiError(HttpStatusCode.InternalServerError, "boom") })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("appointments.read", "appointments.write"))
            val queue = QueueStateHolder(clinic, backgroundScope)
            queue.state.first { it is QueueState.Loaded }
            queue.done("t1")
            val after =
                queue.state.first { s ->
                    s is QueueState.Loaded && s.actionError != null && !s.rows.single().busy
                } as QueueState.Loaded
            assertTrue(queueCalls >= 2)
            assertFalse(after.rows.single().busy, "Row must not remain permanently locked as busy")
        }

    /** CAN-REC-03: Self check-in Arrivals refuses dismiss without write permissions. */
    @Test
    fun can_rec_03_arrivals_dismiss_requires_write_permission() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/arrivals", {
                json(
                    """{"items":[{"id":"a1","created_at":"2026-12-04T09:00:00Z","first_name":"Walk",
                       "for_self":true,"health":[],"health_labels":[],"matches":[],"phone":"+919800000001",
                       "reasons":[],"reason_labels":[],"reminders":true}]}""",
                )
            })
            val graph = testGraph(backend, backgroundScope)
            val readOnly = openClinic(backend, graph, this, listOf("patients.read"))
            val arrivals = ArrivalsHolder(readOnly, backgroundScope)
            val shown = arrivals.state.first { it is ArrivalsState.Shown } as ArrivalsState.Shown
            assertFalse(shown.canAccept)
            arrivals.dismiss("a1")
            runCurrent()
            assertEquals(0, backend.requests.count { it.url.encodedPath.endsWith("/dismiss") })
        }

    /** CAN-REC-04: `DeskPaymentStateHolder` maps backend 409 on `collect-summary` to empty/closed bill. */
    @Test
    fun can_rec_04_desk_payment_treats_collect_summary_409_as_settled() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/invoices/inv1/collect-summary", {
                json(
                    """{"error":{"code":"conflict","message":"the bill has nothing left to pay"}}""",
                    HttpStatusCode.Conflict,
                )
            })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("payments.collect"))
            val pay = DeskPaymentStateHolder(clinic, "p1", backgroundScope, graph, invoiceId = "inv1")
            val ready = pay.state.first { it is DeskPayState.Ready } as DeskPayState.Ready
            assertTrue(ready.dues.isEmpty())
            assertFalse(pay.cardOpen.value)
            assertIs<DeskPayOutcome.Idle>(pay.outcome.value)
        }

    /** CAN-REC-05: Patient edit keeps `ageYears` when clearing an existing `dateOfBirth`. */
    @Test
    fun can_rec_05_patient_edit_preserves_age_when_clearing_existing_dob() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            var patchBody = ""
            backend.on("$SUNRISE/api/v1/patients/p1", { req ->
                patchBody = (req.body as TextContent).text
                json(
                    """{"id":"p1","number":"SD-1","full_name":"Ravi Kale","sex":"male","age_years":42,
                       "allergy_alert":false,"balance_paise":0,"birth_date_estimated":true,"consent_pending":false,
                       "created_at":"2026-01-01T00:00:00Z","has_photo":false,"lifetime_paid_paise":0,
                       "preferred_language":"en","recall_due":false,"row_version":2,"status":"active"}""",
                )
            })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("patients.read", "patients.write"))
            val start =
                PatientView(
                    id = "p1",
                    name = "Ravi Kale",
                    number = "SD-1",
                    ageYears = null,
                    sex = Sex.Male,
                    phone = null,
                    language = "en",
                    recallDue = false,
                    flags = FlagsView(0, false, 0, false, emptyList(), emptyList()),
                    upcoming = emptyList(),
                    visits = emptyList(),
                    balancePaise = 0,
                    dateOfBirth = "1984-05-10",
                )
            val editor = PatientEditStateHolder(clinic, "p1", start, backgroundScope)
            editor.setBirthDate("")
            editor.setAge("42")
            editor.save()
            editor.state.first { it.saved }
            assertTrue(""""date_of_birth":""""" in patchBody, patchBody)
            assertTrue(""""age_years":42""" in patchBody, patchBody)
        }

    /** CAN-REC-06: Backdating an expense to a prior month does not inflate current month total/list. */
    @Test
    fun can_rec_06_backdated_expense_does_not_inflate_current_month_total() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/expenses", { req ->
                if (req.method == HttpMethod.Get) {
                    json("""{"items":[],"total_paise":0}""")
                } else {
                    json(
                        """{"id":"ex1","category":"material","category_name":"Material","spent_on":"2026-11-15",
                           "amount_paise":50000,"method":"cash","recorded_by":"m1","status":"recorded",
                           "created_at":"2026-12-04T10:00:00Z"}""",
                        HttpStatusCode.Created,
                    )
                }
            })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("finance.view", "expenses.write"))
            val expenses = ExpensesStateHolder(clinic, backgroundScope, today = { LocalDate(2026, 12, 4) })
            expenses.state.first { !it.loading }
            expenses.setRupees("500")
            expenses.setDay(LocalDate(2026, 11, 15))
            expenses.save()
            val after = expenses.state.first { it.draft.saved }
            assertEquals(0L, after.totalPaise)
            assertTrue(after.rows.isEmpty())
        }
}
