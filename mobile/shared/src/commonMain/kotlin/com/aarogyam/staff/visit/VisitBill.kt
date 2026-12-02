package com.aarogyam.staff.visit

import com.aarogyam.staff.api.billSuggestion
import com.aarogyam.staff.api.model.ChartEntry
import com.aarogyam.staff.api.model.InvoiceLineInput
import com.aarogyam.staff.api.model.PriceItem
import com.aarogyam.staff.api.model.Procedure
import com.aarogyam.staff.api.model.SuggestedLine
import com.aarogyam.staff.api.priceItems
import com.aarogyam.staff.api.visit
import com.aarogyam.staff.clinic.ClinicContext
import com.sakalya.mobile.core.Outcome

/** What a bill line is for. */
enum class BillKind { Consultation, Treatment, Stage, Balance }

/**
 * One line of a visit's bill: what [description] costs, in paise; [pricePaise] is null when the list has no price for it.
 * A [BillKind.Balance] line is what is left of a treatment finished this visit, after [billedBeforePaise] on earlier bills.
 */
data class BillLine(
    val description: String,
    val tooth: Int? = null,
    val pricePaise: Long? = null,
    val priceItemId: String? = null,
    val gstRate: Int = 0,
    val kind: BillKind = BillKind.Treatment,
    val treatmentCode: String? = null,
    val procedureId: String? = null,
    val billedBeforePaise: Long? = null,
)

/**
 * A visit's bill as the portal starts it (`web/apps/portal/src/pages/patients/v2/bill-lines.ts`, `seedLines`): Consultation,
 * then a line for each treatment charted in this visit, priced from the clinic's price list, then each procedure recorded as
 * done, at its own fee or else the list price. Saving a treatment makes a chart entry or a procedure, never both.
 */
object VisitBill {
    private val NOT_BILLABLE = setOf("sound", "caries", "watch", "fractured")
    private val FINDING_WORDS =
        mapOf(
            "filled" to listOf("filling", "restoration"),
            "crown" to listOf("crown", "cap"),
            "root_canal" to listOf("root canal", "rct", "endodont"),
            "implant" to listOf("implant"),
            "bridge" to listOf("bridge"),
        )
    private val SITTING = Regex("sitting|visit", RegexOption.IGNORE_CASE)

    fun lines(
        visitId: String,
        entries: List<ChartEntry>,
        procedures: List<Procedure>,
        priceList: List<PriceItem>,
    ): List<BillLine> {
        val active = priceList.filter { it.active }
        val consultation =
            active.firstOrNull {
                it.category == "consultation" ||
                    it.name.lowercase().contains("consultation")
            }
        val first = consultation?.let { line(it, "Consultation") } ?: BillLine("Consultation")
        val lines = mutableListOf(first.copy(kind = BillKind.Consultation))
        for (t in treatments(entries, visitId)) {
            val item = priceFor(t, active)
            val name = item?.name ?: t.procedure ?: t.finding.replace('_', ' ')
            val suffix = if (t.finding == "root_canal" && t.sitting != null) " (sitting ${t.sitting})" else ""
            val description = capitalised(name) + suffix
            lines +=
                (
                    item?.let {
                        line(
                            it,
                            description,
                            t.tooth,
                        )
                    } ?: BillLine(description, t.tooth)
                ).copy(treatmentCode = t.code)
        }
        for (done in procedures.filter { it.status == "done" && it.errorReason == null && it.name.isNotBlank() }) {
            val item = byName(done.name, active)
            val description = capitalised(done.name.trim())
            val made =
                when {
                    done.pricePaise != null -> {
                        BillLine(
                            description,
                            done.tooth,
                            done.pricePaise,
                            item?.id,
                            item?.takeIf { it.taxable }?.gstRate ?: 0,
                        )
                    }

                    item != null -> {
                        line(item, description, done.tooth)
                    }

                    else -> {
                        BillLine(description, done.tooth)
                    }
                }
            lines += made.copy(procedureId = done.id)
        }
        return lines
    }

    /** What the lines add up to; lines with no price count as 0. */
    fun total(lines: List<BillLine>): Long = lines.sumOf { it.pricePaise ?: 0L }

