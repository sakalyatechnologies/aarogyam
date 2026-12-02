package com.aarogyam.staff.android.push

import com.aarogyam.staff.android.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class PushTextTest {
    private val kinds =
        listOf(
            "booking_requested",
            "booking_confirmed_auto",
            "booking_cancelled_by_patient",
            "booking_conflict",
            "booking_reminder",
            "booking_escalation",
            "arrival",
            "patient_arrived",
            "patient_waiting",
            "send_in",
            "collect_payment",
            "payment_collected",
            "payment_due",
            "recall_due",
            "lab_overdue",
            "task_due",
            "task_reminder",
            "task_escalated",
            "time_off_requested",
            "time_off_decided",
            "stock_alert",
            "plan_response",
            "chat_message",
        )

    @Test
    fun everyServerKindHasItsOwnWords() {
        kinds.forEach { assertNotEquals(it, R.string.push_generic, PushText.bodyFor(it)) }
        assertEquals(kinds.size, kinds.map(PushText::bodyFor).toSet().size)
    }

    @Test
    fun anUnknownOrMissingKindReadsNewNotification() {
        assertEquals(R.string.push_generic, PushText.bodyFor("something_new"))
        assertEquals(R.string.push_generic, PushText.bodyFor(null))
    }
}
