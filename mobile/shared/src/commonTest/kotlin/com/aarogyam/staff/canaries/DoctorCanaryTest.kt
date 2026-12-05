package com.aarogyam.staff.canaries

import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUNRISE
import com.aarogyam.staff.api.model.ChartEntry
import com.aarogyam.staff.api.model.Code
import com.aarogyam.staff.api.model.DentalTerm
import com.aarogyam.staff.api.model.MemberRef
import com.aarogyam.staff.api.model.NewNote
import com.aarogyam.staff.api.model.NoteSections
import com.aarogyam.staff.api.model.PriceItem
import com.aarogyam.staff.api.model.Procedure
import com.aarogyam.staff.chart.ChartState
import com.aarogyam.staff.chart.EntryStatus
import com.aarogyam.staff.chart.Finding
import com.aarogyam.staff.chart.HistoryEntryView
import com.aarogyam.staff.chart.ProcedureFindings
import com.aarogyam.staff.chart.TermKind
import com.aarogyam.staff.chart.TermView
import com.aarogyam.staff.chart.TreatmentStatus
import com.aarogyam.staff.device.FakeDictation
import com.aarogyam.staff.doctorWaiting
import com.aarogyam.staff.json
import com.aarogyam.staff.openClinic
import com.aarogyam.staff.outbox.ManualConnectivity
import com.aarogyam.staff.outbox.MemoryOutboxFiles
import com.aarogyam.staff.outbox.MemoryOutboxStore
import com.aarogyam.staff.outbox.OutboxRunner
import com.aarogyam.staff.outbox.SendResult
import com.aarogyam.staff.outbox.WriteQueue
import com.aarogyam.staff.testGraph
import com.aarogyam.staff.visit.BillKind
import com.aarogyam.staff.visit.BillProblem
import com.aarogyam.staff.visit.FinishPhase
import com.aarogyam.staff.visit.FinishSources
import com.aarogyam.staff.visit.FinishVisitStateHolder
import com.aarogyam.staff.visit.NoteSave
import com.aarogyam.staff.visit.RxSave
import com.aarogyam.staff.visit.VisitBill
import com.aarogyam.staff.visit.VisitState
import com.aarogyam.staff.visit.VisitStateHolder
import io.ktor.http.HttpMethod
import io.ktor.http.content.TextContent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds

/**
 * Doctor role end-to-end canary tests (`docs/qa/mobile-role-scenarios.md` CAN-DOC-*).
 * Run with `./gradlew :shared:jvmTest --tests 'com.aarogyam.staff.canaries.*'`.
 */
class DoctorCanaryTest {
    private val doctorRights =
        listOf(
            "patients.read",
            "patients.write",
            "clinical.read",
            "clinical.write",
            "billing.read",
            "appointments.read",
        )

    /**
     * CAN-DOC-01: Saving a staged procedure with no tooth selected on the chart uses explicit teeth,
     * awaits the chart write before reporting saved, attaches `visit_id` on `setEntryProgress`, and
     * maps `bridge` to `Finding.Bridge`.
     */
    @Test
    fun can_doc_01_chart_marks_explicit_teeth_progress_visit_id_and_bridge_mapping() =
        runTest(timeout = 5.seconds) {
            val bridge = TermView("bridge", TermKind.Procedure, "Bridge", own = false)
            assertEquals(Finding.Bridge, ProcedureFindings.of(bridge))

            val backend = FakeBackend()
            val chartGate = CompletableDeferred<Unit>()
            var postCount = 0
            backend.onSuspend("$SUNRISE/api/v1/patients/p1/dental-chart", { req ->
                if (req.method == HttpMethod.Post) {
                    postCount++
                    if (postCount == 1) chartGate.await()
                }
                json("""{"current":[],"history":[],"terms":[]}""")
            })
            backend.on("$SUNRISE/api/v1/visits/v1/procedures", {
                json(
                    """{"id":"pr36","visit_id":"v1","clinician":{"id":"m1","name":"Dr A"},"name":"Bridge",
                       "surfaces":[],"status":"done","tooth":36,"created_at":"2026-12-02T04:30:00Z"}""",
                )
            })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, doctorRights)
            val chart = graph.chart(clinic, "p1", backgroundScope)
            chart.state.first { it is ChartState.Loaded }
            // Intentionally leave chart selection empty (matches VisitProcedures after clearSelection()).
            val sheet = graph.toothSheet(clinic, chart, "v1", backgroundScope)
            sheet.setStatus(TreatmentStatus.Completed)
            sheet.chooseTreatment(bridge)
            sheet.save(36)
            runCurrent()
            // Must not report saved until POST /dental-chart completes.
            assertTrue(sheet.form.value.saving)
            assertTrue(!sheet.form.value.saved)
            chartGate.complete(Unit)
            sheet.form.first { it.saved }

