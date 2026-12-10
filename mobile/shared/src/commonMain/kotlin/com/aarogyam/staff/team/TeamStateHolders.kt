package com.aarogyam.staff.team

import com.aarogyam.staff.ScreenError
import com.aarogyam.staff.api.badges
import com.aarogyam.staff.api.cancelInvitation
import com.aarogyam.staff.api.inbox
import com.aarogyam.staff.api.lowStock
import com.aarogyam.staff.api.markNotificationRead
import com.aarogyam.staff.api.model.Avatar
import com.aarogyam.staff.api.model.NewConversationBody
import com.aarogyam.staff.api.notifications
import com.aarogyam.staff.api.readAllNotifications
import com.aarogyam.staff.api.resendInvitation
import com.aarogyam.staff.api.staff
import com.aarogyam.staff.api.startConversation
import com.aarogyam.staff.clinic.ClinicContext
import com.aarogyam.staff.notifications.PushTap
import com.aarogyam.staff.patients.ClinicMoment
import com.aarogyam.staff.patients.moment
import com.sakalya.mobile.core.ApiErrorKind
import com.sakalya.mobile.core.Logger
import com.sakalya.mobile.core.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** A loaded list, or why it is not. Shared by the small More pages. */
sealed interface ListState<out T> {
    data object Loading : ListState<Nothing>

    /** The role lacks the permission; nothing was requested. */
    data object NotAllowed : ListState<Nothing>

    data class Failed(
        val error: ScreenError,
    ) : ListState<Nothing>

    data class Loaded<T>(
        val items: List<T>,
    ) : ListState<T>
}

/** One team member. */
data class MemberRow(
    val membershipId: String,
    val name: String,
    val roleName: String,
    val active: Boolean,
    /** This is the signed-in person. */
    val me: Boolean,
    /** Their avatar: an illustration id or a photo link (BK-10); null when they have none. */
    val avatar: Avatar? = null,
)

/** An invitation not yet accepted. [roleName] is the clinic's name for the role when a member holds it. */
data class PendingInviteRow(
    val id: String,
    val email: String?,
    /** The name the inviter typed, if any. */
    val name: String? = null,
    val roleName: String,
    val expires: ClinicMoment?,
    /** The caller may resend or cancel it: only an owner acts on an owner's invitation. */
    val manageable: Boolean = true,
)

/** What the last resend or cancel did, for a short message; [TeamStateHolder.consumeNotice] clears it. */
sealed interface InviteNotice {
    data class Resent(
        val email: String,
    ) : InviteNotice

    data object Cancelled : InviteNotice

    data class Failed(
        val error: ScreenError,
    ) : InviteNotice
}

/** One low-stock line. */
data class StockRow(
    val id: String,
    val name: String,
    val unit: String,
    val onHand: Long,
    val reorderLevel: Long,
    val critical: Boolean,
    val nextExpiry: String?,
)

/**
 * One notification or inbox message. A booking one carries [appointmentId]; the queue kinds
 * (`patient_waiting`, `send_in`, `collect_payment`) carry the token, with the patient's clinic
 * number and never the name.
 */
data class AlertRow(
    val id: String,
    val kind: String,
    val read: Boolean,
    val at: String,
    val appointmentId: String,
    val tokenId: String? = null,
    val tokenNumber: Int? = null,
    val patientNumber: String? = null,
    val doctor: String? = null,
    /** The patient a tap opens (`/patients/{id}` or payment's patient); null when the row opens another screen. */
    val patientId: String? = null,
    /** Server-provided in-app route (`/patients/{id}`, `/tasks`, `/labs`, `/time-off`, `/queue`, etc.). */
    val href: String? = null,
    /** True once someone handled the notification's action. */
    val handled: Boolean = false,
    /** Task title (`task_*`) or stock item name (`stock_alert`). */
    val subject: String? = null,
    /** Task due time (`due_at`), booking start (`appointment.starts_at`), or due date (`due_on`). */
    val whenAt: String? = null,
    /** Invoice number (`INV-1042`) or lab order number (`LAB-088`). */
    val refNumber: String? = null,
    /** Lab vendor name (`lab_overdue`) or recall kind (`recall_due`). */
    val subtitle: String? = null,
    /** Balance due or payment collected, in paise. */
    val amountPaise: Long? = null,
    /** Days of stock cover left (`stock_alert`). */
    val daysCover: Double? = null,
    /** Number of individual alerts collapsed into this row (`1` for a single alert). */
    val groupCount: Int = 1,
    /** Every notification id represented by this row so tapping marks the entire group read. */
    val groupedIds: List<String> = listOf(id),
)

