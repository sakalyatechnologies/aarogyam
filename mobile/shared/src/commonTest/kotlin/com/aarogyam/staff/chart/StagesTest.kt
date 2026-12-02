package com.aarogyam.staff.chart

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class StagesTest {
    private fun term(id: String) = TermView(id, TermKind.Procedure, id, own = false)

    private val terms = listOf("root_canal", "rct_access_opening", "rct_obturation", "crown", "filling").map(::term)

    private fun loaded() =
        ChartState.Loaded(
            dentition = Dentition.Adult,
            upper = emptyList(),
            lower = emptyList(),
            needsCare = 0,
            selected = null,
            several = false,
            group = emptyList(),
            terms = terms,
            addingTerm = false,
            addedTerm = null,
            termError = null,
            canRecord = true,
            saving = false,
            recordError = null,
            refreshing = false,
            error = null,
            stages = mapOf("root_canal" to listOf("rct_access_opening", "rct_missing", "rct_obturation")),
        )

    @Test
    fun a_procedure_and_each_of_its_stages_offer_the_same_stages_in_order() {
        val chart = loaded()
        val expected = StageChoice(term("root_canal"), listOf(term("rct_access_opening"), term("rct_obturation")))
        assertEquals(expected, chart.stagesFor(term("root_canal")))
        assertEquals(expected, chart.stagesFor(term("rct_obturation")))
        assertNull(chart.stagesFor(term("filling")))
        assertNull(chart.stagesFor(term("crown")), "no stages given for crown")
        assertEquals(setOf("rct_access_opening", "rct_missing", "rct_obturation"), chart.stageIds)
    }

    @Test
    fun a_stage_marks_the_tooth_like_its_procedure() {
        assertEquals(Finding.RootCanal, ProcedureFindings.of(term("rct_obturation")))
        assertEquals(Finding.Crown, ProcedureFindings.of(term("crown_cementation")))
    }
}