            val firstChartPost =
                backend.requests
                    .first { it.method == HttpMethod.Post && it.url.encodedPath.endsWith("/dental-chart") }
                    .let { (it.body as TextContent).text }
            assertTrue(""""tooth":36""" in firstChartPost, firstChartPost)
            assertTrue(""""visit_id":"v1"""" in firstChartPost, firstChartPost)

            // Marking an in-progress chart entry Done in an open visit must include visit_id so it bills.
            chart.select(16)
            val rct = TermView("rct_access_opening", TermKind.Procedure, "RCT: Access opening", own = false)
            val entry =
                HistoryEntryView(
                    id = "e16",
                    finding = Finding.RootCanal,
                    surface = null,
                    status = EntryStatus.Current,
                    material = null,
                    note = null,
                    at = null,
                    procedure = rct.label,
                    inProgress = true,
                )
            sheet.setEntryProgress(entry, listOf(rct), inProgress = false)
            chart.state.first { !(it as ChartState.Loaded).saving }
            val progressPost =
                backend.requests
                    .last { it.method == HttpMethod.Post && it.url.encodedPath.endsWith("/dental-chart") }
                    .let { (it.body as TextContent).text }
            assertTrue(""""visit_id":"v1"""" in progressPost, progressPost)
            assertTrue(""""supersedes_id":"e16"""" in progressPost, progressPost)
        }

    /**
     * CAN-DOC-06: Fallback `VisitBill.lines` deduplicates charted + done procedures, respects
     * `PriceItem.treatmentCode` ("Bills as"), skips `elsewhere = true`, and leaves unstaged
     * in-progress treatments unpriced with `listPricePaise`.
     */
    @Test
    fun can_doc_06_fallback_visit_bill_deduplicates_respects_bills_as_and_skips_elsewhere() {
        val prices =
            listOf(
                PriceItem(
                    id = "p-cons",
                    name = "Consultation",
                    pricePaise = 50_000,
                    active = true,
                    gstRate = 0,
                    taxable = false,
                ),
                PriceItem(
                    id = "p-ven",
                    code = "SMILE",
                    treatmentCode = "veneer",
                    name = "Smile Laminate",
                    pricePaise = 900_000,
                    active = true,
                    gstRate = 0,
                    taxable = false,
                ),
                PriceItem(
                    id = "p-rct-ao",
                    code = "RCT-1",
                    treatmentCode = "rct_access_opening",
                    name = "RCT Sitting 1",
                    pricePaise = 150_000,
                    active = true,
                    gstRate = 0,
                    taxable = false,
                ),
                PriceItem(
                    id = "p-imp",
                    code = "IMP",
                    treatmentCode = "implant",
                    name = "Dental Implant",
                    pricePaise = 3_000_000,
                    active = true,
                    gstRate = 0,
                    taxable = false,
                ),
            )
        val entries =
            listOf(
                ChartEntry(
                    id = "c1",
                    tooth = 11,
                    finding = "crown",
                    status = "current",
                    effectiveAt = "2026-12-01T10:00:00Z",
                    canals = emptyList(),
                    inProgress = false,
                    visitId = "v1",
                    procedure =
                        DentalTerm(
                            id = "veneer",
                            kind = "procedure",
                            label = "Veneer",
                            own = false,
                            retired = false,
                        ),
                ),
                ChartEntry(
                    id = "c2",
                    tooth = 36,
                    finding = "root_canal",
                    status = "current",
                    effectiveAt = "2026-12-01T10:01:00Z",
                    canals = emptyList(),
                    visitId = "v1",
                    inProgress = true,
                    procedure =
                        DentalTerm(
                            id = "rct_access_opening",
                            kind = "procedure",
                            label = "Access opening",
                            own = false,
                            retired = false,
                        ),
                ),
                ChartEntry(
                    id = "c3",
                    tooth = 17,
                    finding = "implant",
                    status = "current",
                    effectiveAt = "2026-12-01T10:02:00Z",
                    canals = emptyList(),
                    visitId = "v1",
                    inProgress = true,
                    procedure =
                        DentalTerm(
                            id = "implant",
                            kind = "procedure",
                            label = "Implant",
                            own = false,
                            retired = false,
                        ),
                ),
                ChartEntry(
                    id = "c4",
                    tooth = 46,
                    finding = "crown",
                    status = "current",
                    effectiveAt = "2026-12-01T10:03:00Z",
                    canals = emptyList(),
                    inProgress = false,
                    visitId = "v1",
                    elsewhere = true,
                    procedure =
                        DentalTerm(
                            id = "crown",
                            kind = "procedure",
                            label = "Crown",
                            own = false,
                            retired = false,
                        ),
                ),
            )
        val procedures =
            listOf(
                Procedure(
                    id = "proc-11",
                    name = "Veneer",
                    status = "done",
                    surfaces = emptyList(),
                    visitId = "v1",
                    createdAt = "2026-12-01T10:00:00Z",
                    clinician = MemberRef("m1", "Dr A"),
                    tooth = 11,
                    code = Code(code = "veneer", system = "custom"),
                ),
            )

        val lines = VisitBill.lines("v1", entries, procedures, prices)
        assertEquals(
            4,
            lines.size,
            "Consult + 11 (deduped) + 17 (in-progress) + 36 (stage); 46 elsewhere skipped: $lines",
        )
        val veneerLine = lines.first { it.tooth == 11 }
        assertEquals(900_000L, veneerLine.pricePaise)
        assertEquals("proc-11", veneerLine.procedureId)
        val stageLine = lines.first { it.tooth == 36 }
        assertEquals(BillKind.Stage, stageLine.kind)
        assertEquals(150_000L, stageLine.pricePaise)
        val implantLine = lines.first { it.tooth == 17 }
        assertNull(implantLine.pricePaise, "unstaged in-progress must be priced by clinician")
        assertEquals(3_000_000L, implantLine.listPricePaise)
        assertTrue(lines.none { it.tooth == 46 }, "elsewhere work must never be billed")
    }

    /**
     * CAN-DOC-07: `FinishVisitStateHolder` refuses to finish before `bill.loaded == true` and
     * queues the finish into the outbox whenever `visitHasUnsent(visitId)` is true even if online.
     */
    @Test
    fun can_doc_07_finish_blocks_before_bill_loaded_and_queues_behind_unsent_visit_writes() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            val billGate = CompletableDeferred<Unit>()
            backend.onSuspend("$SUNRISE/api/v1/visits/v1/bill-suggestion", {
                billGate.await()
                json(
                    """{"lines":[{"kind":"consultation","description":"Consultation","quantity":1,
                       "unit_price_paise":50000,"list_price_paise":50000,"gst_rate":0}]}""",
                )
            })
            val clinic = openClinic(backend, testGraph(backend, backgroundScope), this, listOf("clinical.write"))
            val net = ManualConnectivity(true)
            val store = MemoryOutboxStore()
            val files = MemoryOutboxFiles()
            val runner = OutboxRunner(store, { SendResult.Retry("offline") }, net, { 1_000L }, files = files)
            val writes = WriteQueue(runner, files, net)
            // Enqueue an unsent note write for v1 while online (e.g., draining after reconnect).
            writes.noteCreate(clinic.slug, "v1", NewNote(id = "n-local", kind = "soap", sections = NoteSections()))
            assertTrue(writes.online)
            assertTrue(writes.visitHasUnsent("v1"))

            val holder = FinishVisitStateHolder(clinic, "v1", backgroundScope, today = { LocalDate(2026, 12, 4) })
            holder.attach(
                FinishSources(
                    patientId = "p1",
                    saveNote = { true },
                    saveRx = { RxSave.Saved(null) },
                    rxDraftId = { null },
                    writes = writes,
                    onFinished = {},
                ),
            )
            // Before bill finishes loading, finish() must be ignored (never drop treatments!).
            holder.finish(collectNow = false)
            assertEquals(FinishPhase.Editing, holder.state.value.phase)

            billGate.complete(Unit)
            holder.bill.state.first { it.loaded }
            assertNull(holder.bill.state.value.problem)

            // Even while online, unsent writes for v1 force finish into the outbox in FIFO order.
            holder.finish(collectNow = false)
            holder.state.first { it.phase is FinishPhase.Queued }
            assertEquals(0, backend.requests.count { it.url.encodedPath.endsWith("/finish") })
        }

    /**
     * CAN-DOC-08 & CAN-DOC-09: Starting a visit from a queue token restores an existing draft SOAP
     * note (preventing duplicates), `closeWith(withBill = true)` enforces `BillProblem`, and
     * `DoctorWaitingHolder.sendIn` ignores double taps.
     */
    @Test
    fun can_doc_08_queue_visit_restores_draft_note_close_blocks_unpriced_and_waiting_dedups_taps() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/queue/tok1/start-visit", {
                json(
                    """{"created":false,"token":{"id":"tok1","branch_id":"b1","day":"2026-12-04","token_number":1,"status":"in_chair",
                       "issued_at":"2026-12-04T08:55:00Z","wait_minutes":2,
                       "patient":{"id":"p1","number":"SD-1","full_name":"Ravi","sex":"male","age_years":35,"registration_incomplete":false}},
                       "visit":{"id":"v1","number":"V-10","patient_id":"p1","status":"open",
                       "started_at":"2026-12-04T09:00:00Z","clinician":{"id":"m1","name":"Dr A"}}}""",
                )
            })
            backend.on("$SUNRISE/api/v1/visits/v1", {
                json(
                    """{"attachments":[],"chart_entries":[],"observations":[],"procedures":[],
                       "notes":[{"id":"n1","visit_id":"v1","kind":"soap","status":"draft","row_version":2,
                       "source":"typed","addenda":[],
                       "created_at":"2026-12-04T09:00:00Z","updated_at":"2026-12-04T09:00:00Z",
                       "author":{"id":"m1","name":"Dr A"},
                       "sections":{"subjective":"Tooth pain 36"}}],
                       "visit":{"id":"v1","number":"V-10","patient_id":"p1","status":"open",
                       "started_at":"2026-12-04T09:00:00Z","clinician":{"id":"m1","name":"Dr A"}}}""",
                )
            })
            backend.on("$SUNRISE/api/v1/visits/v1/bill-suggestion", {
                json("""{"lines":[{"kind":"treatment","description":"Veneer","tooth":11,"quantity":1,"gst_rate":0}]}""")
            })
            val callGate = CompletableDeferred<Unit>()
            var tokenCalled = false
            backend.on("$SUNRISE/api/v1/queue", {
                val status = if (tokenCalled) "called" else "waiting"
                json(
                    """{"date":"2026-12-04","items":[{"id":"tok1","branch_id":"b1","day":"2026-12-04","token_number":1,"status":"$status",
                       "issued_at":"2026-12-04T08:55:00Z","wait_minutes":5,
                       "patient":{"id":"p1","number":"SD-1","full_name":"Ravi","sex":"male","age_years":35,"registration_incomplete":false}}]}""",
                )
            })
            backend.onSuspend("$SUNRISE/api/v1/queue/tok1/call", {
                callGate.await()
                tokenCalled = true
                json(
                    """{"id":"tok1","branch_id":"b1","day":"2026-12-04","token_number":1,"status":"called",
                       "issued_at":"2026-12-04T08:55:00Z","wait_minutes":5,
                       "patient":{"id":"p1","number":"SD-1","full_name":"Ravi","sex":"male","age_years":35,"registration_incomplete":false}}""",
                )
            })

            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, doctorRights)
            val visit =
                VisitStateHolder(clinic, "p1", tokenId = "tok1", appointmentId = null, FakeDictation(), backgroundScope)
            val open = visit.state.first { it is VisitState.Open } as VisitState.Open
            assertEquals("n1", visit.currentNoteId)
            assertEquals(NoteSave.Saved, open.view.save)
            assertEquals(1, open.view.bullets.size)
            assertEquals(
                "Tooth pain 36",
                open.view.bullets
                    .single()
                    .text,
            )

            // Unpriced veneer blocks closeWith(withBill = true).
            visit.loadBill()
            visit.bill.state.first { it.loaded }
            assertEquals(BillProblem.NoPrice, visit.bill.state.value.problem)
            visit.closeWith(null, null, null, withBill = true)
            runCurrent()
            assertEquals(0, backend.requests.count { it.url.encodedPath.endsWith("/finish") })

            // DoctorWaitingHolder double-tap guard on sendIn.
            val waiting = graph.doctorWaiting(clinic, "pr1", backgroundScope)
            waiting.state.first { it.rows.isNotEmpty() }
            waiting.sendIn("tok1")
            waiting.sendIn("tok1")
            runCurrent()
            callGate.complete(Unit)
            waiting.state.first { it.rows.singleOrNull()?.called == true }
            assertEquals(1, backend.requests.count { it.url.encodedPath.endsWith("/tok1/call") })
            assertNotNull(open.view.visitId)
        }
}
