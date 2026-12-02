package com.aarogyam.staff.chart

import kotlin.test.Test
import kotlin.test.assertEquals

class FoldHistoryTest {
    private fun entry(
        id: String,
        status: EntryStatus = EntryStatus.Current,
        supersedes: String? = null,
        inProgress: Boolean = false,
    ) = HistoryEntryView(
        id,
        Finding.entries.first(),
        null,
        status,
        null,
        null,
        inProgress = inProgress,
        supersedes = supersedes,
    )

    @Test
    fun a_treatment_marked_done_shows_once_with_what_it_was() {
        val done = entry("b", supersedes = "a")
        val started = entry("a", EntryStatus.Superseded, inProgress = true)
        val folded = foldHistory(listOf(done, started))
        assertEquals(listOf("b"), folded.map { it.id })
        assertEquals(listOf("a"), folded.single().earlier.map { it.id })
    }

    @Test
    fun a_chain_of_edits_folds_newest_first_and_others_stay() {
        val other = entry("x")
        val list =
            listOf(
                entry("c", supersedes = "b"),
                entry("b", EntryStatus.Superseded, "a"),
                other,
                entry("a", EntryStatus.Superseded),
            )
        val folded = foldHistory(list)
        assertEquals(listOf("c", "x"), folded.map { it.id })
        assertEquals(listOf("b", "a"), folded.first().earlier.map { it.id })
    }

    @Test
    fun an_entry_replaced_from_another_tooth_stays_listed() {
        val orphan = entry("a", EntryStatus.Superseded)
        assertEquals(listOf("a"), foldHistory(listOf(orphan)).map { it.id })
    }
}
