package com.aarogyam.staff.chart

/** The Add treatment form's status switch. */
enum class TreatmentStatus {
    /** Done today: drawn on the chart, and logged as a visit procedure inside a visit. */
    Completed,

    /** To do later: a planned visit procedure; only inside a visit. */
    Planned,

    /** Started, not finished: drawn on the chart as work in progress. */
    InProgress,
}

/** Why Save is not possible yet; the form shows the reason beside the button. */
enum class TreatmentBlock {
    /** Pick a treatment first (Completed and Planned). */
    NoTreatment,

    /** Planned needs an open visit to hang the plan on. */
    NeedsVisit,

    /** This treatment leaves no mark on the chart (scaling, pulpotomy), so it needs a visit. */
    NoChartMark,
}

/**
 * Which chart finding a seeded procedure leaves on the tooth. Procedures with no lasting mark
 * (scaling, pulpotomy) return null and are recorded only as visit procedures.
 */
object ProcedureFindings {
    private val map: Map<String, Finding> =
        mapOf(
            "filling" to Finding.Filled,
            "inlay" to Finding.Filled,
            "onlay" to Finding.Filled,
            "sealant" to Finding.Filled,
            "crown" to Finding.Crown,
            "veneer" to Finding.Crown,
            "core_build_up" to Finding.Crown,
            "root_canal" to Finding.RootCanal,
            "post_core" to Finding.RootCanal,
            "implant" to Finding.Implant,
            "extraction" to Finding.Missing,
            "bridge" to Finding.Bridge,
            "bridge_abutment" to Finding.Bridge,
            "bridge_pontic" to Finding.Bridge,
            // Stages (DentalChart.stages) mark the tooth like their procedure.
            "rct_access_opening" to Finding.RootCanal,
            "rct_working_length" to Finding.RootCanal,
            "rct_bmp" to Finding.RootCanal,
            "rct_dressing" to Finding.RootCanal,
            "rct_obturation" to Finding.RootCanal,
            "post_obturation_restoration" to Finding.RootCanal,
            "post_and_core" to Finding.RootCanal,
            "crown_preparation" to Finding.Crown,
            "crown_impression" to Finding.Crown,
            "crown_trial" to Finding.Crown,
            "crown_cementation" to Finding.Crown,
        )

    /** The finding for [term], or null when it leaves none; a clinic's own term defaults to filled. */
    fun of(term: TermView): Finding? = if (term.own) Finding.Filled else map[term.id]
}

private val COMPLETED_STAGE_IDS = setOf("rct_obturation", "crown_cementation")

private val IN_PROGRESS_STAGE_IDS =
    setOf(
        "rct_access_opening",
        "rct_working_length",
        "rct_bmp",
        "rct_dressing",
        "post_obturation_restoration",
        "post_and_core",
        "crown_preparation",
        "crown_impression",
        "crown_trial",
    )

/**
 * Auto-inferred status when the clinician picks a multi-sitting stage: finishing stages
 * (`rct_obturation`, `crown_cementation`) default to [TreatmentStatus.Completed], earlier stages
 * default to [TreatmentStatus.InProgress], and non-stage procedures leave the chosen status alone.
 */
fun inferredStageStatus(term: TermView?): TreatmentStatus? =
    when (term?.id) {
        in COMPLETED_STAGE_IDS -> TreatmentStatus.Completed
        in IN_PROGRESS_STAGE_IDS -> TreatmentStatus.InProgress
        else -> null
    }

