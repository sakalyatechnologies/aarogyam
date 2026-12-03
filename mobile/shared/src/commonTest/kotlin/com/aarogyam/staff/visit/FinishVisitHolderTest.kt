package com.aarogyam.staff.visit

import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUNRISE
import com.aarogyam.staff.apiError
import com.aarogyam.staff.json
import com.aarogyam.staff.openClinic
import com.aarogyam.staff.outbox.ManualConnectivity
import com.aarogyam.staff.outbox.MemoryOutboxFiles
import com.aarogyam.staff.outbox.MemoryOutboxStore
import com.aarogyam.staff.outbox.OutboxKind
import com.aarogyam.staff.outbox.OutboxRunner
import com.aarogyam.staff.outbox.SendResult
import com.aarogyam.staff.outbox.WriteQueue
import com.aarogyam.staff.testGraph
import io.ktor.client.engine.mock.MockRequestHandleScope
import io.ktor.client.engine.mock.toByteArray
import io.ktor.client.request.HttpRequestData
import io.ktor.client.request.HttpResponseData
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

private typealias Answer = MockRequestHandleScope.(HttpRequestData) -> HttpResponseData

class FinishVisitHolderTest {
    private val visit = """{"id":"v1","number":"V-318","patient_id":"p1","status":"open","started_at":"2026-10-09T04:30:00Z",
        "clinician":{"id":"m1","name":"Dr. Patil"}}"""
    private val finished = """{"signed_note_ids":["n1"],"unsigned_note_ids":[],"visit":${visit.replace(
        "\"open\"",
        "\"closed\"",
    )}"""
    private val finishRoute = "$SUNRISE/api/v1/visits/v1/finish"
    private val visitRoute = "$SUNRISE/api/v1/visits/v1"
    private val order = mutableListOf<String>()

    private fun procedure(
        id: String,
        status: String,
        price: Long?,
    ) =
        """{"id":"$id","name":"Filling","status":"$status","surfaces":[],"visit_id":"v1","created_at":"2026-10-12T04:30:00Z",
        "clinician":{"id":"m1","name":"Dr. Patil"}${price?.let { ""","price_paise":$it""" } ?: ""}}"""

    private fun detail(vararg procedures: String) =
        """{"attachments":[],"chart_entries":[],"notes":[],"observations":[],"procedures":[${procedures.joinToString(
            ",",
        )}],"visit":$visit}"""

    private val invoice =
        """{"id":"i1","status":"draft","balance_paise":120000,"cgst_paise":0,"sgst_paise":0,"igst_paise":0,"created_at":"2026-10-12T05:00:00Z",
        "discount_paise":0,"items":[],"methods":[],"paid_paise":0,"round_off_paise":0,"subtotal_paise":120000,"tax_paise":0,
        "taxable_paise":120000,"total_paise":120000,"patient":{"id":"p1","name":"Meera Shah","number":"SD-1"}}"""

    private fun FakeBackend.finishBody() = requests.last { it.url.encodedPath.endsWith("/finish") }

    private suspend fun HttpRequestData.text() = body.toByteArray().decodeToString()

    private suspend fun TestScope.open(
        backend: FakeBackend,
        vararg finishAnswers: Answer,
    ): FinishVisitStateHolder {
        backend.on(visitRoute, { json(detail()) })
        val ok: Answer = {
            order += "finish"
            json("$finished}")
        }
        backend.on(finishRoute, *(if (finishAnswers.isEmpty()) arrayOf(ok) else finishAnswers))
        val clinic = openClinic(backend, testGraph(backend, backgroundScope), this, listOf("clinical.write"))
        val holder = FinishVisitStateHolder(clinic, "v1", backgroundScope, today = { LocalDate(2026, 10, 12) })
        // These tests are about the finish: the bill loads first, then its one unpriced line (Consultation,
        // no price list here) goes, so an unpriced line never blocks them by chance.
        holder.bill.state.first { it.loaded }
        holder.bill.remove(0)
        return holder
    }

    private fun sources(
        draft: String? = "rx1",
        writes: WriteQueue? = null,
    ) = FinishSources(
        patientId = "p1",
        saveNote = {
            order += "note"
            true
        },
        saveRx = {
            order += "rx"
            RxSave.Saved(draft)
        },
        rxDraftId = { draft },
        writes = writes,
        onFinished = { finishedCalls++ },
    )