/**
 * Cleans and groups raw notification rows so the bell stays concise and actionable:
 * 1. Drops redundant `patient_waiting` when `patient_arrived` exists for the same queue token.
 * 2. Hides stale handled batch alerts when an unhandled alert of the same batch family exists.
 * 3. Collapses multi-entry batch alerts (`stock_alert`, `lab_overdue`, `recall_due`, `payment_due` /
 *    unattributed `collect_payment`, `task_escalated`, `task_due`/`task_reminder`, `time_off_requested`,
 *    and >2 `booking_requested`) into one summary row that opens the full list screen and marks all
 *    grouped alerts read together. Individual patient/queue/visit alerts always stay 1-to-1.
 */
fun organizeAlerts(rows: List<AlertRow>): List<AlertRow> {
    val arrivedTokens =
        rows
            .asSequence()
            .filter { it.kind == "patient_arrived" && it.tokenId != null }
            .mapNotNull { it.tokenId }
            .toSet()
    val deduped =
        if (arrivedTokens.isEmpty()) {
            rows
        } else {
            rows.filterNot { it.kind == "patient_waiting" && it.tokenId != null && it.tokenId in arrivedTokens }
        }

    fun batchKey(row: AlertRow): String? =
        when (row.kind) {
            "stock_alert" -> "stock"
            "lab_overdue" -> "lab"
            "recall_due" -> "recall"
            "payment_due" -> "payment"
            "collect_payment" -> if (row.patientId == null) "payment" else null
            "task_escalated" -> "task_escalated"
            "task_due", "task_reminder" -> "task_mine"
            "time_off_requested" -> "time_off"
            "booking_requested" -> "booking_requested"
            else -> null
        }

    val activeBatchKeys =
        deduped
            .asSequence()
            .filter { !it.handled }
            .mapNotNull { batchKey(it) }
            .toSet()

    // Drop old handled batch noise when active unhandled rows of the same batch family exist.
    val cleaned =
        deduped.filterNot { row ->
            val key = batchKey(row)
            key != null && row.handled && key in activeBatchKeys
        }

    // Group eligible batch rows by (batchKey, handled) while preserving first-seen (newest) position.
    val buckets = linkedMapOf<Pair<String, Boolean>, MutableList<AlertRow>>()
    val order = mutableListOf<Any>() // AlertRow (standalone) or Pair<String, Boolean> (bucket key)
    for (row in cleaned) {
        val key = batchKey(row)
        if (key == null) {
            order += row
        } else {
            val bucketKey = key to row.handled
            val list = buckets[bucketKey]
            if (list == null) {
                buckets[bucketKey] = mutableListOf(row)
                order += bucketKey
            } else {
                list += row
            }
        }
    }

    val out = mutableListOf<AlertRow>()
    for (entry in order) {
        if (entry is AlertRow) {
            out += entry
            continue
        }
        @Suppress("UNCHECKED_CAST")
        val bucketKey = entry as Pair<String, Boolean>
        val items = buckets[bucketKey].orEmpty()
        val (kindGroup, _) = bucketKey
        val minToGroup = if (kindGroup == "booking_requested") 3 else 2
        if (items.size < minToGroup) {
            out += items
        } else {
            out += collapseBucket(kindGroup, items)
        }
    }
    return out
}

private fun summarizeNames(
    names: List<String>,
    totalCount: Int,
): String? {
    val unique = names.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
    if (unique.isEmpty()) return null
    val head = unique.take(2)
    val rest = maxOf(unique.size, totalCount) - head.size
    return if (rest > 0) "${head.joinToString(", ")}, +$rest more" else head.joinToString(", ")
}

