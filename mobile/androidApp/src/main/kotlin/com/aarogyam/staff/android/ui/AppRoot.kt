package com.aarogyam.staff.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.aarogyam.staff.AppGraph
import com.aarogyam.staff.android.GraphState
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.auth.InviteScreen
import com.aarogyam.staff.android.ui.auth.PendingInvite
import com.aarogyam.staff.android.ui.auth.SignedOutFlow
import com.aarogyam.staff.android.ui.clinical.clinicalDestinations
import com.aarogyam.staff.android.ui.desk.deskDestinations
import com.aarogyam.staff.android.ui.desk.openDeskLookup
import com.aarogyam.staff.android.ui.live.LiveBannerOverlay
import com.aarogyam.staff.android.ui.more.shellDestinations
import com.aarogyam.staff.android.ui.patient.openPatient
import com.aarogyam.staff.android.ui.patient.patientDestinations
import com.aarogyam.staff.android.ui.visit.openVisitForPatient
import com.aarogyam.staff.android.ui.visit.visitDestinations
import com.aarogyam.staff.android.ui.walkin.WalkInScreen
import com.aarogyam.staff.clinic.ClinicBranding
import com.aarogyam.staff.notifications.PushTap
import com.sakalya.mobile.auth.SessionState
import com.sakalya.mobile.core.Outcome
import com.sakalya.mobile.designcompose.SkEmptyState
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.color
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf

private object Routes {
    const val SIGN_IN = "sign-in"
    const val SECOND_FACTOR = "second-factor"
    const val INVITE = "invite"
    const val CLINICS = "clinics"
    const val MAIN = "main"
    const val WALK_IN = "walk-in"
}

/** Themes the app from the open clinic's brand and shows the screen the session calls for. */
@Composable
fun AppRoot(graphState: StateFlow<GraphState>) {
    val state by graphState.collectAsStateWithLifecycle()
    StatusBarTone.Apply()
    val graph = (state as? GraphState.Ready)?.graph
    val sessions: Flow<SessionState?> = remember(graph) { graph?.sessionState ?: flowOf(null) }
    val session by sessions.collectAsStateWithLifecycle(null)
    val settledFlow: Flow<Boolean> = remember(graph) { graph?.launchSettled ?: flowOf(false) }
    val settled by settledFlow.collectAsStateWithLifecycle(false)
    // The splash also waits (briefly) while the last or only clinic opens, so no picker spinner shows.
    val waiting =
        state is GraphState.Starting ||
            (graph != null && (session == null || session == SessionState.Restoring || !settled))
    LaunchGate(waiting) { launching -> Routed(state, launching) }
}

@Composable
private fun Routed(
    state: GraphState,
    launching: Boolean,
) {
    when (val current = state) {
        GraphState.Starting -> {
            Themed(ClinicBranding.Default) { if (!launching) LoadingIndicator() }
        }

        GraphState.NotConfigured -> {
            Themed(ClinicBranding.Default) {
                SkEmptyState(
                    stringResource(R.string.not_configured_title),
                    stringResource(R.string.not_configured_message),
                )
            }
        }

        is GraphState.Ready -> {
            Signed(current.graph, launching)
        }
    }
}

