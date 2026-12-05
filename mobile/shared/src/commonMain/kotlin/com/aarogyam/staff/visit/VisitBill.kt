package com.aarogyam.staff.visit

import com.aarogyam.staff.api.billSuggestion
import com.aarogyam.staff.api.model.ChartEntry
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
    val quantity: Int = 1,
    /** The price list's price, shown as "from price list" while [pricePaise] still equals it. */
    val listPricePaise: Long? = null,
)

/**
 * A visit's bill as the portal starts it (`web/apps/portal/src/pages/patients/v2/bill-lines.ts`, `seedLines`): Consultation,
 * then a line for each treatment charted in this visit, priced from the clinic's price list, then each procedure recorded as
 * done, at its own fee or else the list price. Saving a treatment makes a chart entry or a procedure, never both.
 */
object VisitBill {
    private val NOT_BILLABLE = setOf("sound", "caries", "watch", "fractured")
    private val STAGE_CODES =
        setOf(
            "rct_access_opening",
            "rct_working_length",
            "rct_bmp",
            "rct_dressing",
            "rct_obturation",
            "post_obturation_restoration",
            "post_and_core",
            "crown_preparation",
            "crown_impression",
            "crown_trial",
            "crown_cementation",
        )
    private val FINDING_WORDS =
        mapOf(
            "filled" to listOf("filling", "restoration"),
            "filling" to listOf("filling", "restoration"),
            "crown" to listOf("crown", "cap"),
            "root_canal" to listOf("root canal", "rct", "endodont"),
            "implant" to listOf("implant"),
            "bridge" to listOf("bridge"),
            "extraction" to listOf("extraction"),
            "veneer" to listOf("veneer"),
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
        val chartedKeys = mutableListOf<Triple<Int, String, String>>()
        for (t in treatments(entries, visitId)) {
            val item = priceFor(t, active)
            val name = item?.name ?: t.procedure ?: t.finding.replace('_', ' ')
            val suffix = if (t.finding == "root_canal" && t.sitting != null) " (sitting ${t.sitting})" else ""
            val description = capitalised(name) + suffix
            val isStage = t.code in STAGE_CODES
            val base =
                item?.let {
                    line(it, description, t.tooth)
                } ?: BillLine(description, t.tooth)
            val built =
                base.copy(
                    kind = if (isStage) BillKind.Stage else BillKind.Treatment,
                    treatmentCode = t.code,
                    // Unstaged in-progress work has no automatic price (clinician enters what was done).
                    pricePaise = if (t.inProgress && !isStage) null else base.pricePaise,
                )
            lines += built
            chartedKeys += Triple(t.tooth, t.code.lowercase(), (t.procedure ?: name).trim().lowercase())
        }
        for (done in procedures.filter { it.status == "done" && it.errorReason == null && it.name.isNotBlank() }) {
            val doneCode =
                done.code
                    ?.code
                    ?.trim()
                    ?.lowercase()
            val doneName = done.name.trim().lowercase()
            val matchIndex =
                done.tooth?.let { tooth ->
                    chartedKeys.indexOfFirst { (t, code, label) ->
                        t == tooth && ((doneCode != null && code == doneCode) || label == doneName)
                    }
                } ?: -1
            if (matchIndex >= 0) {
                // Already represented by a chart mark in this visit: attach procedureId and recorded price, no duplicate.
                val lineIdx = matchIndex + 1
                val existing = lines[lineIdx]
                lines[lineIdx] =
                    existing.copy(
                        procedureId = existing.procedureId ?: done.id,
                        pricePaise = done.pricePaise ?: existing.pricePaise,
                    )
                continue
            }
            val item = priceForProcedure(doneCode, done.name, active)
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
            lines += made.copy(procedureId = done.id, treatmentCode = doneCode)
        }
        return lines
    }

    private data class Treatment(
        val tooth: Int,
        val finding: String,
        val procedure: String?,
        val sitting: Int?,
        val code: String,
        val inProgress: Boolean,
    )

