package com.aarogyam.staff.chart

import com.aarogyam.staff.ScreenError
import com.aarogyam.staff.api.addProcedure
import com.aarogyam.staff.api.model.Code
import com.aarogyam.staff.api.model.NewProcedure
import com.aarogyam.staff.clinic.ClinicContext
import com.aarogyam.staff.device.Dictation
import com.aarogyam.staff.device.DictationLanguage
import com.aarogyam.staff.outbox.Queued
import com.aarogyam.staff.outbox.WriteQueue
import com.aarogyam.staff.outbox.shouldQueue
import com.sakalya.mobile.core.IdempotencyKey
import com.sakalya.mobile.core.Logger
import com.sakalya.mobile.core.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** The Add treatment form for the picked tooth (or group), as in the founder's design. */
data class TreatmentFormState(
    val status: TreatmentStatus = TreatmentStatus.Completed,
    val treatment: TermView? = null,
    val surfaces: Set<Surface> = emptySet(),
    val material: TermView? = null,
    val note: String = "",
    /** The work was done by another dentist: it marks the chart only, with no visit procedure. */
    val elsewhere: Boolean = false,
    /** The history entry being corrected, when the form was opened with Edit. */
    val editing: HistoryEntryView? = null,
    val saving: Boolean = false,
    val error: ScreenError? = null,
    /** Set when the last save went through; the sheet closes. */
    val saved: Boolean = false,
    /** The procedure is saved on this phone and not yet on the server ("Saved, will send"). */
    val pendingSync: Boolean = false,
    /** What Save would do, or why it cannot. */
    val check: TreatmentCheck = TreatmentCheck.Blocked(TreatmentBlock.NoTreatment),
) {
    /** "Done elsewhere" is offered for finished work only: a completed treatment that leaves a lasting mark. */
    val canElsewhere: Boolean
        get() =
            status == TreatmentStatus.Completed &&
                (check as? TreatmentCheck.Ok)?.plan?.finding in ELSEWHERE_FINDINGS
}

/**
 * The tooth sheet's Add treatment form. A completed treatment draws its finding through [chart]
 * (which shows it at once and takes it back if refused); inside [visitId] it is also logged as a
 * visit procedure, and Planned is only that. Watch records a watch finding.
 */