private fun collapseBucket(
    kindGroup: String,
    items: List<AlertRow>,
): AlertRow {
    val first = items.first()
    val allIds = items.flatMap { it.groupedIds }.distinct()
    val allRead = items.all { it.read }
    return when (kindGroup) {
        "stock" -> {
            val uniqueItems = items.mapNotNull { it.subject?.trim()?.takeIf(String::isNotEmpty) }.distinct()
            val count = if (uniqueItems.isNotEmpty()) uniqueItems.size else items.size
            first.copy(
                read = allRead,
                subject = summarizeNames(uniqueItems, count),
                daysCover = items.mapNotNull { it.daysCover }.minOrNull(),
                groupCount = count,
                groupedIds = allIds,
            )
        }

        "lab" -> {
            val refs = items.mapNotNull { it.refNumber?.trim()?.takeIf(String::isNotEmpty) }.distinct()
            val vendors = items.mapNotNull { it.subtitle?.trim()?.takeIf(String::isNotEmpty) }.distinct()
            val count = if (refs.isNotEmpty()) refs.size else items.size
            first.copy(
                read = allRead,
                refNumber = summarizeNames(refs, count),
                subtitle = vendors.singleOrNull(),
                whenAt = null,
                groupCount = count,
                groupedIds = allIds,
            )
        }

        "payment" -> {
            val byBill = items.distinctBy { it.refNumber ?: it.id }
            val totalPaise =
                byBill
                    .mapNotNull { it.amountPaise }
                    .filter { it > 0 }
                    .sum()
                    .takeIf { it > 0 }
            first.copy(
                kind = "payment_due",
                read = allRead,
                refNumber = null,
                tokenNumber = null,
                amountPaise = totalPaise,
                groupCount = byBill.size,
                groupedIds = allIds,
            )
        }

        "recall" -> {
            val kinds = items.mapNotNull { it.subtitle?.trim()?.takeIf(String::isNotEmpty) }
            first.copy(
                read = allRead,
                subtitle = summarizeNames(kinds, items.size),
                whenAt = null,
                groupCount = items.size,
                groupedIds = allIds,
            )
        }

        "task_escalated", "task_mine" -> {
            val titles = items.mapNotNull { it.subject?.trim()?.takeIf(String::isNotEmpty) }.distinct()
            val count = if (titles.isNotEmpty()) titles.size else items.size
            first.copy(
                read = allRead,
                subject = summarizeNames(titles, count),
                whenAt = null,
                groupCount = count,
                groupedIds = allIds,
            )
        }

        else -> {
            val doctors = items.mapNotNull { it.doctor?.trim()?.takeIf(String::isNotEmpty) }.distinct()
            first.copy(
                read = allRead,
                doctor = summarizeNames(doctors, items.size),
                whenAt = null,
                groupCount = items.size,
                groupedIds = allIds,
            )
        }
    }
}

/** Backwards-compatible alias for [organizeAlerts]. */
fun dedupeAlerts(rows: List<AlertRow>): List<AlertRow> = organizeAlerts(rows)

/** Loads one list once (again on [refresh]) when [permission] is held. */
abstract class SimpleListHolder<T>(
    protected val clinic: ClinicContext,
    private val scope: CoroutineScope,
    private val permission: String,
    private val log: Logger,
    private val event: String,
    /** Other permissions that also open the list (the queue alerts reach doctors and billing). */
    private val orPermissions: List<String> = emptyList(),
) {
    protected val mutableState = MutableStateFlow<ListState<T>>(ListState.Loading)
    val state: StateFlow<ListState<T>> = mutableState.asStateFlow()

    protected abstract suspend fun fetch(): Outcome<List<T>, com.sakalya.mobile.core.ApiError>

    fun refresh() {
        if (permission !in clinic.permissions && orPermissions.none { it in clinic.permissions }) {
            mutableState.value = ListState.NotAllowed
            return
        }
        scope.launch {
            mutableState.value =
                when (val answer = fetch()) {
                    is Outcome.Success -> {
                        ListState.Loaded(answer.value)
                    }

                    is Outcome.Failure -> {
                        log.warn(event) { code("error", answer.error.code.value) }
                        ListState.Failed(ScreenError.of(answer.error))
                    }
                }
        }
    }
}

