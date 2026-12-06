package com.aarogyam.staff.visit

import com.aarogyam.staff.ScreenError
import com.aarogyam.staff.api.createNote
import com.aarogyam.staff.api.editNote
import com.aarogyam.staff.api.finishVisit
import com.aarogyam.staff.api.model.InvoiceLineInput
import com.aarogyam.staff.api.model.NewNote
import com.aarogyam.staff.api.model.NewVisit
import com.aarogyam.staff.api.model.Note
import com.aarogyam.staff.api.model.NoteContent
import com.aarogyam.staff.api.model.Visit
import com.aarogyam.staff.api.queue
import com.aarogyam.staff.api.signNote
import com.aarogyam.staff.api.startVisit
import com.aarogyam.staff.api.startVisitFromQueue
import com.aarogyam.staff.api.visit
import com.aarogyam.staff.clinic.ClinicContext
import com.aarogyam.staff.device.Dictation
import com.aarogyam.staff.device.DictationEvent
import com.aarogyam.staff.device.DictationLanguage
import com.aarogyam.staff.outbox.Queued
import com.aarogyam.staff.outbox.WriteQueue
import com.aarogyam.staff.outbox.shouldQueue
import com.aarogyam.staff.today.parseInstant
import com.sakalya.mobile.core.ApiError
import com.sakalya.mobile.core.IdempotencyKey
import com.sakalya.mobile.core.Logger
import com.sakalya.mobile.core.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.time.Instant

/**
 * Start treatment and the Visit screen. Starts from the queue token when there is one
 * (`/queue/{id}/start-visit`), otherwise `POST /patients/{id}/visits`. Bullets become one SOAP
 * note: created once with a client id, then saved [SAVE_DELAY_MS] after the last change with its
 * row version, signed, and the visit closed.
 */
