package com.aarogyam.staff.chart

import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUNRISE
import com.aarogyam.staff.json
import com.aarogyam.staff.openClinic
import com.aarogyam.staff.testGraph
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpMethod
import io.ktor.http.content.TextContent
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * What the phone sends when a treatment is done in a visit, which the bill is made from: the chart
 * marks carry the visit, and each tooth's procedure carries the treatment's id as its code, so the
 * server prices it by code and counts the mark and the procedure as one line.
 */
class VisitTreatmentSaveTest {
    private val rights = listOf("patients.read", "clinical.read", "clinical.write")
    private val filling = TermView("filling", TermKind.Procedure, "Filling", own = false)

    private fun HttpRequestData.text() = (body as? TextContent)?.text.orEmpty()

    private fun FakeBackend.posts(path: String) =
        requests.filter {
            it.method == HttpMethod.Post &&
                it.url.encodedPath.endsWith(path)
        }

    @Test
    fun a_filling_done_on_three_teeth_in_a_visit_sends_the_visit_and_the_code_for_each() =
        runTest {
            val backend = FakeBackend()
            backend.on(
                "$SUNRISE/api/v1/patients/p1/dental-chart",
                { json("""{"current":[],"history":[],"terms":[]}""") },
            )
            backend.on("$SUNRISE/api/v1/visits/v1/procedures", { req ->
                val tooth = Regex("\"tooth\":(\\d+)").find((req.body as TextContent).text)?.groupValues?.get(1)
                json(
                    """{"id":"pr$tooth","visit_id":"v1","clinician":{"id":"m1","name":"Dr A"},"name":"Filling",
                       "surfaces":[],"status":"done","tooth":$tooth,"created_at":"2026-12-02T04:30:00Z"}""",
                )
            })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, rights)
            val chart = graph.chart(clinic, "p1", backgroundScope)
            chart.state.first { it is ChartState.Loaded }
            chart.select(36)
            chart.setSeveral(true)
            chart.select(46)
            chart.select(26)
            val sheet = graph.toothSheet(clinic, chart, "v1", backgroundScope)
            sheet.setStatus(TreatmentStatus.Completed)
            sheet.chooseTreatment(filling)
            sheet.saveAll(listOf(36, 46, 26))
            sheet.form.first { it.saved }

            val marks = backend.posts("/dental-chart").single().text()
            assertTrue(""""visit_id":"v1"""" in marks, marks)
            assertEquals(3, Regex("\"procedure\":\"filling\"").findAll(marks).count(), marks)
            val procedures = backend.posts("/visits/v1/procedures").map { it.text() }
            assertEquals(3, procedures.size)
            assertTrue(
                procedures.all { """"code":{"code":"filling","system":"custom"}""" in it },
                procedures.toString(),
            )
            assertEquals(
                setOf("36", "46", "26"),
                procedures.map { Regex("\"tooth\":(\\d+)").find(it)!!.groupValues[1] }.toSet(),
            )
        }

    @Test
    fun outside_a_visit_the_marks_carry_no_visit_and_no_procedure_goes() =
        runTest {
            val backend = FakeBackend()
            backend.on(
                "$SUNRISE/api/v1/patients/p1/dental-chart",
                { json("""{"current":[],"history":[],"terms":[]}""") },
            )
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, rights)
            val chart = graph.chart(clinic, "p1", backgroundScope)
            chart.state.first { it is ChartState.Loaded }
            chart.select(36)
            val sheet = graph.toothSheet(clinic, chart, null, backgroundScope)
            sheet.setStatus(TreatmentStatus.Completed)
            sheet.chooseTreatment(filling)
            sheet.saveAll(listOf(36))
            chart.state.first { !(it as ChartState.Loaded).saving && backend.posts("/dental-chart").isNotEmpty() }
            assertTrue("visit_id" !in backend.posts("/dental-chart").single().text())
            assertTrue(backend.posts("/procedures").isEmpty())
        }
}