    /**
     * The draft bill's lines for the finish: each priced line, its tooth in the description. A fee that isn't what the lines
     * add up to (the doctor typed it) becomes one "Visit fee" line, which the portal takes as it is. Empty when there is no fee.
     */
    fun items(
        lines: List<BillLine>,
        feePaise: Long?,
    ): List<InvoiceLineInput> {
        if (feePaise == null || feePaise <= 0) return emptyList()
        val priced = lines.filter { (it.pricePaise ?: 0L) > 0 }
        if (priced.isEmpty() || total(priced) != feePaise) {
            return listOf(
                InvoiceLineInput(description = VISIT_FEE, quantity = 1, unitPricePaise = feePaise, gstRate = 0),
            )
        }
        return priced.map {
            InvoiceLineInput(
                description = it.tooth?.let { tooth -> "${it.description} ($tooth)" } ?: it.description,
                quantity = 1,
                unitPricePaise = it.pricePaise,
                priceItemId = it.priceItemId,
                gstRate = it.gstRate,
                procedureId = it.procedureId,
                tooth = it.tooth,
                treatmentCode = it.treatmentCode,
            )
        }
    }

    const val VISIT_FEE = "Visit fee"

    private data class Treatment(
        val tooth: Int,
        val finding: String,
        val procedure: String?,
        val sitting: Int?,
        val code: String,
    )

    private fun treatments(
        entries: List<ChartEntry>,
        visitId: String,
    ): List<Treatment> =
        entries
            .asSequence()
            .filter { it.visitId == visitId && it.status == "current" && it.finding !in NOT_BILLABLE }
            .map { Treatment(it.tooth, it.finding, it.procedure?.label, it.sitting, it.procedure?.id ?: it.finding) }
            .filterNot { it.finding == "missing" && it.procedure == null }
            .distinctBy { Triple(it.tooth, it.finding, it.procedure.orEmpty()) }
            .sortedBy { it.tooth }
            .toList()

    private fun priceFor(
        t: Treatment,
        active: List<PriceItem>,
    ): PriceItem? {
        if (t.finding == "root_canal") {
            val canals = active.filter { has(it, FINDING_WORDS.getValue("root_canal")) }
            return canals.firstOrNull { SITTING.containsMatchIn(it.name) } ?: canals.firstOrNull()
        }
        return t.procedure?.takeIf { it.isNotBlank() }?.let { byName(it, active) }
            ?: active.firstOrNull { has(it, FINDING_WORDS[t.finding].orEmpty()) }
    }

    private fun byName(
        label: String,
        active: List<PriceItem>,
    ): PriceItem? {
        val wanted = label.trim().lowercase()
        if (wanted.isEmpty()) return null
        return active.firstOrNull {
            val name = it.name.lowercase()
            name.contains(wanted) || wanted.contains(name)
        }
    }

    private fun has(
        item: PriceItem,
        words: List<String>,
    ): Boolean {
        val text = "${item.name} ${item.code.orEmpty()}".lowercase()
        return words.any { text.contains(it) }
    }

    private fun line(
        item: PriceItem,
        description: String,
        tooth: Int? = null,
    ) = BillLine(description, tooth, item.pricePaise, item.id, if (item.taxable) item.gstRate else 0)

    private fun capitalised(text: String) = text.replaceFirstChar { it.uppercaseChar() }
}

/** The visit's bill from one `GET /visits/{id}` and the price list (read with `billing.read`); null when the visit can't be read. */
internal suspend fun ClinicContext.visitBill(visitId: String): List<BillLine>? {
    // The server's suggestion first (stages, and the balance of a treatment finished today); the phone's own otherwise.
    val suggested = api.billSuggestion(visitId)
    if (suggested is Outcome.Success) return suggested.value.lines.map { it.toBillLine() }
    val detail = (api.visit(visitId) as? Outcome.Success)?.value ?: return null
    val prices =
        if ("billing.read" in permissions) {
            (api.priceItems() as? Outcome.Success)?.value?.items.orEmpty()
        } else {
            emptyList()
        }
    return VisitBill.lines(visitId, detail.chartEntries, detail.procedures, prices)
}

private fun SuggestedLine.toBillLine() =
    BillLine(
        description = description,
        tooth = tooth,
        pricePaise = unitPricePaise,
        priceItemId = priceItemId,
        gstRate = gstRate,
        kind =
            when (kind) {
                "consultation" -> BillKind.Consultation
                "stage" -> BillKind.Stage
                "balance" -> BillKind.Balance
                else -> BillKind.Treatment
            },
        treatmentCode = treatmentCode,
        procedureId = procedureId,
        billedBeforePaise = billedBeforePaise,
    )