    /** How often Wrap up told the visit screen the visit is finished (which stops its timer). */
    private var finishedCalls = 0

    private fun writeQueue(online: Boolean): Pair<WriteQueue, MemoryOutboxStore> {
        val net = ManualConnectivity(online)
        val store = MemoryOutboxStore()
        val files = MemoryOutboxFiles()
        val runner = OutboxRunner(store, { SendResult.Delivered }, net, { 1_000L }, files = files)
        return WriteQueue(runner, files, net) to store
    }

    private suspend fun FinishVisitStateHolder.done() = state.first { it.phase is FinishPhase.Done }

    @Test
    fun the_fee_is_prefilled_from_priced_procedures_and_the_doctors_edit_wins() =
        runTest {
            val backend = FakeBackend()
            backend.on(
                visitRoute,
                {
                    json(
                        detail(
                            procedure("a", "done", 50000),
                            procedure("b", "done", 70000),
                            procedure("c", "cancelled", 99999),
                            procedure("d", "done", null),
                        ),
                    )
                },
            )
            val clinic = openClinic(backend, testGraph(backend, backgroundScope), this, listOf("clinical.write"))
            val holder = FinishVisitStateHolder(clinic, "v1", backgroundScope, today = { LocalDate(2026, 10, 12) })
            assertEquals(120000L, holder.state.first { it.feePaise != null }.feePaise)
            // Consultation (no price yet), then a, b and d: twice a, a discount, then a off the bill.
            holder.bill.setQuantity(1, 2)
            assertEquals(170000L, holder.bill.totalPaise)
            holder.bill.setDiscount(20000)
            assertEquals(150000L, holder.bill.totalPaise)
            holder.bill.remove(1)
            assertEquals(50000L, holder.state.first { it.feePaise == 50000L }.feePaise)
            assertEquals(BillProblem.NoPrice, holder.state.value.bill.problem)
        }

    @Test
    fun an_unpriced_procedure_takes_the_price_list_price_when_the_role_can_read_it() =
        runTest {
            val backend = FakeBackend()
            backend.on(visitRoute, { json(detail(procedure("a", "done", null), procedure("b", "done", 20000))) })
            backend.on(
                "$SUNRISE/api/v1/price-items",
                {
                    json(
                        """{"items":[{"id":"x","name":"filling ","code":"FIL","price_paise":60000,"active":true,
                        "gst_rate":0,"taxable":false},{"id":"y","name":"Filling","code":null,"price_paise":1,"active":false,
                        "gst_rate":0,"taxable":false}]}""",
                    )
                },
            )
            val clinic =
                openClinic(backend, testGraph(backend, backgroundScope), this, listOf("clinical.write", "billing.read"))
            val holder = FinishVisitStateHolder(clinic, "v1", backgroundScope, today = { LocalDate(2026, 10, 12) })
            assertEquals(80000L, holder.state.first { it.feePaise != null }.feePaise)
        }