    private fun treatments(
        entries: List<ChartEntry>,
        visitId: String,
    ): List<Treatment> =
        entries
            .asSequence()
            .filter {
                it.visitId == visitId &&
                    it.status == "current" &&
                    it.elsewhere != true &&
                    it.finding !in NOT_BILLABLE
            }.map {
                Treatment(
                    tooth = it.tooth,
                    finding = it.finding,
                    procedure = it.procedure?.label,
                    sitting = it.sitting,
                    code = it.procedure?.id ?: it.finding,
                    inProgress = it.inProgress == true,
                )
            }
            // A mark with no treatment picked is work found from before, not today's (the server's rule too).
            .filter { it.procedure != null }
            .distinctBy { Triple(it.tooth, it.finding, it.procedure.orEmpty()) }
            .sortedBy { it.tooth }
            .toList()

    private fun priceFor(
        t: Treatment,
        active: List<PriceItem>,
    ): PriceItem? {
        active.firstOrNull { it.treatmentCode == t.code }?.let { return it }
        active.firstOrNull { it.code == t.code }?.let { return it }
        val unmappedOrSame = active.filter { it.treatmentCode == null || it.treatmentCode == t.code }
        if (t.finding == "root_canal" && t.code !in STAGE_CODES) {
            val nonStage = unmappedOrSame.filter { (it.treatmentCode ?: it.code) !in STAGE_CODES }
            val canals = nonStage.filter { has(it, FINDING_WORDS.getValue("root_canal")) }
            return canals.firstOrNull { SITTING.containsMatchIn(it.name) } ?: canals.firstOrNull()
        }
        t.procedure
            ?.takeIf { it.isNotBlank() }
            ?.let { byName(it, unmappedOrSame) }
            ?.let { return it }
        val words = FINDING_WORDS[t.code] ?: FINDING_WORDS[t.finding].orEmpty()
        if (words.isEmpty()) return null
        return unmappedOrSame
            .filter { (it.treatmentCode ?: it.code) !in STAGE_CODES }
            .firstOrNull { has(it, words) }
    }

    private fun priceForProcedure(
        code: String?,
        name: String,
        active: List<PriceItem>,
    ): PriceItem? {
        if (code != null) {
            active.firstOrNull { it.treatmentCode == code }?.let { return it }
            active.firstOrNull { it.code == code }?.let { return it }
        }
        val unmappedOrSame = active.filter { it.treatmentCode == null || it.treatmentCode == code }
        return byName(name, unmappedOrSame)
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
    ) = BillLine(
        description,
        tooth,
        item.pricePaise,
        item.id,
        if (item.taxable) item.gstRate else 0,
        listPricePaise = item.pricePaise,
    )

    /** The price list as lines to add, in the list's order. */
    fun choices(priceList: List<PriceItem>): List<BillLine> = priceList.filter { it.active }.map { line(it, it.name) }

    private fun capitalised(text: String) = text.replaceFirstChar { it.uppercaseChar() }
}

/**
 * The visit's bill and the price list to add from: the server's suggestion (stages, and the balance of a treatment
 * finished today), else the phone's own from one `GET /visits/{id}`. The price list is read with `billing.read`.
 */
internal suspend fun ClinicContext.visitBill(visitId: String): Pair<List<BillLine>, List<BillLine>>? {
    val prices =
        if ("billing.read" in permissions) {
            (api.priceItems() as? Outcome.Success)?.value?.items.orEmpty()
        } else {
            emptyList()
        }
    val suggested = api.billSuggestion(visitId)
    if (suggested is Outcome.Success) return suggested.value.lines.map { it.toBillLine() } to VisitBill.choices(prices)
    val detail = (api.visit(visitId) as? Outcome.Success)?.value ?: return null
    return VisitBill.lines(visitId, detail.chartEntries, detail.procedures, prices) to VisitBill.choices(prices)
}

/** The bill editor for one visit; [visitId] is read when the bill is loaded. */
internal fun ClinicContext.billEditor(visitId: () -> String?): BillEditor =
    BillEditor { visitId()?.let { visitBill(it) } }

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
        quantity = quantity.coerceAtLeast(1),
        listPricePaise = listPricePaise,
    )