/** The owner's team list (`GET /staff`, needs `staff.manage`). */
class TeamStateHolder(
    clinic: ClinicContext,
    private val scope: CoroutineScope,
    private val log: Logger = Logger("aarogyam.team"),
) : SimpleListHolder<MemberRow>(clinic, scope, STAFF_MANAGE, log, "team.load_failed") {
    private val mutableOpened = MutableStateFlow<String?>(null)
    private val mutablePending = MutableStateFlow<List<PendingInviteRow>>(emptyList())
    private val mutableBusy = MutableStateFlow<String?>(null)
    private val mutableNotice = MutableStateFlow<InviteNotice?>(null)

    /** The invitation a resend or cancel is running on; its actions are off meanwhile. */
    val busy: StateFlow<String?> = mutableBusy.asStateFlow()

    /** The outcome of the last resend or cancel. */
    val notice: StateFlow<InviteNotice?> = mutableNotice.asStateFlow()

    /** Invitations neither accepted nor expired, newest first; loaded with the members. */
    val pending: StateFlow<List<PendingInviteRow>> = mutablePending.asStateFlow()

    /** The direct conversation just opened with [message], for the screen to show. */
    val opened: StateFlow<String?> = mutableOpened.asStateFlow()

    init {
        refresh()
    }

    override suspend fun fetch() =
        when (val answer = clinic.api.staff()) {
            is Outcome.Success -> {
                val names = answer.value.members.associate { it.roleKey to it.roleName }
                val owner = clinic.session.membership.roleKey == OWNER
                mutablePending.value =
                    answer.value.invitations.map {
                        PendingInviteRow(
                            it.id,
                            it.email,
                            it.displayName?.trim()?.ifEmpty { null },
                            names[it.roleKey] ?: it.roleKey.replace('_', ' ').replaceFirstChar(Char::uppercase),
                            moment(it.expiresAt, clinic.timeZone),
                            manageable = owner || it.roleKey != OWNER,
                        )
                    }
                Outcome.Success(
                    answer.value.members.map {
                        MemberRow(
                            it.id,
                            it.displayName,
                            it.roleName,
                            it.status == "active",
                            it.id == clinic.session.membership.id,
                            it.avatar,
                        )
                    },
                )
            }

            is Outcome.Failure -> {
                answer
            }
        }

    /** Opens (or finds) the direct conversation with [membershipId]; needs `chat.use`. */
    fun message(membershipId: String) {
        if (CHAT_USE !in clinic.permissions) return
        scope.launch {
            val answer = clinic.api.startConversation(NewConversationBody(kind = "direct", membershipId = membershipId))
            if (answer is Outcome.Success) mutableOpened.value = answer.value.id
        }
    }

    fun consumeOpened() {
        mutableOpened.value = null
    }

    /** Emails a fresh link (7 more days); the old link stops working. The token in the answer is dropped. */
    fun resend(id: String) =
        act(id, "team.resend_failed") {
            when (val answer = clinic.api.resendInvitation(id)) {
                is Outcome.Success -> Outcome.Success(InviteNotice.Resent(answer.value.email))
                is Outcome.Failure -> answer
            }
        }

    /** Withdraws the invitation; its link stops working. */
    fun cancel(id: String) =
        act(id, "team.cancel_failed") {
            when (val answer = clinic.api.cancelInvitation(id)) {
                is Outcome.Success -> {
                    mutablePending.update { rows -> rows.filterNot { it.id == id } }
                    Outcome.Success(InviteNotice.Cancelled)
                }

                is Outcome.Failure -> {
                    answer
                }
            }
        }

    fun consumeNotice() {
        mutableNotice.value = null
    }

    private fun act(
        id: String,
        event: String,
        call: suspend () -> Outcome<InviteNotice, com.sakalya.mobile.core.ApiError>,
    ) {
        if (mutableBusy.value != null || mutablePending.value.none { it.id == id && it.manageable }) return
        mutableBusy.value = id
        scope.launch {
            val answer = call()
            mutableNotice.value =
                when (answer) {
                    is Outcome.Success -> {
                        answer.value
                    }

                    is Outcome.Failure -> {
                        log.warn(event) { code("error", answer.error.code.value) }
                        InviteNotice.Failed(ScreenError.of(answer.error))
                    }
                }
            mutableBusy.value = null
            // A resend moves the expiry; a 404 means someone else accepted or cancelled it.
            val resent = answer is Outcome.Success && answer.value is InviteNotice.Resent
            val gone = answer is Outcome.Failure && answer.error.kind == ApiErrorKind.NotFound
            if (resent || gone) refresh()
        }
    }

    private companion object {
        const val OWNER = "owner"
        const val STAFF_MANAGE = "staff.manage"
        const val CHAT_USE = "chat.use"
    }
}

/** The Stock page: items at or below their reorder level (`GET /stock/low`). */
class StockStateHolder(
    clinic: ClinicContext,
    scope: CoroutineScope,
    log: Logger = Logger("aarogyam.stock"),
) : SimpleListHolder<StockRow>(clinic, scope, "inventory.read", log, "stock.load_failed") {
    init {
        refresh()
    }

    override suspend fun fetch() =
        when (val answer = clinic.api.lowStock()) {
            is Outcome.Success -> {
                Outcome.Success(
                    answer.value.items.map {
                        StockRow(
                            it.item.id,
                            it.item.name,
                            it.item.unit,
                            it.onHand,
                            it.item.reorderLevel,
                            it.status == "critical",
                            it.nextExpiry,
                        )
                    },
                )
            }

            is Outcome.Failure -> {
                answer
            }
        }
}

