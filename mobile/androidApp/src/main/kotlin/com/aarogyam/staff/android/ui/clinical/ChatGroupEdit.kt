package com.aarogyam.staff.android.ui.clinical

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.BarAction
import com.aarogyam.staff.android.ui.message
import com.aarogyam.staff.team.ChatThreadStateHolder
import com.aarogyam.staff.team.ThreadState
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkTypography
import com.sakalya.mobile.designcompose.color

private const val MAX_TITLE = 80

/**
 * The conversation's menu in the top bar: Chat settings (mute, members, leave) for everyone, and for a
 * group admin or settings.manage also rename, archive or bring back.
 */
@Composable
internal fun ChatGroupMenu(
    holder: ChatThreadStateHolder,
    state: ThreadState,
    onSettings: () -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    var renaming by rememberSaveable { mutableStateOf(false) }
    Box {
        BarAction(
            "⋯",
            SkTheme.colors.onBrandDark.color,
            { if (!state.saving) open = true },
            description = stringResource(R.string.cn_c11_group_menu),
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(text = { Text(stringResource(R.string.cn_c12_settings)) }, onClick = {
                open = false
                onSettings()
            })
            if (state.canEdit) {
                DropdownMenuItem(text = { Text(stringResource(R.string.cn_c11_group_rename)) }, onClick = {
                    open = false
                    renaming = true
                })
            }
            if (state.canEdit) {
                DropdownMenuItem(
                    text = {
                        Text(
                            stringResource(
                                if (state.archived) R.string.cn_c11_group_unarchive else R.string.cn_c11_group_archive,
                            ),
                        )
                    },
                    onClick = {
                        open = false
                        holder.setArchived(!state.archived)
                    },
                )
            }
        }
    }
    if (renaming) RenameDialog(state.title.orEmpty(), onDismiss = { renaming = false }, onSave = holder::rename)
    state.editError?.let { error ->
        AlertDialog(
            onDismissRequest = holder::dismissEditError,
            title = { Text(stringResource(R.string.cn_c11_group_failed)) },
            text = { Text(stringResource(error.message())) },
            confirmButton = {
                TextButton(
                    onClick = holder::dismissEditError,
                ) { Text(stringResource(R.string.cn_c11_ok)) }
            },
        )
    }
}

@Composable
private fun RenameDialog(
    current: String,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
) {
    var draft by rememberSaveable { mutableStateOf(current) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.cn_c11_group_rename)) },
        text = {
            OutlinedTextField(
                draft,
                { draft = it.replace("\n", " ").take(MAX_TITLE) },
                singleLine = true,
                label = { Text(stringResource(R.string.cn_c11_group_name)) },
            )
        },
        confirmButton = {
            TextButton(enabled = draft.isNotBlank(), onClick = {
                onDismiss()
                onSave(draft)
            }) { Text(stringResource(R.string.cn_c11_group_save)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cn_c11_group_cancel)) } },
    )
}

/** In place of the composer in an archived group. */
@Composable
internal fun ChatArchivedBar() {
    Text(
        stringResource(R.string.cn_c11_group_archived_bar),
        style = SkTypography.bodyText,
        color = SkTheme.colors.textMuted.color,
        textAlign = TextAlign.Center,
        modifier =
            Modifier
                .fillMaxWidth()
                .background(SkTheme.colors.card.color)
                .padding(vertical = 14.dp),
    )
}
