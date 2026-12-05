package com.aarogyam.staff.android.ui.desk

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import com.aarogyam.staff.AppGraph
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.BarAction
import com.aarogyam.staff.android.ui.LoadingIndicator
import com.aarogyam.staff.android.ui.StatusBarTone
import com.aarogyam.staff.android.ui.patient.BookSheet
import com.aarogyam.staff.android.ui.patient.openPatient
import com.aarogyam.staff.android.ui.rememberHolder
import com.aarogyam.staff.api.queue
import com.aarogyam.staff.clinic.ClinicContext
import com.sakalya.mobile.core.Outcome
import com.sakalya.mobile.design.Spacing
import com.sakalya.mobile.designcompose.SkCollapsingTopBar
import com.sakalya.mobile.designcompose.SkEmptyState
import com.sakalya.mobile.designcompose.SkPillButton
import com.sakalya.mobile.designcompose.SkPillVariant
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkTopBar
import com.sakalya.mobile.designcompose.color

/** Route names for the front desk (T13 desk worker). */
object DeskRoutes {
    const val LOOKUP = "desk/lookup"
    const val BOARD = "desk/board"
    const val INTAKE = "desk/intake?phone={phone}"
    const val PAY = "desk/pay/{tokenId}?invoice={invoice}"
    const val PAY_PATIENT = "desk/pay-patient/{patientId}?invoice={invoice}"
}

/** The people on the number a new relative can be linked to, handed to the intake route without putting names in it. */
private object IntakeFamilyStash {
    var people: List<DeskFamilyAnchor> = emptyList()
}

/** The intake form (v10 T3) for a new patient; [phone] is prefilled when the desk already typed it. */
fun NavController.openDeskIntake(phone: String?) = openDeskIntake(phone, emptyList())

/** As [openDeskIntake], with the [family] on that number the patient can be linked to. */
fun NavController.openDeskIntake(
    phone: String?,
    family: List<DeskFamilyAnchor>,
) {
    IntakeFamilyStash.people = family
    navigate("desk/intake?phone=${Uri.encode(phone.orEmpty())}")
}

/** Collect payment for the patient of [tokenId], on [invoiceId] when the caller knows the bill. */
fun NavController.openDeskPayment(
    tokenId: String,
    invoiceId: String?,
) = navigate("desk/pay/${Uri.encode(tokenId)}?invoice=${Uri.encode(invoiceId.orEmpty())}")

/** Collect payment directly for [patientId] (e.g. a visit started from Patient 360 without a queue token). */
fun NavController.openDeskPaymentForPatient(
    patientId: String,
    invoiceId: String?,
) = navigate("desk/pay-patient/${Uri.encode(patientId)}?invoice=${Uri.encode(invoiceId.orEmpty())}")

/** The mobile-number lookup with check in and new patient. */
fun NavController.openDeskLookup() = navigate(DeskRoutes.LOOKUP)

/** The waiting-room board as its own screen. */
fun NavController.openDeskBoard() = navigate(DeskRoutes.BOARD)