@Composable
private fun Signed(
    graph: AppGraph,
    launching: Boolean,
) {
    val session by graph.sessionState.collectAsStateWithLifecycle()
    val clinic by graph.directory.current.collectAsStateWithLifecycle()
    // After the person leaves a clinic, the picker waits for a tap even if there is only one.
    var chose by rememberSaveable { mutableStateOf(false) }
    val invite by PendingInvite.link.collectAsStateWithLifecycle()
    Themed(clinic?.branding ?: ClinicBranding.Default) {
        when (session) {
            SessionState.Restoring -> {
                if (!launching) LoadingIndicator()
            }

            SessionState.StorageUnavailable -> {
                SkEmptyState(
                    stringResource(R.string.storage_unavailable_title),
                    stringResource(R.string.storage_unavailable_message),
                    actionLabel = stringResource(R.string.try_again),
                    onAction = graph::restore,
                )
            }

            else -> {
                val target =
                    when {
                        session is SessionState.SecondFactorNeeded -> Routes.SECOND_FACTOR
                        session !is SessionState.SignedIn -> Routes.SIGN_IN
                        invite != null -> Routes.INVITE
                        clinic == null -> Routes.CLINICS
                        else -> Routes.MAIN
                    }
                val nav = rememberNavController()
                var shownClinic by remember { mutableStateOf(clinic?.slug) }
                // Each move (and a direct push clinic switch) replaces the stack, so old clinic ViewModels and PHI end immediately.
                LaunchedEffect(target, clinic?.slug) {
                    val clinicSwitched = target == Routes.MAIN && clinic?.slug != shownClinic
                    shownClinic = clinic?.slug
                    if (nav.currentDestination?.route != target || clinicSwitched) {
                        nav.navigate(target) {
                            popUpTo(nav.graph.id) { inclusive = true }
                            launchSingleTop = !clinicSwitched
                        }
                    }
                }
                NavHost(nav, startDestination = target) {
                    composable(Routes.SECOND_FACTOR) { SecondFactorScreen(graph) }
                    composable(Routes.SIGN_IN) {
                        LaunchedEffect(Unit) { chose = false }
                        Box(Modifier.fillMaxSize()) {
                            SignedOutFlow(graph)
                            Box(Modifier.align(Alignment.BottomCenter).systemBarsPadding()) { DevSignInPanel(graph) }
                        }
                    }
                    composable(Routes.INVITE) {
                        val done = { PendingInvite.set(null) }
                        InviteScreen(
                            rememberHolder { graph.invite(it, invite) },
                            signedIn = true,
                            onLink = {},
                            onContinue = done,
                            onBack = done,
                        )
                    }
                    composable(Routes.CLINICS) {
                        ClinicPickerScreen(
                            rememberHolder { graph.clinicPicker(it, autoOpenSingle = !chose) },
                            onSignOut = graph::signOut,
                        )
                    }
                    composable(Routes.MAIN) {
                        val open = clinic ?: return@composable
                        val clinicCount by produceState(1, graph) {
                            value = (graph.directory.clinics() as? Outcome.Success)?.value?.size ?: 1
                        }
                        MainScreen(
                            graph,
                            open,
                            clinicCount,
                            nav,
                            // As iOS: Walk-in opens the desk lookup (number, profile, check in or new patient).
                            onWalkIn = { nav.openDeskLookup() },
                            onSwitchClinic = {
                                chose = true
                                graph.directory.leave()
                            },
                        )
                    }
                    composable(Routes.WALK_IN) {
                        val open = clinic ?: return@composable
                        WalkInScreen(rememberHolder { graph.walkIn(open, it) }, onClose = nav::popBackStack)
                    }
                    patientDestinations(graph, { clinic }, nav, startTreatment = { nav.openVisitForPatient(it) })
                    deskDestinations(graph, { clinic }, nav)
                    visitDestinations(graph, { clinic }, nav)
                    clinicalDestinations(graph, { clinic }, nav)
                    shellDestinations(graph, { clinic }, nav)
                }
                PushTapEffect(graph, nav, session is SessionState.SignedIn, target == Routes.MAIN)
                if (target == Routes.MAIN) PushPrompt(graph)
                // The live banner shows over every screen of the signed-in app (iOS `RoutesV10Live.hook`).
                clinic?.takeIf { target == Routes.MAIN }?.let { open ->
                    LiveBannerOverlay(open) { banner ->
                        val patient = PushTap.patientIdFor(banner.href)
                        if (patient != null) {
                            nav.openPatient(patient)
                        } else {
                            nav.popBackStack(Routes.MAIN, inclusive = false)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Themed(
    branding: ClinicBranding,
    content: @Composable () -> Unit,
) {
    SkTheme(branding.theme(isSystemInDarkTheme())) {
        Box(Modifier.fillMaxSize().background(SkTheme.colors.background.color)) { content() }
    }
}
