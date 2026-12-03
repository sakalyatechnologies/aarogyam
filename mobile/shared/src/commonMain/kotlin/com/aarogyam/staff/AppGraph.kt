package com.aarogyam.staff

import com.aarogyam.staff.analytics.AnalyticsStateHolder
import com.aarogyam.staff.api.SessionEndWatch
import com.aarogyam.staff.api.model.MyClinic
import com.aarogyam.staff.api.revokeCurrent
import com.aarogyam.staff.avatar.AvatarSync
import com.aarogyam.staff.billing.BillingStateHolder
import com.aarogyam.staff.booking.BookingStateHolder
import com.aarogyam.staff.booking.QuickRegisterStateHolder
import com.aarogyam.staff.calendar.AppointmentActionsHolder
import com.aarogyam.staff.calendar.CalendarEntry
import com.aarogyam.staff.calendar.CalendarStateHolder
import com.aarogyam.staff.calendar.RescheduleStateHolder
import com.aarogyam.staff.chart.ChartStateHolder
import com.aarogyam.staff.chart.ToothSheetStateHolder
import com.aarogyam.staff.clinic.ClinicContext
import com.aarogyam.staff.clinic.ClinicDirectory
import com.aarogyam.staff.clinic.ClinicPickerStateHolder
import com.aarogyam.staff.config.AppConfig
import com.aarogyam.staff.config.Hosts
import com.aarogyam.staff.consents.ConsentsStateHolder
import com.aarogyam.staff.desk.AvailabilityHolder
import com.aarogyam.staff.desk.DeskLookupStateHolder
import com.aarogyam.staff.desk.WaitTimerHolder
import com.aarogyam.staff.desk.createAvailability
import com.aarogyam.staff.desk.createWaitTimer
import com.aarogyam.staff.desk.registerDeskPayments
import com.aarogyam.staff.device.AppearancePreference
import com.aarogyam.staff.device.Dictation
import com.aarogyam.staff.device.DictationLanguage
import com.aarogyam.staff.device.MemoryPreferences
import com.aarogyam.staff.device.PreferenceKey
import com.aarogyam.staff.device.Preferences
import com.aarogyam.staff.device.VoiceLanguagePreference
import com.aarogyam.staff.expenses.ExpensesStateHolder
import com.aarogyam.staff.expenses.RecurringExpensesStateHolder
import com.aarogyam.staff.files.FilesStateHolder
import com.aarogyam.staff.history.CorrectableNote
import com.aarogyam.staff.history.NoteCorrectionStateHolder
import com.aarogyam.staff.history.NoteVersionsStateHolder
import com.aarogyam.staff.history.VisitDetailStateHolder
import com.aarogyam.staff.history.VisitHistoryStateHolder
import com.aarogyam.staff.labs.LabsStateHolder
import com.aarogyam.staff.labs.NewLabCaseStateHolder
import com.aarogyam.staff.live.SseLiveUpdates
import com.aarogyam.staff.nav.HomeChoiceHolder
import com.aarogyam.staff.nav.createHomeChoice
import com.aarogyam.staff.notes.PatientNotesStateHolder
import com.aarogyam.staff.notifications.PushRegistration
import com.aarogyam.staff.notifications.pushSessions
import com.aarogyam.staff.outbox.AudioSender
import com.aarogyam.staff.outbox.Connectivity
import com.aarogyam.staff.outbox.MemoryOutboxFiles
import com.aarogyam.staff.outbox.MemoryOutboxStore
import com.aarogyam.staff.outbox.OutboxFiles
import com.aarogyam.staff.outbox.OutboxKind
import com.aarogyam.staff.outbox.OutboxRunner
import com.aarogyam.staff.outbox.OutboxSender
import com.aarogyam.staff.outbox.OutboxStore
import com.aarogyam.staff.outbox.PatientFileSender
import com.aarogyam.staff.outbox.SendResult
import com.aarogyam.staff.outbox.SignOutResult
import com.aarogyam.staff.outbox.VisitWriteSender
import com.aarogyam.staff.outbox.WriteQueue
import com.aarogyam.staff.outbox.asConnectivity
import com.aarogyam.staff.patients.AllergyView
import com.aarogyam.staff.patients.Patient360StateHolder
import com.aarogyam.staff.patients.PatientEditStateHolder
import com.aarogyam.staff.patients.PatientView
import com.aarogyam.staff.patients.PatientsStateHolder
import com.aarogyam.staff.prescriptions.RxListStateHolder
import com.aarogyam.staff.prescriptions.RxSheetStateHolder
import com.aarogyam.staff.queue.QueueStateHolder
import com.aarogyam.staff.schedule.ScheduleStateHolder
import com.aarogyam.staff.schedule.WeekStateHolder
import com.aarogyam.staff.settings.SelfCheckInHolder
import com.aarogyam.staff.share.RecordSharesStateHolder
import com.aarogyam.staff.signin.DeleteAccountHolder
import com.aarogyam.staff.signin.InviteStateHolder
import com.aarogyam.staff.signin.RegistrationStateHolder
import com.aarogyam.staff.signin.SecondFactorStateHolder
import com.aarogyam.staff.signin.SignInStateHolder
import com.aarogyam.staff.story.PresentStateHolder
import com.aarogyam.staff.tasks.MyTasksHolder
import com.aarogyam.staff.tasks.createMyTasks
import com.aarogyam.staff.team.BadgesStateHolder
import com.aarogyam.staff.team.ChatListStateHolder
import com.aarogyam.staff.team.ChatSettingsStateHolder
import com.aarogyam.staff.team.ChatThreadStateHolder
import com.aarogyam.staff.team.InboxStateHolder
import com.aarogyam.staff.team.InviteStaffStateHolder
import com.aarogyam.staff.team.NotificationsStateHolder
import com.aarogyam.staff.team.StockStateHolder
import com.aarogyam.staff.team.TeamStateHolder
import com.aarogyam.staff.timeoff.TimeOffHolder
import com.aarogyam.staff.timeoff.createTimeOff
import com.aarogyam.staff.today.TodayStateHolder
import com.aarogyam.staff.visit.FinishVisitHolder
import com.aarogyam.staff.visit.VisitStateHolder
import com.aarogyam.staff.visit.createFinishVisit
import com.aarogyam.staff.walkin.IntakeDeps
import com.aarogyam.staff.walkin.IntakeEditHolder
import com.aarogyam.staff.walkin.IntakeFormHolder
import com.aarogyam.staff.walkin.WalkInStateHolder
import com.aarogyam.staff.walkin.createIntakeForm
import com.sakalya.mobile.auth.PublishableKey
import com.sakalya.mobile.auth.SecureSessionStore
import com.sakalya.mobile.auth.SessionManager
import com.sakalya.mobile.auth.SessionState
import com.sakalya.mobile.auth.SupabaseAuthClient
import com.sakalya.mobile.auth.SupabaseAuthConfig
import com.sakalya.mobile.core.Clock
import com.sakalya.mobile.core.DeviceId
import com.sakalya.mobile.core.LogLevel
import com.sakalya.mobile.core.LogSink
import com.sakalya.mobile.core.Logger
import com.sakalya.mobile.core.Outcome
import com.sakalya.mobile.core.platformLogSink
import com.sakalya.mobile.http.BaseUrl
import com.sakalya.mobile.http.ClientIdentity
import com.sakalya.mobile.http.DeviceInfo
import com.sakalya.mobile.http.HttpClientFactory
import com.sakalya.mobile.http.HttpSettings
import com.sakalya.mobile.http.NetworkMonitor
import com.sakalya.mobile.http.platformHttpEngine
import com.sakalya.mobile.securestorage.SecureStore
import com.sakalya.mobile.securestorage.deviceId
import io.ktor.client.HttpClient
import io.ktor.client.engine.HttpClientEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.datetime.LocalDate