class ToothSheetStateHolder(
    private val clinic: ClinicContext,
    private val chart: ChartStateHolder,
    private val visitId: String?,
    private val scope: CoroutineScope,
    private val log: Logger = Logger("aarogyam.toothsheet"),
    /** Saves a procedure for later when offline; null keeps it online-only. */
    private val writes: WriteQueue? = null,
    /** The speech recogniser for the tooth note. */
    private val dictation: Dictation = Dictation.None,
) {
    private val mutableForm = MutableStateFlow(TreatmentFormState().checked())
    val form: StateFlow<TreatmentFormState> = mutableForm.asStateFlow()
    private val editor = ToothHealthEditor(clinic, chart, scope, log, dictation)

    /** The tooth's health being saved, and its note being typed or dictated ([ToothHealthEditor]). */
    val health: StateFlow<HealthSaveState> = editor.state
    private val details = ToothDetailEditor(clinic, chart, scope, log)
    private val treatments = ToothTreatments(clinic, chart, scope, log)
    private val notes = ToothNotes(clinic, chart, scope, log)

    /** The tooth's planned and done treatments, with the one being marked done ([ToothTreatments]). */
    val treatmentRows: StateFlow<ToothTreatmentsState> = treatments.state

    fun loadTreatments(tooth: Int) = treatments.open(tooth)

    /** A planned treatment's status chip was tapped: it is done. */
    fun completeTreatment(id: String) = treatments.complete(id)

    /** A detail chip being saved, or the last one refused ([ToothDetailEditor]). */
    val detail: StateFlow<DetailSaveState> = details.state
    private val queuedIds = mutableSetOf<String>()

    init {
        writes?.let { w ->
            scope.launch {
                w.runner.ids.collect { ids ->
                    val waiting = queuedIds.any { it in ids }
                    mutableForm.update { if (it.pendingSync == waiting) it else it.copy(pendingSync = waiting) }
                }
            }
        }
    }

    fun setStatus(status: TreatmentStatus) = edit { it.copy(status = status) }

    fun chooseTreatment(term: TermView?) =
        edit {
            it.copy(
                treatment = term,
                status = inferredStageStatus(term) ?: it.status,
            )
        }

    fun toggleSurface(surface: Surface) =
        edit {
            it.copy(
                surfaces =
                    if (surface in
                        it.surfaces
                    ) {
                        it.surfaces - surface
                    } else {
                        it.surfaces + surface
                    },
            )
        }

    fun chooseMaterial(term: TermView?) = edit { it.copy(material = term) }

    fun setNote(text: String) = edit { it.copy(note = text.take(MAX_NOTE)) }

    fun setElsewhere(on: Boolean) = edit { it.copy(elsewhere = on) }

    /**
     * Opens the form on [entry] to correct it. The same surface supersedes it as usual; another
     * surface names it in `supersedes_id`, so the old mark goes and the new one replaces it.
     */
    fun startEdit(
        entry: HistoryEntryView,
        terms: List<TermView>,
    ) = edit {
        TreatmentFormState(
            status = if (entry.inProgress) TreatmentStatus.InProgress else TreatmentStatus.Completed,
            treatment = terms.firstOrNull { t -> t.kind == TermKind.Procedure && t.label == entry.procedure },
            surfaces = setOfNotNull(entry.surface),
            material = terms.firstOrNull { t -> t.kind == TermKind.Material && t.label == entry.material },
            note = entry.note.orEmpty(),
            editing = entry,
        )
    }

    /**
     * A chart-entry row's status chip: [inProgress] true is "In progress", false is "Done". The same
     * entry is posted again with the flag flipped, naming the old one in `supersedes_id`.
     */
    fun setEntryProgress(
        entry: HistoryEntryView,
        terms: List<TermView>,
        inProgress: Boolean,
    ) {
        if (entry.status != EntryStatus.Current || entry.inProgress == inProgress) return
        val visit = visitId.takeIf { !entry.elsewhere }
        chart.record(
            entry.finding,
            listOfNotNull(entry.surface),
            terms.firstOrNull { t -> t.kind == TermKind.Procedure && t.label == entry.procedure },
            terms.firstOrNull { t -> t.kind == TermKind.Material && t.label == entry.material },
            entry.note,
            entry.id,
            entry.elsewhere,
            inProgress,
            visit,
        )
    }

    fun reset() = mutableForm.update { TreatmentFormState(pendingSync = it.pendingSync).checked() }

    fun save(tooth: Int) = saveAll(listOf(tooth))

    /**
     * Saves the form: the finding on [teeth] (through the chart), and in a visit one procedure for
     * each of [teeth]. Awaits the chart write before marking [TreatmentFormState.saved] so a wrap-up
     * immediately afterwards never races the bill suggestion.
     */
    fun saveAll(teeth: List<Int>) {
        if (teeth.isEmpty()) return
        val f = mutableForm.value
        val plan = (f.check as? TreatmentCheck.Ok)?.plan ?: return
        if (f.saving) return
        val surfaces = f.surfaces.sortedBy { it.ordinal }
        val moved =
            f.editing?.takeIf { e ->
                (e.surface != null && f.surfaces != setOf(e.surface)) ||
                    (e.surface == null && f.surfaces.isNotEmpty())
            }
        val elsewhere = f.elsewhere && f.canElsewhere
        val status = plan.procedureStatus
        val visit = visitId
        val chartVisit = visit.takeIf { !elsewhere && f.treatment != null }
        val pendingChart =
            plan.finding?.let {
                chart.beginRecord(
                    finding = it,
                    surfaces = surfaces,
                    procedure = f.treatment,
                    material = f.material,
                    note = f.note,
                    supersedes = moved?.id,
                    elsewhere = elsewhere,
                    inProgress = plan.inProgress,
                    explicitTeeth = teeth,
                )
            }
        if (elsewhere) {
            // Another dentist's work is history on the chart, not something done in this visit.
            if (pendingChart != null) scope.launch { chart.finishRecord(pendingChart, null) }
            mutableForm.update { it.copy(saved = true) }
            return
        }
        mutableForm.update { it.copy(saving = true, error = null) }
        scope.launch {
            if (pendingChart != null) {
                val ok = chart.finishRecord(pendingChart, chartVisit)
                if (!ok && (status == null || visit == null || f.treatment == null)) {
                    val err = (chart.state.value as? ChartState.Loaded)?.recordError ?: ScreenError.Unknown
                    mutableForm.update { it.copy(saving = false, error = err) }
                    return@launch
                }
            }
            if (status == null || visit == null || f.treatment == null) {
                mutableForm.update { it.copy(saving = false, saved = true) }
                return@launch
            }
            for (tooth in teeth) {
                val body =
                    NewProcedure(
                        name = f.treatment.label,
                        // The treatment's id, the same as on the chart mark, so the bill prices it by code
                        // and counts the mark and the procedure once.
                        code = Code(code = f.treatment.id, system = CUSTOM_CODE),
                        tooth = tooth.toLong(),
                        surfaces = surfaces.map { it.name }.ifEmpty { null },
                        note = f.note.trim().ifEmpty { null },
                        status = status,
                        clientId = IdempotencyKey.generate().toString(),
                    )
                if (!sendProcedure(visit, body)) return@launch
            }
            mutableForm.update { if (it.saving) it.copy(saving = false, saved = true) else it }
        }
    }

    /** Sends one procedure (queued on the phone when offline); false when it was refused and the form shows why. */
    private suspend fun sendProcedure(
        visit: String,
        body: NewProcedure,
    ): Boolean {
        if (writes != null && !writes.online) return queueOne(writes, body, visit)
        return when (val answer = clinic.api.addProcedure(visit, body)) {
            is Outcome.Success -> {
                log.info("visit.procedure_added") { id("visit", visit) }
                true
            }

            is Outcome.Failure -> {
                if (writes != null && answer.error.shouldQueue()) return queueOne(writes, body, visit)
                log.warn("visit.procedure_failed") {
                    id("visit", visit)
                    code("error", answer.error.code.value)
                }
                mutableForm.update { it.copy(saving = false, error = ScreenError.of(answer.error)) }
                false
            }
        }
    }

    fun setHealth(
        tooth: Int,
        level: HealthLevel,
        months: Int? = null,
        note: String? = null,
    ) = editor.set(tooth, level, months, note)

    /** The same health level on every tooth of a "Select several" group. */
    fun setHealthAll(
        teeth: List<Int>,
        level: HealthLevel,
        months: Int? = null,
    ) = editor.setAll(teeth, level, months)

    fun clearHealth(tooth: Int) = editor.clear(tooth)

    fun dismissHealthError() = editor.dismissError()

    /** The sheet opened on [tooth]: an empty note box, and the tooth's past notes. */
    fun openTooth(tooth: Int) {
        editor.open()
        notes.open(tooth)
    }

    /** The tooth's past notes, newest first, and the last save that failed ([ToothNotes]). */
    val toothNotes: StateFlow<ToothNotesState> = notes.state

    fun editHealthNote(text: String) = editor.editNote(text)

    /** The sheet closed: the note written is saved as a tooth note, once; empty is skipped. */
    fun saveNote(tooth: Int) {
        val text = editor.takeNote()
        notes.save(tooth, text)
    }

    /** Add treatment: the note moves into the form, to be saved with the treatment. */
    fun beginTreatment() {
        reset()
        setNote(editor.takeNote())
    }

    /** Back from Add treatment: the note returns to the tooth note box. */
    fun endTreatment() {
        if (mutableForm.value.editing == null) editor.editNote(mutableForm.value.note)
        reset()
    }

    fun dictateHealthNote(language: DictationLanguage) = editor.dictate(language)

    fun stopHealthDictation() = editor.stopDictation()

    /** Decay depth on the tooth's current decay marks (one chart save). */
    fun setCariesDepth(
        tooth: Int,
        depth: CariesDepth,
    ) = chart.recordCariesDepth(tooth, depth)

    /** Infection or abscess; null clears it. */
    fun setInfection(
        tooth: Int,
        infection: RootInfection?,
    ) = details.setInfection(tooth, infection)

    fun setBleeding(
        tooth: Int,
        on: Boolean,
    ) = details.setBleeding(tooth, on)

    /** The deepest pocket in mm (the "7+" chip is 7); null clears it. */
    fun setPocket(
        tooth: Int,
        mm: Int?,
    ) = details.setPocket(tooth, mm)

    /** Mobility grade 1 to 3; null clears it. */
    fun setMobility(
        tooth: Int,
        grade: Int?,
    ) = details.setMobility(tooth, grade)

    /** "Infection resolved" after the tooth was treated. */
    fun resolveInfection(tooth: Int) = details.resolveInfection(tooth)

    /** A wisdom tooth's eruption. */
    fun setEruption(
        tooth: Int,
        eruption: Eruption,
    ) = details.setEruption(tooth, eruption)

    /** The angle of a wisdom tooth that is not fully through. */
    fun setAngulation(
        tooth: Int,
        angulation: Angulation,
    ) = details.setAngulation(tooth, angulation)

    fun dismissDetailError() = details.dismissError()

    /** Saves the procedure on the phone; the sheet closes and shows it as waiting to send. */
    private fun queueOne(
        w: WriteQueue,
        body: NewProcedure,
        visit: String,
    ): Boolean =
        when (val queued = w.procedure(clinic.slug, visit, body)) {
            is Queued.Saved -> {
                queuedIds += queued.id
                mutableForm.update { it.copy(pendingSync = true) }
                true
            }

            is Queued.Refused -> {
                log.warn("visit.procedure_not_saved") { code("why", queued.why.name) }
                mutableForm.update { it.copy(saving = false, error = ScreenError.Unknown) }
                false
            }
        }

    private fun edit(change: (TreatmentFormState) -> TreatmentFormState) =
        mutableForm.update { change(it).copy(saved = false, error = null).checked() }

    private fun TreatmentFormState.checked(): TreatmentFormState =
        copy(
            check =
                planTreatment(
                    status,
                    treatment,
                    visitId != null,
                ),
        )

    private companion object {
        const val MAX_NOTE = 1000

        /** The code system for a treatment's own id (`Code.system`). */
        const val CUSTOM_CODE = "custom"
    }
}
