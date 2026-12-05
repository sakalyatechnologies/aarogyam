package com.aarogyam.staff.desk

import com.aarogyam.staff.AppGraph
import com.aarogyam.staff.ScreenError
import com.aarogyam.staff.api.collectSummary
import com.aarogyam.staff.api.invoice
import com.aarogyam.staff.api.model.CollectUpi
import com.aarogyam.staff.api.model.Payment
import com.aarogyam.staff.billing.PayMethod
import com.aarogyam.staff.clinic.ClinicContext
import com.aarogyam.staff.config.caps.ServerCaps
import com.aarogyam.staff.outbox.OutboxFullException
import com.aarogyam.staff.outbox.OutboxKind
import com.aarogyam.staff.today.parseInstant
import com.sakalya.mobile.core.IdempotencyKey
import com.sakalya.mobile.core.Logger
import com.sakalya.mobile.core.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.datetime.toLocalDateTime
import kotlin.time.Clock
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Instant

/**
 * One bill with something to pay. Amounts are paise. A [draft] is issued first (its [balancePaise]
 * is the draft's total, a preview: the issued total may differ by tax and round-off).
 */
data class DueBill(
    val id: String,
    val number: String?,
    val balancePaise: Long,
    val draft: Boolean = false,
    /** The UPI link for this bill, set once the collect-summary was read (QR and open-app link). */
    val upi: CollectUpi? = null,
    /** What the bill is for, line by line, when the role can read bills (`billing.read`); else empty. */
    val lines: List<DueLine> = emptyList(),
)

/** One line of a bill being paid: quantity × unit price, its tooth, and the line's total after discount. */
data class DueLine(
    val description: String,
    val tooth: Int?,
    val quantity: Int,
    val unitPricePaise: Long,
    val totalPaise: Long,
)

/** What the collect-payment sheet draws before a payment is sent. */
sealed interface DeskPayState {
    data object Loading : DeskPayState

    /** The role lacks `billing.read` or `billing.write`; nothing was requested. */
    data object NotAllowed : DeskPayState

    data class Failed(
        val error: ScreenError,
    ) : DeskPayState

    /** [canAttachProof] needs `billing.write` (the `payment_proof` upload). */
    data class Ready(
        val dues: List<DueBill>,
        val canAttachProof: Boolean,
    ) : DeskPayState
}

enum class ProofStatus { None, Sent, NotSent }

/** What sending the payment did. */
sealed interface DeskPayOutcome {
    data object Idle : DeskPayOutcome

    data object Sending : DeskPayOutcome

    /** The bill's balance is 0 now (someone else collected it): "Already paid", nothing was sent. */
    data object AlreadyPaid : DeskPayOutcome

    /** The server has it; [number] is the receipt, [receipt] what Print, WhatsApp and Email send. */
    data class Recorded(
        val number: String,
        val proof: ProofStatus,
        val receipt: Receipt,
    ) : DeskPayOutcome

    /** Offline or the network dropped: saved on the phone, "Saved, will send". */
    data object Saved : DeskPayOutcome

    /**
     * 409 `overpayment` (G12): someone collected part of the bill meanwhile; [balancePaise] is what
     * is still due. Nothing was recorded; the screen shows the new balance to pay.
     */
    data class BalanceChanged(
        val balancePaise: Long,
    ) : DeskPayOutcome

    data class Failed(
        val error: ScreenError,
    ) : DeskPayOutcome
}

/**
 * Collect payment for one patient: their issued bills with a balance, then `POST /payments` with an
 * Idempotency-Key kept across retries of one submission. When the phone is offline, or the network
 * drops mid-send, the payment goes to the app outbox ([AppGraph.outbox], kept on the phone) with the same key and the
 * sheet shows "Saved, will send". An optional proof photo is uploaded as a `payment_proof` file and
 * named by `attachment_id` on the payment.
 */
