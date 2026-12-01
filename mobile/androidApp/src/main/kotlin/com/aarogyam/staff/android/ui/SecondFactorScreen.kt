package com.aarogyam.staff.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aarogyam.staff.AppGraph
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.auth.OtpBoxes
import com.aarogyam.staff.android.ui.patient.v7
import com.sakalya.mobile.design.Spacing
import com.sakalya.mobile.designcompose.SkPillButton
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.color

private const val TOTP_BOXES = 6

/** The authenticator-app code after sign-in, when two-step sign-in is on (iOS `SecondFactorView`). */
@Composable
fun SecondFactorScreen(graph: AppGraph) {
    val scope = rememberCoroutineScope()
    val holder = remember(graph) { graph.secondFactor(scope) }
    val state by holder.state.collectAsStateWithLifecycle()
    val p = SkTheme.palette
    // Back leaves the step by signing out, never into the app.
    BackHandler(onBack = graph::signOut)
    Column(
        Modifier
            .fillMaxSize()
            .systemBarsPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = Spacing.XL.dp)
            .padding(top = 56.dp, bottom = Spacing.XXL.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LockBlob()
        Text(
            stringResource(R.string.mfa_title),
            style = v7(29f, FontWeight.ExtraBold).copy(letterSpacing = (-0.6).sp, textAlign = TextAlign.Center),
            color = p.onSurface.color,
            modifier = Modifier.fillMaxWidth().semantics { heading() },
        )
        Text(
            stringResource(R.string.mfa_body),
            style = v7(14f).copy(textAlign = TextAlign.Center),
            color = p.onSurfaceVariant.color,
            modifier = Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 18.dp),
        )
        OtpBoxes(TOTP_BOXES, state.code, holder::onCodeChange, holder::submit)
        state.error?.let {
            Text(
                stringResource(it.message()),
                style = v7(12f),
                color = p.error.color,
                modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
            )
        }
        SkPillButton(
            stringResource(R.string.verify_code),
            holder::submit,
            Modifier.padding(top = 16.dp),
            wide = true,
            loading = state.busy,
        )
        Text(
            stringResource(R.string.mfa_sign_out),
            style = v7(12.5f, FontWeight.Bold),
            color = p.primary.color,
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(role = Role.Button, onClick = graph::signOut)
                    .padding(vertical = 12.dp),
        )
    }
}