class VisitStateHolder(
    private val clinic: ClinicContext,
    private val patientId: String,
    private val tokenId: String?,
    private val appointmentId: String?,
    private val dictation: Dictation,
    private val scope: CoroutineScope,
    private val log: Logger = Logger("aarogyam.visit"),
    /** Saves writes for later when offline; null keeps every write online-only. */
    private val writes: WriteQueue? = null,
    /** The person's voice-notes language (More, Voice notes language), picked when dictation opens. */
    val defaultLanguage: DictationLanguage = DictationLanguage.English,
) {
    private val mutableState = MutableStateFlow<VisitState>(VisitState.Starting)
    val state: StateFlow<VisitState> = mutableState.asStateFlow()
    private val noteClientId = IdempotencyKey.generate().toString()
    private var noteId: String? = null

    /** The saved note's server id, once it has one. */
    val currentNoteId: String? get() = noteId
    private var rowVersion: Long = 0
    private var preservedAssessment: String? = null
    private var nextBullet = 1
    private var saveJob: Job? = null
    private var listenJob: Job? = null
    private val noteMutex = Mutex()
    private var signing = false

    // Once any note write went through the outbox, the rest do too: its row version is the sender's to know.
    private var noteViaQueue = false
    private val noteEntryIds = mutableSetOf<String>()
    private var closeEntryId: String? = null

    /** The visit's bill for the close form, line by line as on the portal; mirrored into [VisitView.bill]. */
    val bill: BillEditor = clinic.billEditor { open()?.visitId }

    init {
        if (CLINICAL_WRITE in
            clinic.permissions
        ) {
            scope.launch { start() }
            scope.launch { bill.state.collect { draft -> update { it.copy(bill = draft) } } }
        } else {
            mutableState.value = VisitState.NotAllowed
        }
        writes?.let { w ->
            scope.launch { w.runner.ids.collect { syncFlags(it) } }
            scope.launch { w.runner.pendingByKey.collect { syncFlags(w.runner.ids.value) } }
        }
    }

    private fun syncFlags(ids: Set<String>) {
        val view = open() ?: return
        val unsent =
            writes
                ?.runner
                ?.pendingByKey
                ?.value
                ?.get(writes.visitKey(view.visitId)) ?: 0
        val note = noteEntryIds.any { it in ids }
        val close = closeEntryId?.let { it in ids } == true
        if (view.noteSync != note || view.closeSync != close || view.unsent != unsent) {
            update { it.copy(noteSync = note, closeSync = close, unsent = unsent) }
        }
    }

    private fun mustQueue(visitId: String): Boolean =
        writes != null && (!writes.online || noteViaQueue || writes.visitHasUnsent(visitId))

    fun addBullet(
        kind: BulletKind,
        text: String,
    ) {
        if (text.isBlank()) return
        edit { it.copy(bullets = it.bullets + Bullet(nextBullet++, kind, text.trim())) }
    }

    fun editBullet(
        id: Int,
        text: String,
    ) = edit { v -> v.copy(bullets = v.bullets.map { if (it.id == id) it.copy(text = text) else it }) }

    fun retag(
        id: Int,
        kind: BulletKind,
    ) = edit { v -> v.copy(bullets = v.bullets.map { if (it.id == id) it.copy(kind = kind) else it }) }

    fun removeBullet(id: Int) = edit { v -> v.copy(bullets = v.bullets.filterNot { it.id == id }) }

    /** Starts dictation in [language]; each final phrase becomes a Dictated bullet. */
    fun listen(language: DictationLanguage) {
        val view = open() ?: return
        if (view.listening != null) return
        listenJob?.cancel()
        listenJob =
            scope.launch {
                dictation.events.collect { event ->
                    when (event) {
                        is DictationEvent.Partial -> {
                            update { it.copy(liveText = event.text) }
                        }

                        is DictationEvent.Final -> {
                            update { it.copy(liveText = null) }
                            addBullet(BulletKind.Dictated, event.text)
                        }

                        is DictationEvent.Failed -> {
                            log.warn("visit.dictation_failed") { code("reason", event.reason.name) }
                            keepLiveText()
                            update { it.copy(listening = null, liveText = null) }
                            listenJob?.cancel()
                        }

                        DictationEvent.Ended -> {
                            keepLiveText()
                            update { it.copy(listening = null, liveText = null) }
                            listenJob?.cancel()
                        }
                    }
                }
            }
        update { it.copy(listening = language) }
        dictation.start(language)
    }

    fun stopListening() = dictation.stop()

    /** Words still being recognised when listening stops become a bullet rather than being lost. */
    private fun keepLiveText() {
        open()?.liveText?.let { addBullet(BulletKind.Dictated, it) }
    }

    /** Saves now, then signs the note. Serialized with [save] and ignores concurrent double-taps. */
    fun sign() {
        val view = open() ?: return
        if (view.bullets.isEmpty() || view.save == NoteSave.Signed || signing) return
        signing = true
        saveJob?.cancel()
        scope.launch {
            try {
                noteMutex.withLock {
                    val current = open() ?: return@withLock
                    if (current.bullets.isEmpty() || current.save == NoteSave.Signed) return@withLock
                    if (!saveLocked()) return@withLock
                    val id = noteId ?: return@withLock
                    if (mustQueue(current.visitId)) {
                        queueSign(current.visitId, id)
                        return@withLock
                    }
                    when (val answer = clinic.api.signNote(id)) {
                        is Outcome.Success -> {
                            update { it.copy(save = NoteSave.Signed) }
                        }

                        is Outcome.Failure -> {
                            if (answer.error.shouldQueue() &&
                                writes != null
                            ) {
                                queueSign(current.visitId, id)
                            } else {
                                failed("visit.sign_failed", answer.error)
                            }
                        }
                    }
                }
            } finally {
                signing = false
            }
        }
    }

    /** Saves any unsaved note, then closes the visit. */
    fun close() = closeWith(null, null, null)

    /** Reads the visit's bill again (after treatments were saved); the doctor's edits stay. */
    fun loadBill() {
        scope.launch { bill.refresh() }
    }

    /**
     * Saves any unsaved note, then closes the visit; the one request also plans the follow-up on
     * [followUpOn] (`YYYY-MM-DD`, with [reason]) and starts the draft bill from [feePaise]. If the
     * server refuses any part (a past date, no permission) nothing happens and the visit stays open. With [withBill]
     * the draft bill is [bill] exactly as shown, line by line, and [feePaise] is its total.
     */
    fun closeWith(
        followUpOn: String?,
        reason: String?,
        feePaise: Long?,
        withBill: Boolean = false,
    ) {
        val view = open() ?: return
        if (view.closing || view.closed) return
        if (withBill && (!bill.state.value.loaded || bill.state.value.blocksFinish)) return
        stopListening()
        saveJob?.cancel()
        update { it.copy(closing = true, error = null, pendingFeePaise = feePaise ?: it.pendingFeePaise) }
        scope.launch {
            val current = open() ?: return@launch
            if (!current.closed) {
                if (current.save == NoteSave.Unsaved && !save()) return@launch update { it.copy(closing = false) }
                val queued = {
                    items: List<InvoiceLineInput>,
                    fee: Long?,
                    ->
                    queueClose(current, followUpOn, reason, fee, items)
                }
                if (mustQueue(current.visitId)) {
                    return@launch if (withBill) queued(bill.items(), bill.totalPaise) else queued(emptyList(), feePaise)
                }
                // The server plans the follow-up and starts the draft bill with the close (BE5), line by line.
                val fee = if (withBill) bill.totalPaise else feePaise
                val items = if (withBill) bill.items() else emptyList()
                val answer = clinic.api.finishVisit(current.visitId, finishBody(followUpOn, reason, fee, items))
                if (answer is Outcome.Failure && writes != null && answer.error.shouldQueue()) {
                    return@launch queued(items, fee)
                }
                if (answer is Outcome.Failure) {
                    failed("visit.close_failed", answer.error)
                    return@launch update { it.copy(closing = false) }
                }
                log.info("visit.closed") { id("visit", current.visitId) }
                update { it.copy(closed = true) }
            }
            update { it.copy(closing = false) }
        }
    }

    /** Retries starting or loading the visit after a failure. */
    fun retry() {
        if (mutableState.value !is VisitState.Failed) return
        mutableState.value = VisitState.Starting
        scope.launch { start() }
    }

    private suspend fun start() {
        var restored: List<Bullet> = emptyList()
        val answer =
            if (tokenId != null) {
                fromQueue(tokenId)
            } else {
                val open = myOpenVisit()
                if (open != null) {
                    Outcome.Success(open)
                } else {
                    waitingToken()?.let { fromQueue(it) } ?: clinic.api.startVisit(
                        patientId,
                        NewVisit(id = IdempotencyKey.generate().toString(), appointmentId = appointmentId),
                    )
                }
            }
        if (answer is Outcome.Success) {
            restored = restoreNote(answer.value.id)
        }
        mutableState.value =
            when (answer) {
                is Outcome.Success -> {
                    log.info("visit.started") { id("visit", answer.value.id) }
                    val saved = if (restored.isEmpty()) NoteSave.Empty else NoteSave.Saved
                    VisitState.Open(answer.value.toView().copy(bullets = restored, save = saved))
                }

                is Outcome.Failure -> {
                    log.warn("visit.start_failed") { code("error", answer.error.code.value) }
                    VisitState.Failed(ScreenError.of(answer.error))
                }
            }
    }

    private suspend fun fromQueue(token: String): Outcome<Visit, ApiError> =
        when (val started = clinic.api.startVisitFromQueue(token)) {
            is Outcome.Success -> Outcome.Success(started.value.visit)
            is Outcome.Failure -> started
        }

    // Start treatment from the patient page carries on the caller's open visit with them instead of
    // opening a second one. A lookup that fails falls through to the next way to start.
    private suspend fun myOpenVisit(): Visit? =
        (clinic.api.visits(patientId) as? Outcome.Success)
            ?.value
            ?.items
            ?.firstOrNull { it.status == OPEN && it.clinician.id == clinic.session.membership.id }

    // The patient's token still waiting today: starting from it seats them, so the desk sees it.
    private suspend fun waitingToken(): String? =
        (clinic.api.queue() as? Outcome.Success)
            ?.value
            ?.items
            ?.firstOrNull { it.patient.id == patientId && it.status in WAITING }
            ?.id

    // The caller's draft note of a carried-on visit: its bullets come back and later saves edit it.
    // An Assessment written on the web is preserved and round-tripped instead of hiding the note.
    private suspend fun restoreNote(visitId: String): List<Bullet> {
        val detail = (clinic.api.visit(visitId) as? Outcome.Success)?.value ?: return emptyList()
        val draft =
            detail.notes.firstOrNull { it.status == DRAFT && it.author.id == clinic.session.membership.id }
                ?: return emptyList()
        preservedAssessment = draft.sections.assessment?.takeIf { it.isNotBlank() }
        val bullets = bulletsOf(draft.sections.copy(assessment = null)).orEmpty()
        noteId = draft.id
        rowVersion = draft.rowVersion
        nextBullet = bullets.size + 1
        return bullets
    }

    /** Saves the note on screen now; Wrap up calls this before it finishes the visit. */
    suspend fun saveNow(): Boolean = save()

    /** Wrap up finished the visit (or found it closed): show it closed, which stops the timer. */
    fun markFinished() {
        if (open()?.closed != false) return
        log.info("visit.closed") { id("visit", open()?.visitId.orEmpty()) }
        update { it.copy(closing = false, closed = true) }
    }

    /** Creates or edits the note with the bullets on screen; false when it failed. */
    private suspend fun save(): Boolean = noteMutex.withLock { saveLocked() }

    private suspend fun saveLocked(): Boolean {
        val view = open() ?: return false
        update { it.copy(save = NoteSave.Saving) }
        val sections = sectionsOf(view.bullets).copy(assessment = preservedAssessment)
        val id = noteId
        if (mustQueue(view.visitId)) return queueNote(view, sections)
        val answer =
            if (id == null) {
                clinic.api.createNote(view.visitId, NewNote(id = noteClientId, kind = SOAP, sections = sections))
            } else {
                clinic.api.editNote(id, rowVersion, NoteContent(kind = SOAP, sections = sections))
            }
        return when (answer) {
            is Outcome.Success -> {
                remember(answer.value)
                // A change made while saving keeps the note unsaved; the next save takes it.
                update { it.copy(save = if (it.bullets == view.bullets) NoteSave.Saved else NoteSave.Unsaved) }
                true
            }

            is Outcome.Failure -> {
                if (writes != null && answer.error.shouldQueue()) return queueNote(view, sections)
                failed("visit.note_failed", answer.error)
                update { it.copy(save = NoteSave.Failed) }
                false
            }
        }
    }

    /** Saves the note on the phone; the screen shows it as saved, with `noteSync` until it is sent. */
    private fun queueNote(
        view: VisitView,
        sections: com.aarogyam.staff.api.model.NoteSections,
    ): Boolean {
        val w = writes ?: return false
        val existing = noteId
        val queued =
            if (existing == null) {
                w.noteCreate(clinic.slug, view.visitId, NewNote(id = noteClientId, kind = SOAP, sections = sections))
            } else {
                w.noteEdit(clinic.slug, view.visitId, existing, NoteContent(kind = SOAP, sections = sections))
            }
        return when (queued) {
            is Queued.Saved -> {
                noteViaQueue = true
                noteId = existing ?: noteClientId
                noteEntryIds += queued.id
                update { it.copy(save = if (it.bullets == view.bullets) NoteSave.Saved else NoteSave.Unsaved) }
                syncFlags(w.runner.ids.value)
                true
            }

            is Queued.Refused -> {
                log.warn("visit.note_not_saved") { code("why", queued.why.name) }
                update { it.copy(save = NoteSave.Failed, error = ScreenError.Unknown) }
                false
            }
        }
    }

    private fun queueSign(
        visitId: String,
        id: String,
    ) {
        val w = writes ?: return
        when (val queued = w.noteSign(clinic.slug, visitId, id)) {
            is Queued.Saved -> {
                noteViaQueue = true
                noteEntryIds += queued.id
                update { it.copy(save = NoteSave.Signed) }
                syncFlags(w.runner.ids.value)
            }

            is Queued.Refused -> {
                update { it.copy(error = ScreenError.Unknown) }
            }
        }
    }

    private fun queueClose(
        view: VisitView,
        followUpOn: String?,
        reason: String?,
        feePaise: Long?,
        items: List<InvoiceLineInput> = emptyList(),
    ) {
        val w = writes ?: return
        when (val queued = w.close(clinic.slug, view.visitId, patientId, followUpOn, reason, feePaise, items)) {
            is Queued.Saved -> {
                closeEntryId = queued.id
                update { it.copy(closing = false, closed = true) }
                syncFlags(w.runner.ids.value)
            }

            is Queued.Refused -> {
                update { it.copy(closing = false, error = ScreenError.Unknown) }
            }
        }
    }

    private fun remember(note: Note) {
        noteId = note.id
        rowVersion = note.rowVersion
    }

    private fun edit(change: (VisitView) -> VisitView) {
        if (signing || open()?.let { it.save == NoteSave.Signed || it.closed } != false) return
        update { change(it).copy(save = NoteSave.Unsaved, error = null) }
        saveJob?.cancel()
        saveJob =
            scope.launch {
                delay(SAVE_DELAY_MS)
                if (open()?.save == NoteSave.Unsaved) save()
            }
    }

    private fun open(): VisitView? = (mutableState.value as? VisitState.Open)?.view

    private fun update(change: (VisitView) -> VisitView) =
        mutableState.update { s -> if (s is VisitState.Open) VisitState.Open(change(s.view)) else s }

    private fun failed(
        event: String,
        error: com.sakalya.mobile.core.ApiError,
    ) {
        log.warn(event) { code("error", error.code.value) }
        update { it.copy(error = ScreenError.of(error)) }
    }

    private fun Visit.toView() = VisitView(id, number, parseInstant(startedAt))

    companion object {
        /** How long after the last change the note is saved. */
        const val SAVE_DELAY_MS: Long = 800

        private const val CLINICAL_WRITE = "clinical.write"
        private const val SOAP = "soap"
        private const val OPEN = "open"
        private const val DRAFT = "draft"
        private val WAITING = setOf("waiting", "called")
    }
}