/** The notifications sheet (`GET /notifications`), with read-all. */
class NotificationsStateHolder(
    clinic: ClinicContext,
    private val scope: CoroutineScope,
    log: Logger = Logger("aarogyam.notifications"),
) : SimpleListHolder<AlertRow>(
        clinic,
        scope,
        "appointments.read",
        log,
        "notifications.load_failed",
        listOf("labs.read", "billing.write", "finance.view", "clinical.write"),
    ) {
    init {
        refresh()
    }

    override suspend fun fetch() =
        when (val answer = clinic.api.notifications()) {
            is Outcome.Success -> {
                val mapped =
                    answer.value.items.map {
                        val token = it.queueToken
                        AlertRow(
                            id = it.id,
                            kind = it.kind,
                            read = it.read,
                            // The feed is ordered by latest activity, so show when the row last rose.
                            at = it.remindedAt ?: it.createdAt,
                            appointmentId = it.appointment?.id.orEmpty(),
                            tokenId = token?.id,
                            tokenNumber = token?.number,
                            doctor = it.appointment?.practitionerName,
                            patientId = PushTap.patientIdFor(it.href) ?: it.payment?.patientId,
                            href = it.href,
                            handled = it.handled != null,
                            subject = it.title ?: it.itemName,
                            whenAt = it.dueAt ?: it.appointment?.startsAt ?: it.labOrder?.dueOn ?: it.recall?.dueOn,
                            refNumber = it.invoice?.number ?: it.labOrder?.number,
                            subtitle = it.labOrder?.vendorName ?: it.recall?.kind,
                            amountPaise = it.invoice?.balancePaise ?: it.invoice?.totalPaise ?: it.payment?.amountPaise,
                            daysCover = it.daysCover,
                        )
                    }
                Outcome.Success(organizeAlerts(mapped))
            }

            is Outcome.Failure -> {
                answer
            }
        }

    /** Marks one notification read optimistically and persists it on the server. */
    fun markRead(id: String) = markReadMany(listOf(id))

    /** Marks every notification id in [ids] read optimistically and persists each on the server. */
    fun markReadMany(ids: List<String>) {
        val idSet = ids.toSet()
        if (idSet.isEmpty()) return
        mutableState.update { current ->
            if (current is ListState.Loaded) {
                ListState.Loaded(
                    current.items.map { row ->
                        if (!row.read && (row.id in idSet || row.groupedIds.any { it in idSet })) {
                            row.copy(read = true)
                        } else {
                            row
                        }
                    },
                )
            } else {
                current
            }
        }
        scope.launch {
            for (nid in idSet) {
                clinic.api.markNotificationRead(nid)
            }
        }
    }

    fun readAll() {
        mutableState.update { current ->
            if (current is ListState.Loaded) {
                ListState.Loaded(current.items.map { if (!it.read) it.copy(read = true) else it })
            } else {
                current
            }
        }
        scope.launch { if (clinic.api.readAllNotifications() is Outcome.Success) refresh() }
    }
}

/** The Messages page: booking reminders and escalations (`GET /inbox`). */
class InboxStateHolder(
    clinic: ClinicContext,
    scope: CoroutineScope,
    log: Logger = Logger("aarogyam.inbox"),
) : SimpleListHolder<AlertRow>(clinic, scope, "appointments.read", log, "inbox.load_failed") {
    init {
        refresh()
    }

    override suspend fun fetch() =
        when (val answer = clinic.api.inbox()) {
            is Outcome.Success -> {
                Outcome.Success(
                    answer.value.items.map {
                        AlertRow(it.id, it.kind, !it.open, it.createdAt, it.appointmentId)
                    },
                )
            }

            is Outcome.Failure -> {
                answer
            }
        }
}

/** Unread counts for the bell and the Team tile, from `GET /me/badges`. */
data class BadgeCounts(
    val chat: Int,
    val notifications: Int,
)

/** Reads the badges once per call; the screen calls [refresh] on its minute poll. */
class BadgesStateHolder(
    private val clinic: ClinicContext,
    private val scope: CoroutineScope,
) {
    private val mutableState = MutableStateFlow(BadgeCounts(0, 0))
    val state: StateFlow<BadgeCounts> = mutableState.asStateFlow()

    fun refresh() {
        val allowed =
            BADGE_PERMISSIONS.any { it in clinic.permissions }
        if (!allowed) return
        scope.launch {
            val answer = clinic.api.badges()
            if (answer is Outcome.Success) {
                mutableState.update {
                    BadgeCounts(
                        answer.value.chatUnread.toInt(),
                        answer.value.notificationsUnread?.toInt() ?: 0,
                    )
                }
            }
        }
    }

    private companion object {
        val BADGE_PERMISSIONS =
            listOf("chat.use", "appointments.read", "labs.read", "billing.write", "finance.view", "clinical.write")
    }
}
