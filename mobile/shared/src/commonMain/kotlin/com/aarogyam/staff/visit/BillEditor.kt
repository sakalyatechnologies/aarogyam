package com.aarogyam.staff.visit

import com.aarogyam.staff.api.model.InvoiceLineInput
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** What is wrong with a bill before it can be sent, as the portal's `problemWith`; the screen words it. */
enum class BillProblem { NoLines, NoPrice, DiscountTooBig, ZeroTotal }

/**
 * A visit's bill being edited, as on the portal's bill editor: the lines (each with its quantity and unit price), a
 * discount, and the price list to add from. [edited] stops a reread of the visit from replacing what the doctor changed.
 */
data class BillDraft(
    val lines: List<BillLine> = emptyList(),
    val discountPaise: Long = 0,
    val choices: List<BillLine> = emptyList(),
    val edited: Boolean = false,
    val loaded: Boolean = false,
) {
    val subtotalPaise: Long get() = lines.sumOf { it.amountPaise }

    /**
     * The bill can't go as it stands: a line has no price, or the discount is more than the bill. The
     * doctor prices or removes the line, as on the portal, so what goes is exactly what shows.
     */
    val blocksFinish: Boolean get() = problem == BillProblem.NoPrice || problem == BillProblem.DiscountTooBig
    val totalPaise: Long get() = (subtotalPaise - discountPaise).coerceAtLeast(0)

    val problem: BillProblem?
        get() =
            when {
                lines.isEmpty() -> BillProblem.NoLines
                lines.any { it.pricePaise == null } -> BillProblem.NoPrice
                discountPaise > subtotalPaise -> BillProblem.DiscountTooBig
                totalPaise <= 0 -> BillProblem.ZeroTotal
                else -> null
            }
}

/** A line's amount: its quantity times its unit price (0 while it has no price). */
val BillLine.amountPaise: Long get() = (pricePaise ?: 0L) * quantity

/**
 * Edits one visit's bill; the Wrap up and Close with screens show [state] and call these. [refresh] reads the visit's
 * bill again ([load]) and keeps the doctor's edits once there are any.
 */
class BillEditor internal constructor(
    private val load: suspend () -> Pair<List<BillLine>, List<BillLine>>?,
) {
    private val mutable = MutableStateFlow(BillDraft())
    val state: StateFlow<BillDraft> = mutable.asStateFlow()

    fun setQuantity(
        index: Int,
        quantity: Int,
    ) = editLine(index) { it.copy(quantity = quantity.coerceIn(1, MAX_QUANTITY)) }

    /** The unit price in paise; null clears it (the line then needs a price before the bill goes). */
    fun setPrice(
        index: Int,
        paise: Long?,
    ) = editLine(index) { it.copy(pricePaise = paise?.coerceAtLeast(0)) }

    fun remove(index: Int) =
        mutable.update { d ->
            if (index !in
                d.lines.indices
            ) {
                d
            } else {
                d.copy(lines = d.lines.filterIndexed { i, _ -> i != index }, edited = true)
            }
        }

    /** Adds a line from the price list ([BillDraft.choices]) or one the doctor typed. */
    fun add(line: BillLine) = mutable.update { it.copy(lines = it.lines + line, edited = true) }

    fun addTyped(
        description: String,
        paise: Long?,
    ) {
        val text = description.trim()
        if (text.isEmpty()) return
        add(BillLine(text, pricePaise = paise))
    }

    fun setDiscount(paise: Long?) =
        mutable.update {
            it.copy(discountPaise = (paise ?: 0L).coerceAtLeast(0), edited = true)
        }

    /** Reads the bill again; once edited, only the price list is renewed. */
    suspend fun refresh() {
        val (lines, choices) = load() ?: return mutable.update { it.copy(loaded = true) }
        mutable.update {
            if (it.edited) it.copy(choices = choices) else BillDraft(lines, 0, choices, edited = false, loaded = true)
        }
    }

    /** What the bill comes to; null when nothing would be billed. */
    val totalPaise: Long? get() = state.value.totalPaise.takeIf { it > 0 }

    /** The lines as the finish sends them (portal `invoiceItems`): lines with no price are left off. */
    fun items(): List<InvoiceLineInput> = items(state.value)

    private fun editLine(
        index: Int,
        change: (BillLine) -> BillLine,
    ) = mutable.update { d ->
        if (index !in d.lines.indices) {
            d
        } else {
            d.copy(lines = d.lines.mapIndexed { i, l -> if (i == index) change(l) else l }, edited = true)
        }
    }

    companion object {
        const val MAX_QUANTITY = 99

        /** The discount shared out over the lines in proportion to their amount, as the portal does. */
        fun items(draft: BillDraft): List<InvoiceLineInput> {
            val lines = draft.lines.filter { it.pricePaise != null && it.amountPaise > 0 }
            val subtotal = lines.sumOf { it.amountPaise }
            if (subtotal == 0L) return emptyList()
            val discount = draft.discountPaise.coerceIn(0, subtotal)
            val shares = lines.map { discount * it.amountPaise / subtotal }
            var left = discount - shares.sum()
            return lines.mapIndexed { i, line ->
                val extra = if (left > 0 && line.amountPaise - shares[i] > 0) 1L else 0L
                left -= extra
                val off = minOf(line.amountPaise, shares[i] + extra)
                InvoiceLineInput(
                    description = line.tooth?.let { "${line.description} (tooth $it)" } ?: line.description,
                    quantity = line.quantity,
                    unitPricePaise = line.pricePaise,
                    gstRate = line.gstRate,
                    discountPaise = off.takeIf { it > 0 },
                    priceItemId = line.priceItemId,
                    procedureId = line.procedureId,
                    tooth = line.tooth,
                    treatmentCode = line.treatmentCode,
                )
            }
        }
    }
}