fun NavGraphBuilder.deskDestinations(
    graph: AppGraph,
    clinic: () -> ClinicContext?,
    nav: NavController,
) {
    composable(DeskRoutes.LOOKUP) {
        val open = clinic() ?: return@composable
        DeskLookupScreen(
            graph,
            open,
            rememberHolder { graph.desk(open, it) },
            onClose = nav::popBackStack,
            onNewPatient = { phone, family -> nav.openDeskIntake(phone, family) },
            onOpenPatient = nav::openPatient,
        )
    }
    composable(DeskRoutes.BOARD) {
        val open = clinic() ?: return@composable
        DeskBoardScreen(graph, open, nav)
    }
    composable(
        DeskRoutes.INTAKE,
        arguments =
            listOf(
                navArgument("phone") {
                    type = NavType.StringType
                    defaultValue = ""
                },
            ),
    ) { entry ->
        val open = clinic() ?: return@composable
        val phone = entry.arguments?.getString("phone")?.takeIf { it.isNotBlank() }
        Column(Modifier.fillMaxSize()) {
            // Clear Glass chrome: the tonal inline bar; the form below carries the large title.
            SkCollapsingTopBar(
                title = stringResource(R.string.dk_iv_title),
                collapsed = true,
                actions = {
                    SkPillButton(stringResource(R.string.dk_d9_back), nav::popBackStack, variant = SkPillVariant.Tonal)
                },
            )
            var booking by remember { mutableStateOf<DeskPayTarget?>(null) }
            // The one intake form: check in now, or save to book a visit, or just save (founder, 23 Nov).
            IntakeScreen(
                rememberHolder { graph.intakeForm(open, it) },
                phone,
                IntakeFamilyStash.people,
                onDone = nav::popBackStack,
                ends =
                    IntakeEnds(
                        onBook =
                            if ("appointments.write" in open.permissions) {
                                { id, name -> booking = DeskPayTarget(id, name) }
                            } else {
                                null
                            },
                        onOpen = nav::openPatient,
                    ),
            )
            booking?.let { target -> BookSheet(graph, open, target.patientId, target.name) { booking = null } }
        }
    }
    composable(
        DeskRoutes.PAY,
        arguments =
            listOf(
                navArgument("tokenId") { type = NavType.StringType },
                navArgument("invoice") {
                    type = NavType.StringType
                    defaultValue = ""
                },
            ),
    ) { entry ->
        val open = clinic() ?: return@composable
        val tokenId = entry.arguments?.getString("tokenId") ?: return@composable
        val invoice = entry.arguments?.getString("invoice")?.takeIf { it.isNotBlank() }
        DeskPaymentScreen(graph, open, tokenId, invoice, nav::popBackStack)
    }
    composable(
        DeskRoutes.PAY_PATIENT,
        arguments =
            listOf(
                navArgument("patientId") { type = NavType.StringType },
                navArgument("invoice") {
                    type = NavType.StringType
                    defaultValue = ""
                },
            ),
    ) { entry ->
        val open = clinic() ?: return@composable
        val patientId = entry.arguments?.getString("patientId") ?: return@composable
        val invoice = entry.arguments?.getString("invoice")?.takeIf { it.isNotBlank() }
        DeskPaymentForPatientScreen(graph, open, patientId, invoice, nav::popBackStack)
    }
}

private sealed interface TokenLookup {
    data object Loading : TokenLookup

    data class Found(
        val target: DeskPayTarget,
    ) : TokenLookup

    data object Missing : TokenLookup
}

/** Collect payment as a screen: the token's patient is read from today's queue (one request). */
@Composable
private fun DeskPaymentScreen(
    graph: AppGraph,
    clinic: ClinicContext,
    tokenId: String,
    invoiceId: String?,
    onClose: () -> Unit,
) {
    val lookup by produceState<TokenLookup>(TokenLookup.Loading, tokenId) {
        val token = (clinic.api.queue() as? Outcome.Success)?.value?.items?.firstOrNull { it.id == tokenId }
        value =
            token?.let { TokenLookup.Found(DeskPayTarget(it.patient.id, it.patient.fullName, invoiceId = invoiceId)) }
                ?: TokenLookup.Missing
    }
    val found = (lookup as? TokenLookup.Found)?.target
    Column(Modifier.fillMaxSize().imePadding()) {
        StatusBarTone.DarkHeader()
        SkTopBar(
            title = stringResource(R.string.dk_d9_pay_title),
            subtitle = found?.name,
            actions = { BarAction(stringResource(R.string.dk_d9_back), SkTheme.colors.onBrandDark.color, onClose) },
        )
        when (val state = lookup) {
            TokenLookup.Loading -> {
                LoadingIndicator()
            }

            TokenLookup.Missing -> {
                SkEmptyState(
                    stringResource(R.string.dk_d9_pay_title),
                    stringResource(R.string.error_unknown),
                    actionLabel = stringResource(R.string.dk_d9_back),
                    onAction = onClose,
                )
            }

            is TokenLookup.Found -> {
                // DeskPaymentBody handles its own vertical scroll; do not nest a second verticalScroll here.
                Box(Modifier.weight(1f).padding(horizontal = Spacing.ML.dp)) {
                    DeskPaymentBody(graph, clinic, state.target, refreshTick = 0, onDone = onClose)
                }
            }
        }
    }
}

@Composable
private fun DeskPaymentForPatientScreen(
    graph: AppGraph,
    clinic: ClinicContext,
    patientId: String,
    invoiceId: String?,
    onClose: () -> Unit,
) {
    val target = remember(patientId, invoiceId) { DeskPayTarget(patientId, name = "", invoiceId = invoiceId) }
    Column(Modifier.fillMaxSize().imePadding()) {
        StatusBarTone.DarkHeader()
        SkTopBar(
            title = stringResource(R.string.dk_d9_pay_title),
            actions = { BarAction(stringResource(R.string.dk_d9_back), SkTheme.colors.onBrandDark.color, onClose) },
        )
        Box(Modifier.weight(1f).padding(horizontal = Spacing.ML.dp)) {
            DeskPaymentBody(graph, clinic, target, refreshTick = 0, onDone = onClose)
        }
    }
}