class DeskPaymentStateHolder(
    private val clinic: ClinicContext,
    private val patientId: String,
    private val scope: CoroutineScope,
    private val graph: AppGraph,
    private val invoiceId: String? = null,
    private val log: Logger = Logger("aarogyam.deskpay"),
    private val clock: () -> Instant = { Clock.System.now() },
) {
    private val canCollect = PAYMENTS_COLLECT in clinic.permissions
    private val allowed =
        (BILLING_READ in clinic.permissions && BILLING_WRITE in clinic.permissions) ||
            (canCollect && invoiceId != null)
    private val canProof get() = BILLING_WRITE in clinic.permissions && ServerCaps.paymentProof
    private val runner = graph.outbox

    /**
     * True when the sheet was opened for one bill (a To-pay card or Wrap up). Only then does "nothing is due"
     * close it. Opened from the search results for the patient as a whole it must stay open and say so: closing
     * it left Collect payment looking dead for anyone without an issued bill.
     */
    private val forOneBill = invoiceId != null

    /** "Send UPI link" for a bill with a balance (BK-13); needs `billing.write`. */
    val upiLink = UpiLinkHolder(clinic, scope)

    /** "Email receipt" after Record; needs `messages.send`. */
    val receiptEmail = ReceiptEmailHolder(clinic, scope)
    private val mutableState =
        MutableStateFlow<DeskPayState>(if (allowed) DeskPayState.Loading else DeskPayState.NotAllowed)
    private val mutableOutcome = MutableStateFlow<DeskPayOutcome>(DeskPayOutcome.Idle)

    // One key per submission: kept while the same payment is retried, replaced when it changes.
    private var keyed: Pair<String, String>? = null

    private val mutableCardOpen = MutableStateFlow(true)

    /**
     * The To-pay card is open until its `collect_payment` notification is `handled` (see [checkHandled];
     * needs `ServerCaps.notificationAudience`) or, for a card opened for one bill, that bill has no balance.
     */
    val cardOpen: StateFlow<Boolean> = mutableCardOpen.asStateFlow()

    val state: StateFlow<DeskPayState> = mutableState.asStateFlow()
    val outcome: StateFlow<DeskPayOutcome> = mutableOutcome.asStateFlow()

    /** Payments saved on this phone and not yet sent, for the "Saved, will send" badge. */
    val pending: StateFlow<Int> get() = runner.pending

    init {
        if (allowed) load()
    }

    fun refresh() {
        if (!allowed) return
        mutableState.value = DeskPayState.Loading
        load()
    }

    private val upis = mutableMapOf<String, CollectUpi>()

    private fun showUpi(
        invoiceId: String?,
        upi: CollectUpi?,
    ) {
        if (invoiceId != null && upi != null) upis[invoiceId] = upi
        val ready = mutableState.value as? DeskPayState.Ready ?: return
        mutableState.value =
            ready.copy(dues = ready.dues.map { if (it.id == invoiceId) it.copy(upi = upi) else it })
    }

    private fun load() {
        if (canCollect && invoiceId != null) {
            loadOne(invoiceId)
            return
        }
        scope.launch {
            when (val result = clinic.api.invoices(patientId)) {
                is Outcome.Success -> {
                    // The list has no lines, so a draft reads a total of 0 there: ask for the bill itself.
                    val dues =
                        result.value.items.mapNotNull { row ->
                            if (row.status == "draft") {
                                (clinic.api.invoice(row.id) as? Outcome.Success)?.value?.let {
                                    dueBillOf(it.id, it.number ?: row.number, it.status, it.totalPaise, it.balancePaise)
                                }
                            } else {
                                dueBillOf(row.id, row.number, row.status, row.totalPaise, row.balancePaise)
                            }
                        }
                    mutableState.value = DeskPayState.Ready(dues.map { it.copy(upi = upis[it.id]) }, canProof)
                    if (dues.isEmpty() && forOneBill) mutableCardOpen.value = false
                }

                is Outcome.Failure -> {
                    log.warn("deskpay.load_failed") { code("error", result.error.code.value) }
                    mutableState.value = DeskPayState.Failed(ScreenError.of(result.error))
                }
            }
        }
    }

    /** One bill by `collect-summary` (`payments.collect`): one request, with the UPI link filled in. */
    private fun loadOne(id: String) {
        scope.launch {
            when (val result = clinic.api.collectSummary(id)) {
                is Outcome.Success -> {
                    val bill = result.value
                    val due = dueBillOf(bill.invoiceId, bill.number, bill.status, bill.totalPaise, bill.balancePaise)
                    val dues = listOfNotNull(due?.copy(upi = bill.upi, lines = linesOf(bill.invoiceId)))
                    dues.forEach { showUpiOf(it) }
                    mutableState.value = DeskPayState.Ready(dues, canProof)
                    if (dues.isEmpty() && forOneBill) mutableCardOpen.value = false
                }

                is Outcome.Failure -> {
                    if (result.error.status == CONFLICT && !result.error.message.contains("void", ignoreCase = true)) {
                        // The backend returns 409 when a bill has nothing left to pay.
                        mutableState.value = DeskPayState.Ready(emptyList(), canProof)
                        if (forOneBill) mutableCardOpen.value = false
                    } else {
                        log.warn("deskpay.load_failed") { code("error", result.error.code.value) }
                        mutableState.value = DeskPayState.Failed(ScreenError.of(result.error))
                    }
                }
            }
        }
    }

    /** The bill's lines, so the sheet shows what is paid for; one more request, only for a role that may read bills. */
    private suspend fun linesOf(id: String): List<DueLine> {
        if (BILLING_READ !in clinic.permissions) return emptyList()
        val bill = (clinic.api.invoice(id) as? Outcome.Success)?.value ?: return emptyList()
        return bill.items
            .sortedBy {
                it.lineNo
            }.map { DueLine(it.description, it.tooth, it.quantity, it.unitPricePaise, it.totalPaise) }
    }

    /** The receipt for [payment]; the bill's number is named only when exactly one bill was paid and it has one. */
    private fun receiptOf(
        payment: Payment,
        job: PaymentJob,
    ): Receipt {
        val dues = (mutableState.value as? DeskPayState.Ready)?.dues.orEmpty()
        val bill =
            when {
                job.shares.size == 1 -> job.shares.first().number
                job.shares.isEmpty() -> dues.firstOrNull { it.id == job.invoiceId }?.number
                else -> null
            }
        return Receipt(
            paymentId = payment.id,
            patientId = payment.patient.id,
            number = payment.number,
            amountPaise = payment.amountPaise,
            method = payment.method,
            receivedOn = receivedOn(payment.receivedAt),
            invoiceNumber = bill,
            clinicName = clinic.session.clinic.name,
        )
    }

    private fun receivedOn(at: String): String =
        (parseInstant(at) ?: clock()).toLocalDateTime(clinic.timeZone).date.toString()

    private fun showUpiOf(due: DueBill) {
        due.upi?.let { upis[due.id] = it }
    }

    /** Clears a shown outcome (a failure the person has read). */
    fun dismissOutcome() {
        if (mutableOutcome.value is DeskPayOutcome.Failed) mutableOutcome.value = DeskPayOutcome.Idle
    }

    /**
     * Records [amountPaise] by [method], allocated to [invoiceId] when given. [proofJpeg] is a photo
     * already resized on the phone. A second tap while sending does nothing.
     */
    fun record(
        invoiceId: String?,
        amountPaise: Long,
        method: PayMethod,
        proofJpeg: ByteArray?,
    ) {
        if (!allowed || amountPaise <= 0 || mutableOutcome.value == DeskPayOutcome.Sending) return
        val proof = proofJpeg?.takeIf { canProof && it.isNotEmpty() }
        val job =
            PaymentJob(
                clinicSlug = clinic.slug,
                patientId = patientId,
                method = method.name,
                amountPaise = amountPaise,
                invoiceId = invoiceId,
                allocatedPaise = invoiceId?.let { id -> minOf(amountPaise, dueOf(id)) } ?: 0,
                // Only a role with billing.write issues a draft; for the others the server issues it with the payment.
                issueFirst = BILLING_WRITE in clinic.permissions && invoiceId?.let { id -> draftOf(id) } == true,
                proofId = proof?.let { IdempotencyKey.generate().toString() },
                proofJpegBase64 = proof?.let(::encodeProof),
            )
        val fingerprint = "$invoiceId|$amountPaise|${method.name}|${proof?.size}"
        submit(job, fingerprint, invoiceId)
    }

    /** The patient's issued bills that owe something, oldest first: what Collect all splits over. */
    fun splitBills(): List<DueBill> =
        (mutableState.value as? DeskPayState.Ready)
            ?.dues
            .orEmpty()
            .filter { !it.draft }
            .asReversed()

    /** How [amountPaise] would be split over [splitBills], for the screen to show before saving. */
    fun split(amountPaise: Long): List<BillShare> = allocateOldestFirst(splitBills(), amountPaise)

    /**
     * Collect for the patient as a whole: ONE `POST /payments` whose allocations settle the oldest
     * bill first ([split]). The Idempotency-Key stays while the amount, method and split are the same.
     */
    fun recordAll(
        amountPaise: Long,
        method: PayMethod,
        proofJpeg: ByteArray?,
    ) {
        if (!allowed || amountPaise <= 0 || mutableOutcome.value == DeskPayOutcome.Sending) return
        val shares = split(amountPaise)
        if (shares.isEmpty()) return
        val proof = proofJpeg?.takeIf { canProof && it.isNotEmpty() }
        val job =
            PaymentJob(
                clinicSlug = clinic.slug,
                patientId = patientId,
                method = method.name,
                amountPaise = amountPaise,
                proofId = proof?.let { IdempotencyKey.generate().toString() },
                proofJpegBase64 = proof?.let(::encodeProof),
                shares = shares,
            )
        val fingerprint = "split|${shares.joinToString {
            "${it.invoiceId}:${it.amountPaise}"
        }}|$amountPaise|${method.name}|${proof?.size}"
        submit(job, fingerprint, null)
    }

    private fun submit(
        job: PaymentJob,
        fingerprint: String,
        invoiceId: String?,
    ) {
        val key =
            keyed?.takeIf { it.first == fingerprint }?.second
                ?: IdempotencyKey.generate().toString().also { keyed = fingerprint to it }
        mutableOutcome.value = DeskPayOutcome.Sending
        scope.launch {
            if (!graph.connectivity.online.value) {
                save(job, key)
                return@launch
            }
            // R8: the balance is read again just before sending; the screen's list may be stale.
            val fresh =
                when (
                    val check =
                        recheck(
                            clinic.api,
                            job,
                            log,
                            canCollect,
                            canIssue =
                                BILLING_WRITE in clinic.permissions,
                        )
                ) {
                    is Recheck.Proceed -> {
                        showUpi(invoiceId, check.upi)
                        check.job
                    }

                    Recheck.AlreadyPaid -> {
                        keyed = null
                        mutableOutcome.value = DeskPayOutcome.AlreadyPaid
                        load()
                        return@launch
                    }

                    is Recheck.Retry -> {
                        save(job, key)
                        return@launch
                    }

                    is Recheck.Rejected -> {
                        mutableOutcome.value = DeskPayOutcome.Failed(check.error)
                        load()
                        return@launch
                    }

                    is Recheck.Changed -> {
                        keyed = null
                        mutableOutcome.value = DeskPayOutcome.BalanceChanged(check.balancePaise)
                        load()
                        return@launch
                    }
                }
            when (val delivery = deliver(clinic.api, fresh, key, log)) {
                is Delivery.Done -> {
                    keyed = null
                    mutableOutcome.value =
                        DeskPayOutcome.Recorded(
                            delivery.payment.number,
                            delivery.proof,
                            receiptOf(delivery.payment, fresh),
                        )
                    load()
                }

                is Delivery.Retry -> {
                    save(job, key)
                }

                is Delivery.Rejected -> {
                    // A 409 means the bill changed under us: show the server's state, not ours.
                    if (delivery.conflict && invoiceId != null) {
                        var alreadyPaidByConflict = false
                        val now =
                            if (canCollect) {
                                when (val summary = clinic.api.collectSummary(invoiceId)) {
                                    is Outcome.Success -> {
                                        summary.value.status to summary.value.balancePaise
                                    }

                                    is Outcome.Failure -> {
                                        if (summary.error.status == CONFLICT &&
                                            !summary.error.message.contains("void", ignoreCase = true)
                                        ) {
                                            alreadyPaidByConflict = true
                                        }
                                        null
                                    }
                                }
                            } else {
                                (clinic.api.invoice(invoiceId) as? Outcome.Success)
                                    ?.value
                                    ?.let { it.status to it.balancePaise }
                            }
                        keyed = null
                        mutableOutcome.value =
                            when {
                                alreadyPaidByConflict || (now != null && now.first == "issued" && now.second <= 0) -> {
                                    DeskPayOutcome.AlreadyPaid
                                }

                                now != null && delivery.code == "overpayment" -> {
                                    DeskPayOutcome.BalanceChanged(
                                        now.second,
                                    )
                                }

                                else -> {
                                    DeskPayOutcome.Failed(delivery.error)
                                }
                            }
                        load()
                    } else {
                        mutableOutcome.value = DeskPayOutcome.Failed(delivery.error)
                    }
                }
            }
        }
    }

    /**
     * Reads the notifications and closes the To-pay card when [notificationId] (its `collect_payment`
     * row) is `handled`. Needs `ServerCaps.notificationAudience`; while it is off this never closes the card.
     */
    fun checkHandled(notificationId: String) {
        scope.launch {
            val notices = (clinic.api.collectNotices() as? Outcome.Success)?.value ?: return@launch
            if (notificationId in notices.handledIds) mutableCardOpen.value = false
        }
    }

    /**
     * "Doctor may be collecting": the token is `ready_to_bill` and its visit ended (`ended_at`) under
     * 2 minutes ago. Display only; the payment is not blocked.
     */
    fun doctorMayBeCollecting(
        tokenStatus: String,
        visitEndedAt: String?,
    ): Boolean = doctorMayBeCollecting(tokenStatus, visitEndedAt?.let(::parseInstant), clock())

    private fun save(
        job: PaymentJob,
        key: String,
    ) {
        try {
            runner.enqueue(OutboxKind.Payment, encodeJob(job), key)
        } catch (_: OutboxFullException) {
            log.warn("deskpay.outbox_full")
            mutableOutcome.value = DeskPayOutcome.Failed(ScreenError.Unknown)
            return
        }
        keyed = null
        log.info("deskpay.saved_offline") { id("entry", key) }
        mutableOutcome.value = DeskPayOutcome.Saved
    }

    private fun dueOf(invoiceId: String): Long =
        (mutableState.value as? DeskPayState.Ready)?.dues?.firstOrNull { it.id == invoiceId }?.balancePaise
            ?: Long.MAX_VALUE

    private fun draftOf(invoiceId: String): Boolean =
        (mutableState.value as? DeskPayState.Ready)?.dues?.firstOrNull { it.id == invoiceId }?.draft == true

    private companion object {
        const val BILLING_READ = "billing.read"
        const val BILLING_WRITE = "billing.write"
        const val PAYMENTS_COLLECT = "payments.collect"
        const val CONFLICT = 409
    }
}

/**
 * What is due on a bill: an issued bill's balance, or a draft's total (the draft reads a balance of 0
 * until it is issued). Void, paid and empty bills are not due.
 */
internal fun dueBillOf(
    id: String,
    number: String?,
    status: String,
    totalPaise: Long,
    balancePaise: Long,
): DueBill? =
    when {
        status == "issued" && balancePaise > 0 -> DueBill(id, number, balancePaise)
        status == "draft" && totalPaise > 0 -> DueBill(id, number, totalPaise, draft = true)
        else -> null
    }

/** A `ready_to_bill` token whose visit ended within the last 2 minutes: the doctor may still be collecting. */
internal fun doctorMayBeCollecting(
    tokenStatus: String,
    visitEndedAt: Instant?,
    now: Instant,
): Boolean =
    tokenStatus == "ready_to_bill" && visitEndedAt != null &&
        (now - visitEndedAt).let { it >= 0.minutes && it < 2.minutes }
