package com.aarogyam.staff.android.push

import androidx.annotation.StringRes
import com.aarogyam.staff.android.R

/**
 * The words for a data-only push, from its `kind` (the server sends ids and kinds, never text). The same keys as the
 * iOS `push.<kind>` strings the APNs alert names; an unknown kind reads "New notification".
 */
internal object PushText {
    @StringRes
    fun bodyFor(kind: String?): Int =
        when (kind) {
            "booking_requested" -> R.string.push_booking_requested
            "booking_confirmed_auto" -> R.string.push_booking_confirmed_auto
            "booking_cancelled_by_patient" -> R.string.push_booking_cancelled_by_patient
            "booking_conflict" -> R.string.push_booking_conflict
            "booking_reminder" -> R.string.push_booking_reminder
            "booking_escalation" -> R.string.push_booking_escalation
            "arrival" -> R.string.push_arrival
            "patient_arrived" -> R.string.push_patient_arrived
            "patient_waiting" -> R.string.push_patient_waiting
            "send_in" -> R.string.push_send_in
            "collect_payment" -> R.string.push_collect_payment
            "payment_collected" -> R.string.push_payment_collected
            "payment_due" -> R.string.push_payment_due
            "recall_due" -> R.string.push_recall_due
            "lab_overdue" -> R.string.push_lab_overdue
            "task_due" -> R.string.push_task_due
            "task_reminder" -> R.string.push_task_reminder
            "task_escalated" -> R.string.push_task_escalated
            "time_off_requested" -> R.string.push_time_off_requested
            "time_off_decided" -> R.string.push_time_off_decided
            "stock_alert" -> R.string.push_stock_alert
            "plan_response" -> R.string.push_plan_response
            "chat_message" -> R.string.push_chat_message
            else -> R.string.push_generic
        }
}