/**
 * The app's object graph (manual DI): one HTTP engine, one session, one client per host.
 * Build it with [create]; state holders come from the factory functions.
 */
class AppGraph private constructor(
    val config: AppConfig,
    private val scope: CoroutineScope,
    private val factory: HttpClientFactory,
    val sessions: SessionManager,
    private val logger: (String) -> Logger,
    /** Small device settings: avatar choice, dictation language. */
    val preferences: Preferences,
    /** The platform speech recogniser for voice notes. */
    val dictation: Dictation,
    /** Whether the phone has a network; the outbox sends only while it does. */
    val connectivity: Connectivity,
    /** Writes saved on the phone, waiting to be sent. */
    outboxStore: OutboxStore,
    /** Images of unsent photo uploads, in protected storage beside the queue. */
    internal val outboxFiles: OutboxFiles,
    private val clock: Clock,
    /**
     * True opens the server's event stream (`GET /events`) while a clinic is open. Off by default:
     * an open stream bills Cloud Run CPU the whole time, so the apps poll every 20 s until the
     * founder decides (backend note, 26 Oct 2026).
     */
    liveStream: Boolean = false,
) {
    private val clientsLock = SyncLock()
    private val clients = mutableMapOf<BaseUrl, HttpClient>()

    /** The person's clinics and the open one. */
    val directory: ClinicDirectory =
        ClinicDirectory(Hosts(config), ::clientFor, logger("aarogyam.clinics"))

    /** Restoring, signed out or signed in. */
    val sessionState: StateFlow<SessionState> get() = sessions.state

    private val sendersLock = SyncLock()
    private val senders = mutableMapOf<OutboxKind, OutboxSender>()

    /** The staff photo kept on the server, with this device as its cache (BK-10). */
    val avatars: AvatarSync = AvatarSync(preferences)

    /**
     * The one offline write queue: saved on the device, sent when online, never twice (the entry id
     * is the idempotency key). Exposes `pending` and `failed` for the "Saved, will send" badge.
     * Started at every sign-in (never while restoring or awaiting a second factor); on sign-out it is
     * stopped and emptied, so unsent writes of the previous person never go out under the next
     * person's session. That includes a session that ended by itself (refresh rejected): those
     * writes are dropped too.
     */
    val outbox: OutboxRunner =
        OutboxRunner(
            store = outboxStore,
            // A kind nobody registered a sender for waits (it is not rejected), so no write is lost.
            sender = { entry ->
                val handler = sendersLock.withLock { senders[entry.kind] }
                handler?.send(entry) ?: SendResult.Retry("no_sender")
            },
            connectivity = connectivity,
            now = { clock.now().toEpochMilliseconds() },
            files = outboxFiles,
        )

    /** Saves visit notes, procedures, close and photos for later; the holders use it when offline. */
    val writes: WriteQueue = WriteQueue(outbox, outboxFiles, connectivity)

    /**
     * Reload signals for screens: the 20 s poll, plus the server's event stream when `liveStream` is on
     * (while signed in with a clinic open; stopped at sign-out and on a clinic switch, polling alone
     * when the server refuses it).
     */
    val live: SseLiveUpdates = SseLiveUpdates(logger("aarogyam.live"))

    private val outboxLifecycle = Mutex()
    private var outboxJob: Job? = null

    private val mutableLaunchSettled = MutableStateFlow(false)

    /**
     * False while a cold start is still opening the last or the only clinic, for at most
     * [LAUNCH_WAIT_MS]: the splash stays up meanwhile, so the app goes from the splash to the home
     * screen with no picker or spinner between. A slow server lifts the splash anyway and the clinic
     * opens when it answers.
     */
    val launchSettled: StateFlow<Boolean> = mutableLaunchSettled.asStateFlow()

    /** The clinic to open without asking: the only one, else the one last opened; null shows the picker. */
    fun clinicToReopen(clinics: List<MyClinic>): MyClinic? =
        clinics.singleOrNull() ?: preferences.get(PreferenceKey.LastClinic)?.let { slug ->
            clinics.firstOrNull { it.slug == slug }
        }

    private suspend fun reopenLastClinic() {
        val clinics = (directory.clinics() as? Outcome.Success)?.value ?: return
        val clinic = clinicToReopen(clinics) ?: return
        if (directory.current.value == null) directory.open(clinic)
    }

    init {
        val visitWrites = VisitWriteSender(directory::opened, outboxFiles)
        listOf(
            OutboxKind.Note,
            OutboxKind.NoteEdit,
            OutboxKind.NoteSign,
            OutboxKind.Procedure,
            OutboxKind.VisitClose,
            OutboxKind.Photo,
        ).forEach { registerSender(it, visitWrites) }
        registerDeskPayments(logger("aarogyam.deskoutbox"))
        // v10 kinds: stubs that keep their entries waiting until T3 and T5 fill the sender files.
        registerSender(OutboxKind.PatientFile, PatientFileSender(directory::opened, outboxFiles))
        registerSender(OutboxKind.Audio, AudioSender(directory::opened, outboxFiles))
        IntakeDeps.install(outbox, outboxFiles) { writes.online }
        scope.launch {
            val first = sessions.state.first { it !is SessionState.Restoring }
            if (first is SessionState.SignedIn) {
                val reopening = scope.launch { reopenLastClinic() }
                withTimeoutOrNull(LAUNCH_WAIT_MS) { reopening.join() }
            }
            mutableLaunchSettled.value = true
        }
        // The clinic opened is the one a cold start goes back to; sign-out forgets it.
        scope.launch {
            directory.current.collect { open ->
                open?.let { preferences.set(PreferenceKey.LastClinic, it.slug) }
            }
        }
        scope.launch {
            sessions.state.collect {
                when (it) {
                    is SessionState.SignedIn -> {
                        startOutbox()
                    }

                    // A session that ends (refresh rejected, or sign-out) drops every clinic's cached data.
                    is SessionState.SignedOut -> {
                        preferences.set(PreferenceKey.LastClinic, null)
                        directory.clear()
                        avatars.clear()
                        endOutbox()
                    }

                    else -> {}
                }
            }
        }
        if (liveStream) {
            scope.launch {
                combine(sessions.state, directory.current) { session, clinic ->
                    clinic.takeIf { session is SessionState.SignedIn }
                }.distinctUntilChangedBy { it?.slug }
                    .collectLatest { clinic -> if (clinic != null) live.run(clinic.api.client) }
            }
        }
        // A clinic opening may be what a waiting write needs (its API); try again now, not after backoff.
        scope.launch { directory.current.collect { if (it != null) outbox.retryNow() } }
    }

    /** Sends [kind] entries with [sender], the only place that calls the API for that kind. */
    fun registerSender(
        kind: OutboxKind,
        sender: OutboxSender,
    ) {
        sendersLock.withLock { senders[kind] = sender }
    }

    internal fun hasSender(kind: OutboxKind): Boolean = sendersLock.withLock { kind in senders }

    private suspend fun startOutbox() {
        outboxLifecycle.withLock {
            if (sessions.state.value is SessionState.SignedIn && outboxJob?.isActive != true) {
                outboxJob = outbox.start(scope)
            }
        }
    }

    private suspend fun endOutbox() {
        outboxLifecycle.withLock {
            val job = outboxJob
            outboxJob = null
            job?.cancelAndJoin()
            outbox.clear()
            // Also photos no entry points to any more (a crash between save and queue).
            runCatching { outboxFiles.clear() }
        }
    }

    fun signIn(scope: CoroutineScope): SignInStateHolder = SignInStateHolder(sessions, scope)

    /** The authenticator-app code, while the session is `SecondFactorNeeded`. */
    fun secondFactor(scope: CoroutineScope): SecondFactorStateHolder = SecondFactorStateHolder(sessions, scope)

    /** "Delete account": on success this device signs out without telling Supabase (the server revoked every session). */
    fun deleteAccount(scope: CoroutineScope): DeleteAccountHolder =
        DeleteAccountHolder(directory.appApi(), scope, ::signOutLocally, logger("aarogyam.delete_account"))

    fun clinicPicker(
        scope: CoroutineScope,
        autoOpenSingle: Boolean,
    ): ClinicPickerStateHolder = ClinicPickerStateHolder(directory, scope, autoOpenSingle, ::clinicToReopen)

    fun today(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): TodayStateHolder = TodayStateHolder(clinic, scope, logger("aarogyam.today"))

    fun patients(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): PatientsStateHolder = PatientsStateHolder(clinic, scope, logger("aarogyam.patients"))

    /** New appointment for someone the search did not find: register, then book ([QuickRegisterStateHolder]). */
    fun quickRegister(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): QuickRegisterStateHolder = QuickRegisterStateHolder(clinic, scope, logger("aarogyam.register"))

    fun patient360(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): Patient360StateHolder = Patient360StateHolder(clinic, patientId, scope, logger("aarogyam.patient360"))

    /** "Edit details" on Patient 360, seeded from the loaded [view]. */
    fun patientEdit(
        clinic: ClinicContext,
        view: PatientView,
        scope: CoroutineScope,
    ): PatientEditStateHolder = PatientEditStateHolder(clinic, view.id, view, scope, logger("aarogyam.patientedit"))

    fun visitHistory(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): VisitHistoryStateHolder = VisitHistoryStateHolder(clinic, patientId, scope, logger("aarogyam.history"))

    fun visitDetail(
        clinic: ClinicContext,
        visitId: String,
        patientId: String,
        scope: CoroutineScope,
    ): VisitDetailStateHolder =
        VisitDetailStateHolder(clinic, visitId, patientId, scope, logger("aarogyam.visit_detail"))

    fun noteCorrection(
        clinic: ClinicContext,
        note: CorrectableNote,
        scope: CoroutineScope,
    ): NoteCorrectionStateHolder = NoteCorrectionStateHolder(clinic, note, scope, logger("aarogyam.note_correction"))

    fun noteVersions(
        clinic: ClinicContext,
        noteId: String,
        scope: CoroutineScope,
    ): NoteVersionsStateHolder = NoteVersionsStateHolder(clinic, noteId, scope, logger("aarogyam.note_versions"))

    fun files(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): FilesStateHolder = FilesStateHolder(clinic, patientId, scope, logger("aarogyam.files"), writes)

    fun chart(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): ChartStateHolder = ChartStateHolder(clinic, patientId, scope, logger("aarogyam.chart"))

    fun patientNotes(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): PatientNotesStateHolder = PatientNotesStateHolder(clinic, patientId, scope, logger("aarogyam.patientnotes"))

    fun consents(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): ConsentsStateHolder = ConsentsStateHolder(clinic, patientId, scope, logger("aarogyam.consents"))

    fun recordShares(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): RecordSharesStateHolder = RecordSharesStateHolder(clinic, patientId, scope, logger("aarogyam.recordshare"))

    fun rxList(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): RxListStateHolder = RxListStateHolder(clinic, patientId, scope, logger("aarogyam.rxlist"))

    /** [allergies] are the patient's recorded ones, from Patient 360's banner; [visitId] links it to an open visit. */
    fun rxSheet(
        clinic: ClinicContext,
        patientId: String,
        allergies: List<AllergyView>,
        scope: CoroutineScope,
        visitId: String? = null,
    ): RxSheetStateHolder = RxSheetStateHolder(clinic, patientId, allergies, scope, visitId, logger("aarogyam.rxsheet"))

    fun billing(
        clinic: ClinicContext,
        patientId: String,
        scope: CoroutineScope,
    ): BillingStateHolder = BillingStateHolder(clinic, patientId, scope, logger("aarogyam.billing"))

    fun walkIn(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): WalkInStateHolder = WalkInStateHolder(clinic, scope, logger("aarogyam.walkin"))

    fun desk(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): DeskLookupStateHolder = DeskLookupStateHolder(clinic, scope, logger("aarogyam.desk"))

    fun queue(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): QueueStateHolder = QueueStateHolder(clinic, scope, logger("aarogyam.queue"))

    fun selfCheckIn(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): SelfCheckInHolder = SelfCheckInHolder(clinic, scope, logger("aarogyam.selfcheckin"))

    fun calendar(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): CalendarStateHolder = CalendarStateHolder(clinic, scope, logger("aarogyam.calendar"))

    /** The Schedule tab: Queue, Day and Week, each made the first time it shows. */
    fun schedule(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): ScheduleStateHolder =
        ScheduleStateHolder(
            makeQueue = { queue(clinic, scope) },
            makeDay = { calendar(clinic, scope) },
            makeWeek = { WeekStateHolder(clinic, scope, logger("aarogyam.week")) },
        )

    /** The actions sheet for [entry]; [onChanged] reloads the day after a change. */
    fun appointmentActions(
        clinic: ClinicContext,
        entry: CalendarEntry,
        scope: CoroutineScope,
        onChanged: () -> Unit,
    ): AppointmentActionsHolder =
        AppointmentActionsHolder(clinic, entry, scope, onChanged, logger("aarogyam.appt_actions"))

    /** The reschedule sheet for [entry], opening on [date]. */
    fun reschedule(
        clinic: ClinicContext,
        entry: CalendarEntry,
        date: LocalDate,
        scope: CoroutineScope,
        onChanged: () -> Unit,
    ): RescheduleStateHolder =
        RescheduleStateHolder(clinic, entry, date, scope, onChanged, logger("aarogyam.reschedule"))

    /** The booking sheet for [patientId], opening on [date]. */
    fun booking(
        clinic: ClinicContext,
        patientId: String,
        date: LocalDate,
        scope: CoroutineScope,
    ): BookingStateHolder = BookingStateHolder(clinic, patientId, date, scope, logger("aarogyam.booking"))

    fun analytics(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): AnalyticsStateHolder = AnalyticsStateHolder(clinic, scope, logger("aarogyam.analytics"))

    fun expenses(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): ExpensesStateHolder = ExpensesStateHolder(clinic, scope, logger("aarogyam.expenses"))

    fun recurringExpenses(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): RecurringExpensesStateHolder = RecurringExpensesStateHolder(clinic, scope, logger("aarogyam.recurring"))

    /** Show patient: the visit's mouth view in the story WebView. */
    fun present(
        clinic: ClinicContext,
        visitId: String,
        scope: CoroutineScope,
    ): PresentStateHolder = PresentStateHolder(clinic, visitId, scope, logger("aarogyam.present"))

    /** The tooth sheet's Add treatment form over [chart]; inside [visitId] it also logs visit procedures. */
    fun toothSheet(
        clinic: ClinicContext,
        chart: ChartStateHolder,
        visitId: String?,
        scope: CoroutineScope,
    ): ToothSheetStateHolder =
        ToothSheetStateHolder(clinic, chart, visitId, scope, logger("aarogyam.toothsheet"), writes, dictation)

    private val voiceLanguages = VoiceLanguagePreference(preferences)

    /** Light, dark or the phone's look (More, Appearance); kept on this device. */
    val appearance: AppearancePreference = AppearancePreference(preferences)

    private val signedInUser: String?
        get() = (sessions.state.value as? SessionState.SignedIn)?.userId?.toString()

    /** The signed-in person's language for dictated notes on this device (More, Voice notes language). */
    fun voiceLanguage(): DictationLanguage = voiceLanguages.of(signedInUser)

    fun setVoiceLanguage(language: DictationLanguage) = voiceLanguages.set(signedInUser, language)

    /** Start treatment: the Visit screen, from [tokenId] when the patient is queued. */
    fun visit(
        clinic: ClinicContext,
        patientId: String,
        tokenId: String?,
        appointmentId: String?,
        scope: CoroutineScope,
    ): VisitStateHolder =
        VisitStateHolder(
            clinic,
            patientId,
            tokenId,
            appointmentId,
            dictation,
            scope,
            logger("aarogyam.visit"),
            writes,
            voiceLanguage(),
        )

    /** Joining from an invitation [link] (or one pasted later); the token stays in memory. */
    fun invite(
        scope: CoroutineScope,
        link: String?,
    ): InviteStateHolder = InviteStateHolder(directory, scope, link, logger("aarogyam.invite"))

    fun registration(scope: CoroutineScope): RegistrationStateHolder =
        RegistrationStateHolder(directory.appApi(), scope, logger("aarogyam.registration"))

    fun chatList(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): ChatListStateHolder = ChatListStateHolder(clinic, scope, logger("aarogyam.chat"))

    fun chatThread(
        clinic: ClinicContext,
        conversationId: String,
        scope: CoroutineScope,
    ): ChatThreadStateHolder = ChatThreadStateHolder(clinic, conversationId, scope, logger("aarogyam.chat"))

    fun chatSettings(
        clinic: ClinicContext,
        conversationId: String,
        scope: CoroutineScope,
    ): ChatSettingsStateHolder = ChatSettingsStateHolder(clinic, conversationId, scope, logger("aarogyam.chat"))

    fun team(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): TeamStateHolder = TeamStateHolder(clinic, scope, logger("aarogyam.team"))

    fun inviteStaff(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): InviteStaffStateHolder = InviteStaffStateHolder(clinic, scope, logger("aarogyam.invite"))

    fun stock(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): StockStateHolder = StockStateHolder(clinic, scope, logger("aarogyam.stock"))

    fun notifications(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): NotificationsStateHolder = NotificationsStateHolder(clinic, scope, logger("aarogyam.notifications"))

    fun inbox(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): InboxStateHolder = InboxStateHolder(clinic, scope, logger("aarogyam.inbox"))

    fun badges(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): BadgesStateHolder = BadgesStateHolder(clinic, scope)

    /** Lab work: cases and the lab directory. */
    fun labs(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): LabsStateHolder = LabsStateHolder(clinic, scope, logger("aarogyam.labs"))

    /** A new lab case for [patientId], linked to [visitId] when written inside a visit. */
    fun newLabCase(
        clinic: ClinicContext,
        patientId: String,
        visitId: String?,
        scope: CoroutineScope,
    ): NewLabCaseStateHolder = NewLabCaseStateHolder(clinic, patientId, visitId, scope, logger("aarogyam.labs"))

    // v10 seams (plan R4): each returns a placeholder until its worker fills the create* function in its own file.
    fun homeChoice(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): HomeChoiceHolder = createHomeChoice(clinic, scope)

    fun availability(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): AvailabilityHolder = createAvailability(clinic, scope)

    /** "Case-paper details" of an existing patient: `GET` and `PUT /patients/{id}/intake`. */
    fun intakeEdit(
        clinic: ClinicContext,
        patientId: String,
        female: Boolean,
        scope: CoroutineScope,
    ): IntakeEditHolder = IntakeEditHolder(clinic, patientId, female, scope, logger("aarogyam.intakeedit"))

    fun intakeForm(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): IntakeFormHolder = createIntakeForm(clinic, scope)

    fun waitTimer(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): WaitTimerHolder = createWaitTimer(clinic, scope)

    fun finishVisit(
        clinic: ClinicContext,
        visitId: String,
        scope: CoroutineScope,
    ): FinishVisitHolder = createFinishVisit(clinic, visitId, scope)

    fun myTasks(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): MyTasksHolder = createMyTasks(clinic, scope)

    fun timeOff(
        clinic: ClinicContext,
        scope: CoroutineScope,
    ): TimeOffHolder = createTimeOff(clinic, scope)

    /** The push token and language to the server, and the DELETE before sign-out ([PushRegistration]). */
    val push: PushRegistration =
        PushRegistration(
            preferences,
            pushSessions(sessions.state),
            directory::appApi,
            scope,
            config.version,
            logger("aarogyam.push"),
        )

    /** Restores the session again, after secure storage was unavailable. */
    fun restore() {
        scope.launch { sessions.restore() }
    }

    /**
     * Sign-out that first checks for writes not sent yet: [SignOutResult.SignOutBlocked] (and nothing
     * done) when any wait, so the screen can ask "N items not sent yet. Sign out anyway?" and then call [signOut].
     */
    fun trySignOut(): SignOutResult {
        val unsent = outbox.unsentCount()
        if (unsent > 0) return SignOutResult.SignOutBlocked(unsent)
        signOut()
        return SignOutResult.SignedOut
    }

    /** Revokes the session at Supabase and clears secure storage and the caches. Unsent writes are dropped: see [trySignOut]. */
    fun signOut() {
        scope.launch {
            endOutbox()
            push.forget()
            // Best effort, like the DELETE above: the server ends this session and its push tokens.
            directory.appApi()?.let { app ->
                val answer =
                    withContext(Dispatchers.Default) { withTimeoutOrNull(REVOKE_TIMEOUT_MS) { app.revokeCurrent() } }
                if (answer !is Outcome.Success) logger("aarogyam.session").warn("session.revoke_failed")
            }
            sessions.signOut()
            directory.clear()
            avatars.clear()
        }
    }

    private fun signOutLocally() {
        scope.launch {
            endOutbox()
            sessions.signOutLocally()
            directory.clear()
            avatars.clear()
        }
    }

    private fun clientFor(base: BaseUrl): HttpClient =
        clientsLock.withLock {
            clients.getOrPut(base) {
                factory.create(base, tokens = sessions).config {
                    install(SessionEndWatch) { onEnded = ::serverEndedSession }
                }
            }
        }

    /** The API refused a fresh token: the session ended on the server, so leave for sign-in. */
    private fun serverEndedSession() {
        if (sessions.state.value !is SessionState.SignedIn) return
        logger("aarogyam.session").info("session.ended_by_server")
        signOutLocally()
    }

    companion object {
        private const val REVOKE_TIMEOUT_MS = 4_000L
        private const val LAUNCH_WAIT_MS = 3_000L

        /**
         * Builds the graph and starts restoring the session. Fails only when this build has no
         * valid Supabase URL. [store] holds the session and the device ID; every log line goes to
         * [logSink] (tests pass a `MemoryLogSink`). [preferences], [dictation] and [outboxStore] are the
         * platform's (in memory and none by default; the platform passes a file-backed outbox store).
         */
        suspend fun create(
            config: AppConfig,
            store: SecureStore,
            scope: CoroutineScope,
            network: NetworkMonitor = NetworkMonitor.AlwaysOnline,
            engine: HttpClientEngine = platformHttpEngine(),
            clock: Clock = Clock.System,
            logSink: LogSink = platformLogSink(),
            preferences: Preferences = MemoryPreferences(),
            dictation: Dictation = Dictation.None,
            outboxStore: OutboxStore = MemoryOutboxStore(),
            outboxFiles: OutboxFiles = MemoryOutboxFiles(),
            liveStream: Boolean = false,
        ): AppGraph? {
            val level = if (config.debug) LogLevel.Debug else LogLevel.Info
            val logger = { tag: String -> Logger(tag, logSink, level) }
            val log = logger("aarogyam.app")
            val projectUrl = BaseUrl.parse(config.supabaseUrl, allowCleartext = config.debug)
            if (projectUrl == null || config.supabaseKey.isBlank()) {
                log.error("app.supabase_missing")
                return null
            }
            // A locked store still gets a working app; the ID is then per launch.
            val deviceId =
                when (val read = store.deviceId()) {
                    is Outcome.Success -> read.value
                    is Outcome.Failure -> DeviceId.generate().also { log.warn("app.device_id_unavailable") }
                }
            val settings = HttpSettings(ClientIdentity("aarogyam-staff", config.version), DeviceInfo(deviceId))
            val auth =
                SupabaseAuthClient(
                    SupabaseAuthConfig(projectUrl, PublishableKey(config.supabaseKey)),
                    engine,
                    network,
                    clock,
                )
            val sessions = SessionManager(auth, SecureSessionStore(store), clock, logger("sakalya.auth"))
            val graph =
                AppGraph(
                    config,
                    scope,
                    HttpClientFactory(settings, engine, network, clock),
                    sessions,
                    logger,
                    preferences,
                    dictation,
                    network.asConnectivity(),
                    outboxStore,
                    outboxFiles,
                    clock,
                    liveStream,
                )
            scope.launch { sessions.restore() }
            return graph
        }
    }
}
