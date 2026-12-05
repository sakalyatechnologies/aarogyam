package com.aarogyam.staff.android.ui.patient

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.message
import com.aarogyam.staff.chart.ChartState
import com.aarogyam.staff.chart.ChartStateHolder
import com.aarogyam.staff.chart.ProcedureFindings
import com.aarogyam.staff.chart.Surface
import com.aarogyam.staff.chart.TermKind
import com.aarogyam.staff.chart.TermView
import com.aarogyam.staff.chart.ToothSheetStateHolder
import com.aarogyam.staff.chart.ToothView
import com.aarogyam.staff.chart.TreatmentBlock
import com.aarogyam.staff.chart.TreatmentCheck
import com.aarogyam.staff.chart.TreatmentFormState
import com.aarogyam.staff.chart.TreatmentStatus
import com.aarogyam.staff.chart.matchTerms
import com.aarogyam.staff.chart.materialsFor
import com.aarogyam.staff.chart.stageIds
import com.aarogyam.staff.chart.stagesFor
import com.sakalya.mobile.designcompose.SkChoiceChip
import com.sakalya.mobile.designcompose.SkChoiceChips
import com.sakalya.mobile.designcompose.SkField
import com.sakalya.mobile.designcompose.SkPillButton
import com.sakalya.mobile.designcompose.SkPillVariant
import com.sakalya.mobile.designcompose.SkSegmented
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.color

private val STATUS_ORDER = listOf(TreatmentStatus.Planned, TreatmentStatus.InProgress, TreatmentStatus.Completed)

@Composable
private fun TreatmentStatus.title(): String =
    stringResource(
        when (this) {
            TreatmentStatus.Completed -> R.string.pv_status_completed
            TreatmentStatus.Planned -> R.string.pv_status_planned
            TreatmentStatus.InProgress -> R.string.pv_status_in_progress
        },
    )

@Composable
private fun TreatmentBlock.message(): String =
    stringResource(
        when (this) {
            TreatmentBlock.NoTreatment -> R.string.pv_block_no_treatment
            TreatmentBlock.NeedsVisit -> R.string.pv_block_needs_visit
            TreatmentBlock.NoChartMark -> R.string.pv_block_no_chart_mark
        },
    )

@Composable
private fun TermView.text(): String = if (own) stringResource(R.string.pv_form_own, label) else label

/** The one-letter surface chips of the mockup. */
private fun Surface.letter(): String = name

/**
 * The Add treatment form: treatment chips, surfaces, a material dropdown (with "Add new"), the
 * Completed, Planned or Watch status, a note and Save. Why Save cannot be pressed shows beside it.
 */
@Composable
internal fun AddTreatmentForm(
    holder: ChartStateHolder,
    chart: ChartState.Loaded,
    sheet: ToothSheetStateHolder,
    form: TreatmentFormState,
    tooth: ToothView,
    onBack: () -> Unit,
) {
    val p = SkTheme.palette
    var newMaterial by remember { mutableStateOf("") }
    var addingMaterial by remember { mutableStateOf(false) }
    // Stage procedures (root canal and crown steps) show under their procedure, not in the main list.
    val procedures =
        remember(chart.terms, chart.stages) {
            matchTerms(chart.terms, TermKind.Procedure, "").filter { it.id !in chart.stageIds }
        }
    val stageChoice = chart.stagesFor(form.treatment)
    val materials = remember(chart.terms) { matchTerms(chart.terms, TermKind.Material, "") }
    val quickMaterials =
        remember(form.treatment?.id, materials) {
            materialsFor(form.treatment?.id, materials).take(4)
        }
    val wholeTooth = form.treatment?.let { ProcedureFindings.of(it)?.wholeTooth } ?: false
    val added = chart.addedTerm
    LaunchedEffect(added?.id) {
        if (added != null) {
            if (added.kind == TermKind.Material) sheet.chooseMaterial(added) else sheet.chooseTreatment(added)
            holder.consumeAddedTerm()
            addingMaterial = false
            newMaterial = ""
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val back = stringResource(R.string.pv_form_back)
        Row(
            Modifier
                .defaultMinSize(
                    minHeight = 44.dp,
                ).clickable(role = Role.Button, onClickLabel = back, onClick = onBack),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            V7Icon("back", p.primary.color, 16.dp)
            Text(
                stringResource(if (form.editing == null) R.string.pv_form_title else R.string.pv_form_edit),
                style = v7(14f, FontWeight.ExtraBold),
                color = p.onSurface.color,
            )
        }
        SkField(stringResource(R.string.pv_form_note), form.note, sheet::setNote)
        V7Label(stringResource(R.string.pv_form_treatment))
        val texts = procedures.associateWith { it.text() }
        val shownTreatment = stageChoice?.parent ?: form.treatment
        SkChoiceChips(
            options = procedures,
            selected = setOfNotNull(shownTreatment),
            onToggle = { sheet.chooseTreatment(if (it == shownTreatment) null else it) },
            label = { texts.getValue(it) },
        )
        stageChoice?.let { choice ->
            V7Label(stringResource(R.string.pv_form_stage))
            val stageTexts = choice.stages.associateWith { it.text() }
            SkChoiceChips(
                options = choice.stages,
                selected = setOfNotNull(form.treatment.takeIf { it in choice.stages }),
                // The stage is recorded in the procedure's place; tapping it again goes back to the procedure.
                onToggle = { sheet.chooseTreatment(if (it == form.treatment) choice.parent else it) },
                label = { stageTexts.getValue(it) },
            )
        }
        V7Label(stringResource(R.string.pv_form_status))
        val statusTexts = STATUS_ORDER.associateWith { it.title() }
        SkChoiceChips(
            options = STATUS_ORDER,
            selected = setOf(form.status),
            onToggle = { sheet.setStatus(it) },
            label = { statusTexts.getValue(it) },
        )
        if (!wholeTooth) {
            V7Label(stringResource(R.string.pv_form_surfaces))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Surface.entries.forEach { surface ->
                    SkChoiceChip(
                        surface.letter(),
                        surface in form.surfaces,
                        { sheet.toggleSurface(surface) },
                        single = false,
                    )
                }
            }
        } else {
            V7Muted(stringResource(R.string.pv_form_whole))
        }
        V7Label(stringResource(R.string.pv_form_material))
        if (quickMaterials.isNotEmpty()) {
            val matTexts = quickMaterials.associateWith { it.text() }
            SkChoiceChips(
                options = quickMaterials,
                selected = setOfNotNull(form.material.takeIf { it in quickMaterials }),
                onToggle = { sheet.chooseMaterial(if (it == form.material) null else it) },
                label = { matTexts.getValue(it) },
            )
        }
        MaterialMenu(form.material, materials, sheet) { addingMaterial = true }
        if (addingMaterial) {
            AddMaterial(chart, newMaterial, { newMaterial = it }, holder) {
                addingMaterial = false
                newMaterial = ""
                holder.consumeAddedTerm()
            }
        }
        if (form.canElsewhere) {
            MoreDetails {
                SkChoiceChip(
                    stringResource(R.string.pv_tooth_elsewhere),
                    form.elsewhere,
                    { sheet.setElsewhere(!form.elsewhere) },
                    single = false,
                )
                if (form.elsewhere) V7Muted(stringResource(R.string.pv_tooth_elsewhere_hint))
            }
        }
        Footer(chart, sheet, form, tooth)
    }
}

