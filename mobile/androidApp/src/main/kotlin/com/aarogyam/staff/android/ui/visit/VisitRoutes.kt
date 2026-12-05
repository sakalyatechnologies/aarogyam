package com.aarogyam.staff.android.ui.visit

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavController
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import com.aarogyam.staff.AppGraph
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.BarAction
import com.aarogyam.staff.android.ui.LoadingIndicator
import com.aarogyam.staff.android.ui.StatusBarTone
import com.aarogyam.staff.android.ui.desk.openDeskPayment
import com.aarogyam.staff.android.ui.desk.openDeskPaymentForPatient
import com.aarogyam.staff.api.queue
import com.aarogyam.staff.clinic.ClinicContext
import com.sakalya.mobile.core.Outcome
import com.sakalya.mobile.designcompose.SkEmptyState
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkTopBar
import com.sakalya.mobile.designcompose.color

private const val FROM_QUEUE = "visit/queue/{tokenId}"
private const val FOR_PATIENT = "visit/patient/{patientId}"

/** Starts treatment from a queue token (as iOS `VisitRoute.fromQueue`); the patient is read from the queue. */
fun NavController.openVisitFromQueue(tokenId: String) = navigate("visit/queue/${Uri.encode(tokenId)}")

/** Starts treatment for a patient with no queue token (as iOS `VisitRoute.fromPatient`). */
fun NavController.openVisitForPatient(patientId: String) = navigate("visit/patient/${Uri.encode(patientId)}")

/** The visit (T13, owned by the visit worker): start, chair, tooth line, notes, dictation, inline Rx and Wrap up. */
fun NavGraphBuilder.visitDestinations(
    graph: AppGraph,
    clinic: () -> ClinicContext?,
    nav: NavController,
) {
    composable(FROM_QUEUE) { entry ->
        val open = clinic() ?: return@composable
        val tokenId = entry.arguments?.getString("tokenId") ?: return@composable
        QueueVisit(graph, open, tokenId, nav)
    }
    composable(FOR_PATIENT) { entry ->
        val open = clinic() ?: return@composable
        val patientId = entry.arguments?.getString("patientId") ?: return@composable
        VisitScreen(
            graph,
            open,
            VisitTarget(patientId),
            onBack = nav::popBackStack,
            onCollect = { invoiceId ->
                nav.popBackStack()
                nav.openDeskPaymentForPatient(patientId, invoiceId)
            },
        )
    }
}

private sealed interface QueuePatientLookup {
    data object Loading : QueuePatientLookup

    data class Found(
        val patientId: String,
    ) : QueuePatientLookup

    data object Missing : QueuePatientLookup
}

/** Finds the token's patient in today's queue, then opens the visit on that token. */
@Composable
private fun QueueVisit(
    graph: AppGraph,
    clinic: ClinicContext,
    tokenId: String,
    nav: NavController,
) {
    val lookup by produceState<QueuePatientLookup>(QueuePatientLookup.Loading, tokenId) {
        val found =
            (clinic.api.queue() as? Outcome.Success)
                ?.value
                ?.items
                ?.firstOrNull { it.id == tokenId }
                ?.patient
                ?.id
        value = found?.let { QueuePatientLookup.Found(it) } ?: QueuePatientLookup.Missing
    }
    when (val state = lookup) {
        QueuePatientLookup.Loading -> {
            LoadingIndicator()
        }

        QueuePatientLookup.Missing -> {
            Column(Modifier.fillMaxSize()) {
                StatusBarTone.DarkHeader()
                SkTopBar(
                    title = stringResource(R.string.vv_v9v_failed_title),
                    navigation = {
                        BarAction(stringResource(R.string.back), SkTheme.colors.onBrandDark.color, nav::popBackStack)
                    },
                )
                SkEmptyState(
                    stringResource(R.string.vv_v9v_failed_title),
                    stringResource(R.string.error_unknown),
                    actionLabel = stringResource(R.string.back),
                    onAction = nav::popBackStack,
                )
            }
        }

        is QueuePatientLookup.Found -> {
            // Collect now: the doctor takes the payment on the desk's sheet for this token.
            VisitScreen(
                graph,
                clinic,
                VisitTarget(state.patientId, tokenId = tokenId),
                onBack = nav::popBackStack,
                onCollect = { invoiceId ->
                    nav.popBackStack()
                    nav.openDeskPayment(tokenId, invoiceId)
                },
            )
        }
    }
}
