package com.aarogyam.staff.android.ui.clinical

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.message
import com.aarogyam.staff.android.ui.rememberHolder
import com.aarogyam.staff.team.ChatSettingsStateHolder
import com.sakalya.mobile.design.Spacing
import com.sakalya.mobile.designcompose.SkBottomSheet
import com.sakalya.mobile.designcompose.SkButton
import com.sakalya.mobile.designcompose.SkButtonVariant
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkTypography
import com.sakalya.mobile.designcompose.color
import kotlinx.coroutines.CoroutineScope

/**
 * A conversation's settings: Mute for oneself, the members (a group admin adds and removes them) and
 * Leave group. Leaving closes the conversation ([onLeft]).
 */
@Composable
internal fun ChatSettingsSheet(
    create: (CoroutineScope) -> ChatSettingsStateHolder,
    onDismiss: () -> Unit,
    onLeft: () -> Unit,
) {
    val holder = rememberHolder(create)
    val state by holder.state.collectAsStateWithLifecycle()
    val colors = SkTheme.colors
    var adding by rememberSaveable { mutableStateOf(false) }
    var leaving by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state.left) { if (state.left) onLeft() }
    SkBottomSheet(title = stringResource(R.string.cn_c12_settings), onDismiss = onDismiss) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.M.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.cn_c12_mute),
                    style = SkTypography.bodyStrong,
                    color = colors.text.color,
                    modifier = Modifier.weight(1f),
                )
                Switch(state.muted, holder::setMuted, enabled = !state.busy && !state.loading)
            }
            Text(stringResource(R.string.cn_c12_members), style = SkTypography.caption, color = colors.textMuted.color)
            state.members.forEach { member ->
                Row(
                    Modifier.fillMaxWidth().heightIn(min = Spacing.MIN_TOUCH_TARGET.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val tags =
                        listOfNotNull(
                            stringResource(R.string.cn_c12_you).takeIf { member.me },
                            stringResource(R.string.cn_c12_admin).takeIf { member.admin },
                        )
                    val label = (listOf(member.name) + tags).joinToString(" · ")
                    Text(
                        label,
                        style = SkTypography.bodyText,
                        color = colors.text.color,
                        modifier = Modifier.weight(1f),
                    )
                    if (state.admin && !member.me) {
                        TextButton(onClick = { holder.remove(member.membershipId) }, enabled = !state.busy) {
                            Text(stringResource(R.string.cn_c12_remove))
                        }
                    }
                }
            }
            if (state.admin) {
                if (adding) {
                    if (state.candidates.isEmpty()) {
                        Text(
                            stringResource(R.string.cn_c12_add_none),
                            style = SkTypography.bodyText,
                            color = colors.textMuted.color,
                        )
                    }
                    state.candidates.forEach { person ->
                        SkButton(
                            "+ ${person.name}",
                            onClick = {
                                holder.add(listOf(person.membershipId))
                            },
                            variant = SkButtonVariant.Secondary,
                            enabled = !state.busy,
                            modifier =
                                Modifier
                                    .fillMaxWidth(),
                        )
                    }
                } else {
                    SkButton(stringResource(R.string.cn_c12_add), onClick = {
                        adding = true
                    }, variant = SkButtonVariant.Secondary, modifier = Modifier.fillMaxWidth())
                }
            }
            if (state.group) {
                SkButton(stringResource(R.string.cn_c12_leave), onClick = {
                    leaving = true
                }, variant = SkButtonVariant.Danger, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
            }
        }
    }
    if (leaving) {
        AlertDialog(
            onDismissRequest = { leaving = false },
            title = { Text(stringResource(R.string.cn_c12_leave)) },
            text = { Text(stringResource(R.string.cn_c12_leave_confirm)) },
            confirmButton = {
                TextButton(onClick = {
                    leaving = false
                    holder.leave()
                }) { Text(stringResource(R.string.cn_c12_leave)) }
            },
            dismissButton = {
                TextButton(
                    onClick = { leaving = false },
                ) { Text(stringResource(R.string.cn_c11_group_cancel)) }
            },
        )
    }
    state.error?.let { error ->
        AlertDialog(
            onDismissRequest = holder::dismissError,
            title = { Text(stringResource(R.string.cn_c12_failed)) },
            text = { Text(stringResource(error.message())) },
            confirmButton = { TextButton(onClick = holder::dismissError) { Text(stringResource(R.string.cn_c11_ok)) } },
        )
    }
}