    @Test
    fun each_tooth_treated_this_visit_is_a_bill_line_and_the_finish_sends_them() =
        runTest {
            val backend = FakeBackend()
            val entry = { tooth: Int ->
                """{"id":"e$tooth","tooth":$tooth,"finding":"filled","status":"current","in_progress":false,"canals":[],
                "effective_at":"2026-10-12T04:30:00Z","visit_id":"v1",
                "procedure":{"id":"filling","kind":"procedure","label":"Filling","own":false,"retired":false}}"""
            }
            val withChart = detail().replace("\"chart_entries\":[]", "\"chart_entries\":[${entry(36)},${entry(46)}]")
            backend.on(visitRoute, { json(withChart) })
            backend.on(
                "$SUNRISE/api/v1/price-items",
                {
                    json(
                        """{"items":[{"id":"c","name":"Consultation","price_paise":50000,"active":true,"gst_rate":0,
                        "taxable":false,"category":"consultation"},{"id":"f","name":"Filling","price_paise":150000,
                        "active":true,"gst_rate":0,"taxable":false}]}""",
                    )
                },
            )
            backend.on(finishRoute, { json("$finished}") })
            val clinic =
                openClinic(backend, testGraph(backend, backgroundScope), this, listOf("clinical.write", "billing.read"))
            val holder = FinishVisitStateHolder(clinic, "v1", backgroundScope, today = { LocalDate(2026, 10, 12) })
            assertEquals(350000L, holder.state.first { it.feePaise != null }.feePaise)
            assertEquals(
                listOf(null, 36, 46),
                holder.state.value.bill.lines
                    .map { it.tooth },
            )
            holder.attach(sources(draft = null))
            holder.finish(collectNow = true)
            holder.done()
            val body = backend.finishBody().text()
            assertTrue(""""description":"Filling (tooth 36)"""" in body, body)
            assertTrue(""""description":"Filling (tooth 46)"""" in body, body)
            assertTrue(""""price_item_id":"c"""" in body, body)
            assertTrue(""""fee_paise":350000""" in body, body)
        }

    @Test
    fun the_servers_suggestion_wins_and_its_tooth_and_treatment_go_back_on_the_lines() =
        runTest {
            val backend = FakeBackend()
            backend.on(visitRoute, { json(detail(procedure("a", "done", 99999))) })
            backend.on(
                "$visitRoute/bill-suggestion",
                {
                    json(
                        """{"lines":[{"kind":"consultation","description":"Consultation","quantity":1,"gst_rate":0,
                        "unit_price_paise":50000},{"kind":"balance","description":"Root canal","quantity":1,"gst_rate":0,
                        "tooth":36,"treatment_code":"root_canal","unit_price_paise":400000,"billed_before_paise":200000}]}""",
                    )
                },
            )
            backend.on(finishRoute, { json("$finished}") })
            val clinic = openClinic(backend, testGraph(backend, backgroundScope), this, listOf("clinical.write"))
            val holder = FinishVisitStateHolder(clinic, "v1", backgroundScope, today = { LocalDate(2026, 10, 12) })
            assertEquals(450000L, holder.state.first { it.feePaise != null }.feePaise)
            assertEquals(
                BillKind.Balance,
                holder.state.value.bill.lines
                    .last()
                    .kind,
            )
            assertEquals(
                200000L,
                holder.state.value.bill.lines
                    .last()
                    .billedBeforePaise,
            )
            holder.attach(sources(draft = null))
            holder.finish(collectNow = false)
            holder.done()
            val body = backend.finishBody().text()
            assertTrue(""""tooth":36""" in body, body)
            assertTrue(""""treatment_code":"root_canal"""" in body, body)
        }

    @Test
    fun an_unpriced_line_blocks_the_finish_until_it_is_priced_or_removed() =
        runTest {
            val backend = FakeBackend()
            backend.on(visitRoute, { json(detail(procedure("a", "done", 150000))) })
            backend.on(finishRoute, { json("$finished}") })
            val clinic = openClinic(backend, testGraph(backend, backgroundScope), this, listOf("clinical.write"))
            val holder = FinishVisitStateHolder(clinic, "v1", backgroundScope, today = { LocalDate(2026, 10, 12) })
            holder.attach(sources(draft = null))
            // Consultation (no price list) has no price: nothing goes.
            assertTrue(
                holder.bill.state
                    .first { it.loaded }
                    .blocksFinish,
            )
            holder.finish(collectNow = false)
            assertEquals(0, backend.count(finishRoute))
            // Priced: the bill goes with both lines and their total.
            holder.bill.setPrice(0, 50000)
            assertEquals(false, holder.bill.state.value.blocksFinish)
            holder.finish(collectNow = false)
            holder.done()
            val body = backend.finishBody().text()
            assertTrue(""""fee_paise":200000""" in body, body)
            assertTrue(""""description":"Consultation"""" in body && """"description":"Filling"""" in body, body)
        }

    @Test
    fun the_discount_is_shared_over_the_lines_as_on_the_portal() {
        val lines =
            listOf(
                BillLine("Consultation", pricePaise = 50000, kind = BillKind.Consultation),
                BillLine("Filling", 36, 150000, quantity = 2),
            )
        val items = BillEditor.items(BillDraft(lines, discountPaise = 35000))
        assertEquals(listOf("Consultation", "Filling (tooth 36)"), items.map { it.description })
        assertEquals(listOf(1, 2), items.map { it.quantity })
        assertEquals(listOf(5000L, 30000L), items.map { it.discountPaise })
        assertEquals(36, items.last().tooth)
    }

    @Test
    fun the_note_is_saved_then_the_rx_then_the_finish_and_rx_is_on_by_default() =
        runTest {
            val backend = FakeBackend()
            val holder = open(backend)
            holder.attach(sources())
            assertTrue(holder.state.value.issueRx)
            holder.pickFollowUp(FollowUpChoice.TwoWeeks)
            holder.bill.addTyped("Visit fee", 150000)
            holder.finish(collectNow = false)
            holder.done()
            assertEquals(listOf("note", "rx", "finish"), order)
            val body = backend.finishBody().text()
            assertTrue(""""follow_up_on":"2026-10-26"""" in body, body)
            assertTrue(""""fee_paise":150000""" in body, body)
            assertTrue(""""prescription":{"id":"rx1"""" in body, body)
            assertEquals(1, finishedCalls)
        }

    @Test
    fun both_buttons_send_ready_to_bill_and_only_collect_now_opens_the_collect_path() =
        runTest {
            for (collect in listOf(true, false)) {
                val backend = FakeBackend()
                val holder = open(backend, { json("""$finished,"invoice":$invoice}""") })
                holder.attach(sources(draft = null))
                holder.finish(collectNow = collect)
                val summary = (holder.done().phase as FinishPhase.Done).summary
                assertTrue(""""queue_status":"ready_to_bill"""" in backend.finishBody().text())
                assertEquals("i1", summary.invoiceId)
                assertEquals(if (collect) FinishOutcome.Collected else FinishOutcome.SentToDesk, summary.outcome)
                assertEquals(1, backend.count(finishRoute))
            }
        }

    @Test
    fun an_allergy_409_asks_for_a_reason_and_the_retry_carries_it() =
        runTest {
            val backend = FakeBackend()
            val holder =
                open(
                    backend,
                    {
                        json(
                            """{"code":"allergy_alerts","alerts":[{"kind":"allergy","message":"Penicillin","severity":"serious","line_no":1}]}""",
                            HttpStatusCode.Conflict,
                        )
                    },
                    { json("$finished}") },
                )
            holder.attach(sources())
            holder.finish(collectNow = false)
            val asked = holder.state.first { it.phase is FinishPhase.NeedsOverride }.phase as FinishPhase.NeedsOverride
            assertEquals("Penicillin", asked.alerts.single().message)
            assertTrue("override_reason" !in backend.finishBody().text())
            // No reason yet: nothing is sent.
            holder.finish(collectNow = false)
            assertEquals(1, backend.count(finishRoute))
            holder.setOverrideReason("Tolerated before")
            holder.finish(collectNow = false)
            holder.done()
            assertTrue(""""override_reason":"Tolerated before"""" in backend.finishBody().text())
            assertEquals(2, backend.count(finishRoute))
        }

    @Test
    fun a_closed_visit_gives_a_plain_message() =
        runTest {
            val backend = FakeBackend()
            val holder = open(backend, { apiError(HttpStatusCode.Conflict, "visit_closed") })
            holder.attach(sources(draft = null))
            holder.finish(collectNow = true)
            val failed = holder.state.first { it.phase is FinishPhase.Failed }.phase as FinishPhase.Failed
            assertEquals(FinishFailure.VisitClosed, failed.reason)
            assertTrue("already closed" in failed.message)
            assertEquals(1, finishedCalls)
        }

    @Test
    fun offline_with_an_rx_shows_needs_connection_and_queues_nothing() =
        runTest {
            val backend = FakeBackend()
            val holder = open(backend)
            val (writes, store) = writeQueue(online = false)
            holder.attach(sources(writes = writes))
            holder.finish(collectNow = false)
            assertEquals(FinishPhase.NeedsConnection, holder.state.value.phase)
            assertEquals(0, store.all().size)
            assertEquals(0, backend.count(finishRoute))
            assertTrue(order.isEmpty())
            assertEquals(0, finishedCalls)
        }

    @Test
    fun offline_without_an_rx_queues_the_finish_for_later() =
        runTest {
            val backend = FakeBackend()
            val holder = open(backend)
            val (writes, store) = writeQueue(online = false)
            holder.attach(sources(draft = null, writes = writes))
            holder.bill.addTyped("Visit fee", 80000)
            holder.finish(collectNow = true)
            holder.state.first { it.phase == FinishPhase.Queued }
            val entry = store.all().single()
            assertEquals(OutboxKind.VisitClose, entry.kind)
            assertEquals("visit:v1", entry.orderKey)
            assertTrue(""""feePaise":80000""" in entry.payload)
            assertEquals(0, backend.count(finishRoute))
            assertEquals(FinishOutcome.SentToDesk, holder.state.value.outcome)
            assertIs<FinishPhase.Queued>(holder.state.value.phase)
            assertEquals(1, finishedCalls)
        }
}