private val PROCEDURE_MATERIALS: Map<String, List<String>> =
    mapOf(
        "filling" to listOf("composite", "glass_ionomer", "amalgam", "compomer", "rmgic"),
        "inlay" to listOf("emax", "composite", "zirconia"),
        "onlay" to listOf("emax", "composite", "zirconia"),
        "sealant" to listOf("composite", "glass_ionomer"),
        "crown" to listOf("zirconia", "pfm", "emax", "layered_zirconia", "metal", "acrylic", "peek"),
        "crown_preparation" to listOf("zirconia", "pfm", "emax", "layered_zirconia", "metal", "acrylic"),
        "crown_impression" to listOf("zirconia", "pfm", "emax", "layered_zirconia", "metal", "acrylic"),
        "crown_trial" to listOf("zirconia", "pfm", "emax", "layered_zirconia", "metal", "acrylic"),
        "crown_cementation" to listOf("zirconia", "pfm", "emax", "layered_zirconia", "metal", "acrylic"),
        "bridge" to listOf("zirconia", "pfm", "emax", "layered_zirconia", "metal"),
        "bridge_abutment" to listOf("zirconia", "pfm", "emax", "layered_zirconia", "metal"),
        "bridge_pontic" to listOf("zirconia", "pfm", "emax", "layered_zirconia", "metal"),
        "veneer" to listOf("emax", "composite", "zirconia"),
        "root_canal" to listOf("gutta_percha", "mta", "biodentine", "bioceramic"),
        "rct_obturation" to listOf("gutta_percha", "mta", "biodentine", "bioceramic"),
        "rct_dressing" to listOf("mta", "biodentine", "glass_ionomer"),
        "post_core" to listOf("composite", "glass_ionomer", "metal", "zirconia"),
        "post_and_core" to listOf("composite", "glass_ionomer", "metal", "zirconia"),
        "core_build_up" to listOf("composite", "glass_ionomer"),
        "implant" to listOf("titanium", "zirconia"),
    )

/**
 * The materials most relevant for [procedureId] (in clinical order), falling back to [allMaterials]
 * when no specific list applies or none of the preferred materials are present in the clinic's terms.
 */
fun materialsFor(
    procedureId: String?,
    allMaterials: List<TermView>,
): List<TermView> {
    val wanted = procedureId?.let { PROCEDURE_MATERIALS[it] } ?: return allMaterials
    val byId = allMaterials.associateBy { it.id }
    val matched = wanted.mapNotNull { byId[it] }
    return matched.ifEmpty { allMaterials }
}

/** What saving the form does: the chart finding (if any) and whether a visit procedure is logged. */
data class TreatmentPlan(
    val finding: Finding?,
    val procedureStatus: String?,
    /** The chart entry is posted as started, not finished. */
    val inProgress: Boolean = false,
)

/**
 * Decides what Save does for [status] with [treatment] picked, inside a visit or not. Returns the
 * plan, or the reason it cannot be saved.
 */
fun planTreatment(
    status: TreatmentStatus,
    treatment: TermView?,
    inVisit: Boolean,
): TreatmentCheck =
    when (status) {
        TreatmentStatus.InProgress -> {
            val finding = treatment?.let { ProcedureFindings.of(it) }
            when {
                treatment == null -> TreatmentCheck.Blocked(TreatmentBlock.NoTreatment)
                finding == null -> TreatmentCheck.Blocked(TreatmentBlock.NoChartMark)
                else -> TreatmentCheck.Ok(TreatmentPlan(finding, null, inProgress = true))
            }
        }

        TreatmentStatus.Planned -> {
            when {
                treatment == null -> TreatmentCheck.Blocked(TreatmentBlock.NoTreatment)
                !inVisit -> TreatmentCheck.Blocked(TreatmentBlock.NeedsVisit)
                else -> TreatmentCheck.Ok(TreatmentPlan(null, "planned"))
            }
        }

        TreatmentStatus.Completed -> {
            val finding = treatment?.let { ProcedureFindings.of(it) }
            when {
                treatment == null -> TreatmentCheck.Blocked(TreatmentBlock.NoTreatment)
                finding == null && !inVisit -> TreatmentCheck.Blocked(TreatmentBlock.NoChartMark)
                else -> TreatmentCheck.Ok(TreatmentPlan(finding, if (inVisit) "done" else null))
            }
        }
    }

/** A plan, or the reason there is none. */
sealed interface TreatmentCheck {
    data class Ok(
        val plan: TreatmentPlan,
    ) : TreatmentCheck

    data class Blocked(
        val reason: TreatmentBlock,
    ) : TreatmentCheck
}