/** A field-shaped menu: the chosen material, "None", the clinic's list, and "Add new". */
@Composable
private fun MaterialMenu(
    chosen: TermView?,
    materials: List<TermView>,
    sheet: ToothSheetStateHolder,
    onAdd: () -> Unit,
) {
    val p = SkTheme.palette
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 46.dp)
                .background(p.surface3.color, RoundedCornerShape(14.dp))
                .clickable(role = Role.DropdownList) { open = true }
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                chosen?.label ?: stringResource(R.string.pv_form_choose),
                style = v7(15f),
                color = (if (chosen == null) p.onSurfaceVariant else p.onSurface).color,
                modifier = Modifier.weight(1f),
            )
            V7Icon("chev", p.onSurfaceVariant.color, 16.dp)
        }
        DropdownMenu(open, { open = false }) {
            DropdownMenuItem({ Text(stringResource(R.string.pv_form_none)) }, {
                sheet.chooseMaterial(null)
                open = false
            })
            materials.forEach { term ->
                DropdownMenuItem({ Text(term.text()) }, {
                    sheet.chooseMaterial(term)
                    open = false
                })
            }
            DropdownMenuItem({ Text(stringResource(R.string.pv_form_add_new)) }, {
                onAdd()
                open = false
            })
        }
    }
}

@Composable
private fun AddMaterial(
    chart: ChartState.Loaded,
    text: String,
    onText: (String) -> Unit,
    holder: ChartStateHolder,
    onCancel: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SkField(stringResource(R.string.pv_form_new_material), text, onText)
        chart.termError?.let {
            Text(
                stringResource(R.string.pv_form_term_failed, stringResource(it.message())),
                style = v7(12.5f),
                color = SkTheme.palette.error.color,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SkPillButton(
                stringResource(R.string.pv_form_add),
                { holder.addTerm(TermKind.Material, text) },
                variant = SkPillVariant.Tonal,
                loading = chart.addingTerm,
                enabled = text.isNotBlank(),
            )
            SkPillButton(stringResource(R.string.p9_cancel), onCancel, variant = SkPillVariant.Ghost)
        }
    }
}

@Composable
private fun Footer(
    chart: ChartState.Loaded,
    sheet: ToothSheetStateHolder,
    form: TreatmentFormState,
    tooth: ToothView,
) {
    val p = SkTheme.palette
    (form.check as? TreatmentCheck.Blocked)?.let { blocked ->
        Row(
            Modifier.fillMaxWidth().background(p.tertiaryContainer.color, RoundedCornerShape(14.dp)).padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            V7Icon("spark", p.onTertiaryContainer.color, 16.dp)
            Text(blocked.reason.message(), style = v7(12.5f, FontWeight.SemiBold), color = p.onTertiaryContainer.color)
        }
    }
    form.error?.let {
        Text(
            stringResource(it.message()),
            style = v7(12.5f, FontWeight.SemiBold),
            color = p.error.color,
        )
    }
    SkPillButton(
        stringResource(R.string.pv_form_save),
        { sheet.saveAll(chart.group.takeIf { chart.several && it.size > 1 } ?: listOf(tooth.number)) },
        modifier = Modifier.padding(top = 4.dp),
        wide = true,
        loading = form.saving,
        enabled = form.check is TreatmentCheck.Ok && !chart.saving,
    )
}
